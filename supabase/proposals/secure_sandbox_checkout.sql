-- REVIEW PROPOSAL ONLY: after secure_online_contracts.sql. No real payment provider.
BEGIN;
DO $$ BEGIN
 IF to_regclass('public.secure_funding_events') IS NULL OR
 to_regprocedure('erental_events.record_sandbox_funding(uuid,uuid,bigint)') IS NULL
 THEN RAISE EXCEPTION 'Secure contract foundation required.'; END IF;
END $$;
CREATE TABLE public.secure_checkout_attempts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 obligation_id uuid NOT NULL REFERENCES public.secure_payment_obligations(id) ON DELETE RESTRICT,
 request_id uuid NOT NULL UNIQUE,
 amount_centavos bigint NOT NULL CHECK(amount_centavos BETWEEN 1 AND 999999999999),
 currency text NOT NULL DEFAULT 'PHP' CHECK(currency='PHP'),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN('pending','succeeded','failed','cancelled')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 resolved_at timestamptz,
 CHECK((status='pending')=(resolved_at IS NULL))
);
CREATE UNIQUE INDEX secure_checkout_active ON public.secure_checkout_attempts(obligation_id)
 WHERE status IN('pending','succeeded');
CREATE INDEX secure_checkout_history ON public.secure_checkout_attempts(obligation_id,created_at);
CREATE TABLE erental_events.sandbox_checkout_callbacks (
 event_id uuid PRIMARY KEY,
 attempt_id uuid NOT NULL UNIQUE REFERENCES public.secure_checkout_attempts(id) ON DELETE RESTRICT,
 outcome text NOT NULL CHECK(outcome IN('succeeded','failed')),
 amount_centavos bigint NOT NULL CHECK(amount_centavos BETWEEN 1 AND 999999999999),
 received_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.secure_checkout_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE erental_events.sandbox_checkout_callbacks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.secure_checkout_attempts,erental_events.sandbox_checkout_callbacks FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.secure_checkout_attempts TO authenticated;
CREATE POLICY checkout_participant_read ON public.secure_checkout_attempts FOR SELECT TO authenticated
 USING(EXISTS(SELECT FROM public.secure_payment_obligations o JOIN public.bookings b ON b.id=o.booking_id
 WHERE o.id=obligation_id AND auth.uid() IN(b.renter_id,b.owner_id)));

CREATE FUNCTION public.begin_sandbox_checkout(p_obligation uuid,p_request uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o public.secure_payment_obligations; b public.bookings; a public.rental_agreements; t public.secure_checkout_attempts;
BEGIN
 SELECT * INTO o FROM public.secure_payment_obligations WHERE id=p_obligation;
 IF NOT FOUND OR p_request IS NULL THEN RAISE EXCEPTION 'Checkout unavailable.' USING ERRCODE='42501'; END IF;
 SELECT * INTO b FROM public.bookings WHERE id=o.booking_id AND renter_id=auth.uid() FOR UPDATE;
 IF NOT FOUND OR NOT b.secure_payment_required OR b.status<>'accepted' THEN RAISE EXCEPTION 'Checkout unavailable.' USING ERRCODE='42501'; END IF;
 SELECT * INTO a FROM public.rental_agreements WHERE id=o.agreement_id AND booking_id=b.id;
 IF NOT FOUND OR a.secure_contract IS NULL OR a.owner_accepted_at IS NULL OR a.renter_accepted_at IS NULL
 THEN RAISE EXCEPTION 'Mutually accepted contract required.' USING ERRCODE='22023'; END IF;
 IF (SELECT count(*) FROM public.profiles p WHERE p.id IN(b.owner_id,b.renter_id)
 AND p.verified_at IS NOT NULL AND p.verified_kind IS NOT NULL)<>2 THEN RAISE EXCEPTION 'Participant verification required.' USING ERRCODE='42501'; END IF;
 SELECT * INTO t FROM public.secure_checkout_attempts WHERE request_id=p_request;
 IF FOUND THEN
  IF t.obligation_id=p_obligation THEN RETURN t.id; END IF;
  RAISE EXCEPTION 'Checkout reference unavailable.' USING ERRCODE='23505';
 END IF;
 IF EXISTS(SELECT FROM public.secure_funding_events WHERE obligation_id=o.id)
 THEN RAISE EXCEPTION 'Obligation already funded.' USING ERRCODE='22023'; END IF;
 SELECT * INTO t FROM public.secure_checkout_attempts WHERE obligation_id=o.id AND status='pending';
 IF FOUND THEN RETURN t.id; END IF;
 IF o.kind='rental' AND o.installment_no>1 AND EXISTS(
 SELECT FROM public.secure_payment_obligations prior WHERE prior.booking_id=b.id
 AND (prior.kind='deposit' OR (prior.kind='rental' AND prior.installment_no<o.installment_no))
 AND NOT EXISTS(SELECT FROM public.secure_funding_events f WHERE f.obligation_id=prior.id))
 THEN RAISE EXCEPTION 'Fund the deposit and earlier installments first.' USING ERRCODE='22023'; END IF;
 INSERT INTO public.secure_checkout_attempts(obligation_id,request_id,amount_centavos)
 VALUES(o.id,p_request,o.amount_centavos) RETURNING * INTO t;
 RETURN t.id;
END $$;

-- Called only by a trusted sandbox backend after signature verification.
-- This endpoint is never granted to renter, owner or application admin roles.
CREATE FUNCTION public.resolve_sandbox_checkout(p_attempt uuid,p_event uuid,p_outcome text,p_amount bigint,p_currency text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE t public.secure_checkout_attempts; o public.secure_payment_obligations; b public.bookings; e erental_events.sandbox_checkout_callbacks;
BEGIN
 IF p_event IS NULL OR p_outcome IS NULL OR p_outcome NOT IN('succeeded','failed') OR p_currency IS DISTINCT FROM 'PHP'
 THEN RAISE EXCEPTION 'Invalid sandbox event.' USING ERRCODE='22023'; END IF;
 SELECT * INTO t FROM public.secure_checkout_attempts WHERE id=p_attempt;
 IF NOT FOUND THEN RAISE EXCEPTION 'Checkout unavailable.'; END IF;
 SELECT * INTO o FROM public.secure_payment_obligations WHERE id=t.obligation_id;
 SELECT * INTO b FROM public.bookings WHERE id=o.booking_id FOR UPDATE;
 SELECT * INTO t FROM public.secure_checkout_attempts WHERE id=p_attempt FOR UPDATE;
 IF p_amount IS DISTINCT FROM t.amount_centavos OR p_amount IS DISTINCT FROM o.amount_centavos
 THEN RAISE EXCEPTION 'Amount mismatch.' USING ERRCODE='22023'; END IF;
 SELECT * INTO e FROM erental_events.sandbox_checkout_callbacks WHERE event_id=p_event;
 IF FOUND THEN
  IF e.attempt_id=t.id AND e.outcome=p_outcome AND e.amount_centavos=p_amount THEN RETURN; END IF;
  RAISE EXCEPTION 'Conflicting event replay.' USING ERRCODE='23505';
 END IF;
 IF t.status<>'pending' OR NOT b.secure_payment_required OR b.status<>'accepted'
 THEN RAISE EXCEPTION 'Checkout requires reconciliation.' USING ERRCODE='40001'; END IF;
 IF p_outcome='succeeded' THEN
  PERFORM erental_events.record_sandbox_funding(o.id,t.id,p_amount);
 END IF;
 INSERT INTO erental_events.sandbox_checkout_callbacks(event_id,attempt_id,outcome,amount_centavos)
 VALUES(p_event,t.id,p_outcome,p_amount);
 UPDATE public.secure_checkout_attempts SET status=p_outcome,resolved_at=clock_timestamp() WHERE id=t.id;
END $$;

-- No automatic expiration: an uncertain outcome must be reconciled, not retried
-- as a second payment. Cancelled unpaid bookings close pending attempts.
CREATE FUNCTION erental_events.cancel_secure_checkout() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF OLD.status IS DISTINCT FROM NEW.status AND NEW.status='cancelled' THEN
  UPDATE public.secure_checkout_attempts t SET status='cancelled',resolved_at=clock_timestamp()
  FROM public.secure_payment_obligations o WHERE t.obligation_id=o.id AND o.booking_id=NEW.id AND t.status='pending';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER secure_checkout_cancel AFTER UPDATE OF status ON public.bookings
 FOR EACH ROW EXECUTE FUNCTION erental_events.cancel_secure_checkout();
REVOKE ALL ON FUNCTION public.begin_sandbox_checkout(uuid,uuid),public.resolve_sandbox_checkout(uuid,uuid,text,bigint,text),erental_events.cancel_secure_checkout() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.begin_sandbox_checkout(uuid,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_sandbox_checkout(uuid,uuid,text,bigint,text) TO service_role;
COMMIT;
