-- REVIEW PROPOSAL ONLY. Requires reconciled predecessor migrations and staging rehearsal.
BEGIN;
DO $$
BEGIN
 IF to_regprocedure('erental_events.emit(uuid,text,text,uuid,uuid)') IS NULL
 OR to_regprocedure('public.simulate_payment(uuid)') IS NULL
 OR to_regclass('public.rental_application_events') IS NULL
 OR NOT EXISTS(SELECT FROM pg_catalog.pg_class WHERE oid='storage.objects'::regclass AND relrowsecurity)
 OR has_any_column_privilege('authenticated','public.simulated_payments','INSERT,UPDATE')
 OR has_any_column_privilege('anon','public.simulated_payments','SELECT,INSERT,UPDATE')
 THEN RAISE EXCEPTION 'Verify predecessor and payment contracts first.'; END IF;
END $$;
CREATE TABLE public.rental_payment_instructions (
 booking_id uuid PRIMARY KEY REFERENCES public.bookings(id) ON DELETE RESTRICT,
 method text NOT NULL CHECK(method IN('cash','ewallet','bank_transfer')),
 instructions text NOT NULL CHECK(char_length(instructions) BETWEEN 1 AND 1000),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE public.rental_payment_proofs (
 id uuid PRIMARY KEY,
 booking_id uuid NOT NULL REFERENCES public.rental_payment_instructions(booking_id) ON DELETE RESTRICT,
 document_path text NOT NULL UNIQUE,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN('pending','confirmed','rejected','cancelled')),
 decision_note text CHECK(char_length(decision_note)<=500),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 decided_at timestamptz,
 CHECK(document_path=booking_id::text||'/'||id::text||'.pdf'),
 CHECK((status='pending')=(decided_at IS NULL))
);
CREATE UNIQUE INDEX rental_one_active_proof ON public.rental_payment_proofs(booking_id) WHERE status IN('pending','confirmed');
CREATE INDEX rental_proof_history ON public.rental_payment_proofs(booking_id,created_at DESC);
ALTER TABLE public.rental_payment_instructions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rental_payment_proofs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rental_payment_instructions,public.rental_payment_proofs FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.rental_payment_instructions,public.rental_payment_proofs TO authenticated;
CREATE POLICY rental_payment_instructions_participants ON public.rental_payment_instructions FOR SELECT TO authenticated
 USING(EXISTS(SELECT FROM public.bookings b WHERE b.id=booking_id AND auth.uid() IN(b.owner_id,b.renter_id)));
CREATE POLICY rental_payment_proofs_participants ON public.rental_payment_proofs FOR SELECT TO authenticated
 USING(EXISTS(SELECT FROM public.bookings b WHERE b.id=booking_id AND auth.uid() IN(b.owner_id,b.renter_id)));

INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
VALUES('rental-payment-proofs','rental-payment-proofs',false,5242880,ARRAY['application/pdf']);
-- Only the renter can upload; both participants may read a linked immutable proof.
CREATE POLICY payment_proof_upload ON storage.objects FOR INSERT TO authenticated WITH CHECK(
 bucket_id='rental-payment-proofs' AND EXISTS(SELECT FROM public.bookings b JOIN public.rental_payment_instructions i ON i.booking_id=b.id
 WHERE b.id::text=split_part(name,'/',1) AND b.renter_id=auth.uid() AND b.status='accepted'
 AND name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}[.]pdf$'));
CREATE POLICY payment_proof_read ON storage.objects FOR SELECT TO authenticated USING(
 bucket_id='rental-payment-proofs' AND EXISTS(SELECT FROM public.rental_payment_proofs p JOIN public.bookings b ON b.id=p.booking_id
 WHERE p.document_path=name AND auth.uid() IN(b.owner_id,b.renter_id)));
CREATE POLICY payment_proof_insert_boundary ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK(
 bucket_id<>'rental-payment-proofs' OR EXISTS(SELECT FROM public.bookings b JOIN public.rental_payment_instructions i ON i.booking_id=b.id
 WHERE b.id::text=split_part(name,'/',1) AND b.renter_id=auth.uid() AND b.status='accepted'
 AND name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}[.]pdf$'));
CREATE POLICY payment_proof_read_boundary ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated USING(
 bucket_id<>'rental-payment-proofs' OR EXISTS(SELECT FROM public.rental_payment_proofs p JOIN public.bookings b ON b.id=p.booking_id
 WHERE p.document_path=name AND auth.uid() IN(b.owner_id,b.renter_id)));
CREATE POLICY payment_proof_anon_insert ON storage.objects AS RESTRICTIVE FOR INSERT TO anon WITH CHECK(bucket_id<>'rental-payment-proofs');
CREATE POLICY payment_proof_anon_read ON storage.objects AS RESTRICTIVE FOR SELECT TO anon USING(bucket_id<>'rental-payment-proofs');
CREATE POLICY payment_proof_no_replace ON storage.objects AS RESTRICTIVE FOR UPDATE TO PUBLIC USING(bucket_id<>'rental-payment-proofs') WITH CHECK(bucket_id<>'rental-payment-proofs');
CREATE POLICY payment_proof_no_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO PUBLIC USING(bucket_id<>'rental-payment-proofs');

-- Extend existing vocabulary without changing earlier producers.
ALTER TABLE public.notifications DROP CONSTRAINT notifications_event_type_check,
 ADD CONSTRAINT notifications_event_type_check CHECK(event_type IN(
 'booking_requested','booking_accepted','booking_rejected','booking_cancelled','rental_completed',
 'inquiry_received','message_received','simulated_payment_recorded','simulated_refund_recorded',
 'verification_approved','verification_rejected','viewing_requested','viewing_confirmed',
 'viewing_declined','viewing_reschedule_proposed','viewing_reschedule_accepted',
 'viewing_reschedule_declined','viewing_cancelled','viewing_completed','review_published',
 'review_response_published','review_dispute_resolved','review_visibility_updated','conversation_report_resolved',
 'rental_agreement_published','rental_agreement_accepted','rental_agreement_mutual','rental_check_in','rental_check_out',
 'payment_instructions_available','payment_proof_submitted','payment_proof_confirmed','payment_proof_rejected'));

CREATE FUNCTION public.configure_rental_payment(p_booking uuid,p_method text,p_instructions text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; existing public.rental_payment_instructions; note text:=btrim(p_instructions);
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking AND owner_id=auth.uid() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Rental unavailable.' USING ERRCODE='42501'; END IF;
 IF p_method IS NULL OR p_method NOT IN('cash','ewallet','bank_transfer') OR note IS NULL OR char_length(note) NOT BETWEEN 1 AND 1000
 THEN RAISE EXCEPTION 'Choose a simulated method and instructions.' USING ERRCODE='22023'; END IF;
 SELECT * INTO existing FROM public.rental_payment_instructions WHERE booking_id=b.id;
 IF FOUND THEN
  IF existing.method=p_method AND existing.instructions=note THEN RETURN; END IF;
  RAISE EXCEPTION 'Published instructions are immutable.' USING ERRCODE='22023';
 END IF;
 IF b.status<>'accepted' OR EXISTS(SELECT FROM public.simulated_payments WHERE booking_id=b.id)
 THEN RAISE EXCEPTION 'Only unpaid confirmed bookings are eligible.' USING ERRCODE='22023'; END IF;
 INSERT INTO public.rental_payment_instructions(booking_id,method,instructions) VALUES(b.id,p_method,note);
 PERFORM erental_events.emit(b.renter_id,'renter','payment_instructions_available',b.id,b.id);
END $$;

CREATE FUNCTION public.submit_rental_payment_proof(p_booking uuid,p_proof uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; existing public.rental_payment_proofs; path text;
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking AND renter_id=auth.uid() FOR UPDATE;
 IF NOT FOUND OR p_proof IS NULL THEN RAISE EXCEPTION 'Rental unavailable.' USING ERRCODE='42501'; END IF;
 SELECT * INTO existing FROM public.rental_payment_proofs WHERE id=p_proof;
 IF FOUND THEN
  IF existing.booking_id=b.id THEN RETURN existing.id; END IF;
  RAISE EXCEPTION 'Proof reference unavailable.' USING ERRCODE='23505';
 END IF;
 IF b.status<>'accepted' OR NOT EXISTS(SELECT FROM public.rental_payment_instructions WHERE booking_id=b.id)
 OR EXISTS(SELECT FROM public.simulated_payments WHERE booking_id=b.id)
 THEN RAISE EXCEPTION 'Proof submission unavailable.' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT FROM public.rental_payment_proofs WHERE booking_id=b.id AND status IN('pending','confirmed'))
 THEN RAISE EXCEPTION 'A proof is already awaiting review or confirmed.' USING ERRCODE='23505'; END IF;
 path:=b.id::text||'/'||p_proof::text||'.pdf';
 IF NOT EXISTS(SELECT FROM storage.objects o WHERE o.bucket_id='rental-payment-proofs' AND o.name=path
 AND o.metadata->>'mimetype'='application/pdf' AND CASE WHEN (o.metadata->>'size') ~ '^[0-9]{1,8}$' THEN (o.metadata->>'size')::bigint BETWEEN 5 AND 5242880 ELSE false END)
 THEN RAISE EXCEPTION 'Private PDF upload could not be confirmed.' USING ERRCODE='22023'; END IF;
 INSERT INTO public.rental_payment_proofs(id,booking_id,document_path) VALUES(p_proof,b.id,path);
 PERFORM erental_events.emit(b.owner_id,'owner','payment_proof_submitted',b.id,p_proof);
 RETURN p_proof;
END $$;

-- Every payment insert locks the same booking row as configuration, review and
-- cancellation. A legacy simulation cannot bypass the proof-enabled mode.
CREATE FUNCTION erental_events.guard_proof_payment_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings;
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=NEW.booking_id FOR UPDATE;
 IF NOT FOUND OR b.status<>'accepted' OR NEW.payer_id IS DISTINCT FROM b.renter_id
 THEN RAISE EXCEPTION 'Payment unavailable.' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT FROM public.rental_payment_instructions WHERE booking_id=b.id) AND
 (auth.uid() IS DISTINCT FROM b.owner_id OR NOT EXISTS(SELECT FROM public.rental_payment_proofs WHERE booking_id=b.id AND status='confirmed'))
 THEN RAISE EXCEPTION 'Use the owner-reviewed simulated payment workflow.' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER proof_payment_insert_guard BEFORE INSERT ON public.simulated_payments
 FOR EACH ROW EXECUTE FUNCTION erental_events.guard_proof_payment_insert();

CREATE FUNCTION public.review_rental_payment_proof(p_booking uuid,p_proof uuid,p_decision text,p_note text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; proof public.rental_payment_proofs; note text:=nullif(btrim(p_note),''); days integer; units numeric; rental numeric;
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking AND owner_id=auth.uid() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Rental unavailable.' USING ERRCODE='42501'; END IF;
 SELECT * INTO proof FROM public.rental_payment_proofs WHERE id=p_proof AND booking_id=b.id FOR UPDATE;
 IF NOT FOUND OR p_decision IS NULL OR p_decision NOT IN('confirmed','rejected') OR char_length(note)>500
 OR (p_decision='rejected' AND note IS NULL)
 THEN RAISE EXCEPTION 'Provide a valid review decision.' USING ERRCODE='22023'; END IF;
 IF proof.status=p_decision AND proof.decision_note IS NOT DISTINCT FROM note THEN RETURN; END IF;
 IF b.status<>'accepted' OR proof.status<>'pending' OR EXISTS(SELECT FROM public.simulated_payments WHERE booking_id=b.id)
 THEN RAISE EXCEPTION 'Review no longer available.' USING ERRCODE='40001'; END IF;
 UPDATE public.rental_payment_proofs SET status=p_decision,decision_note=note,decided_at=clock_timestamp() WHERE id=proof.id;
 IF p_decision='confirmed' THEN
  days:=b.end_date-b.start_date+1;
  units:=CASE b.price_period WHEN 'hour' THEN days*24 WHEN 'day' THEN days WHEN 'week' THEN ceil(days/7.0)
   WHEN 'month' THEN ceil(days/30.0) WHEN 'year' THEN ceil(days/365.0) ELSE NULL END;
  rental:=b.price*units;
  IF rental IS NULL OR rental<0 OR rental>9999999999.99 THEN RAISE EXCEPTION 'Rental charge unavailable.' USING ERRCODE='22023'; END IF;
  INSERT INTO public.simulated_payments(booking_id,payer_id,kind,amount,status) VALUES(b.id,b.renter_id,'rental',rental,'simulated_paid');
  IF b.deposit>0 THEN INSERT INTO public.simulated_payments(booking_id,payer_id,kind,amount,status) VALUES(b.id,b.renter_id,'deposit',b.deposit,'simulated_paid'); END IF;
 END IF;
 PERFORM erental_events.emit(b.renter_id,'renter',CASE WHEN p_decision='confirmed' THEN 'payment_proof_confirmed' ELSE 'payment_proof_rejected' END,b.id,proof.id);
END $$;

CREATE FUNCTION erental_events.close_pending_payment_proof() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF OLD.status='accepted' AND NEW.status IN('cancelled','completed') THEN
  UPDATE public.rental_payment_proofs SET status='cancelled',decided_at=clock_timestamp(),decision_note='Rental closed before review'
   WHERE booking_id=NEW.id AND status='pending';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER rental_payment_proof_close AFTER UPDATE OF status ON public.bookings
 FOR EACH ROW EXECUTE FUNCTION erental_events.close_pending_payment_proof();
REVOKE ALL ON FUNCTION public.configure_rental_payment(uuid,text,text),public.submit_rental_payment_proof(uuid,uuid),public.review_rental_payment_proof(uuid,uuid,text,text),erental_events.guard_proof_payment_insert(),erental_events.close_pending_payment_proof() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.configure_rental_payment(uuid,text,text),public.submit_rental_payment_proof(uuid,uuid),public.review_rental_payment_proof(uuid,uuid,text,text) TO authenticated;
COMMIT;
