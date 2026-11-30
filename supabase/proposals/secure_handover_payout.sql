-- REVIEW PROPOSAL ONLY. Apply after secure_handover_evidence.sql in isolated sandbox.
BEGIN;
ALTER TABLE public.secure_handover_evidence DROP CONSTRAINT secure_handover_evidence_booking_id_key,
 ADD COLUMN review_status text NOT NULL DEFAULT 'pending' CHECK(review_status IN('pending','approved','rejected'));
CREATE UNIQUE INDEX secure_handover_current ON public.secure_handover_evidence(booking_id) WHERE review_status<>'rejected';
CREATE INDEX secure_handover_history ON public.secure_handover_evidence(booking_id,submitted_at DESC,id);
CREATE TABLE public.secure_handover_decisions (
 evidence_id uuid PRIMARY KEY REFERENCES public.secure_handover_evidence(id) ON DELETE RESTRICT,
 reviewer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 decision text NOT NULL CHECK(decision IN('approved','rejected')),
 reason text NOT NULL CHECK(char_length(reason) BETWEEN 1 AND 1000),
 decided_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE public.secure_release_holds (
 booking_id uuid PRIMARY KEY REFERENCES public.bookings(id) ON DELETE RESTRICT,
 requested_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 reason text NOT NULL CHECK(char_length(reason) BETWEEN 1 AND 1000),
 requested_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE public.secure_rental_releases (
 obligation_id uuid PRIMARY KEY REFERENCES public.secure_funding_events(obligation_id) ON DELETE RESTRICT REFERENCES public.secure_payment_obligations(id) ON DELETE RESTRICT,
 evidence_id uuid NOT NULL REFERENCES public.secure_handover_decisions(evidence_id) ON DELETE RESTRICT,
 released_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 amount_centavos bigint NOT NULL CHECK(amount_centavos BETWEEN 1 AND 999999999999),
 released_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 reason text NOT NULL CHECK(char_length(reason) BETWEEN 1 AND 1000)
);
ALTER TABLE public.secure_handover_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.secure_release_holds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.secure_rental_releases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.secure_handover_decisions,public.secure_release_holds,public.secure_rental_releases FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.secure_handover_decisions,public.secure_release_holds,public.secure_rental_releases TO authenticated;
CREATE POLICY secure_decision_read ON public.secure_handover_decisions FOR SELECT TO authenticated
 USING(EXISTS(SELECT FROM public.secure_handover_evidence h WHERE h.id=evidence_id));
CREATE POLICY secure_hold_read ON public.secure_release_holds FOR SELECT TO authenticated
 USING(public.can_read_secure_handover(booking_id,true));
CREATE POLICY secure_release_read ON public.secure_rental_releases FOR SELECT TO authenticated
 USING(EXISTS(SELECT FROM public.secure_payment_obligations o WHERE o.id=obligation_id));
ALTER TABLE public.notifications DROP CONSTRAINT notifications_event_type_check,
 ADD CONSTRAINT notifications_event_type_check CHECK(event_type IN(
 'booking_requested','booking_accepted','booking_rejected','booking_cancelled','rental_completed',
 'inquiry_received','message_received','simulated_payment_recorded','simulated_refund_recorded',
 'verification_approved','verification_rejected','viewing_requested','viewing_confirmed',
 'viewing_declined','viewing_reschedule_proposed','viewing_reschedule_accepted',
 'viewing_reschedule_declined','viewing_cancelled','viewing_completed','review_published',
 'review_response_published','review_dispute_resolved','review_visibility_updated','conversation_report_resolved',
 'rental_agreement_published','rental_agreement_accepted','rental_agreement_mutual','rental_check_in','rental_check_out','secure_handover_submitted','secure_handover_ready','secure_handover_approved','secure_handover_rejected','secure_rental_released','secure_release_frozen'));
CREATE OR REPLACE FUNCTION public.can_upload_secure_handover(p_name text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM public.bookings b WHERE b.id::text=split_part(p_name,'/',1)
 AND b.owner_id=auth.uid() AND p_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}[.]jpg$'
 AND erental_events.secure_handover_ready(b.id)
 AND NOT EXISTS(SELECT FROM public.secure_handover_evidence h WHERE h.booking_id=b.id AND h.review_status<>'rejected'))
$$;
CREATE OR REPLACE FUNCTION public.submit_secure_handover(p_booking uuid,p_evidence uuid,p_condition text,p_notes text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; h public.secure_handover_evidence; a uuid; path text; note text:=btrim(p_notes);
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking AND owner_id=auth.uid() FOR UPDATE;
 IF NOT FOUND OR p_evidence IS NULL OR p_condition IS NULL OR p_condition NOT IN('good','wear','existing_damage','damaged','other')
 OR note IS NULL OR char_length(note) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Handover unavailable.' USING ERRCODE='42501'; END IF;
 SELECT * INTO h FROM public.secure_handover_evidence WHERE booking_id=b.id AND id=p_evidence;
 IF FOUND THEN
  IF h.id=p_evidence AND h.condition=p_condition AND h.notes=note THEN RETURN h.id; END IF;
  RAISE EXCEPTION 'Evidence already submitted.';
 END IF;
 IF EXISTS(SELECT FROM public.secure_handover_evidence WHERE booking_id=b.id AND review_status<>'rejected') THEN RAISE EXCEPTION 'Current evidence already exists.'; END IF;
 IF NOT erental_events.secure_handover_ready(b.id) THEN RAISE EXCEPTION 'Contract, funding, verification and rental dates must qualify.'; END IF;
 SELECT id INTO a FROM public.rental_agreements WHERE booking_id=b.id AND secure_contract IS NOT NULL;
 path:=b.id::text||'/'||p_evidence::text||'.jpg';
 IF NOT EXISTS(SELECT FROM storage.objects o WHERE o.bucket_id='secure-handover-photos' AND o.name=path
 AND o.metadata->>'mimetype'='image/jpeg' AND CASE WHEN o.metadata->>'size' ~ '^[0-9]{1,8}$' THEN (o.metadata->>'size')::bigint BETWEEN 4 AND 5242880 ELSE false END)
 THEN RAISE EXCEPTION 'Private JPEG upload not confirmed.'; END IF;
 INSERT INTO public.secure_handover_evidence(id,booking_id,agreement_id,photo_path,condition,notes) VALUES(p_evidence,b.id,a,path,p_condition,note);
 PERFORM erental_events.emit(b.renter_id,'renter','secure_handover_submitted',b.id,p_evidence);
 RETURN p_evidence;
END $$;
CREATE OR REPLACE FUNCTION public.issue_secure_handover_code(p_booking uuid,p_evidence uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; h public.secure_handover_evidence; token uuid:=gen_random_uuid(); now_at timestamptz:=clock_timestamp();
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking AND renter_id=auth.uid() FOR UPDATE;
 IF NOT FOUND OR NOT erental_events.secure_handover_ready(b.id) THEN RAISE EXCEPTION 'Handover unavailable.' USING ERRCODE='42501'; END IF;
 SELECT * INTO h FROM public.secure_handover_evidence WHERE id=p_evidence AND booking_id=b.id AND review_status='pending' FOR UPDATE;
 IF NOT FOUND OR h.owner_confirmed_at IS NOT NULL THEN RAISE EXCEPTION 'Handover unavailable.'; END IF;
 IF EXISTS(SELECT FROM erental_events.secure_handover_codes WHERE evidence_id=h.id AND issued_at>now_at-interval '30 seconds')
 THEN RAISE EXCEPTION 'Wait 30 seconds before replacing a code.'; END IF;
 INSERT INTO erental_events.secure_handover_codes(evidence_id,code_hash,issued_at,expires_at)
 VALUES(h.id,extensions.digest(token::text,'sha256'),now_at,now_at+interval '10 minutes')
 ON CONFLICT(evidence_id) DO UPDATE SET code_hash=excluded.code_hash,issued_at=excluded.issued_at,expires_at=excluded.expires_at,consumed_at=NULL;
 UPDATE public.secure_handover_evidence SET renter_ack_at=coalesce(renter_ack_at,now_at) WHERE id=h.id;
 RETURN token;
END $$;
CREATE OR REPLACE FUNCTION public.confirm_secure_handover(p_booking uuid,p_evidence uuid,p_code uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; h public.secure_handover_evidence; changed integer;
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking AND owner_id=auth.uid() FOR UPDATE;
 IF NOT FOUND OR NOT erental_events.secure_handover_ready(b.id) THEN RAISE EXCEPTION 'Handover unavailable.' USING ERRCODE='42501'; END IF;
 SELECT * INTO h FROM public.secure_handover_evidence WHERE id=p_evidence AND booking_id=b.id AND review_status='pending' FOR UPDATE;
 IF NOT FOUND OR h.renter_ack_at IS NULL OR p_code IS NULL THEN RAISE EXCEPTION 'Handover unavailable.'; END IF;
 IF h.owner_confirmed_at IS NOT NULL THEN
  IF EXISTS(SELECT FROM erental_events.secure_handover_codes WHERE evidence_id=h.id AND consumed_at IS NOT NULL AND code_hash=extensions.digest(p_code::text,'sha256')) THEN RETURN; END IF;
  RAISE EXCEPTION 'Handover already confirmed.';
 END IF;
 UPDATE erental_events.secure_handover_codes SET consumed_at=clock_timestamp()
 WHERE evidence_id=h.id AND consumed_at IS NULL AND expires_at>clock_timestamp() AND code_hash=extensions.digest(p_code::text,'sha256');
 GET DIAGNOSTICS changed=ROW_COUNT;
 IF changed<>1 THEN RAISE EXCEPTION 'Code invalid or expired.' USING ERRCODE='22023'; END IF;
 UPDATE public.secure_handover_evidence SET owner_confirmed_at=clock_timestamp() WHERE id=h.id;
 PERFORM erental_events.emit(b.renter_id,'renter','secure_handover_ready',b.id,h.id);
END $$;

CREATE FUNCTION erental_events.secure_handover_funded(p_booking uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(
 SELECT FROM public.bookings b JOIN public.rental_agreements a ON a.booking_id=b.id
 WHERE b.id=p_booking AND b.secure_payment_required AND b.status='accepted'
 AND a.secure_contract IS NOT NULL AND a.owner_accepted_at IS NOT NULL AND a.renter_accepted_at IS NOT NULL
 AND (SELECT count(*) FROM public.profiles p WHERE p.id IN(b.owner_id,b.renter_id) AND p.verified_at IS NOT NULL AND p.verified_kind IS NOT NULL)=2
 AND NOT EXISTS(SELECT FROM public.simulated_payments p WHERE p.booking_id=b.id)
 AND EXISTS(SELECT FROM public.secure_payment_obligations o WHERE o.booking_id=b.id AND o.agreement_id=a.id AND o.kind='rental' AND o.installment_no=1)
 AND (SELECT coalesce(sum(o.amount_centavos),0) FROM public.secure_payment_obligations o WHERE o.booking_id=b.id AND o.kind='deposit')=(a.secure_contract->>'deposit_centavos')::bigint
 AND NOT EXISTS(SELECT FROM public.secure_payment_obligations o WHERE o.booking_id=b.id
 AND (o.kind='deposit' OR o.installment_no=1)
 AND (o.agreement_id<>a.id OR NOT EXISTS(SELECT FROM public.secure_funding_events f WHERE f.obligation_id=o.id AND f.amount_centavos=o.amount_centavos)))
 )
$$;
REVOKE ALL ON FUNCTION erental_events.secure_handover_funded(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Irreversible in this phase: a participant may freeze all remaining releases.
-- A later dispute-resolution increment will add reviewed resolution.
CREATE FUNCTION public.freeze_secure_release(p_booking uuid,p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; note text:=btrim(p_reason); actor uuid:=auth.uid(); existing public.secure_release_holds;
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking AND actor IN(owner_id,renter_id) FOR UPDATE;
 IF NOT FOUND OR NOT b.secure_payment_required OR b.status<>'accepted' OR note IS NULL OR char_length(note) NOT BETWEEN 1 AND 1000
 THEN RAISE EXCEPTION 'Release hold unavailable.' USING ERRCODE='42501'; END IF;
 SELECT * INTO existing FROM public.secure_release_holds WHERE booking_id=b.id;
 IF FOUND THEN RETURN; END IF;
 INSERT INTO public.secure_release_holds(booking_id,requested_by,reason) VALUES(b.id,actor,note);
 PERFORM erental_events.emit(CASE WHEN actor=b.owner_id THEN b.renter_id ELSE b.owner_id END,CASE WHEN actor=b.owner_id THEN 'renter' ELSE 'owner' END,'secure_release_frozen',b.id,b.id);
END $$;

-- Internal atomic simulated release, never a provider payout or deposit release.
CREATE FUNCTION erental_events.record_secure_rental_release(p_booking uuid,p_obligation uuid,p_evidence uuid,p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; o public.secure_payment_obligations; f public.secure_funding_events; h public.secure_handover_evidence; r public.secure_rental_releases; actor uuid:=auth.uid(); note text:=btrim(p_reason);
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking FOR UPDATE;
 IF NOT FOUND OR NOT public.is_admin() OR actor IS NULL OR actor IN(b.owner_id,b.renter_id) OR NOT b.secure_payment_required
 OR b.status<>'accepted' OR note IS NULL OR char_length(note) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Release unavailable.' USING ERRCODE='42501'; END IF;
 SELECT * INTO o FROM public.secure_payment_obligations WHERE id=p_obligation AND booking_id=b.id;
 IF NOT FOUND OR o.kind<>'rental' THEN RAISE EXCEPTION 'Only rental obligations can be released.'; END IF;
 SELECT * INTO h FROM public.secure_handover_evidence WHERE id=p_evidence AND booking_id=b.id AND agreement_id=o.agreement_id AND review_status='approved';
 IF NOT FOUND OR NOT EXISTS(SELECT FROM public.secure_handover_decisions d WHERE d.evidence_id=h.id AND d.decision='approved')
 THEN RAISE EXCEPTION 'Approved handover required.'; END IF;
 SELECT * INTO r FROM public.secure_rental_releases WHERE obligation_id=o.id;
 IF FOUND THEN
  IF r.evidence_id=p_evidence AND r.released_by=actor AND r.reason=note THEN RETURN; END IF;
  RAISE EXCEPTION 'Release already recorded.' USING ERRCODE='40001';
 END IF;
 IF EXISTS(SELECT FROM public.secure_release_holds WHERE booking_id=b.id)
 OR o.due_date>(now() AT TIME ZONE 'Asia/Manila')::date
 OR EXISTS(SELECT FROM public.simulated_payments WHERE booking_id=b.id)
 OR (SELECT count(*) FROM public.profiles p WHERE p.id IN(b.owner_id,b.renter_id) AND p.verified_at IS NOT NULL AND p.verified_kind IS NOT NULL)<>2
 THEN RAISE EXCEPTION 'Release blocked or not due.'; END IF;
 SELECT * INTO f FROM public.secure_funding_events WHERE obligation_id=o.id;
 IF NOT FOUND OR f.amount_centavos<>o.amount_centavos THEN RAISE EXCEPTION 'Confirmed funding required.'; END IF;
 IF NOT EXISTS(SELECT FROM public.secure_checkout_attempts t WHERE t.id=f.sandbox_reference AND t.obligation_id=o.id AND t.status='succeeded' AND t.amount_centavos=o.amount_centavos)
 THEN RAISE EXCEPTION 'Trusted checkout confirmation required.'; END IF;
 IF EXISTS(SELECT FROM public.secure_payment_obligations p WHERE p.booking_id=b.id AND p.kind='rental' AND p.installment_no<o.installment_no
 AND NOT EXISTS(SELECT FROM public.secure_rental_releases x WHERE x.obligation_id=p.id))
 THEN RAISE EXCEPTION 'Release earlier installments first.'; END IF;
 INSERT INTO public.secure_rental_releases(obligation_id,evidence_id,released_by,amount_centavos,reason)
 VALUES(o.id,h.id,actor,o.amount_centavos,note);
 PERFORM erental_events.emit(b.owner_id,'owner','secure_rental_released',b.id,o.id);
 PERFORM erental_events.emit(b.renter_id,'renter','secure_rental_released',b.id,o.id);
END $$;

CREATE FUNCTION public.review_secure_handover(p_booking uuid,p_evidence uuid,p_decision text,p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; h public.secure_handover_evidence; d public.secure_handover_decisions; first_id uuid; note text:=btrim(p_reason); actor uuid:=auth.uid(); event text;
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking FOR UPDATE;
 IF NOT FOUND OR NOT public.is_admin() OR actor IS NULL OR actor IN(b.owner_id,b.renter_id) OR NOT b.secure_payment_required OR b.status<>'accepted'
 OR p_decision IS NULL OR p_decision NOT IN('approved','rejected') OR note IS NULL OR char_length(note) NOT BETWEEN 1 AND 1000
 THEN RAISE EXCEPTION 'Review unavailable.' USING ERRCODE='42501'; END IF;
 SELECT * INTO h FROM public.secure_handover_evidence WHERE id=p_evidence AND booking_id=b.id FOR UPDATE;
 IF NOT FOUND OR h.owner_confirmed_at IS NULL OR h.renter_ack_at IS NULL THEN RAISE EXCEPTION 'Both acknowledgments required.'; END IF;
 SELECT * INTO d FROM public.secure_handover_decisions WHERE evidence_id=h.id;
 IF FOUND THEN
  IF d.reviewer_id=actor AND d.decision=p_decision AND d.reason=note THEN RETURN; END IF;
  RAISE EXCEPTION 'Evidence already reviewed.' USING ERRCODE='40001';
 END IF;
 IF h.review_status<>'pending' THEN RAISE EXCEPTION 'Evidence is no longer pending.'; END IF;
 IF p_decision='approved' THEN
  IF NOT erental_events.secure_handover_funded(b.id)
   OR (h.owner_confirmed_at AT TIME ZONE 'Asia/Manila')::date NOT BETWEEN b.start_date AND b.end_date
   OR EXISTS(SELECT FROM public.secure_release_holds WHERE booking_id=b.id)
   OR EXISTS(SELECT FROM public.secure_payment_obligations o WHERE o.booking_id=b.id AND (o.kind='deposit' OR o.installment_no=1)
     AND NOT EXISTS(SELECT FROM public.secure_funding_events f JOIN public.secure_checkout_attempts t ON t.id=f.sandbox_reference
      WHERE f.obligation_id=o.id AND t.obligation_id=o.id AND t.status='succeeded' AND f.amount_centavos=o.amount_centavos AND t.amount_centavos=o.amount_centavos))
  THEN RAISE EXCEPTION 'Funding, contract, review dates or hold require resolution.'; END IF;
  SELECT id INTO first_id FROM public.secure_payment_obligations WHERE booking_id=b.id AND agreement_id=h.agreement_id AND kind='rental' AND installment_no=1;
  IF NOT FOUND THEN RAISE EXCEPTION 'Initial rental obligation missing.'; END IF;
 END IF;
 INSERT INTO public.secure_handover_decisions(evidence_id,reviewer_id,decision,reason) VALUES(h.id,actor,p_decision,note);
 UPDATE public.secure_handover_evidence SET review_status=p_decision WHERE id=h.id;
 IF p_decision='approved' THEN PERFORM erental_events.record_secure_rental_release(b.id,first_id,h.id,note); END IF;
 event:=CASE WHEN p_decision='approved' THEN 'secure_handover_approved' ELSE 'secure_handover_rejected' END;
 PERFORM erental_events.emit(b.owner_id,'owner',event,b.id,h.id);
 PERFORM erental_events.emit(b.renter_id,'renter',event,b.id,h.id);
END $$;

CREATE FUNCTION public.release_secure_installment(p_booking uuid,p_obligation uuid,p_evidence uuid,p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT public.is_admin() THEN RAISE EXCEPTION 'Review unavailable.' USING ERRCODE='42501'; END IF;
 PERFORM erental_events.record_secure_rental_release(p_booking,p_obligation,p_evidence,p_reason);
END $$;

CREATE OR REPLACE FUNCTION public.secure_handover_queue(p_page integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 IF NOT public.is_admin() OR auth.uid() IS NULL OR p_page IS NULL OR p_page NOT BETWEEN 0 AND 10000 THEN RAISE EXCEPTION 'Review unavailable.' USING ERRCODE='42501'; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.owner_confirmed_at,q.id),'[]'::jsonb) INTO result FROM (
 SELECT h.id,h.booking_id,h.photo_path,h.condition,h.notes,h.submitted_at,h.renter_ack_at,h.owner_confirmed_at,h.review_status,
 a.secure_contract->>'listing_title' AS title,b.start_date,b.end_date,
 EXISTS(SELECT FROM public.secure_release_holds x WHERE x.booking_id=b.id) AS frozen,
 (SELECT x.reason FROM public.secure_release_holds x WHERE x.booking_id=b.id) AS hold_reason,
 coalesce((SELECT jsonb_agg(jsonb_build_object('id',o.id,'installment_no',o.installment_no,'amount_centavos',o.amount_centavos,'due_date',o.due_date)
 ORDER BY o.installment_no) FROM public.secure_payment_obligations o JOIN public.secure_funding_events f ON f.obligation_id=o.id
 JOIN public.secure_checkout_attempts t ON t.id=f.sandbox_reference AND t.obligation_id=o.id AND t.status='succeeded'
 WHERE o.booking_id=b.id AND o.kind='rental' AND o.agreement_id=h.agreement_id AND o.due_date<=(now() AT TIME ZONE 'Asia/Manila')::date
 AND NOT EXISTS(SELECT FROM public.secure_rental_releases r WHERE r.obligation_id=o.id)), '[]'::jsonb) AS due_releases
 FROM public.secure_handover_evidence h JOIN public.bookings b ON b.id=h.booking_id JOIN public.rental_agreements a ON a.id=h.agreement_id
 WHERE h.owner_confirmed_at IS NOT NULL AND h.review_status IN('pending','approved') AND b.status='accepted' AND auth.uid() NOT IN(b.owner_id,b.renter_id)
 ORDER BY h.owner_confirmed_at,h.id LIMIT 25 OFFSET p_page*25) q;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.freeze_secure_release(uuid,text),erental_events.record_secure_rental_release(uuid,uuid,uuid,text),public.review_secure_handover(uuid,uuid,text,text),public.release_secure_installment(uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.freeze_secure_release(uuid,text),public.review_secure_handover(uuid,uuid,text,text),public.release_secure_installment(uuid,uuid,uuid,text) TO authenticated;
COMMIT;
