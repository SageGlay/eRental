-- REVIEW PROPOSAL ONLY. Install after rental_payment_proofs.sql in an isolated rehearsal.
BEGIN;
DO $$ BEGIN
 IF to_regprocedure('public.review_rental_payment_proof(uuid,uuid,text,text)') IS NULL
 OR to_regprocedure('erental_events.guard_proof_payment_insert()') IS NULL
 OR to_regclass('public.rental_payment_proofs') IS NULL
 THEN RAISE EXCEPTION 'Verify proof and booking contracts first.'; END IF;
END $$;
CREATE TABLE public.rental_payment_obligations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 booking_id uuid NOT NULL REFERENCES public.rental_payment_instructions(booking_id) ON DELETE RESTRICT,
 kind text NOT NULL CHECK(kind IN('rental','deposit')),
 installment_no integer NOT NULL CHECK(installment_no BETWEEN 0 AND 12),
 amount_centavos bigint NOT NULL CHECK(amount_centavos BETWEEN 1 AND 999999999999),
 due_date date NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 paid_at timestamptz,
 confirmed_proof_id uuid UNIQUE REFERENCES public.rental_payment_proofs(id) ON DELETE RESTRICT,
 refunded_at timestamptz,
 voided_at timestamptz,
 UNIQUE(booking_id,kind,installment_no),
 UNIQUE(id,booking_id),
 CHECK((kind='deposit' AND installment_no=0) OR (kind='rental' AND installment_no>=1)),
 CHECK((paid_at IS NULL)=(confirmed_proof_id IS NULL)),
 CHECK(refunded_at IS NULL OR paid_at IS NOT NULL),
 CHECK(voided_at IS NULL OR paid_at IS NULL)
);
ALTER TABLE public.rental_payment_obligations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rental_payment_obligations FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.rental_payment_obligations TO authenticated;
CREATE POLICY installment_participant_read ON public.rental_payment_obligations FOR SELECT TO authenticated
 USING(EXISTS(SELECT FROM public.bookings b WHERE b.id=booking_id AND auth.uid() IN(b.owner_id,b.renter_id)));
ALTER TABLE public.rental_payment_proofs ADD COLUMN obligation_id uuid,
 ADD CONSTRAINT payment_proof_obligation_fk FOREIGN KEY(obligation_id,booking_id)
 REFERENCES public.rental_payment_obligations(id,booking_id) ON DELETE RESTRICT;
DROP INDEX public.rental_one_active_proof;
CREATE UNIQUE INDEX rental_one_active_full_proof ON public.rental_payment_proofs(booking_id)
 WHERE obligation_id IS NULL AND status IN('pending','confirmed');
CREATE UNIQUE INDEX rental_one_active_installment_proof ON public.rental_payment_proofs(obligation_id)
 WHERE obligation_id IS NOT NULL AND status IN('pending','confirmed');
