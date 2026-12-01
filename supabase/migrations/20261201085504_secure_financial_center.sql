-- REVIEW PROPOSAL ONLY. After platform_admin_workspace.sql.
BEGIN;
ALTER TABLE public.notifications DROP CONSTRAINT notifications_event_type_check,
 ADD CONSTRAINT notifications_event_type_check CHECK(event_type IN(
 'booking_requested','booking_accepted','booking_rejected','booking_cancelled','rental_completed',
 'inquiry_received','message_received','simulated_payment_recorded','simulated_refund_recorded',
 'verification_approved','verification_rejected','viewing_requested','viewing_confirmed',
 'viewing_declined','viewing_reschedule_proposed','viewing_reschedule_accepted',
 'viewing_reschedule_declined','viewing_cancelled','viewing_completed','review_published',
 'review_response_published','review_dispute_resolved','review_visibility_updated','conversation_report_resolved',
 'rental_agreement_published','rental_agreement_accepted','rental_agreement_mutual','rental_check_in','rental_check_out','secure_handover_submitted','secure_handover_ready','secure_handover_approved','secure_handover_rejected','secure_rental_released','secure_release_frozen','secure_return_submitted','secure_return_responded','secure_cancellation_requested','secure_transaction_settled','secure_dispute_opened','secure_dispute_proposed','secure_dispute_appealed','secure_dispute_resolved','secure_payment_due_soon','secure_payment_overdue','secure_funding_confirmed','secure_checkout_failed','secure_settlement_appeal_opened','secure_settlement_appeal_reviewed'));
