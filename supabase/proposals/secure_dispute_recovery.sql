-- REVIEW PROPOSAL ONLY. After secure_return_settlement.sql. No real funds.
BEGIN;
CREATE TABLE public.secure_dispute_cases (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 booking_id uuid NOT NULL REFERENCES public.bookings(id) ON DELETE RESTRICT,
 opened_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 category text NOT NULL CHECK(category IN('owner_no_show','renter_no_show','missing_item','damage','nonreturn','overdue_installment','failed_checkout','handover','refund','other')),
 status text NOT NULL DEFAULT 'open' CHECK(status IN('open','proposed','appealed','resolved')),
 opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 resolved_at timestamptz,
 CHECK((status='resolved')=(resolved_at IS NOT NULL))
);
CREATE UNIQUE INDEX secure_one_open_case ON public.secure_dispute_cases(booking_id) WHERE status<>'resolved';
CREATE TABLE public.secure_dispute_statements (
 id uuid PRIMARY KEY,
 case_id uuid NOT NULL REFERENCES public.secure_dispute_cases(id) ON DELETE RESTRICT,
 author_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 kind text NOT NULL CHECK(kind IN('statement','appeal')),
 note text NOT NULL CHECK(char_length(note) BETWEEN 1 AND 2000),
 photo_path text UNIQUE,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE public.secure_dispute_proposals (
 id uuid PRIMARY KEY,
 case_id uuid NOT NULL REFERENCES public.secure_dispute_cases(id) ON DELETE RESTRICT,
 reviewer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 action text NOT NULL CHECK(action IN('resume','refund_no_transfer','terminate_mutual')),
 reason text NOT NULL CHECK(char_length(reason) BETWEEN 1 AND 2000),
 proposed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 review_after timestamptz NOT NULL
);
CREATE TABLE public.secure_dispute_reviews (
 proposal_id uuid PRIMARY KEY REFERENCES public.secure_dispute_proposals(id) ON DELETE RESTRICT,
 reviewer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 decision text NOT NULL CHECK(decision IN('approved','reopened')),
 reason text NOT NULL CHECK(char_length(reason) BETWEEN 1 AND 2000),
 prior_hold jsonb, prior_cancellation jsonb,
 reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.secure_dispute_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.secure_dispute_statements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.secure_dispute_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.secure_dispute_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.secure_dispute_cases,public.secure_dispute_statements,public.secure_dispute_proposals,public.secure_dispute_reviews FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.secure_dispute_cases,public.secure_dispute_statements,public.secure_dispute_proposals,public.secure_dispute_reviews TO authenticated;
CREATE POLICY dispute_case_read ON public.secure_dispute_cases FOR SELECT TO authenticated USING(public.can_read_secure_handover(booking_id,true));
CREATE POLICY dispute_statement_read ON public.secure_dispute_statements FOR SELECT TO authenticated USING(EXISTS(SELECT FROM public.secure_dispute_cases c WHERE c.id=case_id));
CREATE POLICY dispute_proposal_read ON public.secure_dispute_proposals FOR SELECT TO authenticated USING(EXISTS(SELECT FROM public.secure_dispute_cases c WHERE c.id=case_id));
CREATE POLICY dispute_review_read ON public.secure_dispute_reviews FOR SELECT TO authenticated USING(EXISTS(SELECT FROM public.secure_dispute_proposals p WHERE p.id=proposal_id));

-- Separate private bucket; evidence paths are case/statement.jpg.
CREATE FUNCTION public.can_upload_dispute_photo(p_name text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM public.secure_dispute_cases c JOIN public.bookings b ON b.id=c.booking_id
 WHERE c.id::text=split_part(p_name,'/',1) AND c.status<>'resolved' AND b.status='accepted'
 AND auth.uid() IN(b.owner_id,b.renter_id) AND p_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}[.]jpg$'
 AND (SELECT count(*) FROM public.secure_dispute_statements s WHERE s.case_id=c.id AND s.author_id=auth.uid())<20)
$$;
REVOKE ALL ON FUNCTION public.can_upload_dispute_photo(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.can_upload_dispute_photo(text) TO authenticated;
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 VALUES('secure-dispute-photos','secure-dispute-photos',false,5242880,ARRAY['image/jpeg']);
CREATE POLICY dispute_photo_insert ON storage.objects FOR INSERT TO authenticated WITH CHECK(bucket_id='secure-dispute-photos' AND public.can_upload_dispute_photo(name));
CREATE POLICY dispute_photo_insert_boundary ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK(bucket_id<>'secure-dispute-photos' OR public.can_upload_dispute_photo(name));
CREATE POLICY dispute_photo_select ON storage.objects FOR SELECT TO authenticated USING(bucket_id='secure-dispute-photos' AND EXISTS(SELECT FROM public.secure_dispute_statements s WHERE s.photo_path=name));
CREATE POLICY dispute_photo_select_boundary ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated USING(bucket_id<>'secure-dispute-photos' OR EXISTS(SELECT FROM public.secure_dispute_statements s WHERE s.photo_path=name));
CREATE POLICY dispute_photo_anon_insert ON storage.objects AS RESTRICTIVE FOR INSERT TO anon WITH CHECK(bucket_id<>'secure-dispute-photos');
CREATE POLICY dispute_photo_anon_select ON storage.objects AS RESTRICTIVE FOR SELECT TO anon USING(bucket_id<>'secure-dispute-photos');
CREATE POLICY dispute_photo_no_update ON storage.objects AS RESTRICTIVE FOR UPDATE TO PUBLIC USING(bucket_id<>'secure-dispute-photos') WITH CHECK(bucket_id<>'secure-dispute-photos');
CREATE POLICY dispute_photo_no_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO PUBLIC USING(bucket_id<>'secure-dispute-photos');
ALTER TABLE public.notifications DROP CONSTRAINT notifications_event_type_check,
 ADD CONSTRAINT notifications_event_type_check CHECK(event_type IN(
 'booking_requested','booking_accepted','booking_rejected','booking_cancelled','rental_completed',
 'inquiry_received','message_received','simulated_payment_recorded','simulated_refund_recorded',
 'verification_approved','verification_rejected','viewing_requested','viewing_confirmed',
 'viewing_declined','viewing_reschedule_proposed','viewing_reschedule_accepted',
 'viewing_reschedule_declined','viewing_cancelled','viewing_completed','review_published',
 'review_response_published','review_dispute_resolved','review_visibility_updated','conversation_report_resolved',
 'rental_agreement_published','rental_agreement_accepted','rental_agreement_mutual','rental_check_in','rental_check_out','secure_handover_submitted','secure_handover_ready','secure_handover_approved','secure_handover_rejected','secure_rental_released','secure_release_frozen','secure_return_submitted','secure_return_responded','secure_cancellation_requested','secure_transaction_settled','secure_dispute_opened','secure_dispute_proposed','secure_dispute_appealed','secure_dispute_resolved'));
CREATE FUNCTION public.open_secure_dispute(p_booking uuid,p_case uuid,p_category text,p_note text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; c public.secure_dispute_cases; actor uuid:=auth.uid(); note text:=btrim(p_note);
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking AND actor IN(owner_id,renter_id) FOR UPDATE;
 IF NOT FOUND OR NOT b.secure_payment_required OR b.status<>'accepted' OR p_case IS NULL
 OR p_category IS NULL OR p_category NOT IN('owner_no_show','renter_no_show','missing_item','damage','nonreturn','overdue_installment','failed_checkout','handover','refund','other')
 OR note IS NULL OR char_length(note) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Dispute unavailable.' USING ERRCODE='42501'; END IF;
 SELECT * INTO c FROM public.secure_dispute_cases WHERE booking_id=b.id AND status<>'resolved';
 IF FOUND THEN RETURN c.id; END IF;
 INSERT INTO public.secure_dispute_cases(id,booking_id,opened_by,category) VALUES(p_case,b.id,actor,p_category);
 INSERT INTO public.secure_dispute_statements(id,case_id,author_id,kind,note) VALUES(gen_random_uuid(),p_case,actor,'statement',note);
 INSERT INTO public.secure_release_holds(booking_id,requested_by,reason) VALUES(b.id,actor,left(note,1000)) ON CONFLICT(booking_id) DO NOTHING;
 PERFORM erental_events.emit(CASE WHEN actor=b.owner_id THEN b.renter_id ELSE b.owner_id END,CASE WHEN actor=b.owner_id THEN 'renter' ELSE 'owner' END,'secure_dispute_opened',b.id,p_case);
 RETURN p_case;
END $$;
CREATE FUNCTION public.add_secure_dispute_statement(p_case uuid,p_statement uuid,p_kind text,p_note text,p_photo boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; c public.secure_dispute_cases; s public.secure_dispute_statements; actor uuid:=auth.uid(); note text:=btrim(p_note); path text;
BEGIN
 SELECT * INTO c FROM public.secure_dispute_cases WHERE id=p_case;
 SELECT * INTO b FROM public.bookings WHERE id=c.booking_id AND actor IN(owner_id,renter_id) FOR UPDATE;
 IF NOT FOUND OR b.status<>'accepted' OR p_statement IS NULL OR p_kind IS NULL OR p_kind NOT IN('statement','appeal') OR p_photo IS NULL OR note IS NULL OR char_length(note) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Statement unavailable.' USING ERRCODE='42501'; END IF;
 SELECT * INTO c FROM public.secure_dispute_cases WHERE id=p_case FOR UPDATE;
 path:=CASE WHEN p_photo THEN c.id::text||'/'||p_statement::text||'.jpg' ELSE NULL END;
 SELECT * INTO s FROM public.secure_dispute_statements WHERE id=p_statement;
 IF FOUND THEN
  IF s.case_id=c.id AND s.author_id=actor AND s.kind=p_kind AND s.note=note AND s.photo_path IS NOT DISTINCT FROM path THEN RETURN; END IF;
  RAISE EXCEPTION 'Statement reference conflict.';
 END IF;
 IF c.status='resolved' OR (p_kind='appeal' AND c.status NOT IN('proposed','appealed'))
 OR (SELECT count(*) FROM public.secure_dispute_statements WHERE case_id=c.id AND author_id=actor)>=20 THEN RAISE EXCEPTION 'Statement unavailable.'; END IF;
 IF p_photo AND NOT EXISTS(SELECT FROM storage.objects o WHERE o.bucket_id='secure-dispute-photos' AND o.name=path AND o.owner_id=actor::text AND o.metadata->>'mimetype'='image/jpeg'
 AND CASE WHEN o.metadata->>'size' ~ '^[0-9]{1,8}$' THEN (o.metadata->>'size')::bigint BETWEEN 4 AND 5242880 ELSE false END) THEN RAISE EXCEPTION 'Photo not confirmed.'; END IF;
 INSERT INTO public.secure_dispute_statements(id,case_id,author_id,kind,note,photo_path) VALUES(p_statement,c.id,actor,p_kind,note,path);
 -- Any new evidence after a proposal requires a fresh review.
 IF c.status='proposed' THEN
  UPDATE public.secure_dispute_cases SET status='appealed' WHERE id=c.id;
  PERFORM erental_events.emit(CASE WHEN actor=b.owner_id THEN b.renter_id ELSE b.owner_id END,CASE WHEN actor=b.owner_id THEN 'renter' ELSE 'owner' END,'secure_dispute_appealed',b.id,p_statement);
 END IF;
END $$;
-- Validate source events before any recovery operation; no client amounts.
CREATE FUNCTION erental_events.secure_recovery_balanced(p_booking uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT NOT EXISTS(SELECT FROM public.simulated_payments WHERE booking_id=p_booking)
 AND NOT EXISTS(SELECT FROM public.secure_payment_obligations o WHERE o.booking_id=p_booking AND NOT EXISTS(SELECT FROM public.rental_agreements a WHERE a.id=o.agreement_id AND a.booking_id=p_booking AND a.secure_contract IS NOT NULL))
 AND NOT EXISTS(SELECT FROM public.rental_agreements a JOIN public.bookings b ON b.id=a.booking_id WHERE a.booking_id=p_booking AND (a.secure_contract IS NULL OR a.secure_contract->>'booking_id' IS DISTINCT FROM b.id::text OR a.secure_contract->>'owner_id' IS DISTINCT FROM b.owner_id::text OR a.secure_contract->>'renter_id' IS DISTINCT FROM b.renter_id::text OR (a.secure_contract->>'rental_centavos')::bigint IS DISTINCT FROM (SELECT coalesce(sum(o.amount_centavos),0) FROM public.secure_payment_obligations o WHERE o.agreement_id=a.id AND o.booking_id=b.id AND o.kind='rental') OR (a.secure_contract->>'deposit_centavos')::bigint IS DISTINCT FROM (SELECT coalesce(sum(o.amount_centavos),0) FROM public.secure_payment_obligations o WHERE o.agreement_id=a.id AND o.booking_id=b.id AND o.kind='deposit') OR (a.secure_contract->>'installment_count')::integer IS DISTINCT FROM (SELECT count(*) FROM public.secure_payment_obligations o WHERE o.agreement_id=a.id AND o.booking_id=b.id AND o.kind='rental')))
 AND NOT EXISTS(SELECT FROM public.secure_payment_obligations o JOIN public.secure_funding_events f ON f.obligation_id=o.id WHERE o.booking_id=p_booking
 AND (f.amount_centavos<>o.amount_centavos OR NOT EXISTS(SELECT FROM public.secure_checkout_attempts t WHERE t.id=f.sandbox_reference AND t.obligation_id=o.id AND t.status='succeeded' AND t.amount_centavos=o.amount_centavos AND t.currency='PHP')))
 AND NOT EXISTS(SELECT FROM public.secure_checkout_attempts t JOIN public.secure_payment_obligations o ON o.id=t.obligation_id WHERE o.booking_id=p_booking
 AND (t.amount_centavos<>o.amount_centavos OR (t.status='succeeded' AND NOT EXISTS(SELECT FROM public.secure_funding_events f WHERE f.obligation_id=o.id AND f.sandbox_reference=t.id))))
 AND NOT EXISTS(SELECT FROM public.secure_rental_releases r JOIN public.secure_payment_obligations o ON o.id=r.obligation_id WHERE o.booking_id=p_booking AND (o.kind<>'rental' OR r.amount_centavos<>o.amount_centavos OR NOT EXISTS(SELECT FROM public.secure_handover_evidence h JOIN public.secure_handover_decisions d ON d.evidence_id=h.id WHERE h.id=r.evidence_id AND h.booking_id=o.booking_id AND h.agreement_id=o.agreement_id AND h.review_status='approved' AND d.decision='approved')))
 AND NOT EXISTS(SELECT FROM public.secure_payment_obligations o JOIN public.secure_funding_events f ON f.obligation_id=o.id JOIN public.rental_agreements a ON a.id=o.agreement_id WHERE o.booking_id=p_booking AND (a.owner_accepted_at IS NULL OR a.renter_accepted_at IS NULL))
 AND NOT EXISTS(SELECT FROM public.secure_checkout_attempts t JOIN public.secure_payment_obligations o ON o.id=t.obligation_id WHERE o.booking_id=p_booking AND t.status IN('succeeded','failed') AND NOT EXISTS(SELECT FROM erental_events.sandbox_checkout_callbacks e WHERE e.attempt_id=t.id AND e.outcome=t.status AND e.amount_centavos=t.amount_centavos))
 AND NOT EXISTS(SELECT FROM public.secure_terminal_allocations WHERE booking_id=p_booking)
 AND NOT EXISTS(SELECT FROM public.secure_transaction_settlements WHERE booking_id=p_booking)
$$;
-- A negotiated exceptional closure is separate from a no-transfer cancellation.
ALTER TABLE public.secure_transaction_settlements ADD COLUMN negotiated boolean NOT NULL DEFAULT false CHECK(NOT negotiated OR outcome='cancelled');
CREATE TABLE public.secure_termination_consents (
 proposal_id uuid NOT NULL REFERENCES public.secure_dispute_proposals(id) ON DELETE RESTRICT,
 participant_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 consented_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(proposal_id,participant_id)
);
ALTER TABLE public.secure_termination_consents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.secure_termination_consents FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.secure_termination_consents TO authenticated;
CREATE POLICY termination_consent_read ON public.secure_termination_consents FOR SELECT TO authenticated USING(EXISTS(SELECT FROM public.secure_dispute_proposals p WHERE p.id=proposal_id));
CREATE FUNCTION public.consent_secure_termination(p_proposal uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; c public.secure_dispute_cases; p public.secure_dispute_proposals; actor uuid:=auth.uid();
BEGIN
 SELECT * INTO p FROM public.secure_dispute_proposals WHERE id=p_proposal AND action='terminate_mutual';
 SELECT * INTO c FROM public.secure_dispute_cases WHERE id=p.case_id;
 SELECT * INTO b FROM public.bookings WHERE id=c.booking_id AND actor IN(owner_id,renter_id) FOR UPDATE;
 IF NOT FOUND OR b.status<>'accepted' THEN RAISE EXCEPTION 'Consent unavailable.' USING ERRCODE='42501'; END IF;
 SELECT * INTO c FROM public.secure_dispute_cases WHERE id=c.id FOR UPDATE;
 IF c.status<>'proposed' OR EXISTS(SELECT FROM public.secure_dispute_reviews WHERE proposal_id=p.id)
 OR EXISTS(SELECT FROM public.secure_checkout_attempts t JOIN public.secure_payment_obligations o ON o.id=t.obligation_id WHERE o.booking_id=b.id AND t.status='pending')
 THEN RAISE EXCEPTION 'Proposal unavailable.'; END IF;
 INSERT INTO public.secure_termination_consents(proposal_id,participant_id) VALUES(p.id,actor) ON CONFLICT DO NOTHING;
END $$;
REVOKE ALL ON FUNCTION public.consent_secure_termination(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.consent_secure_termination(uuid) TO authenticated;

CREATE FUNCTION public.propose_secure_dispute_resolution(p_case uuid,p_proposal uuid,p_action text,p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; c public.secure_dispute_cases; actor uuid:=auth.uid(); note text:=btrim(p_reason);
BEGIN
 SELECT * INTO c FROM public.secure_dispute_cases WHERE id=p_case;
 SELECT * INTO b FROM public.bookings WHERE id=c.booking_id FOR UPDATE;
 IF NOT FOUND OR actor IS NULL OR NOT public.is_admin() OR actor IN(b.owner_id,b.renter_id) OR b.status<>'accepted' OR p_proposal IS NULL
 OR p_action IS NULL OR p_action NOT IN('resume','refund_no_transfer','terminate_mutual') OR note IS NULL OR char_length(note) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Review unavailable.' USING ERRCODE='42501'; END IF;
 SELECT * INTO c FROM public.secure_dispute_cases WHERE id=p_case FOR UPDATE;
 IF EXISTS(SELECT FROM public.secure_dispute_proposals WHERE id=p_proposal AND case_id=c.id AND reviewer_id=actor AND action=p_action AND reason=note) THEN RETURN; END IF;
 IF c.status<>'open' THEN RAISE EXCEPTION 'Reopen the previous proposal first.'; END IF;
 IF NOT EXISTS(SELECT FROM public.secure_dispute_statements WHERE case_id=c.id) THEN RAISE EXCEPTION 'Case evidence required.'; END IF;
 IF p_action='refund_no_transfer' AND ((b.start_date>=(now() AT TIME ZONE 'Asia/Manila')::date AND NOT EXISTS(SELECT FROM public.secure_cancellation_requests x WHERE x.booking_id=b.id AND x.confirmed_at IS NOT NULL)) OR EXISTS(SELECT FROM public.secure_handover_evidence h WHERE h.booking_id=b.id AND (h.renter_ack_at IS NOT NULL OR h.owner_confirmed_at IS NOT NULL OR h.review_status='approved'))
 OR EXISTS(SELECT FROM public.secure_rental_releases l JOIN public.secure_payment_obligations o ON o.id=l.obligation_id WHERE o.booking_id=b.id))
 THEN RAISE EXCEPTION 'Possible transfer or release requires manual investigation.'; END IF;
 IF p_action='terminate_mutual' AND (NOT erental_events.secure_recovery_balanced(b.id) OR EXISTS(SELECT FROM public.secure_checkout_attempts t JOIN public.secure_payment_obligations o ON o.id=t.obligation_id WHERE o.booking_id=b.id AND t.status='pending') OR NOT EXISTS(SELECT FROM public.secure_release_holds WHERE booking_id=b.id)) THEN RAISE EXCEPTION 'Stable reconciled funding and a release hold required.'; END IF;
 INSERT INTO public.secure_dispute_proposals(id,case_id,reviewer_id,action,reason,review_after) VALUES(p_proposal,c.id,actor,p_action,note,clock_timestamp()+interval '48 hours');
 UPDATE public.secure_dispute_cases SET status='proposed' WHERE id=c.id;
 PERFORM erental_events.emit(b.owner_id,'owner','secure_dispute_proposed',b.id,p_proposal);
 PERFORM erental_events.emit(b.renter_id,'renter','secure_dispute_proposed',b.id,p_proposal);
END $$;

CREATE FUNCTION public.review_secure_dispute_resolution(p_case uuid,p_proposal uuid,p_decision text,p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; c public.secure_dispute_cases; p public.secure_dispute_proposals; actor uuid:=auth.uid(); note text:=btrim(p_reason); hold_snapshot jsonb; cancel_snapshot jsonb;
BEGIN
 SELECT * INTO c FROM public.secure_dispute_cases WHERE id=p_case;
 SELECT * INTO b FROM public.bookings WHERE id=c.booking_id FOR UPDATE;
 IF NOT FOUND OR actor IS NULL OR NOT public.is_admin() OR actor IN(b.owner_id,b.renter_id)
 OR p_decision IS NULL OR p_decision NOT IN('approved','reopened') OR note IS NULL OR char_length(note) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Review unavailable.' USING ERRCODE='42501'; END IF;
 SELECT * INTO c FROM public.secure_dispute_cases WHERE id=p_case FOR UPDATE;
 SELECT * INTO p FROM public.secure_dispute_proposals WHERE id=p_proposal AND case_id=c.id;
 IF NOT FOUND OR p.reviewer_id=actor THEN RAISE EXCEPTION 'Independent second administrator required.' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT FROM public.secure_dispute_reviews WHERE proposal_id=p.id AND reviewer_id=actor AND decision=p_decision AND reason=note) THEN RETURN; END IF;
 IF b.status<>'accepted' OR c.status NOT IN('proposed','appealed') OR EXISTS(SELECT FROM public.secure_dispute_reviews WHERE proposal_id=p.id) THEN RAISE EXCEPTION 'Proposal no longer reviewable.'; END IF;
 IF p_decision='approved' AND (c.status<>'proposed' OR clock_timestamp()<p.review_after OR NOT erental_events.secure_recovery_balanced(b.id))
 THEN RAISE EXCEPTION 'Appeal, response window or reconciliation prevents approval.'; END IF;
 IF p_decision='approved' AND p.action='refund_no_transfer' THEN
  IF (b.start_date>=(now() AT TIME ZONE 'Asia/Manila')::date AND NOT EXISTS(SELECT FROM public.secure_cancellation_requests x WHERE x.booking_id=b.id AND x.confirmed_at IS NOT NULL)) OR EXISTS(SELECT FROM public.secure_handover_evidence h WHERE h.booking_id=b.id AND (h.renter_ack_at IS NOT NULL OR h.owner_confirmed_at IS NOT NULL OR h.review_status='approved'))
  OR EXISTS(SELECT FROM public.secure_rental_releases l JOIN public.secure_payment_obligations o ON o.id=l.obligation_id WHERE o.booking_id=b.id)
  OR EXISTS(SELECT FROM public.secure_checkout_attempts t JOIN public.secure_payment_obligations o ON o.id=t.obligation_id WHERE o.booking_id=b.id AND t.status='pending')
  THEN RAISE EXCEPTION 'No-transfer refund requires verified absence of transfer, release and unresolved checkout.'; END IF;
 END IF;
 IF p_decision='approved' AND p.action='terminate_mutual' AND ((SELECT count(*) FROM public.secure_termination_consents x WHERE x.proposal_id=p.id AND x.participant_id IN(b.owner_id,b.renter_id))<>2 OR EXISTS(SELECT FROM public.secure_checkout_attempts t JOIN public.secure_payment_obligations o ON o.id=t.obligation_id WHERE o.booking_id=b.id AND t.status='pending')) THEN RAISE EXCEPTION 'Both participants must consent to the exact proposal; no unresolved checkout allowed.'; END IF;
 SELECT to_jsonb(h) INTO hold_snapshot FROM public.secure_release_holds h WHERE booking_id=b.id;
 SELECT to_jsonb(x) INTO cancel_snapshot FROM public.secure_cancellation_requests x WHERE booking_id=b.id;
 INSERT INTO public.secure_dispute_reviews(proposal_id,reviewer_id,decision,reason,prior_hold,prior_cancellation) VALUES(p.id,actor,p_decision,note,hold_snapshot,cancel_snapshot);
 IF p_decision='reopened' THEN UPDATE public.secure_dispute_cases SET status='open' WHERE id=c.id; RETURN; END IF;
 UPDATE public.secure_dispute_cases SET status='resolved',resolved_at=clock_timestamp() WHERE id=c.id;
 IF p.action='resume' THEN
  -- Preserve active records in immutable review snapshot before removing gates.
  DELETE FROM public.secure_cancellation_requests WHERE booking_id=b.id;
  DELETE FROM public.secure_release_holds WHERE booking_id=b.id;
 ELSE
  INSERT INTO public.secure_transaction_settlements(booking_id,outcome,reviewer_id,reason,negotiated) VALUES(b.id,'cancelled',actor,left(note,1000),p.action='terminate_mutual');
  INSERT INTO public.secure_terminal_allocations(obligation_id,booking_id,refund_centavos,deduction_centavos)
  SELECT o.id,b.id,f.amount_centavos,0 FROM public.secure_payment_obligations o JOIN public.secure_funding_events f ON f.obligation_id=o.id WHERE o.booking_id=b.id AND NOT EXISTS(SELECT FROM public.secure_rental_releases l WHERE l.obligation_id=o.id);
  UPDATE public.bookings SET status='cancelled' WHERE id=b.id;
  -- A possible physical transfer is not proof of return.
  IF p.action='terminate_mutual' AND EXISTS(SELECT FROM public.secure_handover_evidence WHERE booking_id=b.id) THEN
   UPDATE public.listings SET status='unavailable' WHERE id=b.listing_id AND owner_id=b.owner_id AND status='available' AND NOT removed_by_admin;
  END IF;
  PERFORM erental_events.emit(b.owner_id,'owner','secure_transaction_settled',b.id,b.id);
  PERFORM erental_events.emit(b.renter_id,'renter','secure_transaction_settled',b.id,b.id);
 END IF;
 PERFORM erental_events.emit(b.owner_id,'owner','secure_dispute_resolved',b.id,p.id);
 PERFORM erental_events.emit(b.renter_id,'renter','secure_dispute_resolved',b.id,p.id);
END $$;

-- Active case is authoritative, independently of the legacy hold row.
CREATE FUNCTION erental_events.block_open_case_settlement() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT FROM public.secure_dispute_cases c WHERE c.booking_id=NEW.booking_id AND c.status<>'resolved') THEN RAISE EXCEPTION 'Resolve the open dispute before settlement.'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER secure_case_settlement_gate BEFORE INSERT ON public.secure_transaction_settlements FOR EACH ROW EXECUTE FUNCTION erental_events.block_open_case_settlement();
CREATE FUNCTION erental_events.block_case_checkout() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT FROM public.secure_payment_obligations o JOIN public.secure_dispute_cases c ON c.booking_id=o.booking_id WHERE o.id=NEW.obligation_id AND c.status<>'resolved')
 THEN RAISE EXCEPTION 'Dispute under review.'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER secure_case_checkout_gate BEFORE INSERT ON public.secure_checkout_attempts FOR EACH ROW EXECUTE FUNCTION erental_events.block_case_checkout();
CREATE FUNCTION erental_events.block_unsafe_secure_status() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF OLD.secure_payment_required AND NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN('cancelled','completed') THEN
  IF EXISTS(SELECT FROM public.secure_dispute_cases c WHERE c.booking_id=OLD.id AND c.status<>'resolved')
  OR EXISTS(SELECT FROM public.secure_checkout_attempts t JOIN public.secure_payment_obligations o ON o.id=t.obligation_id WHERE o.booking_id=OLD.id AND t.status='pending')
  OR ((EXISTS(SELECT FROM public.secure_cancellation_requests WHERE booking_id=OLD.id) OR EXISTS(SELECT FROM public.secure_release_holds WHERE booking_id=OLD.id)) AND NOT EXISTS(SELECT FROM public.secure_transaction_settlements WHERE booking_id=OLD.id))
  THEN RAISE EXCEPTION 'Transaction recovery required before closure.'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER secure_case_status_gate BEFORE UPDATE OF status ON public.bookings FOR EACH ROW EXECUTE FUNCTION erental_events.block_unsafe_secure_status();

CREATE FUNCTION erental_events.block_case_release() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT FROM public.secure_payment_obligations o JOIN public.secure_dispute_cases c ON c.booking_id=o.booking_id WHERE o.id=NEW.obligation_id AND c.status<>'resolved') THEN RAISE EXCEPTION 'Dispute under review.'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER secure_case_release_gate BEFORE INSERT ON public.secure_rental_releases FOR EACH ROW EXECUTE FUNCTION erental_events.block_case_release();
REVOKE ALL ON FUNCTION erental_events.block_case_release() FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.secure_dispute_queue(p_page integer DEFAULT 0) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT public.is_admin() OR p_page IS NULL OR p_page NOT BETWEEN 0 AND 10000 THEN RAISE EXCEPTION 'Queue unavailable.' USING ERRCODE='42501'; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.opened_at,q.id),'[]'::jsonb) INTO result FROM (
 SELECT c.*,l.title,b.start_date,b.end_date,
 (SELECT to_jsonb(p) FROM public.secure_dispute_proposals p WHERE p.case_id=c.id AND NOT EXISTS(SELECT FROM public.secure_dispute_reviews d WHERE d.proposal_id=p.id) ORDER BY p.proposed_at DESC LIMIT 1) AS proposal,
 (SELECT count(*) FROM public.secure_checkout_attempts t JOIN public.secure_payment_obligations o ON o.id=t.obligation_id WHERE o.booking_id=b.id AND t.status='pending') AS pending_attempts,
 coalesce((SELECT jsonb_agg(jsonb_build_object('id',t.id,'created_at',t.created_at,'amount_centavos',t.amount_centavos) ORDER BY t.created_at) FROM public.secure_checkout_attempts t JOIN public.secure_payment_obligations o ON o.id=t.obligation_id WHERE o.booking_id=b.id AND t.status='pending'),'[]'::jsonb) AS pending_references,
 (SELECT count(*) FROM public.secure_payment_obligations o WHERE o.booking_id=b.id AND o.due_date<(now() AT TIME ZONE 'Asia/Manila')::date AND NOT EXISTS(SELECT FROM public.secure_funding_events f WHERE f.obligation_id=o.id)) AS overdue,
 erental_events.secure_recovery_balanced(b.id) AS balanced
 FROM public.secure_dispute_cases c JOIN public.bookings b ON b.id=c.booking_id LEFT JOIN public.listings l ON l.id=b.listing_id
 WHERE c.status<>'resolved' AND b.status='accepted' AND auth.uid() NOT IN(b.owner_id,b.renter_id)
 ORDER BY c.opened_at,c.id LIMIT 25 OFFSET p_page*25) q;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.open_secure_dispute(uuid,uuid,text,text),public.add_secure_dispute_statement(uuid,uuid,text,text,boolean),public.propose_secure_dispute_resolution(uuid,uuid,text,text),public.review_secure_dispute_resolution(uuid,uuid,text,text),public.secure_dispute_queue(integer),erental_events.secure_recovery_balanced(uuid),erental_events.block_open_case_settlement(),erental_events.block_case_checkout(),erental_events.block_unsafe_secure_status() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.open_secure_dispute(uuid,uuid,text,text),public.add_secure_dispute_statement(uuid,uuid,text,text,boolean),public.propose_secure_dispute_resolution(uuid,uuid,text,text),public.review_secure_dispute_resolution(uuid,uuid,text,text),public.secure_dispute_queue(integer) TO authenticated;
COMMIT;