CREATE FUNCTION public.publish_rental_installments(p_booking uuid,p_count integer,p_down_centavos bigint DEFAULT 0)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; days integer; units numeric; total bigint; deposit_cents bigint;
 remaining bigint; i integer; base bigint; rem bigint; start_due date;
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking AND owner_id=auth.uid() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Rental unavailable.' USING ERRCODE='42501'; END IF;
 IF p_count IS NULL OR p_count NOT BETWEEN 1 AND 12 OR p_down_centavos IS NULL OR p_down_centavos<0
 THEN RAISE EXCEPTION 'Invalid payment plan.' USING ERRCODE='22023'; END IF;
 IF b.status<>'accepted' OR NOT EXISTS(SELECT FROM public.rental_payment_instructions WHERE booking_id=b.id)
 OR EXISTS(SELECT FROM public.rental_payment_proofs WHERE booking_id=b.id)
 OR EXISTS(SELECT FROM public.simulated_payments WHERE booking_id=b.id)
 OR EXISTS(SELECT FROM public.rental_payment_obligations WHERE booking_id=b.id)
 THEN RAISE EXCEPTION 'Payment plan unavailable; refresh the rental record.' USING ERRCODE='40001'; END IF;
 days:=b.end_date-b.start_date+1;
 units:=CASE b.price_period WHEN 'hour' THEN days*24 WHEN 'day' THEN days WHEN 'week' THEN ceil(days/7.0)
 WHEN 'month' THEN ceil(days/30.0) WHEN 'year' THEN ceil(days/365.0) ELSE NULL END;
 IF units IS NULL OR days<1 OR b.price*units>9999999999.99 THEN RAISE EXCEPTION 'Rental amount unavailable.' USING ERRCODE='22023'; END IF;
 total:=(b.price*units*100)::bigint;
 deposit_cents:=(coalesce(b.deposit,0)*100)::bigint;
 remaining:=total-p_down_centavos;
 -- p_count includes the down payment if present. A down payment occupies the first slot.
 IF total<1 OR p_count>days OR p_count>total OR (p_down_centavos>0 AND (p_count<2 OR remaining<p_count-1))
 THEN RAISE EXCEPTION 'Choose a valid down payment and installment count.' USING ERRCODE='22023'; END IF;
 IF p_down_centavos>0 THEN
  base:=remaining/(p_count-1); rem:=remaining%(p_count-1);
 ELSE base:=total/p_count; rem:=total%p_count; END IF;
 start_due:=b.start_date;
 FOR i IN 1..p_count LOOP
  INSERT INTO public.rental_payment_obligations(booking_id,kind,installment_no,amount_centavos,due_date)
  VALUES(b.id,'rental',i,CASE WHEN p_down_centavos>0 AND i=1 THEN p_down_centavos
   WHEN p_down_centavos>0 THEN base+CASE WHEN i-1<=rem THEN 1 ELSE 0 END
   ELSE base+CASE WHEN i<=rem THEN 1 ELSE 0 END END,
   start_due+CASE WHEN p_count=1 THEN 0 ELSE ((i-1)*(days-1))/(p_count-1) END);
 END LOOP;
 IF deposit_cents>0 THEN
  INSERT INTO public.rental_payment_obligations(booking_id,kind,installment_no,amount_centavos,due_date)
  VALUES(b.id,'deposit',0,deposit_cents,start_due);
 END IF;
END $$;

CREATE FUNCTION erental_events.guard_installment_proof() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT FROM public.rental_payment_obligations WHERE booking_id=NEW.booking_id) AND NEW.obligation_id IS NULL
 THEN RAISE EXCEPTION 'Select an installment instead of full payment.' USING ERRCODE='22023'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER installment_proof_guard BEFORE INSERT ON public.rental_payment_proofs
 FOR EACH ROW EXECUTE FUNCTION erental_events.guard_installment_proof();
-- Defense in depth for legacy simulation and the full-payment proof RPC.
CREATE FUNCTION erental_events.guard_installment_legacy_payment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM 1 FROM public.bookings WHERE id=NEW.booking_id FOR UPDATE;
 IF EXISTS(SELECT FROM public.rental_payment_obligations WHERE booking_id=NEW.booking_id)
 THEN RAISE EXCEPTION 'Installment ledger is authoritative for this booking.' USING ERRCODE='22023'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER installment_legacy_payment_guard BEFORE INSERT ON public.simulated_payments
 FOR EACH ROW EXECUTE FUNCTION erental_events.guard_installment_legacy_payment();