-- Role-scoped, signed-contract schedule and immutable financial event history.
-- Same ledger as dashboard and receipt downloads; no duplicate payment tables.
CREATE FUNCTION public.secure_finance_records(p_role text,p_from date,p_to date,p_view text DEFAULT 'schedule',p_page integer DEFAULT 0,p_export boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); today date:=(now() AT TIME ZONE 'Asia/Manila')::date; result jsonb; limit_rows integer;
BEGIN
 IF actor IS NULL OR p_role IS NULL OR p_role NOT IN('owner','renter') OR p_view IS NULL OR p_view NOT IN('schedule','events')
 OR p_from IS NULL OR p_to IS NULL OR p_to<p_from OR p_to-p_from>365 OR p_page IS NULL OR p_page NOT BETWEEN 0 AND 10000 OR p_export IS NULL
 OR (p_export AND p_page<>0) THEN RAISE EXCEPTION 'Financial record scope unavailable.' USING ERRCODE='22023'; END IF;
 limit_rows:=CASE WHEN p_export THEN 1001 ELSE 26 END;
 WITH scoped AS MATERIALIZED (
 SELECT b.id,b.status,b.listing_id,b.secure_payment_required,l.title
 FROM public.bookings b LEFT JOIN public.listings l ON l.id=b.listing_id
 WHERE (p_role='owner' AND b.owner_id=actor) OR (p_role='renter' AND b.renter_id=actor)
 ), checks AS MATERIALIZED (
 SELECT public.secure_transaction_reconciliation(id) AS q FROM scoped WHERE secure_payment_required
 ), integrity AS (
 SELECT coalesce(bool_and((q->>'balanced')::boolean),true) AS balanced FROM checks
 ), obligations AS MATERIALIZED (
 SELECT o.id,o.booking_id,b.title,b.status,o.kind,o.installment_no,o.amount_centavos,o.due_date,
 f.funded_at,l.released_at,s.settled_at,x.refund_centavos,x.deduction_centavos,
 EXISTS(SELECT FROM public.secure_checkout_attempts t WHERE t.obligation_id=o.id AND t.status='pending') AS pending_checkout,
 EXISTS(SELECT FROM public.secure_checkout_attempts t WHERE t.obligation_id=o.id AND t.status='failed') AS failed_checkout,
 EXISTS(SELECT FROM public.secure_release_holds h WHERE h.booking_id=b.id AND b.status='accepted') AS frozen,
 EXISTS(SELECT FROM public.secure_dispute_cases c WHERE c.booking_id=b.id AND c.status<>'resolved') AS disputed
 FROM scoped b JOIN public.secure_payment_obligations o ON o.booking_id=b.id
 JOIN public.rental_agreements a ON a.id=o.agreement_id AND a.booking_id=b.id AND a.secure_contract IS NOT NULL AND a.owner_accepted_at IS NOT NULL AND a.renter_accepted_at IS NOT NULL
 LEFT JOIN public.secure_funding_events f ON f.obligation_id=o.id
 LEFT JOIN public.secure_rental_releases l ON l.obligation_id=o.id
 LEFT JOIN public.secure_terminal_allocations x ON x.obligation_id=o.id
 LEFT JOIN public.secure_transaction_settlements s ON s.booking_id=b.id
 WHERE b.secure_payment_required
 ), rows AS (
 SELECT o.id::text AS reference,o.booking_id,o.title,o.kind,o.installment_no,'obligation'::text AS event_type,o.amount_centavos,o.due_date AS day,NULL::timestamptz AS recorded_at,
 CASE WHEN o.refund_centavos IS NOT NULL THEN 'settled' WHEN o.released_at IS NOT NULL THEN 'released' WHEN o.funded_at IS NOT NULL THEN 'held' WHEN o.status<>'accepted' THEN 'closed_unfunded' WHEN o.pending_checkout THEN 'pending_checkout' WHEN o.due_date<today THEN 'overdue' WHEN o.failed_checkout THEN 'failed_checkout' WHEN o.due_date=today THEN 'due_today' ELSE 'upcoming' END AS state,
 o.frozen OR o.disputed AS restricted
 FROM obligations o WHERE p_view='schedule'
 UNION ALL
 SELECT 'ER-SIM-'||upper(e.event_type)||'-'||upper(o.id::text),o.booking_id,o.title,o.kind,o.installment_no,e.event_type,e.amount,(e.stamp AT TIME ZONE 'Asia/Manila')::date,e.stamp,'recorded',false
 FROM obligations o CROSS JOIN LATERAL (VALUES
 ('funding',o.amount_centavos,o.funded_at),('release',o.amount_centavos,o.released_at),('refund',o.refund_centavos,o.settled_at),('deduction',o.deduction_centavos,o.settled_at)) e(event_type,amount,stamp)
 WHERE p_view='events' AND e.stamp IS NOT NULL AND e.amount>0
 ), selected AS MATERIALIZED (
 SELECT * FROM rows WHERE day BETWEEN p_from AND p_to ORDER BY day DESC,recorded_at DESC NULLS LAST,reference LIMIT limit_rows OFFSET p_page*25
 )
 SELECT jsonb_build_object('role',p_role,'view',p_view,'from',p_from,'through',p_to,'as_of',today,'balanced',i.balanced,'legacy',(SELECT count(*) FROM scoped WHERE NOT secure_payment_required),
 'overflow',i.balanced AND (SELECT count(*) FROM selected)>CASE WHEN p_export THEN 1000 ELSE 25 END,
 'rows',CASE WHEN i.balanced THEN coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY day DESC,recorded_at DESC NULLS LAST,reference) FROM (SELECT * FROM selected ORDER BY day DESC,recorded_at DESC NULLS LAST,reference LIMIT CASE WHEN p_export THEN 1000 ELSE 25 END) s),'[]'::jsonb) ELSE '[]'::jsonb END)
 INTO result FROM integrity i;
 IF p_export AND (NOT (result->>'balanced')::boolean OR (result->>'overflow')::boolean) THEN RAISE EXCEPTION 'Export unavailable; reconcile or narrow the report dates.'; END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.secure_finance_records(text,date,date,text,integer,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.secure_finance_records(text,date,date,text,integer,boolean) TO authenticated;

-- Idempotent reminder worker. Trusted service only; schedule after rehearsal.
-- Existing emit() uses unique recipient/event key. No external email send.
CREATE FUNCTION public.enqueue_secure_payment_reminders() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b record; o record; emitted integer:=0; d date:=(now() AT TIME ZONE 'Asia/Manila')::date; event text;
BEGIN
 FOR b IN SELECT z.id,z.renter_id,z.owner_id FROM public.bookings z
 WHERE z.secure_payment_required AND z.status='accepted'
 AND NOT EXISTS(SELECT FROM public.secure_dispute_cases c WHERE c.booking_id=z.id AND c.status<>'resolved')
 AND NOT EXISTS(SELECT FROM public.secure_release_holds h WHERE h.booking_id=z.id)
 AND NOT EXISTS(SELECT FROM public.secure_cancellation_requests x WHERE x.booking_id=z.id)
 AND EXISTS(SELECT FROM public.secure_payment_obligations x JOIN public.rental_agreements a ON a.id=x.agreement_id WHERE x.booking_id=z.id AND x.due_date<=d+3 AND a.owner_accepted_at IS NOT NULL AND a.renter_accepted_at IS NOT NULL AND NOT EXISTS(SELECT FROM public.secure_funding_events f WHERE f.obligation_id=x.id) AND NOT EXISTS(SELECT FROM public.secure_checkout_attempts t WHERE t.obligation_id=x.id AND t.status='pending') AND NOT EXISTS(SELECT FROM public.notifications n WHERE n.recipient_id=z.renter_id AND n.event_key=(CASE WHEN x.due_date<d THEN 'secure_payment_overdue' ELSE 'secure_payment_due_soon' END)||':'||x.id::text))
 ORDER BY z.id LIMIT 50 FOR UPDATE OF z SKIP LOCKED
 LOOP
  IF NOT erental_events.secure_recovery_balanced(b.id) THEN CONTINUE; END IF;
  FOR o IN SELECT x.id,x.due_date FROM public.secure_payment_obligations x JOIN public.rental_agreements a ON a.id=x.agreement_id WHERE x.booking_id=b.id AND x.due_date<=d+3 AND a.owner_accepted_at IS NOT NULL AND a.renter_accepted_at IS NOT NULL
   AND NOT EXISTS(SELECT FROM public.secure_funding_events f WHERE f.obligation_id=x.id)
   AND NOT EXISTS(SELECT FROM public.secure_checkout_attempts t WHERE t.obligation_id=x.id AND t.status='pending')
  LOOP
   event:=CASE WHEN o.due_date<d THEN 'secure_payment_overdue' ELSE 'secure_payment_due_soon' END;
   IF NOT EXISTS(SELECT FROM public.notifications n WHERE n.recipient_id=b.renter_id AND n.event_key=event||':'||o.id::text) THEN
    PERFORM erental_events.emit(b.renter_id,'renter',event,b.id,o.id);
    PERFORM erental_events.emit(b.owner_id,'owner',event,b.id,o.id);
    emitted:=emitted+1;
   END IF;
  END LOOP;
 END LOOP;
 RETURN emitted;
END $$;
REVOKE ALL ON FUNCTION public.enqueue_secure_payment_reminders() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.enqueue_secure_payment_reminders() TO service_role;
-- Emit only on trusted ledger facts; retries are deduplicated by source ID.
CREATE FUNCTION erental_events.secure_funding_notice() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings;
BEGIN
 SELECT z.* INTO b FROM public.bookings z JOIN public.secure_payment_obligations o ON o.booking_id=z.id WHERE o.id=NEW.obligation_id;
 IF FOUND THEN
  PERFORM erental_events.emit(b.owner_id,'owner','secure_funding_confirmed',b.id,NEW.obligation_id);
  PERFORM erental_events.emit(b.renter_id,'renter','secure_funding_confirmed',b.id,NEW.obligation_id);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER secure_funding_notification AFTER INSERT ON public.secure_funding_events FOR EACH ROW EXECUTE FUNCTION erental_events.secure_funding_notice();
CREATE FUNCTION erental_events.secure_checkout_failure_notice() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings;
BEGIN
 IF NEW.status='failed' AND OLD.status IS DISTINCT FROM NEW.status THEN
  SELECT z.* INTO b FROM public.bookings z JOIN public.secure_payment_obligations o ON o.booking_id=z.id WHERE o.id=NEW.obligation_id;
  IF FOUND THEN PERFORM erental_events.emit(b.renter_id,'renter','secure_checkout_failed',b.id,NEW.id); END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER secure_checkout_failure_notification AFTER UPDATE OF status ON public.secure_checkout_attempts FOR EACH ROW EXECUTE FUNCTION erental_events.secure_checkout_failure_notice();
REVOKE ALL ON FUNCTION erental_events.secure_funding_notice(),erental_events.secure_checkout_failure_notice() FROM PUBLIC,anon,authenticated,service_role;

-- Post-settlement concerns are immutable review records, not ledger edits.
CREATE TABLE public.secure_settlement_appeals (
 id uuid PRIMARY KEY,
 booking_id uuid NOT NULL REFERENCES public.secure_transaction_settlements(booking_id) ON DELETE RESTRICT,
 applicant_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 statement text NOT NULL CHECK(char_length(statement) BETWEEN 1 AND 2000),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN('pending','upheld','external_review_required')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 reviewer_id uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
 reviewed_at timestamptz, reason text,
 UNIQUE(booking_id,applicant_id),
 CHECK((status='pending')=(reviewer_id IS NULL)),CHECK((status='pending')=(reviewed_at IS NULL)),
 CHECK((status='pending')=(reason IS NULL)),CHECK(reason IS NULL OR char_length(reason) BETWEEN 1 AND 2000),
 CHECK(reviewer_id IS NULL OR reviewer_id<>applicant_id)
);
ALTER TABLE public.secure_settlement_appeals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.secure_settlement_appeals FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.secure_settlement_appeals TO authenticated;
CREATE POLICY settlement_appeals_read ON public.secure_settlement_appeals FOR SELECT TO authenticated USING(public.can_read_secure_handover(booking_id,true));
CREATE TRIGGER secure_transaction_audit_event AFTER INSERT OR UPDATE ON public.secure_settlement_appeals FOR EACH ROW EXECUTE FUNCTION erental_events.audit_secure_transaction();
CREATE FUNCTION public.open_secure_settlement_appeal(p_booking uuid,p_id uuid,p_statement text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; a public.secure_settlement_appeals; actor uuid:=auth.uid(); note text:=btrim(p_statement);
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking AND actor IN(owner_id,renter_id) FOR UPDATE;
 IF NOT FOUND OR NOT b.secure_payment_required OR b.status NOT IN('completed','cancelled') OR NOT EXISTS(SELECT FROM public.secure_transaction_settlements WHERE booking_id=b.id)
 OR p_id IS NULL OR note IS NULL OR char_length(note) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Settlement review unavailable.' USING ERRCODE='42501'; END IF;
 SELECT * INTO a FROM public.secure_settlement_appeals WHERE booking_id=b.id AND applicant_id=actor;
 IF FOUND THEN
  IF a.id=p_id AND a.statement=note THEN RETURN a.id; END IF;
  RAISE EXCEPTION 'A review request has already been recorded.';
 END IF;
 INSERT INTO public.secure_settlement_appeals(id,booking_id,applicant_id,statement) VALUES(p_id,b.id,actor,note);
 PERFORM erental_events.emit(CASE WHEN actor=b.owner_id THEN b.renter_id ELSE b.owner_id END,CASE WHEN actor=b.owner_id THEN 'renter' ELSE 'owner' END,'secure_settlement_appeal_opened',b.id,p_id);
 RETURN p_id;
END $$;
CREATE FUNCTION public.review_secure_settlement_appeal(p_id uuid,p_decision text,p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; a public.secure_settlement_appeals; actor uuid:=auth.uid(); note text:=btrim(p_reason);
BEGIN
 SELECT * INTO a FROM public.secure_settlement_appeals WHERE id=p_id;
 SELECT * INTO b FROM public.bookings WHERE id=a.booking_id FOR UPDATE;
 IF NOT FOUND OR actor IS NULL OR NOT public.is_admin() OR actor IN(b.owner_id,b.renter_id)
 OR EXISTS(SELECT FROM public.secure_transaction_settlements s WHERE s.booking_id=b.id AND s.reviewer_id=actor)
 OR EXISTS(SELECT FROM public.secure_dispute_proposals p JOIN public.secure_dispute_cases c ON c.id=p.case_id WHERE c.booking_id=b.id AND p.reviewer_id=actor)
 OR EXISTS(SELECT FROM public.secure_dispute_reviews r JOIN public.secure_dispute_proposals p ON p.id=r.proposal_id JOIN public.secure_dispute_cases c ON c.id=p.case_id WHERE c.booking_id=b.id AND r.reviewer_id=actor)
 OR p_decision IS NULL OR p_decision NOT IN('upheld','external_review_required') OR note IS NULL OR char_length(note) NOT BETWEEN 1 AND 2000
 THEN RAISE EXCEPTION 'Independent reviewer required.' USING ERRCODE='42501'; END IF;
 SELECT * INTO a FROM public.secure_settlement_appeals WHERE id=p_id FOR UPDATE;
 IF a.status<>'pending' THEN
  IF a.reviewer_id=actor AND a.status=p_decision AND a.reason=note THEN RETURN; END IF;
  RAISE EXCEPTION 'Review already recorded.';
 END IF;
 UPDATE public.secure_settlement_appeals SET status=p_decision,reviewer_id=actor,reviewed_at=clock_timestamp(),reason=note WHERE id=a.id;
 PERFORM erental_events.emit(b.owner_id,'owner','secure_settlement_appeal_reviewed',b.id,a.id);
 PERFORM erental_events.emit(b.renter_id,'renter','secure_settlement_appeal_reviewed',b.id,a.id);
END $$;
CREATE FUNCTION public.secure_settlement_appeal_queue(p_page integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); result jsonb;
BEGIN
 IF actor IS NULL OR NOT public.is_admin() OR p_page IS NULL OR p_page NOT BETWEEN 0 AND 10000 THEN RAISE EXCEPTION 'Review unavailable.' USING ERRCODE='42501'; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(z) ORDER BY z.created_at,z.id),'[]') INTO result FROM (
 SELECT a.*,l.title,s.outcome,s.negotiated
 FROM public.secure_settlement_appeals a JOIN public.bookings b ON b.id=a.booking_id JOIN public.secure_transaction_settlements s ON s.booking_id=b.id LEFT JOIN public.listings l ON l.id=b.listing_id
 WHERE a.status='pending' AND actor NOT IN(b.owner_id,b.renter_id,s.reviewer_id)
 AND NOT EXISTS(SELECT FROM public.secure_dispute_proposals p JOIN public.secure_dispute_cases c ON c.id=p.case_id WHERE c.booking_id=b.id AND p.reviewer_id=actor)
 AND NOT EXISTS(SELECT FROM public.secure_dispute_reviews r JOIN public.secure_dispute_proposals p ON p.id=r.proposal_id JOIN public.secure_dispute_cases c ON c.id=p.case_id WHERE c.booking_id=b.id AND r.reviewer_id=actor)
 ORDER BY a.created_at,a.id LIMIT 26 OFFSET p_page*25
 ) z;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.open_secure_settlement_appeal(uuid,uuid,text),public.review_secure_settlement_appeal(uuid,text,text),public.secure_settlement_appeal_queue(integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.open_secure_settlement_appeal(uuid,uuid,text),public.review_secure_settlement_appeal(uuid,text,text),public.secure_settlement_appeal_queue(integer) TO authenticated;

COMMIT;
