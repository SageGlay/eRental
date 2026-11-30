-- REVIEW PROPOSAL ONLY. Rehearse after rental_installment_ledger.sql.
BEGIN;
DO $$ BEGIN
 IF to_regclass('public.rental_payment_obligations') IS NULL
 OR to_regclass('public.rental_handovers') IS NULL
 OR to_regprocedure('erental_events.emit(uuid,text,text,uuid,uuid)') IS NULL
 OR to_regprocedure('erental_events.close_installment_ledger()') IS NULL
 THEN RAISE EXCEPTION 'Verify predecessor contracts before deposit settlement.'; END IF;
END $$;

CREATE TABLE public.rental_deposit_settlements (
 booking_id uuid PRIMARY KEY REFERENCES public.bookings(id) ON DELETE RESTRICT,
 deposit_centavos bigint NOT NULL CHECK(deposit_centavos BETWEEN 1 AND 999999999999),
 proposed_deduction_centavos bigint NOT NULL CHECK(proposed_deduction_centavos>=0),
 reason text CHECK(char_length(reason) BETWEEN 1 AND 1000),
 checkout_id uuid REFERENCES public.rental_handovers(id) ON DELETE RESTRICT,
 status text NOT NULL CHECK(status IN('proposed','disputed','settled')),
 final_deduction_centavos bigint,
 dispute_note text CHECK(char_length(dispute_note) BETWEEN 1 AND 1000),
 proposed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 disputed_at timestamptz,
 settled_at timestamptz,
 settled_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
 CHECK(proposed_deduction_centavos<=deposit_centavos),
 CHECK(proposed_deduction_centavos=0 OR (reason IS NOT NULL AND checkout_id IS NOT NULL)),
 CHECK((status='settled')=(final_deduction_centavos IS NOT NULL)),
 CHECK((status='settled')=(settled_at IS NOT NULL)),
 CHECK((status='settled')=(settled_by IS NOT NULL)),
 CHECK(final_deduction_centavos IS NULL OR final_deduction_centavos IN(0,proposed_deduction_centavos)),
 CHECK((disputed_at IS NULL)=(dispute_note IS NULL)),
 CHECK(status<>'disputed' OR disputed_at IS NOT NULL)
);
ALTER TABLE public.rental_deposit_settlements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rental_deposit_settlements FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.rental_deposit_settlements TO authenticated;
CREATE POLICY deposit_participant_read ON public.rental_deposit_settlements FOR SELECT TO authenticated
 USING(EXISTS(SELECT FROM public.bookings b WHERE b.id=booking_id AND auth.uid() IN(b.owner_id,b.renter_id)));

ALTER TABLE public.notifications DROP CONSTRAINT notifications_event_type_check,
 ADD CONSTRAINT notifications_event_type_check CHECK(event_type IN(
 'booking_requested','booking_accepted','booking_rejected','booking_cancelled','rental_completed',
 'inquiry_received','message_received','simulated_payment_recorded','simulated_refund_recorded',
 'verification_approved','verification_rejected','viewing_requested','viewing_confirmed',
 'viewing_declined','viewing_reschedule_proposed','viewing_reschedule_accepted',
 'viewing_reschedule_declined','viewing_cancelled','viewing_completed','review_published',
 'review_response_published','review_dispute_resolved','review_visibility_updated','conversation_report_resolved',
 'rental_agreement_published','rental_agreement_accepted','rental_agreement_mutual','rental_check_in','rental_check_out',
 'payment_instructions_available','payment_proof_submitted','payment_proof_confirmed','payment_proof_rejected','deposit_settlement_proposed','deposit_settlement_disputed','deposit_settlement_finalized'));

