-- REVIEW PROPOSAL ONLY. After secure_dispute_recovery.sql.
BEGIN;
-- Audit facts are append-only and exclude secrets, raw photos and free-text
-- evidence. Historical rows are not backfilled. All actions run in same tx.
CREATE TABLE public.secure_transaction_audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 booking_id uuid NOT NULL REFERENCES public.bookings(id) ON DELETE RESTRICT,
 actor_id uuid,
 entity text NOT NULL,
 action text NOT NULL CHECK(action IN('INSERT','UPDATE','DELETE')),
 reference text NOT NULL,
 state text,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX secure_audit_booking_idx ON public.secure_transaction_audit(booking_id,id DESC);
ALTER TABLE public.secure_transaction_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.secure_transaction_audit FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.secure_transaction_audit TO authenticated;
CREATE POLICY secure_audit_read ON public.secure_transaction_audit FOR SELECT TO authenticated USING(public.can_read_secure_handover(booking_id,true));
CREATE FUNCTION erental_events.audit_secure_transaction() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j jsonb; booking uuid; ref text; label text;
BEGIN
 j:=CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
 IF TG_TABLE_NAME='bookings' THEN
  IF NOT coalesce((j->>'secure_payment_required')::boolean,false) OR (TG_OP='UPDATE' AND OLD.status IS NOT DISTINCT FROM NEW.status) THEN RETURN NULL; END IF;
  booking:=(j->>'id')::uuid;
 ELSIF j?'booking_id' THEN booking:=(j->>'booking_id')::uuid;
 ELSIF j?'obligation_id' THEN SELECT booking_id INTO booking FROM public.secure_payment_obligations WHERE id=(j->>'obligation_id')::uuid;
 ELSIF j?'evidence_id' THEN SELECT booking_id INTO booking FROM public.secure_handover_evidence WHERE id=(j->>'evidence_id')::uuid;
 ELSIF j?'case_id' THEN SELECT booking_id INTO booking FROM public.secure_dispute_cases WHERE id=(j->>'case_id')::uuid;
 ELSIF j?'proposal_id' THEN SELECT c.booking_id INTO booking FROM public.secure_dispute_proposals p JOIN public.secure_dispute_cases c ON c.id=p.case_id WHERE p.id=(j->>'proposal_id')::uuid;
 END IF;
 IF booking IS NULL OR NOT EXISTS(SELECT FROM public.bookings b WHERE b.id=booking AND b.secure_payment_required) THEN RETURN NULL; END IF;
 ref:=coalesce(j->>'id',j->>'obligation_id',j->>'evidence_id',j->>'proposal_id',j->>'booking_id');
 label:=coalesce(j->>'status',j->>'review_status',j->>'renter_response',j->>'decision',j->>'outcome',j->>'action',j->>'kind');
 IF TG_TABLE_NAME='rental_agreements' THEN label:=CASE WHEN j->>'owner_accepted_at' IS NOT NULL AND j->>'renter_accepted_at' IS NOT NULL THEN 'mutually accepted' ELSE 'published or awaiting acceptance' END; END IF;
 IF TG_TABLE_NAME='secure_handover_evidence' THEN label:=CASE WHEN j->>'review_status'<>'pending' THEN j->>'review_status' WHEN j->>'owner_confirmed_at' IS NOT NULL THEN 'both acknowledged' WHEN j->>'renter_ack_at' IS NOT NULL THEN 'renter acknowledged' ELSE 'submitted' END; END IF;
 INSERT INTO public.secure_transaction_audit(booking_id,actor_id,entity,action,reference,state)
 VALUES(booking,auth.uid(),TG_TABLE_NAME,TG_OP,ref,label);
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION erental_events.audit_secure_transaction() FROM PUBLIC,anon,authenticated,service_role;
DO $$ DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['bookings','rental_agreements','secure_payment_obligations','secure_checkout_attempts','secure_funding_events','secure_handover_evidence','secure_handover_decisions','secure_release_holds','secure_rental_releases','secure_returns','secure_cancellation_requests','secure_transaction_settlements','secure_terminal_allocations','secure_dispute_cases','secure_dispute_statements','secure_dispute_proposals','secure_dispute_reviews'] LOOP
  EXECUTE format('CREATE TRIGGER secure_transaction_audit_event AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION erental_events.audit_secure_transaction()',t);
 END LOOP;
END $$;

