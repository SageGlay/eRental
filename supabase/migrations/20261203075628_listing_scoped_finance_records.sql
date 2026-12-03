-- Reuse the existing reconciled financial records for one authorized owner listing.
-- The six-argument overload keeps its PostgREST request and response contract.
BEGIN;
CREATE FUNCTION public.secure_finance_records(
 p_role text, p_from date, p_to date, p_view text, p_page integer, p_export boolean, p_listing uuid
)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); today date:=(now() AT TIME ZONE 'Asia/Manila')::date; result jsonb; limit_rows integer;
BEGIN
 IF actor IS NULL OR p_role IS NULL OR p_role NOT IN('owner','renter') OR p_view IS NULL OR p_view NOT IN('schedule','events')
 OR p_from IS NULL OR p_to IS NULL OR p_to<p_from OR p_to-p_from>365 OR p_page IS NULL OR p_page NOT BETWEEN 0 AND 10000 OR p_export IS NULL
 OR (p_export AND p_page<>0) THEN RAISE EXCEPTION 'Financial record scope unavailable.' USING ERRCODE='22023'; END IF;
 IF p_listing IS NOT NULL AND (p_role<>'owner' OR NOT EXISTS (
  SELECT FROM public.listings WHERE id=p_listing AND owner_id=actor
 )) THEN RAISE EXCEPTION 'Listing financial record scope unavailable.' USING ERRCODE='42501'; END IF;
 limit_rows:=CASE WHEN p_export THEN 1001 ELSE 26 END;
 WITH scoped AS MATERIALIZED (
 SELECT b.id,b.status,b.listing_id,b.secure_payment_required,l.title
 FROM public.bookings b LEFT JOIN public.listings l ON l.id=b.listing_id
 WHERE ((p_role='owner' AND b.owner_id=actor) OR (p_role='renter' AND b.renter_id=actor))
 AND (p_listing IS NULL OR b.listing_id=p_listing)
 ), checks AS MATERIALIZED (
 SELECT public.secure_transaction_reconciliation(id) AS q FROM scoped WHERE secure_payment_required
 ), integrity AS (
 SELECT coalesce(bool_and((q->>'balanced')::boolean),true) AS balanced FROM checks
 ), obligations AS MATERIALIZED (
 SELECT o.id,o.booking_id,b.title,b.status,o.kind,o.installment_no,o.amount_centavos,o.due_date,
 CASE WHEN p_listing IS NOT NULL AND o.kind='rental' THEN billing.period->>'start_date' END AS period_start,
 CASE WHEN p_listing IS NOT NULL AND o.kind='rental' THEN billing.period->>'end_date' END AS period_end,
 f.funded_at,l.released_at,s.settled_at,x.refund_centavos,x.deduction_centavos,
 EXISTS(SELECT FROM public.secure_checkout_attempts t WHERE t.obligation_id=o.id AND t.status='pending') AS pending_checkout,
 EXISTS(SELECT FROM public.secure_checkout_attempts t WHERE t.obligation_id=o.id AND t.status='failed') AS failed_checkout,
 EXISTS(SELECT FROM public.secure_release_holds h WHERE h.booking_id=b.id AND b.status='accepted') AS frozen,
 EXISTS(SELECT FROM public.secure_dispute_cases c WHERE c.booking_id=b.id AND c.status<>'resolved') AS disputed
 FROM scoped b JOIN public.secure_payment_obligations o ON o.booking_id=b.id
 JOIN public.rental_agreements a ON a.id=o.agreement_id AND a.booking_id=b.id AND a.secure_contract IS NOT NULL AND a.owner_accepted_at IS NOT NULL AND a.renter_accepted_at IS NOT NULL
 LEFT JOIN LATERAL (SELECT (a.secure_contract #> '{lease_billing,schedule}') -> (o.installment_no - 1) AS period) billing
   ON p_listing IS NOT NULL AND o.kind='rental'
 LEFT JOIN public.secure_funding_events f ON f.obligation_id=o.id
 LEFT JOIN public.secure_rental_releases l ON l.obligation_id=o.id
 LEFT JOIN public.secure_terminal_allocations x ON x.obligation_id=o.id
 LEFT JOIN public.secure_transaction_settlements s ON s.booking_id=b.id
 WHERE b.secure_payment_required
 ), rows AS (
 SELECT o.id::text AS reference,o.booking_id,o.title,o.kind,o.installment_no,'obligation'::text AS event_type,o.amount_centavos,o.due_date AS day,NULL::timestamptz AS recorded_at,
 CASE WHEN o.refund_centavos IS NOT NULL THEN 'settled' WHEN o.released_at IS NOT NULL THEN 'released' WHEN o.funded_at IS NOT NULL THEN 'held' WHEN o.status<>'accepted' THEN 'closed_unfunded' WHEN o.pending_checkout THEN 'pending_checkout' WHEN o.due_date<today THEN 'overdue' WHEN o.failed_checkout THEN 'failed_checkout' WHEN o.due_date=today THEN 'due_today' ELSE 'upcoming' END AS state,
 o.frozen OR o.disputed AS restricted,o.period_start,o.period_end
 FROM obligations o WHERE p_view='schedule'
 UNION ALL
 SELECT 'ER-SIM-'||upper(e.event_type)||'-'||upper(o.id::text),o.booking_id,o.title,o.kind,o.installment_no,e.event_type,e.amount,(e.stamp AT TIME ZONE 'Asia/Manila')::date,e.stamp,'recorded',false,o.period_start,o.period_end
 FROM obligations o CROSS JOIN LATERAL (VALUES
 ('funding',o.amount_centavos,o.funded_at),('release',o.amount_centavos,o.released_at),('refund',o.refund_centavos,o.settled_at),('deduction',o.deduction_centavos,o.settled_at)) e(event_type,amount,stamp)
 WHERE p_view='events' AND e.stamp IS NOT NULL AND e.amount>0
 ), selected AS MATERIALIZED (
 SELECT * FROM rows WHERE day BETWEEN p_from AND p_to ORDER BY day DESC,recorded_at DESC NULLS LAST,reference LIMIT limit_rows OFFSET p_page*25
 )
 SELECT jsonb_build_object('role',p_role,'view',p_view,'from',p_from,'through',p_to,'as_of',today,'balanced',i.balanced,'legacy',(SELECT count(*) FROM scoped WHERE NOT secure_payment_required),
 'overflow',i.balanced AND (SELECT count(*) FROM selected)>CASE WHEN p_export THEN 1000 ELSE 25 END,
 'rows',CASE WHEN i.balanced THEN coalesce((SELECT jsonb_agg(CASE WHEN p_listing IS NULL THEN to_jsonb(s)-ARRAY['period_start','period_end'] ELSE to_jsonb(s) END ORDER BY day DESC,recorded_at DESC NULLS LAST,reference) FROM (SELECT * FROM selected ORDER BY day DESC,recorded_at DESC NULLS LAST,reference LIMIT CASE WHEN p_export THEN 1000 ELSE 25 END) s),'[]'::jsonb) ELSE '[]'::jsonb END)
 INTO result FROM integrity i;
 IF p_listing IS NOT NULL THEN result:=result||jsonb_build_object('listing_id',p_listing); END IF;
 IF p_export AND (NOT (result->>'balanced')::boolean OR (result->>'overflow')::boolean) THEN RAISE EXCEPTION 'Export unavailable; reconcile or narrow the report dates.'; END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.secure_finance_records(text,date,date,text,integer,boolean,uuid)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.secure_finance_records(text,date,date,text,integer,boolean,uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.secure_finance_records(p_role text,p_from date,p_to date,p_view text DEFAULT 'schedule',p_page integer DEFAULT 0,p_export boolean DEFAULT false)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT public.secure_finance_records(p_role,p_from,p_to,p_view,p_page,p_export,NULL::uuid)
$$;
COMMIT;