-- Deposit funds are represented by exactly one existing source, never both.
-- Internal helper is not callable by ordinary clients.
CREATE FUNCTION erental_events.deposit_payment_state(p_booking uuid)
RETURNS TABLE(required_centavos bigint,paid_centavos bigint,refunded boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; o public.rental_payment_obligations; p public.simulated_payments; required bigint;
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking;
 IF NOT FOUND THEN RAISE EXCEPTION 'Rental unavailable.' USING ERRCODE='22023'; END IF;
 required:=(coalesce(b.deposit,0)*100)::bigint;
 IF EXISTS(SELECT FROM public.rental_payment_obligations WHERE booking_id=b.id) THEN
  IF EXISTS(SELECT FROM public.simulated_payments WHERE booking_id=b.id) THEN RAISE EXCEPTION 'Mixed payment modes require reconciliation.'; END IF;
  SELECT * INTO o FROM public.rental_payment_obligations WHERE booking_id=b.id AND kind='deposit';
  IF (required>0 AND NOT FOUND) OR (o.id IS NOT NULL AND o.amount_centavos<>required)
  THEN RAISE EXCEPTION 'Deposit amount requires reconciliation.'; END IF;
  IF o.id IS NOT NULL AND o.paid_at IS NOT NULL THEN
   RETURN QUERY SELECT required,o.amount_centavos,o.refunded_at IS NOT NULL; RETURN;
  END IF;
 ELSE
  SELECT * INTO p FROM public.simulated_payments WHERE booking_id=b.id AND kind='deposit';
  IF FOUND THEN
   IF p.payer_id IS DISTINCT FROM b.renter_id OR (p.amount*100)::bigint<>required OR p.status NOT IN('simulated_paid','simulated_refunded')
   THEN RAISE EXCEPTION 'Deposit amount requires reconciliation.'; END IF;
   RETURN QUERY SELECT required,required,p.status='simulated_refunded'; RETURN;
  END IF;
 END IF;
 RETURN QUERY SELECT required,0::bigint,false;
END $$;
CREATE FUNCTION public.rental_deposit_summary(p_booking uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; state record; s public.rental_deposit_settlements;
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking AND auth.uid() IN(owner_id,renter_id);
 IF NOT FOUND THEN RAISE EXCEPTION 'Rental unavailable.' USING ERRCODE='42501'; END IF;
 SELECT * INTO state FROM erental_events.deposit_payment_state(b.id);
 SELECT * INTO s FROM public.rental_deposit_settlements WHERE booking_id=b.id;
 IF s.booking_id IS NOT NULL AND (b.status<>'completed' OR state.refunded OR s.deposit_centavos<>state.paid_centavos)
 THEN RAISE EXCEPTION 'Deposit settlement requires reconciliation.'; END IF;
 IF b.status='cancelled' AND state.paid_centavos>0 AND NOT state.refunded THEN RAISE EXCEPTION 'Cancellation refund requires reconciliation.'; END IF;
 IF b.status<>'cancelled' AND state.refunded THEN RAISE EXCEPTION 'Unexpected deposit refund.'; END IF;
 RETURN jsonb_build_object('booking_status',b.status,'required_centavos',state.required_centavos,'paid_centavos',state.paid_centavos,
 'refunded',state.refunded,'settlement',CASE WHEN s.booking_id IS NULL THEN NULL ELSE to_jsonb(s) END,
 'deduction_allowed',b.status='completed' AND EXISTS(SELECT FROM public.rental_handovers h WHERE h.booking_id=b.id AND h.stage='check_out' AND h.condition='damaged'));
END $$;

CREATE FUNCTION public.propose_rental_deposit(p_booking uuid,p_deduction_centavos bigint,p_reason text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; state record; s public.rental_deposit_settlements; checkout uuid; note text:=nullif(btrim(p_reason),'');
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking AND owner_id=auth.uid() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Rental unavailable.' USING ERRCODE='42501'; END IF;
 SELECT * INTO state FROM erental_events.deposit_payment_state(b.id);
 IF b.status<>'completed' OR state.refunded OR state.paid_centavos<=0 OR state.required_centavos<>state.paid_centavos
 THEN RAISE EXCEPTION 'Only a paid deposit on a completed rental may be settled.' USING ERRCODE='22023'; END IF;
 IF p_deduction_centavos IS NULL OR p_deduction_centavos<0 OR p_deduction_centavos>state.paid_centavos OR char_length(note)>1000
 OR (p_deduction_centavos>0 AND note IS NULL)
 THEN RAISE EXCEPTION 'Enter a valid deduction and reason.' USING ERRCODE='22023'; END IF;
 SELECT * INTO s FROM public.rental_deposit_settlements WHERE booking_id=b.id FOR UPDATE;
 IF FOUND THEN
  IF s.proposed_deduction_centavos=p_deduction_centavos AND s.reason IS NOT DISTINCT FROM note THEN RETURN; END IF;
  RAISE EXCEPTION 'Deposit settlement already exists.' USING ERRCODE='40001';
 END IF;
 IF p_deduction_centavos>0 THEN
  SELECT id INTO checkout FROM public.rental_handovers WHERE booking_id=b.id AND stage='check_out' AND condition='damaged';
  IF NOT FOUND THEN RAISE EXCEPTION 'A damaged-condition check-out is required for a deduction.' USING ERRCODE='22023'; END IF;
 END IF;
 INSERT INTO public.rental_deposit_settlements(booking_id,deposit_centavos,proposed_deduction_centavos,reason,checkout_id,status,final_deduction_centavos,settled_at,settled_by)
 VALUES(b.id,state.paid_centavos,p_deduction_centavos,note,checkout,CASE WHEN p_deduction_centavos=0 THEN 'settled' ELSE 'proposed' END,
 CASE WHEN p_deduction_centavos=0 THEN 0 ELSE NULL END,CASE WHEN p_deduction_centavos=0 THEN clock_timestamp() ELSE NULL END,
 CASE WHEN p_deduction_centavos=0 THEN b.owner_id ELSE NULL END);
 PERFORM erental_events.emit(b.renter_id,'renter',CASE WHEN p_deduction_centavos=0 THEN 'deposit_settlement_finalized' ELSE 'deposit_settlement_proposed' END,b.id,b.id);
END $$;

CREATE FUNCTION public.respond_rental_deposit(p_booking uuid,p_decision text,p_note text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; s public.rental_deposit_settlements; state record; note text:=nullif(btrim(p_note),''); actor uuid:=auth.uid();
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking AND actor IN(owner_id,renter_id) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Rental unavailable.' USING ERRCODE='42501'; END IF;
 IF p_decision IS NULL OR p_decision NOT IN('accept','dispute','waive') OR char_length(note)>1000
 OR (p_decision='dispute' AND note IS NULL) OR (p_decision<>'dispute' AND note IS NOT NULL)
 OR (p_decision='waive' AND actor IS DISTINCT FROM b.owner_id)
 OR (p_decision IN('accept','dispute') AND actor IS DISTINCT FROM b.renter_id)
 THEN RAISE EXCEPTION 'Invalid settlement decision.' USING ERRCODE='42501'; END IF;
 SELECT * INTO s FROM public.rental_deposit_settlements WHERE booking_id=b.id FOR UPDATE;
 IF NOT FOUND OR b.status<>'completed' THEN RAISE EXCEPTION 'Settlement unavailable.' USING ERRCODE='22023'; END IF;
 SELECT * INTO state FROM erental_events.deposit_payment_state(b.id);
 IF state.refunded OR state.paid_centavos<>s.deposit_centavos THEN RAISE EXCEPTION 'Deposit requires reconciliation.'; END IF;
 IF p_decision='dispute' AND s.status='disputed' AND s.dispute_note IS NOT DISTINCT FROM note THEN RETURN; END IF;
 IF s.status='settled' AND s.settled_by=actor AND ((p_decision='waive' AND s.final_deduction_centavos=0) OR (p_decision='accept' AND s.final_deduction_centavos=s.proposed_deduction_centavos)) THEN RETURN; END IF;
 IF (p_decision IN('accept','dispute') AND s.status<>'proposed') OR (p_decision='waive' AND s.status NOT IN('proposed','disputed'))
 THEN RAISE EXCEPTION 'Settlement changed; refresh before continuing.' USING ERRCODE='40001'; END IF;
 IF p_decision='dispute' THEN
  UPDATE public.rental_deposit_settlements SET status='disputed',dispute_note=note,disputed_at=clock_timestamp() WHERE booking_id=b.id;
  PERFORM erental_events.emit(b.owner_id,'owner','deposit_settlement_disputed',b.id,b.id);
 ELSE
  UPDATE public.rental_deposit_settlements SET status='settled',final_deduction_centavos=CASE WHEN p_decision='waive' THEN 0 ELSE s.proposed_deduction_centavos END,settled_at=clock_timestamp(),settled_by=actor WHERE booking_id=b.id;
  PERFORM erental_events.emit(CASE WHEN actor=b.owner_id THEN b.renter_id ELSE b.owner_id END,CASE WHEN actor=b.owner_id THEN 'renter' ELSE 'owner' END,'deposit_settlement_finalized',b.id,b.id);
 END IF;
END $$;
REVOKE ALL ON FUNCTION erental_events.deposit_payment_state(uuid),public.rental_deposit_summary(uuid),public.propose_rental_deposit(uuid,bigint,text),public.respond_rental_deposit(uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.rental_deposit_summary(uuid),public.propose_rental_deposit(uuid,bigint,text),public.respond_rental_deposit(uuid,text,text) TO authenticated;
COMMIT;
