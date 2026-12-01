-- REVIEW PROPOSAL ONLY, after all seven secure transaction proposals.
-- No hosted deployment. All financial amounts are simulated centavos.
BEGIN;
CREATE FUNCTION public.secure_user_dashboard(p_role text,p_filter text DEFAULT 'recent',p_page integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); d date:=(now() AT TIME ZONE 'Asia/Manila')::date; result jsonb;
BEGIN
 IF actor IS NULL OR p_role IS NULL OR p_role NOT IN('owner','renter') OR p_filter IS NULL
 OR p_filter NOT IN('recent','applications','active','upcoming','verification','disputes','history')
 OR p_page IS NULL OR p_page NOT BETWEEN 0 AND 10000 THEN RAISE EXCEPTION 'Dashboard unavailable.' USING ERRCODE='42501'; END IF;
 WITH scoped AS MATERIALIZED (
  SELECT b.id,b.listing_id,b.status,b.start_date,b.end_date,b.created_at,b.secure_payment_required,l.title
  FROM public.bookings b LEFT JOIN public.listings l ON l.id=b.listing_id
  WHERE (p_role='owner' AND b.owner_id=actor) OR (p_role='renter' AND b.renter_id=actor)
 ), records AS MATERIALIZED (
  SELECT b.*,a.id AS agreement_id,coalesce(a.owner_accepted_at IS NOT NULL AND a.renter_accepted_at IS NOT NULL,false) AS contract_accepted,
   h.review_status AS handover_status,r.renter_response AS return_response,r.id IS NOT NULL AS return_submitted,
   EXISTS(SELECT FROM public.secure_dispute_cases c WHERE c.booking_id=b.id AND c.status<>'resolved') AS disputed,
   EXISTS(SELECT FROM public.secure_release_holds x WHERE x.booking_id=b.id AND b.status='accepted') AS frozen,
   s.outcome AS settlement_outcome
  FROM scoped b
  LEFT JOIN public.rental_agreements a ON a.booking_id=b.id AND a.secure_contract IS NOT NULL
  LEFT JOIN public.secure_handover_evidence h ON h.booking_id=b.id AND h.review_status<>'rejected'
  LEFT JOIN public.secure_returns r ON r.booking_id=b.id
  LEFT JOIN public.secure_transaction_settlements s ON s.booking_id=b.id
 ), checked AS MATERIALIZED (
  SELECT b.id,public.secure_transaction_reconciliation(b.id) AS q FROM scoped b WHERE b.secure_payment_required
 ), obligations AS MATERIALIZED (
  SELECT o.id,o.booking_id,o.kind,o.amount_centavos,o.due_date,b.status,
   EXISTS(SELECT FROM public.rental_agreements a WHERE a.id=o.agreement_id AND a.booking_id=b.id AND a.secure_contract IS NOT NULL AND a.owner_accepted_at IS NOT NULL AND a.renter_accepted_at IS NOT NULL) AS agreed,
   f.obligation_id IS NOT NULL AS funded,l.obligation_id IS NOT NULL AS released,x.obligation_id IS NOT NULL AS settled
  FROM public.secure_payment_obligations o JOIN scoped b ON b.id=o.booking_id AND b.secure_payment_required
  LEFT JOIN public.secure_funding_events f ON f.obligation_id=o.id
  LEFT JOIN public.secure_rental_releases l ON l.obligation_id=o.id
  LEFT JOIN public.secure_terminal_allocations x ON x.obligation_id=o.id
 ), totals AS (
  SELECT coalesce(bool_and((q->>'balanced')::boolean),true) AS balanced,
   coalesce(sum((q->>'funded_centavos')::numeric),0) AS funded,
   coalesce(sum((q->>'released_centavos')::numeric),0) AS released,
   coalesce(sum((q->>'refunded_centavos')::numeric),0) AS refunded,
   coalesce(sum((q->>'deducted_centavos')::numeric),0) AS deducted,
   coalesce(sum((q->>'held_centavos')::numeric),0) AS held
  FROM checked
 ), schedule AS (
  SELECT coalesce(sum(amount_centavos) FILTER(WHERE status='accepted' AND agreed AND NOT funded),0) AS outstanding,
   coalesce(sum(amount_centavos) FILTER(WHERE status='accepted' AND agreed AND NOT funded AND due_date<d),0) AS overdue,
   coalesce(sum(amount_centavos) FILTER(WHERE status='accepted' AND agreed AND NOT funded AND due_date>=d AND due_date<=d+7),0) AS due_soon,
   coalesce(sum(amount_centavos) FILTER(WHERE funded AND NOT settled AND NOT released AND kind='deposit'),0) AS deposit_held,
   coalesce(sum(amount_centavos) FILTER(WHERE funded AND NOT settled AND NOT released AND kind='rental'),0) AS rental_held
  FROM obligations
 ), inventory AS (
  SELECT count(*) FILTER(WHERE NOT l.removed_by_admin AND l.status IN('available','unavailable')) AS eligible,
   count(*) FILTER(WHERE NOT l.removed_by_admin AND l.status='available') AS available,
   count(*) FILTER(WHERE NOT l.removed_by_admin AND l.status='unavailable') AS unavailable,
   count(*) FILTER(WHERE NOT l.removed_by_admin AND l.status IN('available','unavailable') AND EXISTS(
    SELECT FROM scoped b WHERE b.listing_id=l.id AND b.status='accepted' AND d BETWEEN b.start_date AND b.end_date)) AS reserved
  FROM public.listings l WHERE p_role='owner' AND l.owner_id=actor
 ), page AS (
  SELECT r.id,r.title,r.status,r.start_date,r.end_date,r.secure_payment_required,r.contract_accepted,r.handover_status,r.return_submitted,r.return_response,r.disputed,r.frozen,r.settlement_outcome,r.created_at
  FROM records r
  WHERE p_filter='recent' OR (p_filter='applications' AND r.status IN('pending','rejected','accepted'))
   OR (p_filter='active' AND r.status='accepted' AND d BETWEEN r.start_date AND r.end_date)
   OR (p_filter='upcoming' AND r.status='accepted' AND r.start_date>d)
   OR (p_filter='verification' AND r.secure_payment_required AND r.status='accepted' AND (r.handover_status IS DISTINCT FROM 'approved' OR (r.handover_status='approved' AND r.end_date<=d AND r.return_response IS NULL)))
   OR (p_filter='disputes' AND (r.disputed OR r.frozen))
   OR (p_filter='history' AND r.status IN('cancelled','completed'))
  ORDER BY r.created_at DESC,r.id DESC LIMIT 26 OFFSET p_page*25
 ), due AS (
  SELECT o.id,o.booking_id,b.title,o.kind,o.amount_centavos,o.due_date
  FROM obligations o JOIN scoped b ON b.id=o.booking_id WHERE o.status='accepted' AND o.agreed AND NOT o.funded
  ORDER BY o.due_date,o.id LIMIT 8
 )
 SELECT jsonb_build_object('role',p_role,'as_of',d,'pending',(SELECT count(*) FROM scoped WHERE status='pending'),
 'active',(SELECT count(*) FROM scoped WHERE status='accepted' AND d BETWEEN start_date AND end_date),
 'upcoming',(SELECT count(*) FROM scoped WHERE status='accepted' AND start_date>d),
 'legacy',(SELECT count(*) FROM scoped WHERE NOT secure_payment_required),
 'unscheduled',(SELECT count(*) FROM records WHERE secure_payment_required AND status='accepted' AND (agreement_id IS NULL OR NOT contract_accepted)),
 'handover_pending',(SELECT count(*) FROM records WHERE secure_payment_required AND status='accepted' AND handover_status IS DISTINCT FROM 'approved'),
 'return_pending',(SELECT count(*) FROM records WHERE secure_payment_required AND status='accepted' AND handover_status='approved' AND end_date<=d AND return_response IS NULL),
 'disputes',(SELECT count(*) FROM records WHERE disputed OR frozen),
 'eligible',i.eligible,'available',i.available,'unavailable',i.unavailable,'reserved',i.reserved,
 'balanced',t.balanced AND t.held=s.deposit_held+s.rental_held,
 'funded_centavos',t.funded,'released_centavos',t.released,'refunded_centavos',t.refunded,'deducted_centavos',t.deducted,'held_centavos',t.held,
 'outstanding_centavos',s.outstanding,'overdue_centavos',s.overdue,'due_soon_centavos',s.due_soon,'deposit_held_centavos',s.deposit_held,'rental_held_centavos',s.rental_held,
 'recent',coalesce((SELECT jsonb_agg(to_jsonb(z) ORDER BY z.created_at DESC,z.id DESC) FROM (SELECT * FROM page ORDER BY created_at DESC,id DESC LIMIT 25) z),'[]'::jsonb),
 'has_more',(SELECT count(*)>25 FROM page),
 'due',coalesce((SELECT jsonb_agg(to_jsonb(due) ORDER BY due.due_date,due.id) FROM due),'[]'::jsonb))
 INTO result FROM totals t CROSS JOIN schedule s CROSS JOIN inventory i;
 IF NOT (result->>'balanced')::boolean THEN
  result:=result||jsonb_build_object('funded_centavos',NULL,'released_centavos',NULL,'refunded_centavos',NULL,'deducted_centavos',NULL,'held_centavos',NULL,'outstanding_centavos',NULL,'overdue_centavos',NULL,'due_soon_centavos',NULL,'deposit_held_centavos',NULL,'rental_held_centavos',NULL,'due','[]'::jsonb);
 END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.secure_user_dashboard(text,text,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.secure_user_dashboard(text,text,integer) TO authenticated;

-- Daily signed-in viewing counts, not browsing histories or unique people over
-- a month. Store only pseudonymous per-day dedupe key and countable event.
-- No guest/IP/device tracking. No backfill. Owners cannot see viewer identities.
CREATE TABLE erental_events.analytics_daily_views (
 listing_id uuid NOT NULL REFERENCES public.listings(id) ON DELETE CASCADE,
 view_day date NOT NULL,
 viewer_key bytea NOT NULL,
 PRIMARY KEY(listing_id,view_day,viewer_key)
);
ALTER TABLE erental_events.analytics_daily_views ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON erental_events.analytics_daily_views FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE erental_events.analytics_coverage (
 id boolean PRIMARY KEY DEFAULT true CHECK(id),
 begins_on date NOT NULL
);
ALTER TABLE erental_events.analytics_coverage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON erental_events.analytics_coverage FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO erental_events.analytics_coverage(begins_on) VALUES((now() AT TIME ZONE 'Asia/Manila')::date+1); -- first full calendar day, not partial activation day
CREATE FUNCTION public.record_analytics_view(p_listing uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); d date:=(now() AT TIME ZONE 'Asia/Manila')::date;
BEGIN
 IF actor IS NULL OR NOT EXISTS(SELECT FROM public.listings l WHERE l.id=p_listing AND l.owner_id<>actor AND NOT l.removed_by_admin AND l.status IN('available','unavailable')) THEN RETURN; END IF;
 INSERT INTO erental_events.analytics_daily_views(listing_id,view_day,viewer_key)
 VALUES(p_listing,d,extensions.digest(actor::text||':'||p_listing::text||':'||d::text,'sha256')) ON CONFLICT DO NOTHING;
END $$;
REVOKE ALL ON FUNCTION public.record_analytics_view(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.record_analytics_view(uuid) TO authenticated;

-- Owner-only report: time range is inclusive Manila calendar dates, <=366 days.
-- Limit listing scope to 250, refuse instead of truncating. Historical
-- occupancy is a reservation utilization proxy based on CURRENT inventory.
CREATE FUNCTION public.secure_owner_analytics(p_start date,p_end date,p_listing uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); today date:=(now() AT TIME ZONE 'Asia/Manila')::date; coverage date; result jsonb;
BEGIN
 IF actor IS NULL OR p_start IS NULL OR p_end IS NULL OR p_end<p_start OR p_end-p_start>365 OR p_end>today
 THEN RAISE EXCEPTION 'Choose an inclusive report period of at most 366 days ending today or earlier.' USING ERRCODE='22023'; END IF;
 IF p_listing IS NOT NULL AND NOT EXISTS(SELECT FROM public.listings WHERE id=p_listing AND owner_id=actor)
 THEN RAISE EXCEPTION 'Report unavailable.' USING ERRCODE='42501'; END IF;
 IF (SELECT count(*) FROM public.listings WHERE owner_id=actor AND (p_listing IS NULL OR id=p_listing))>250
 THEN RAISE EXCEPTION 'Select one listing to report on.' USING ERRCODE='22023'; END IF;
 SELECT begins_on INTO coverage FROM erental_events.analytics_coverage WHERE id=true;
 WITH listings AS MATERIALIZED (
  SELECT id,title,status,removed_by_admin,(created_at AT TIME ZONE 'Asia/Manila')::date AS first_day
  FROM public.listings WHERE owner_id=actor AND (p_listing IS NULL OR id=p_listing)
 ), bookings AS MATERIALIZED (
  SELECT b.* FROM public.bookings b JOIN listings l ON l.id=b.listing_id WHERE b.owner_id=actor
 ), checks AS MATERIALIZED (
  SELECT public.secure_transaction_reconciliation(b.id) AS q FROM bookings b WHERE b.secure_payment_required
 ), integrity AS (SELECT coalesce(bool_and((q->>'balanced')::boolean),true) AS balanced FROM checks),
 months AS (
  SELECT g::date AS month,greatest(g::date,p_start) AS lo,least((g+interval '1 month - 1 day')::date,p_end) AS hi
  FROM generate_series(date_trunc('month',p_start::timestamp),date_trunc('month',p_end::timestamp),interval '1 month') g
 ), facts AS MATERIALIZED (
  SELECT o.booking_id,b.listing_id,(f.funded_at AT TIME ZONE 'Asia/Manila')::date AS day,
   CASE WHEN o.kind='rental' THEN f.amount_centavos ELSE 0 END AS collected,CASE WHEN o.kind='deposit' THEN f.amount_centavos ELSE 0 END AS deposit_funded,
   0::bigint AS released,0::bigint AS refunded,0::bigint AS deducted
  FROM public.secure_payment_obligations o JOIN bookings b ON b.id=o.booking_id AND b.secure_payment_required JOIN public.secure_funding_events f ON f.obligation_id=o.id
  UNION ALL
  SELECT o.booking_id,b.listing_id,(r.released_at AT TIME ZONE 'Asia/Manila')::date,0,0,r.amount_centavos,0,0
  FROM public.secure_payment_obligations o JOIN bookings b ON b.id=o.booking_id AND b.secure_payment_required JOIN public.secure_rental_releases r ON r.obligation_id=o.id
  UNION ALL
  SELECT o.booking_id,b.listing_id,(s.settled_at AT TIME ZONE 'Asia/Manila')::date,0,0,0,x.refund_centavos,x.deduction_centavos
  FROM public.secure_payment_obligations o JOIN bookings b ON b.id=o.booking_id AND b.secure_payment_required JOIN public.secure_terminal_allocations x ON x.obligation_id=o.id JOIN public.secure_transaction_settlements s ON s.booking_id=x.booking_id
 ), periods AS (
  SELECT month::text AS key,lo,hi FROM months UNION ALL SELECT 'total',p_start,p_end
 ), dimensions AS (
  SELECT p.key,p.lo,p.hi,NULL::uuid AS listing_id FROM periods p
  UNION ALL SELECT 'listing',p_start,p_end,l.id FROM listings l
 ), reports AS (
  SELECT d.key,d.lo,d.hi,d.listing_id,l.title,
   a.applications,a.accepted_now,a.completed,a.cancelled,
   v.views,c.inquiries,occ.capacity_days,occ.reserved_days,
   f.collected,f.deposit_funded,f.released,f.refunded,f.deducted
  FROM dimensions d LEFT JOIN listings l ON l.id=d.listing_id
  CROSS JOIN LATERAL (SELECT count(*) applications,count(*) FILTER(WHERE status IN('accepted','completed')) accepted_now,
    count(*) FILTER(WHERE status='completed') completed,count(*) FILTER(WHERE status='cancelled') cancelled
    FROM bookings b WHERE (d.listing_id IS NULL OR b.listing_id=d.listing_id) AND (b.created_at AT TIME ZONE 'Asia/Manila')::date BETWEEN d.lo AND d.hi) a
  CROSS JOIN LATERAL (SELECT CASE WHEN coverage IS NULL OR d.lo<coverage THEN NULL ELSE count(*) END views FROM erental_events.analytics_daily_views v JOIN listings x ON x.id=v.listing_id
    WHERE (d.listing_id IS NULL OR v.listing_id=d.listing_id) AND v.view_day BETWEEN d.lo AND d.hi) v
  CROSS JOIN LATERAL (SELECT count(*) inquiries FROM public.conversations c JOIN listings x ON x.id=c.listing_id
    WHERE c.owner_id=actor AND (d.listing_id IS NULL OR c.listing_id=d.listing_id) AND (c.created_at AT TIME ZONE 'Asia/Manila')::date BETWEEN d.lo AND d.hi) c
  CROSS JOIN LATERAL (
   SELECT count(*) capacity_days,count(*) FILTER(WHERE EXISTS(SELECT FROM bookings b WHERE b.listing_id=x.id AND b.status IN('accepted','completed') AND day::date BETWEEN b.start_date AND b.end_date)) reserved_days
   FROM listings x CROSS JOIN LATERAL generate_series(greatest(x.first_day,d.lo)::timestamp,d.hi::timestamp,interval '1 day') day
   WHERE NOT x.removed_by_admin AND x.status IN('available','unavailable') AND (d.listing_id IS NULL OR x.id=d.listing_id)
  ) occ
  CROSS JOIN LATERAL (SELECT coalesce(sum(collected),0) collected,coalesce(sum(deposit_funded),0) deposit_funded,coalesce(sum(released),0) released,coalesce(sum(refunded),0) refunded,coalesce(sum(deducted),0) deducted
    FROM facts f WHERE (d.listing_id IS NULL OR f.listing_id=d.listing_id) AND f.day BETWEEN d.lo AND d.hi) f
 )
 SELECT jsonb_build_object('start',p_start,'end',p_end,'as_of',today,'view_coverage_start',coverage,'balanced',i.balanced,
 'legacy_bookings',(SELECT count(*) FROM bookings WHERE NOT secure_payment_required),
 'total',(SELECT to_jsonb(r) FROM reports r WHERE key='total'),
 'months',coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY lo) FROM reports r WHERE key NOT IN('total','listing')),'[]'::jsonb),
 'listings',coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY title,listing_id) FROM reports r WHERE key='listing'),'[]'::jsonb))
 INTO result FROM integrity i;
 -- Do not expose inconsistent money, even if caller bypasses UI.
 IF NOT (result->>'balanced')::boolean THEN
  result:=result||jsonb_build_object('total',(result->'total')-ARRAY['collected','deposit_funded','released','refunded','deducted'],
   'months',(SELECT coalesce(jsonb_agg(v-ARRAY['collected','deposit_funded','released','refunded','deducted']),'[]'::jsonb) FROM jsonb_array_elements(result->'months') v),
   'listings',(SELECT coalesce(jsonb_agg(v-ARRAY['collected','deposit_funded','released','refunded','deducted']),'[]'::jsonb) FROM jsonb_array_elements(result->'listings') v));
 END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.secure_owner_analytics(date,date,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.secure_owner_analytics(date,date,uuid) TO authenticated;
COMMIT;
