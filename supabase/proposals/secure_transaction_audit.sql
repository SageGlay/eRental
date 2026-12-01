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
 FOREACH t IN ARRAY ARRAY['bookings','rental_agreements','secure_payment_obligations','secure_checkout_attempts','secure_funding_events','secure_handover_evidence','secure_handover_decisions','secure_release_holds','secure_rental_releases','secure_returns','secure_cancellation_requests','secure_transaction_settlements','secure_terminal_allocations','secure_dispute_cases','secure_dispute_statements','secure_dispute_proposals','secure_dispute_reviews','secure_termination_consents'] LOOP
  EXECUTE format('CREATE TRIGGER secure_transaction_audit_event AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION erental_events.audit_secure_transaction()',t);
 END LOOP;
END $$;

-- Recovery triage: derived facts, not automatic findings of wrongdoing.
CREATE FUNCTION public.secure_recovery_queue(p_page integer DEFAULT 0) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT public.is_admin() OR p_page IS NULL OR p_page NOT BETWEEN 0 AND 10000 THEN RAISE EXCEPTION 'Queue unavailable.' USING ERRCODE='42501'; END IF;
 WITH candidates AS (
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
 ORDER BY b.id), page AS (SELECT * FROM candidates q
 WHERE q.held OR q.cancellation_requested OR q.handover_unverified OR q.return_unverified OR q.overdue>0 OR q.failed>0 OR jsonb_array_length(q.stale_attempts)>0 OR NOT q.balanced ORDER BY q.booking_id LIMIT 25 OFFSET p_page*25)
 SELECT coalesce(jsonb_agg(to_jsonb(page) ORDER BY booking_id),'[]'::jsonb) INTO result FROM page;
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
-- Participant/admin read-only reconciliation, including closed bookings.
CREATE FUNCTION public.secure_transaction_reconciliation(p_booking uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; s public.secure_transaction_settlements; actor uuid:=auth.uid(); funded numeric; released numeric; refunded numeric; deducted numeric; issues text[]:=ARRAY[]::text[];
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking;
 IF NOT FOUND OR actor IS NULL OR NOT b.secure_payment_required OR (actor NOT IN(b.owner_id,b.renter_id) AND NOT public.is_admin())
 THEN RAISE EXCEPTION 'Reconciliation unavailable.' USING ERRCODE='42501'; END IF;
 SELECT * INTO s FROM public.secure_transaction_settlements WHERE booking_id=b.id;
 SELECT coalesce(sum(f.amount_centavos),0),coalesce(sum(l.amount_centavos),0),coalesce(sum(x.refund_centavos),0),coalesce(sum(x.deduction_centavos),0)
 INTO funded,released,refunded,deducted
 FROM public.secure_payment_obligations o
 LEFT JOIN public.secure_funding_events f ON f.obligation_id=o.id
 LEFT JOIN public.secure_rental_releases l ON l.obligation_id=o.id
 LEFT JOIN public.secure_terminal_allocations x ON x.obligation_id=o.id
 WHERE o.booking_id=b.id;
 IF EXISTS(SELECT FROM public.simulated_payments WHERE booking_id=b.id) THEN issues:=array_append(issues,'legacy_payment_present'); END IF;
 IF EXISTS(SELECT FROM public.secure_payment_obligations o WHERE o.booking_id=b.id AND NOT EXISTS(SELECT FROM public.rental_agreements a WHERE a.id=o.agreement_id AND a.booking_id=b.id AND a.secure_contract IS NOT NULL))
 OR EXISTS(SELECT FROM public.rental_agreements a WHERE a.booking_id=b.id AND (a.secure_contract IS NULL OR a.secure_contract->>'booking_id' IS DISTINCT FROM b.id::text OR a.secure_contract->>'owner_id' IS DISTINCT FROM b.owner_id::text OR a.secure_contract->>'renter_id' IS DISTINCT FROM b.renter_id::text OR (a.secure_contract->>'rental_centavos')::bigint IS DISTINCT FROM (SELECT coalesce(sum(o.amount_centavos),0) FROM public.secure_payment_obligations o WHERE o.agreement_id=a.id AND o.booking_id=b.id AND o.kind='rental') OR (a.secure_contract->>'deposit_centavos')::bigint IS DISTINCT FROM (SELECT coalesce(sum(o.amount_centavos),0) FROM public.secure_payment_obligations o WHERE o.agreement_id=a.id AND o.booking_id=b.id AND o.kind='deposit') OR (a.secure_contract->>'installment_count')::integer IS DISTINCT FROM (SELECT count(*) FROM public.secure_payment_obligations o WHERE o.agreement_id=a.id AND o.booking_id=b.id AND o.kind='rental')))
 THEN issues:=array_append(issues,'contract_obligation_mismatch'); END IF;
 IF EXISTS(SELECT FROM public.secure_payment_obligations o JOIN public.secure_funding_events f ON f.obligation_id=o.id WHERE o.booking_id=b.id AND (f.amount_centavos<>o.amount_centavos OR NOT EXISTS(SELECT FROM public.secure_checkout_attempts t WHERE t.id=f.sandbox_reference AND t.obligation_id=o.id AND t.status='succeeded' AND t.amount_centavos=o.amount_centavos AND t.currency='PHP')))
 OR EXISTS(SELECT FROM public.secure_checkout_attempts t JOIN public.secure_payment_obligations o ON o.id=t.obligation_id WHERE o.booking_id=b.id AND (t.amount_centavos<>o.amount_centavos OR (t.status='succeeded' AND NOT EXISTS(SELECT FROM public.secure_funding_events f WHERE f.obligation_id=o.id AND f.sandbox_reference=t.id)) OR (t.status IN('succeeded','failed') AND NOT EXISTS(SELECT FROM erental_events.sandbox_checkout_callbacks e WHERE e.attempt_id=t.id AND e.outcome=t.status AND e.amount_centavos=t.amount_centavos))))
 THEN issues:=array_append(issues,'checkout_funding_mismatch'); END IF;
 IF EXISTS(SELECT FROM public.secure_payment_obligations o JOIN public.secure_rental_releases l ON l.obligation_id=o.id WHERE o.booking_id=b.id AND (o.kind<>'rental' OR l.amount_centavos<>o.amount_centavos OR NOT EXISTS(SELECT FROM public.secure_handover_evidence h JOIN public.secure_handover_decisions d ON d.evidence_id=h.id WHERE h.id=l.evidence_id AND h.booking_id=b.id AND h.agreement_id=o.agreement_id AND h.review_status='approved' AND d.decision='approved')))
 THEN issues:=array_append(issues,'invalid_release'); END IF;
 IF EXISTS(SELECT FROM public.secure_terminal_allocations x JOIN public.secure_payment_obligations o ON o.id=x.obligation_id WHERE (x.booking_id=b.id OR o.booking_id=b.id) AND (x.booking_id<>o.booking_id OR x.refund_centavos+x.deduction_centavos<>o.amount_centavos OR EXISTS(SELECT FROM public.secure_rental_releases l WHERE l.obligation_id=o.id) OR (x.deduction_centavos>0 AND o.kind<>'deposit') OR (s.outcome='cancelled' AND x.deduction_centavos>0) OR (s.outcome='completed' AND o.kind<>'deposit')))
 THEN issues:=array_append(issues,'invalid_terminal_allocation'); END IF;
 IF (s.booking_id IS NOT NULL AND s.outcome IS DISTINCT FROM b.status) OR (b.status='completed' AND s.booking_id IS NULL)
 OR (b.status='cancelled' AND funded>0 AND s.booking_id IS NULL)
 OR (s.booking_id IS NOT NULL AND (funded<>released+refunded+deducted OR EXISTS(SELECT FROM public.secure_checkout_attempts t JOIN public.secure_payment_obligations o ON o.id=t.obligation_id WHERE o.booking_id=b.id AND t.status='pending')))
 OR (s.outcome='cancelled' AND released>0 AND NOT s.negotiated)
 OR (s.outcome='completed' AND EXISTS(SELECT FROM public.secure_payment_obligations o WHERE o.booking_id=b.id AND (NOT EXISTS(SELECT FROM public.secure_funding_events f WHERE f.obligation_id=o.id) OR (o.kind='rental' AND NOT EXISTS(SELECT FROM public.secure_rental_releases l WHERE l.obligation_id=o.id)))))
 OR (s.negotiated AND NOT EXISTS(SELECT FROM public.secure_dispute_cases c JOIN public.secure_dispute_proposals p ON p.case_id=c.id JOIN public.secure_dispute_reviews r ON r.proposal_id=p.id WHERE c.booking_id=b.id AND c.status='resolved' AND p.action='terminate_mutual' AND r.decision='approved' AND p.reviewer_id<>r.reviewer_id AND r.reviewer_id=s.reviewer_id AND (SELECT count(*) FROM public.secure_termination_consents x WHERE x.proposal_id=p.id AND x.participant_id IN(b.owner_id,b.renter_id))=2))
 OR funded<released+refunded+deducted
 THEN issues:=array_append(issues,'terminal_balance_or_status_mismatch'); END IF;
 RETURN jsonb_build_object('booking_status',b.status,'balanced',cardinality(issues)=0,'issues',to_jsonb(issues),'funded_centavos',funded,'released_centavos',released,'refunded_centavos',refunded,'deducted_centavos',deducted,'held_centavos',funded-released-refunded-deducted);
END $$;
REVOKE ALL ON FUNCTION public.secure_transaction_reconciliation(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.secure_transaction_reconciliation(uuid) TO authenticated;

COMMIT;
