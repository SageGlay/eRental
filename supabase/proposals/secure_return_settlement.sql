-- REVIEW PROPOSAL ONLY: after secure_handover_payout.sql. Sandbox only.
BEGIN;
CREATE TABLE public.secure_returns (
 id uuid PRIMARY KEY,
 booking_id uuid NOT NULL UNIQUE REFERENCES public.bookings(id) ON DELETE RESTRICT,
 handover_id uuid NOT NULL REFERENCES public.secure_handover_evidence(id) ON DELETE RESTRICT,
 photo_path text NOT NULL UNIQUE,
 condition text NOT NULL CHECK(condition IN('good','wear','existing_damage','damaged','other')),
 notes text NOT NULL CHECK(char_length(notes) BETWEEN 1 AND 2000),
 claim_centavos bigint NOT NULL CHECK(claim_centavos BETWEEN 0 AND 999999999999),
 claim_reason text,
 submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 renter_response text CHECK(renter_response IN('accept','dispute')),
 response_note text,
 responded_at timestamptz,
 CHECK(photo_path=booking_id::text||'/'||id::text||'.jpg'),
 CHECK(claim_centavos=0 OR (condition='damaged' AND claim_reason IS NOT NULL AND char_length(claim_reason) BETWEEN 1 AND 1000)),
 CHECK((renter_response IS NULL)=(responded_at IS NULL)),
 CHECK(renter_response IS DISTINCT FROM 'dispute' OR (response_note IS NOT NULL AND char_length(response_note) BETWEEN 1 AND 1000))
);
CREATE TABLE public.secure_cancellation_requests (
 booking_id uuid PRIMARY KEY REFERENCES public.bookings(id) ON DELETE RESTRICT,
 requested_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 reason text NOT NULL CHECK(char_length(reason) BETWEEN 1 AND 1000),
 requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 confirmed_at timestamptz,
 confirmed_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
 confirmation_note text CHECK(char_length(confirmation_note) BETWEEN 1 AND 1000),
 CHECK((confirmed_at IS NULL)=(confirmed_by IS NULL)),
 CHECK((confirmed_at IS NULL)=(confirmation_note IS NULL)),
 CHECK(confirmed_by IS NULL OR confirmed_by<>requested_by)
);
CREATE TABLE public.secure_transaction_settlements (
 booking_id uuid PRIMARY KEY REFERENCES public.bookings(id) ON DELETE RESTRICT,
 outcome text NOT NULL CHECK(outcome IN('completed','cancelled')),
 return_id uuid UNIQUE REFERENCES public.secure_returns(id) ON DELETE RESTRICT,
 reviewer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 reason text NOT NULL CHECK(char_length(reason) BETWEEN 1 AND 1000),
 settled_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((outcome='completed')=(return_id IS NOT NULL))
);
-- Terminal allocation of an unreleased obligation. Rental cancellations refund
-- only. Deposit refund + deduction exactly equals funding (checked in RPC).
CREATE TABLE public.secure_terminal_allocations (
 obligation_id uuid PRIMARY KEY REFERENCES public.secure_funding_events(obligation_id) ON DELETE RESTRICT REFERENCES public.secure_payment_obligations(id) ON DELETE RESTRICT,
 booking_id uuid NOT NULL REFERENCES public.secure_transaction_settlements(booking_id) ON DELETE RESTRICT,
 refund_centavos bigint NOT NULL CHECK(refund_centavos BETWEEN 0 AND 999999999999),
 deduction_centavos bigint NOT NULL CHECK(deduction_centavos BETWEEN 0 AND 999999999999),
 CHECK(refund_centavos+deduction_centavos BETWEEN 1 AND 999999999999)
);
ALTER TABLE public.secure_returns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.secure_cancellation_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.secure_transaction_settlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.secure_terminal_allocations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.secure_returns,public.secure_cancellation_requests,public.secure_transaction_settlements,public.secure_terminal_allocations FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.secure_returns,public.secure_cancellation_requests,public.secure_transaction_settlements,public.secure_terminal_allocations TO authenticated;
CREATE POLICY return_read ON public.secure_returns FOR SELECT TO authenticated USING(public.can_read_secure_handover(booking_id,true));
CREATE POLICY cancellation_read ON public.secure_cancellation_requests FOR SELECT TO authenticated USING(public.can_read_secure_handover(booking_id,true));
CREATE POLICY settlement_read ON public.secure_transaction_settlements FOR SELECT TO authenticated USING(public.can_read_secure_handover(booking_id,true));
CREATE POLICY allocation_read ON public.secure_terminal_allocations FOR SELECT TO authenticated USING(public.can_read_secure_handover(booking_id,true));
CREATE FUNCTION public.can_upload_secure_return(p_name text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM public.bookings b WHERE b.id::text=split_part(p_name,'/',1)
 AND auth.uid()=b.owner_id AND b.secure_payment_required AND b.status='accepted'
 AND p_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}[.]jpg$'
 AND EXISTS(SELECT FROM public.secure_handover_evidence h WHERE h.booking_id=b.id AND h.review_status='approved')
 AND NOT EXISTS(SELECT FROM public.secure_returns r WHERE r.booking_id=b.id))