CREATE FUNCTION public.submit_installment_proof(p_booking uuid,p_obligation uuid,p_proof uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; o public.rental_payment_obligations; existing public.rental_payment_proofs; path text;
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking AND renter_id=auth.uid() FOR UPDATE;
 IF NOT FOUND OR p_proof IS NULL THEN RAISE EXCEPTION 'Rental unavailable.' USING ERRCODE='42501'; END IF;
 SELECT * INTO existing FROM public.rental_payment_proofs WHERE id=p_proof;
 IF FOUND THEN
  IF existing.booking_id=b.id AND existing.obligation_id=p_obligation THEN RETURN existing.id; END IF;
  RAISE EXCEPTION 'Proof reference unavailable.' USING ERRCODE='23505';
 END IF;
 SELECT * INTO o FROM public.rental_payment_obligations WHERE id=p_obligation AND booking_id=b.id FOR UPDATE;
 IF NOT FOUND OR b.status<>'accepted' OR o.paid_at IS NOT NULL OR o.voided_at IS NOT NULL
 OR EXISTS(SELECT FROM public.simulated_payments WHERE booking_id=b.id)
 OR EXISTS(SELECT FROM public.rental_payment_proofs WHERE obligation_id=o.id AND status IN('pending','confirmed'))
 THEN RAISE EXCEPTION 'Installment proof unavailable.' USING ERRCODE='22023'; END IF;
 path:=b.id::text||'/'||p_proof::text||'.pdf';
 IF NOT EXISTS(SELECT FROM storage.objects s WHERE s.bucket_id='rental-payment-proofs' AND s.name=path
 AND s.metadata->>'mimetype'='application/pdf' AND CASE WHEN (s.metadata->>'size') ~ '^[0-9]{1,8}$' THEN (s.metadata->>'size')::bigint BETWEEN 5 AND 5242880 ELSE false END)
 THEN RAISE EXCEPTION 'Private PDF upload could not be confirmed.' USING ERRCODE='22023'; END IF;
 INSERT INTO public.rental_payment_proofs(id,booking_id,obligation_id,document_path) VALUES(p_proof,b.id,o.id,path);
 PERFORM erental_events.emit(b.owner_id,'owner','payment_proof_submitted',b.id,p_proof);
 RETURN p_proof;
END $$;

CREATE OR REPLACE FUNCTION public.review_rental_payment_proof(p_booking uuid,p_proof uuid,p_decision text,p_note text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; proof public.rental_payment_proofs; note text:=nullif(btrim(p_note),''); days integer; units numeric; rental numeric; obligation public.rental_payment_obligations;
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
 IF proof.obligation_id IS NOT NULL THEN
  SELECT * INTO obligation FROM public.rental_payment_obligations WHERE id=proof.obligation_id AND booking_id=b.id FOR UPDATE;
  IF NOT FOUND OR obligation.paid_at IS NOT NULL OR obligation.voided_at IS NOT NULL
  THEN RAISE EXCEPTION 'Installment is no longer payable.' USING ERRCODE='40001'; END IF;
  IF p_decision='confirmed' THEN
   UPDATE public.rental_payment_obligations SET paid_at=clock_timestamp(), confirmed_proof_id=proof.id
    WHERE id=obligation.id;
  END IF;
 ELSIF EXISTS(SELECT FROM public.rental_payment_obligations WHERE booking_id=b.id) THEN
  RAISE EXCEPTION 'Use the installment workflow.' USING ERRCODE='22023';
 ELSIF p_decision='confirmed' THEN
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


CREATE FUNCTION erental_events.close_installment_ledger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF OLD.status='accepted' AND NEW.status='cancelled' THEN
  UPDATE public.rental_payment_obligations SET refunded_at=clock_timestamp() WHERE booking_id=NEW.id AND paid_at IS NOT NULL AND refunded_at IS NULL;
  UPDATE public.rental_payment_obligations SET voided_at=clock_timestamp() WHERE booking_id=NEW.id AND paid_at IS NULL AND voided_at IS NULL;
 ELSIF OLD.status='accepted' AND NEW.status='completed' AND EXISTS(
  SELECT FROM public.rental_payment_obligations WHERE booking_id=NEW.id AND paid_at IS NULL)
 THEN RAISE EXCEPTION 'Settle the simulated installment obligations before completion.' USING ERRCODE='22023';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER installment_ledger_close AFTER UPDATE OF status ON public.bookings
 FOR EACH ROW EXECUTE FUNCTION erental_events.close_installment_ledger();
REVOKE ALL ON FUNCTION public.publish_rental_installments(uuid,integer,bigint),public.submit_installment_proof(uuid,uuid,uuid),erental_events.guard_installment_proof(),erental_events.guard_installment_legacy_payment(),erental_events.close_installment_ledger() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.publish_rental_installments(uuid,integer,bigint),public.submit_installment_proof(uuid,uuid,uuid) TO authenticated;
COMMIT;