-- Recovery triage: derived facts, not automatic findings of wrongdoing.
CREATE FUNCTION public.secure_recovery_queue(p_page integer DEFAULT 0) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT public.is_admin() OR p_page IS NULL OR p_page NOT BETWEEN 0 AND 10000 THEN RAISE EXCEPTION 'Queue unavailable.' USING ERRCODE='42501'; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.booking_id),'[]'::jsonb) INTO result FROM (
 SELECT b.id AS booking_id,l.title,b.start_date,b.end_date,
 EXISTS(SELECT FROM public.secure_release_holds h WHERE h.booking_id=b.id) AS held,
 EXISTS(SELECT FROM public.secure_cancellation_requests c WHERE c.booking_id=b.id) AS cancellation_requested,
 (b.start_date<(now() AT TIME ZONE 'Asia/Manila')::date AND NOT EXISTS(SELECT FROM public.secure_handover_evidence h WHERE h.booking_id=b.id AND h.review_status='approved')) AS handover_unverified,
 (b.end_date<(now() AT TIME ZONE 'Asia/Manila')::date AND EXISTS(SELECT FROM public.secure_handover_evidence h WHERE h.booking_id=b.id AND h.review_status='approved') AND NOT EXISTS(SELECT FROM public.secure_returns r WHERE r.booking_id=b.id AND r.renter_response IS NOT NULL)) AS return_unverified,
 (SELECT count(*) FROM public.secure_payment_obligations o WHERE o.booking_id=b.id AND o.due_date<(now() AT TIME ZONE 'Asia/Manila')::date AND NOT EXISTS(SELECT FROM public.secure_funding_events f WHERE f.obligation_id=o.id)) AS overdue,
 coalesce((SELECT jsonb_agg(jsonb_build_object('id',t.id,'status',t.status,'amount_centavos',t.amount_centavos,'created_at',t.created_at) ORDER BY t.created_at) FROM public.secure_checkout_attempts t JOIN public.secure_payment_obligations o ON o.id=t.obligation_id WHERE o.booking_id=b.id AND t.status='pending' AND t.created_at<now()-interval '24 hours'),'[]'::jsonb) AS stale_attempts,
 (SELECT count(*) FROM public.secure_payment_obligations o WHERE o.booking_id=b.id AND NOT EXISTS(SELECT FROM public.secure_funding_events f WHERE f.obligation_id=o.id) AND EXISTS(SELECT FROM public.secure_checkout_attempts t WHERE t.obligation_id=o.id AND t.status='failed')) AS failed,
 erental_events.secure_recovery_balanced(b.id) AS balanced
 FROM public.bookings b LEFT JOIN public.listings l ON l.id=b.listing_id
 WHERE b.secure_payment_required AND b.status='accepted' AND auth.uid() NOT IN(b.owner_id,b.renter_id)
 AND NOT EXISTS(SELECT FROM public.secure_dispute_cases c WHERE c.booking_id=b.id AND c.status<>'resolved')
 AND (b.start_date<(now() AT TIME ZONE 'Asia/Manila')::date OR EXISTS(SELECT FROM public.secure_release_holds h WHERE h.booking_id=b.id)
 OR EXISTS(SELECT FROM public.secure_checkout_attempts t JOIN public.secure_payment_obligations o ON o.id=t.obligation_id WHERE o.booking_id=b.id AND (t.status='failed' OR (t.status='pending' AND t.created_at<now()-interval '24 hours'))))
 ORDER BY b.id) q
 WHERE q.held OR q.cancellation_requested OR q.handover_unverified OR q.return_unverified OR q.overdue>0 OR q.failed>0 OR jsonb_array_length(q.stale_attempts)>0 OR NOT q.balanced;
 -- Bound the returned array, not the candidate set before filtering.
 SELECT coalesce(jsonb_agg(v ORDER BY v->>'booking_id'),'[]'::jsonb) INTO result FROM (SELECT value v FROM jsonb_array_elements(result) ORDER BY value->>'booking_id' LIMIT 25 OFFSET p_page*25) page;
 RETURN result;
END $$;
-- Admin can open a case to investigate, but cannot assert that payment or
-- transfer happened. The proposal and second review remain separate.
CREATE FUNCTION public.open_secure_admin_case(p_booking uuid,p_case uuid,p_category text,p_note text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; c public.secure_dispute_cases; actor uuid:=auth.uid(); note text:=btrim(p_note);
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking FOR UPDATE;
 IF NOT FOUND OR actor IS NULL OR NOT public.is_admin() OR actor IN(b.owner_id,b.renter_id) OR NOT b.secure_payment_required OR b.status<>'accepted' OR p_case IS NULL
 OR p_category IS NULL OR p_category NOT IN('owner_no_show','renter_no_show','missing_item','damage','nonreturn','overdue_installment','failed_checkout','handover','refund','other')
 OR note IS NULL OR char_length(note) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Case unavailable.' USING ERRCODE='42501'; END IF;
 SELECT * INTO c FROM public.secure_dispute_cases WHERE booking_id=b.id AND status<>'resolved';
 IF FOUND THEN RETURN c.id; END IF;
 INSERT INTO public.secure_dispute_cases(id,booking_id,opened_by,category) VALUES(p_case,b.id,actor,p_category);
 INSERT INTO public.secure_dispute_statements(id,case_id,author_id,kind,note) VALUES(gen_random_uuid(),p_case,actor,'statement',note);
 INSERT INTO public.secure_release_holds(booking_id,requested_by,reason) VALUES(b.id,actor,left(note,1000)) ON CONFLICT(booking_id) DO NOTHING;
 PERFORM erental_events.emit(b.owner_id,'owner','secure_dispute_opened',b.id,p_case);
 PERFORM erental_events.emit(b.renter_id,'renter','secure_dispute_opened',b.id,p_case);
 RETURN p_case;
END $$;
REVOKE ALL ON FUNCTION public.secure_recovery_queue(integer),public.open_secure_admin_case(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.secure_recovery_queue(integer),public.open_secure_admin_case(uuid,uuid,text,text) TO authenticated;
COMMIT;