$$;
REVOKE ALL ON FUNCTION public.can_upload_secure_return(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.can_upload_secure_return(text) TO authenticated;
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 VALUES('secure-return-photos','secure-return-photos',false,5242880,ARRAY['image/jpeg']);
CREATE POLICY secure_return_insert ON storage.objects FOR INSERT TO authenticated WITH CHECK(bucket_id='secure-return-photos' AND public.can_upload_secure_return(name));
CREATE POLICY secure_return_insert_boundary ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK(bucket_id<>'secure-return-photos' OR public.can_upload_secure_return(name));
CREATE POLICY secure_return_select ON storage.objects FOR SELECT TO authenticated USING(bucket_id='secure-return-photos' AND EXISTS(SELECT FROM public.secure_returns r WHERE r.photo_path=name));
CREATE POLICY secure_return_select_boundary ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated USING(bucket_id<>'secure-return-photos' OR EXISTS(SELECT FROM public.secure_returns r WHERE r.photo_path=name));
CREATE POLICY secure_return_anon_insert ON storage.objects AS RESTRICTIVE FOR INSERT TO anon WITH CHECK(bucket_id<>'secure-return-photos');
CREATE POLICY secure_return_anon_select ON storage.objects AS RESTRICTIVE FOR SELECT TO anon USING(bucket_id<>'secure-return-photos');
CREATE POLICY secure_return_no_update ON storage.objects AS RESTRICTIVE FOR UPDATE TO PUBLIC USING(bucket_id<>'secure-return-photos') WITH CHECK(bucket_id<>'secure-return-photos');
CREATE POLICY secure_return_no_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO PUBLIC USING(bucket_id<>'secure-return-photos');
ALTER TABLE public.notifications DROP CONSTRAINT notifications_event_type_check,
 ADD CONSTRAINT notifications_event_type_check CHECK(event_type IN(
 'booking_requested','booking_accepted','booking_rejected','booking_cancelled','rental_completed',
 'inquiry_received','message_received','simulated_payment_recorded','simulated_refund_recorded',
 'verification_approved','verification_rejected','viewing_requested','viewing_confirmed',
 'viewing_declined','viewing_reschedule_proposed','viewing_reschedule_accepted',
 'viewing_reschedule_declined','viewing_cancelled','viewing_completed','review_published',
 'review_response_published','review_dispute_resolved','review_visibility_updated','conversation_report_resolved',
 'rental_agreement_published','rental_agreement_accepted','rental_agreement_mutual','rental_check_in','rental_check_out','secure_handover_submitted','secure_handover_ready','secure_handover_approved','secure_handover_rejected','secure_rental_released','secure_release_frozen','secure_return_submitted','secure_return_responded','secure_cancellation_requested','secure_transaction_settled'));
CREATE OR REPLACE FUNCTION erental_events.guard_secure_booking() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='INSERT' THEN NEW.secure_payment_required:=true; RETURN NEW; END IF;
 IF NEW.secure_payment_required IS DISTINCT FROM OLD.secure_payment_required THEN
  RAISE EXCEPTION 'Payment mode cannot change.' USING ERRCODE='42501'; END IF;
 IF NOT OLD.secure_payment_required THEN RETURN NEW; END IF;
 IF (NEW.price,NEW.deposit,NEW.price_period,NEW.start_date,NEW.end_date,NEW.owner_id,NEW.renter_id,NEW.listing_id)
 IS DISTINCT FROM (OLD.price,OLD.deposit,OLD.price_period,OLD.start_date,OLD.end_date,OLD.owner_id,OLD.renter_id,OLD.listing_id)
 THEN RAISE EXCEPTION 'Secure rental terms are immutable.' USING ERRCODE='42501'; END IF;
 IF OLD.status='pending' AND NEW.status='accepted' AND
 (SELECT count(*) FROM public.profiles p WHERE p.id IN(OLD.owner_id,OLD.renter_id) AND p.verified_at IS NOT NULL AND p.verified_kind IS NOT NULL)<>2
 THEN RAISE EXCEPTION 'Both parties must be verified before approval.' USING ERRCODE='42501'; END IF;
 IF NEW.status='completed' AND OLD.status<>'completed' AND NOT EXISTS(
 SELECT FROM public.secure_transaction_settlements s WHERE s.booking_id=OLD.id AND s.outcome='completed')
 THEN RAISE EXCEPTION 'Verified secure settlement required.'; END IF;
 IF NEW.status='cancelled' AND OLD.status<>'cancelled' AND (
 EXISTS(SELECT FROM public.secure_payment_obligations o JOIN public.secure_funding_events f ON f.obligation_id=o.id WHERE o.booking_id=OLD.id)
 OR EXISTS(SELECT FROM public.secure_handover_evidence WHERE booking_id=OLD.id)
 ) AND NOT EXISTS(SELECT FROM public.secure_transaction_settlements s WHERE s.booking_id=OLD.id AND s.outcome='cancelled')
 THEN RAISE EXCEPTION 'Reviewed secure cancellation required.'; END IF;
 RETURN NEW;
END $$;
-- The legacy agreement-completion gate applies to legacy bookings only.
CREATE OR REPLACE FUNCTION erental_events.guard_managed_completion() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.rental_agreements;
BEGIN
 IF OLD.secure_payment_required THEN RETURN NEW; END IF;
 IF OLD.status='accepted' AND NEW.status='completed' THEN
 SELECT * INTO a FROM public.rental_agreements WHERE booking_id=OLD.id ORDER BY version DESC LIMIT 1;
 IF FOUND AND (a.owner_accepted_at IS NULL OR a.renter_accepted_at IS NULL
 OR NOT EXISTS(SELECT FROM public.rental_handovers WHERE booking_id=OLD.id AND stage='check_out'))
 THEN RAISE EXCEPTION 'Accept the agreement and record return before completion.' USING ERRCODE='22023'; END IF;
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.submit_secure_return(p_booking uuid,p_return uuid,p_condition text,p_notes text,p_claim bigint,p_reason text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; h public.secure_handover_evidence; r public.secure_returns; path text; note text:=btrim(p_notes); reason text:=nullif(btrim(p_reason),'');
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking AND owner_id=auth.uid() FOR UPDATE;
 IF NOT FOUND OR NOT b.secure_payment_required OR b.status<>'accepted' OR p_return IS NULL OR p_condition IS NULL OR p_condition NOT IN('good','wear','existing_damage','damaged','other')
 OR note IS NULL OR char_length(note) NOT BETWEEN 1 AND 2000 OR p_claim IS NULL OR p_claim<0 OR p_claim>(coalesce(b.deposit,0)*100)::bigint
 OR char_length(reason)>1000 OR (p_claim>0 AND (p_condition<>'damaged' OR reason IS NULL))
 THEN RAISE EXCEPTION 'Return unavailable or invalid claim.' USING ERRCODE='22023'; END IF;
 SELECT * INTO r FROM public.secure_returns WHERE booking_id=b.id;
 IF FOUND THEN
  IF r.id=p_return AND r.condition=p_condition AND r.notes=note AND r.claim_centavos=p_claim AND r.claim_reason IS NOT DISTINCT FROM reason THEN RETURN r.id; END IF;
  RAISE EXCEPTION 'Return already submitted.';
 END IF;
 SELECT * INTO h FROM public.secure_handover_evidence WHERE booking_id=b.id AND review_status='approved';
 IF NOT FOUND THEN RAISE EXCEPTION 'Approved handover required.'; END IF;
 path:=b.id::text||'/'||p_return::text||'.jpg';
 IF NOT EXISTS(SELECT FROM storage.objects o WHERE o.bucket_id='secure-return-photos' AND o.name=path AND o.metadata->>'mimetype'='image/jpeg'
 AND CASE WHEN o.metadata->>'size' ~ '^[0-9]{1,8}$' THEN (o.metadata->>'size')::bigint BETWEEN 4 AND 5242880 ELSE false END)
 THEN RAISE EXCEPTION 'Private return photograph not confirmed.'; END IF;
 INSERT INTO public.secure_returns(id,booking_id,handover_id,photo_path,condition,notes,claim_centavos,claim_reason) VALUES(p_return,b.id,h.id,path,p_condition,note,p_claim,reason);
 PERFORM erental_events.emit(b.renter_id,'renter','secure_return_submitted',b.id,p_return);
 RETURN p_return;
END $$;
CREATE FUNCTION public.respond_secure_return(p_booking uuid,p_return uuid,p_response text,p_note text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; r public.secure_returns; note text:=nullif(btrim(p_note),'');
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking AND renter_id=auth.uid() FOR UPDATE;
 IF NOT FOUND OR b.status<>'accepted' OR p_response IS NULL OR p_response NOT IN('accept','dispute')
 OR char_length(note)>1000 OR (p_response='dispute' AND note IS NULL) THEN RAISE EXCEPTION 'Return response unavailable.' USING ERRCODE='42501'; END IF;
 SELECT * INTO r FROM public.secure_returns WHERE booking_id=b.id AND id=p_return FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Return unavailable.'; END IF;
 IF r.renter_response IS NOT NULL THEN
  IF r.renter_response=p_response AND r.response_note IS NOT DISTINCT FROM note THEN RETURN; END IF;
  RAISE EXCEPTION 'Response already recorded.';
 END IF;
 UPDATE public.secure_returns SET renter_response=p_response,response_note=note,responded_at=clock_timestamp() WHERE id=r.id;
 -- A contested condition or claim freezes later rental releases immediately.
 IF p_response='dispute' THEN
  INSERT INTO public.secure_release_holds(booking_id,requested_by,reason) VALUES(b.id,b.renter_id,note) ON CONFLICT(booking_id) DO NOTHING;
 END IF;
 PERFORM erental_events.emit(b.owner_id,'owner','secure_return_responded',b.id,r.id);
END $$;
CREATE FUNCTION public.request_secure_cancellation(p_booking uuid,p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; x public.secure_cancellation_requests; actor uuid:=auth.uid(); note text:=btrim(p_reason);
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking AND actor IN(owner_id,renter_id) FOR UPDATE;
 IF NOT FOUND OR NOT b.secure_payment_required OR b.status<>'accepted' OR note IS NULL OR char_length(note) NOT BETWEEN 1 AND 1000
 OR EXISTS(SELECT FROM public.secure_handover_evidence WHERE booking_id=b.id) THEN RAISE EXCEPTION 'Pre-handover cancellation unavailable.'; END IF;
 SELECT * INTO x FROM public.secure_cancellation_requests WHERE booking_id=b.id;
 IF FOUND THEN
  IF x.requested_by=actor OR x.confirmed_at IS NOT NULL THEN RETURN; END IF;
  UPDATE public.secure_cancellation_requests SET confirmed_at=clock_timestamp(),confirmed_by=actor,confirmation_note=note WHERE booking_id=b.id;
 ELSE INSERT INTO public.secure_cancellation_requests(booking_id,requested_by,reason) VALUES(b.id,actor,note); END IF;
 -- Block new release/checkout activity as soon as cancellation requested.
 INSERT INTO public.secure_release_holds(booking_id,requested_by,reason) VALUES(b.id,actor,note) ON CONFLICT(booking_id) DO NOTHING;
 PERFORM erental_events.emit(CASE WHEN actor=b.owner_id THEN b.renter_id ELSE b.owner_id END,CASE WHEN actor=b.owner_id THEN 'renter' ELSE 'owner' END,'secure_cancellation_requested',b.id,b.id);
END $$;

-- One terminal decision, exact accounting, no payout reversal. For disputed
-- rent or missing return acknowledgment, fail closed for manual resolution.
CREATE FUNCTION public.finalize_secure_transaction(p_booking uuid,p_outcome text,p_deduction bigint,p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; r public.secure_returns; s public.secure_transaction_settlements; actor uuid:=auth.uid(); note text:=btrim(p_reason); dep bigint:=0;
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking FOR UPDATE;
 IF NOT FOUND OR NOT public.is_admin() OR actor IS NULL OR actor IN(b.owner_id,b.renter_id) OR NOT b.secure_payment_required
 OR p_outcome IS NULL OR p_outcome NOT IN('completed','cancelled') OR p_deduction IS NULL OR p_deduction<0 OR note IS NULL OR char_length(note) NOT BETWEEN 1 AND 1000
 THEN RAISE EXCEPTION 'Settlement unavailable.' USING ERRCODE='42501'; END IF;
 SELECT * INTO s FROM public.secure_transaction_settlements WHERE booking_id=b.id;
 IF FOUND THEN
  IF s.outcome=p_outcome AND s.reviewer_id=actor AND s.reason=note AND p_deduction=(SELECT coalesce(sum(deduction_centavos),0) FROM public.secure_terminal_allocations WHERE booking_id=b.id) THEN RETURN; END IF;
  RAISE EXCEPTION 'Already settled.';
 END IF;
 IF b.status<>'accepted' OR EXISTS(SELECT FROM public.simulated_payments WHERE booking_id=b.id)
 OR EXISTS(SELECT FROM public.secure_checkout_attempts t JOIN public.secure_payment_obligations o ON o.id=t.obligation_id WHERE o.booking_id=b.id AND t.status='pending')
 OR EXISTS(SELECT FROM public.secure_payment_obligations o JOIN public.secure_funding_events f ON f.obligation_id=o.id WHERE o.booking_id=b.id
 AND (f.amount_centavos<>o.amount_centavos OR NOT EXISTS(SELECT FROM public.secure_checkout_attempts t WHERE t.id=f.sandbox_reference AND t.obligation_id=o.id AND t.status='succeeded' AND t.amount_centavos=o.amount_centavos)))
 OR EXISTS(SELECT FROM public.secure_payment_obligations o JOIN public.secure_rental_releases l ON l.obligation_id=o.id WHERE o.booking_id=b.id AND (o.kind<>'rental' OR l.amount_centavos<>o.amount_centavos))
 OR EXISTS(SELECT FROM public.secure_checkout_attempts t JOIN public.secure_payment_obligations o ON o.id=t.obligation_id WHERE o.booking_id=b.id AND t.status='succeeded' AND NOT EXISTS(SELECT FROM public.secure_funding_events f WHERE f.obligation_id=o.id AND f.sandbox_reference=t.id))
 THEN RAISE EXCEPTION 'Payment records require reconciliation.'; END IF;
 IF p_outcome='cancelled' THEN
  IF p_deduction<>0 OR NOT EXISTS(SELECT FROM public.secure_cancellation_requests WHERE booking_id=b.id AND confirmed_at IS NOT NULL AND requested_by IN(b.owner_id,b.renter_id) AND confirmed_by IN(b.owner_id,b.renter_id) AND confirmed_by<>requested_by)
  OR EXISTS(SELECT FROM public.secure_handover_evidence WHERE booking_id=b.id)
  OR EXISTS(SELECT FROM public.secure_payment_obligations o JOIN public.secure_rental_releases l ON l.obligation_id=o.id WHERE o.booking_id=b.id)
  THEN RAISE EXCEPTION 'Mutual no-handover cancellation required.'; END IF;
 ELSE
  SELECT * INTO r FROM public.secure_returns WHERE booking_id=b.id AND renter_response IS NOT NULL;
  IF NOT FOUND OR b.end_date>(now() AT TIME ZONE 'Asia/Manila')::date
  OR NOT EXISTS(SELECT FROM public.secure_handover_evidence h WHERE h.id=r.handover_id AND h.booking_id=b.id AND h.review_status='approved')
  OR NOT EXISTS(SELECT FROM public.secure_payment_obligations WHERE booking_id=b.id AND kind='rental')
  OR EXISTS(SELECT FROM public.secure_payment_obligations o WHERE o.booking_id=b.id AND NOT EXISTS(SELECT FROM public.rental_agreements a WHERE a.id=o.agreement_id AND a.booking_id=b.id AND a.secure_contract IS NOT NULL AND a.owner_accepted_at IS NOT NULL AND a.renter_accepted_at IS NOT NULL))
  OR NOT EXISTS(SELECT FROM public.rental_agreements a WHERE a.booking_id=b.id AND a.secure_contract IS NOT NULL AND (a.secure_contract->>'rental_centavos')::bigint=(SELECT coalesce(sum(o.amount_centavos),0) FROM public.secure_payment_obligations o WHERE o.booking_id=b.id AND o.kind='rental'))
  OR EXISTS(SELECT FROM public.secure_payment_obligations o WHERE o.booking_id=b.id AND NOT EXISTS(SELECT FROM public.secure_funding_events f WHERE f.obligation_id=o.id))
  OR EXISTS(SELECT FROM public.secure_payment_obligations o WHERE o.booking_id=b.id AND o.kind='rental' AND NOT EXISTS(SELECT FROM public.secure_rental_releases l WHERE l.obligation_id=o.id))
  THEN RAISE EXCEPTION 'Verified return, ended rental and all rental releases required.'; END IF;
  SELECT coalesce(sum(o.amount_centavos),0) INTO dep FROM public.secure_payment_obligations o WHERE o.booking_id=b.id AND o.kind='deposit';
  IF dep<>(coalesce(b.deposit,0)*100)::bigint OR p_deduction>dep OR p_deduction>r.claim_centavos OR (p_deduction>0 AND (r.renter_response<>'accept' OR r.condition<>'damaged'))
  THEN RAISE EXCEPTION 'Deduction is not supported by accepted evidence.'; END IF;
 END IF;
 INSERT INTO public.secure_transaction_settlements(booking_id,outcome,return_id,reviewer_id,reason) VALUES(b.id,p_outcome,CASE WHEN p_outcome='completed' THEN r.id ELSE NULL END,actor,note);
 INSERT INTO public.secure_terminal_allocations(obligation_id,booking_id,refund_centavos,deduction_centavos)
 SELECT o.id,b.id,f.amount_centavos-CASE WHEN p_outcome='completed' THEN p_deduction ELSE 0 END,CASE WHEN p_outcome='completed' THEN p_deduction ELSE 0 END
 FROM public.secure_payment_obligations o JOIN public.secure_funding_events f ON f.obligation_id=o.id
 WHERE o.booking_id=b.id AND (p_outcome='cancelled' OR o.kind='deposit')
 AND NOT EXISTS(SELECT FROM public.secure_rental_releases l WHERE l.obligation_id=o.id);
 UPDATE public.bookings SET status=p_outcome WHERE id=b.id;
 PERFORM erental_events.emit(b.owner_id,'owner','secure_transaction_settled',b.id,b.id);
 PERFORM erental_events.emit(b.renter_id,'renter','secure_transaction_settled',b.id,b.id);
END $$;

CREATE FUNCTION public.secure_settlement_queue(p_page integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 IF NOT public.is_admin() OR auth.uid() IS NULL OR p_page IS NULL OR p_page NOT BETWEEN 0 AND 10000 THEN RAISE EXCEPTION 'Review unavailable.' USING ERRCODE='42501'; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.booking_id),'[]'::jsonb) INTO result FROM (
 SELECT b.id AS booking_id,l.title,b.end_date,to_jsonb(r) AS return_record,to_jsonb(c) AS cancellation,
 CASE WHEN h.id IS NULL THEN NULL ELSE jsonb_build_object('photo_path',h.photo_path,'condition',h.condition,'notes',h.notes,'confirmed_at',h.owner_confirmed_at) END AS original_handover,
 (SELECT x.reason FROM public.secure_release_holds x WHERE x.booking_id=b.id) AS hold_reason,
 (SELECT coalesce(sum(f.amount_centavos),0) FROM public.secure_payment_obligations o JOIN public.secure_funding_events f ON f.obligation_id=o.id WHERE o.booking_id=b.id) AS funded,
 (SELECT coalesce(sum(x.amount_centavos),0) FROM public.secure_payment_obligations o JOIN public.secure_rental_releases x ON x.obligation_id=o.id WHERE o.booking_id=b.id) AS released,
 (SELECT count(*) FROM public.secure_checkout_attempts t JOIN public.secure_payment_obligations o ON o.id=t.obligation_id WHERE o.booking_id=b.id AND t.status='pending') AS pending_attempts
 FROM public.bookings b LEFT JOIN public.listings l ON l.id=b.listing_id
 LEFT JOIN public.secure_returns r ON r.booking_id=b.id LEFT JOIN public.secure_cancellation_requests c ON c.booking_id=b.id
 LEFT JOIN public.secure_handover_evidence h ON h.id=r.handover_id AND h.booking_id=b.id
 WHERE b.secure_payment_required AND b.status='accepted' AND auth.uid() NOT IN(b.owner_id,b.renter_id)
 AND (r.renter_response IS NOT NULL OR c.confirmed_at IS NOT NULL)
 ORDER BY b.id LIMIT 25 OFFSET p_page*25) q;
 RETURN result;
END $$;
-- Prevent new attempts or handovers during cancellation negotiation. Existing
-- pending callbacks must reconcile before terminal cancellation.
CREATE FUNCTION erental_events.guard_checkout_cancellation() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT FROM public.secure_payment_obligations o JOIN public.secure_cancellation_requests c ON c.booking_id=o.booking_id WHERE o.id=NEW.obligation_id)
 THEN RAISE EXCEPTION 'Cancellation under review.'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER checkout_cancellation_gate BEFORE INSERT ON public.secure_checkout_attempts FOR EACH ROW EXECUTE FUNCTION erental_events.guard_checkout_cancellation();
CREATE FUNCTION erental_events.guard_handover_cancellation() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT FROM public.secure_cancellation_requests WHERE booking_id=NEW.booking_id) THEN RAISE EXCEPTION 'Cancellation under review.'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER handover_cancellation_gate BEFORE INSERT ON public.secure_handover_evidence FOR EACH ROW EXECUTE FUNCTION erental_events.guard_handover_cancellation();
REVOKE ALL ON FUNCTION public.submit_secure_return(uuid,uuid,text,text,bigint,text),public.respond_secure_return(uuid,uuid,text,text),public.request_secure_cancellation(uuid,text),public.finalize_secure_transaction(uuid,text,bigint,text),public.secure_settlement_queue(integer),erental_events.guard_checkout_cancellation(),erental_events.guard_handover_cancellation() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.submit_secure_return(uuid,uuid,text,text,bigint,text),public.respond_secure_return(uuid,uuid,text,text),public.request_secure_cancellation(uuid,text),public.finalize_secure_transaction(uuid,text,bigint,text),public.secure_settlement_queue(integer) TO authenticated;
COMMIT;
