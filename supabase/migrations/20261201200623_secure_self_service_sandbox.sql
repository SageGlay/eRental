-- PROPOSAL: disposable staging only. Generate a versioned migration after rehearsal.
-- No new public user grants; the actor is supplied ONLY by a trusted server
-- after verifying the caller's Supabase Auth token. Never accept actor/amount
-- from the browser. Preserve existing signed callback and ledger semantics.
BEGIN;
CREATE FUNCTION public.complete_self_service_sandbox(p_actor uuid,p_session uuid,p_attempt uuid,p_outcome text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE t public.secure_checkout_attempts; o public.secure_payment_obligations; b public.bookings; a public.rental_agreements;
BEGIN
 IF p_actor IS NULL OR p_session IS NULL OR p_attempt IS NULL OR p_outcome IS NULL OR p_outcome NOT IN ('succeeded','failed') OR NOT EXISTS(SELECT FROM auth.sessions WHERE id=p_session AND user_id=p_actor AND (not_after IS NULL OR not_after>clock_timestamp())) THEN
  RAISE EXCEPTION 'Checkout unavailable.' USING ERRCODE='42501';
 END IF;
 SELECT * INTO t FROM public.secure_checkout_attempts WHERE id=p_attempt;
 IF NOT FOUND THEN RAISE EXCEPTION 'Checkout unavailable.' USING ERRCODE='42501'; END IF;
 SELECT * INTO o FROM public.secure_payment_obligations WHERE id=t.obligation_id;
 SELECT * INTO b FROM public.bookings WHERE id=o.booking_id AND renter_id=p_actor FOR UPDATE;
 IF NOT FOUND OR NOT b.secure_payment_required THEN RAISE EXCEPTION 'Checkout unavailable.' USING ERRCODE='42501'; END IF;
 SELECT * INTO t FROM public.secure_checkout_attempts WHERE id=p_attempt FOR UPDATE;
 IF NOT FOUND OR t.obligation_id IS DISTINCT FROM o.id OR t.currency IS DISTINCT FROM 'PHP' OR t.amount_centavos IS DISTINCT FROM o.amount_centavos THEN
  RAISE EXCEPTION 'Checkout requires reconciliation.' USING ERRCODE='40001';
 END IF;
 -- An exact replay returns the already-recorded outcome, even if the booking
 -- has since settled. Conflicting outcomes do not change historical records.
 IF t.status IN ('succeeded','failed') THEN
  IF t.status=p_outcome AND EXISTS(SELECT FROM erental_events.sandbox_checkout_callbacks e WHERE e.attempt_id=t.id AND e.outcome=t.status AND e.amount_centavos=o.amount_centavos)
   AND (t.status='failed' OR EXISTS(SELECT FROM public.secure_funding_events e WHERE e.obligation_id=o.id AND e.sandbox_reference=t.id AND e.amount_centavos=o.amount_centavos))
  THEN RETURN t.status; END IF;
  RAISE EXCEPTION 'Checkout requires reconciliation.' USING ERRCODE='40001';
 END IF;
 IF t.status<>'pending' OR b.status<>'accepted'
 OR EXISTS(SELECT FROM public.secure_transaction_settlements WHERE booking_id=b.id)
 OR EXISTS(SELECT FROM public.secure_cancellation_requests WHERE booking_id=b.id)
 OR EXISTS(SELECT FROM public.secure_dispute_cases WHERE booking_id=b.id AND status<>'resolved')
 OR EXISTS(SELECT FROM public.secure_release_holds WHERE booking_id=b.id)
 OR erental_events.marketplace_suspended(b.renter_id) OR erental_events.marketplace_suspended(b.owner_id)
 THEN RAISE EXCEPTION 'Checkout unavailable.' USING ERRCODE='42501'; END IF;
 SELECT * INTO a FROM public.rental_agreements WHERE id=o.agreement_id AND booking_id=b.id;
 IF NOT FOUND OR a.secure_contract IS NULL OR a.secure_contract->>'mode' IS DISTINCT FROM 'sandbox_only'
 OR a.owner_accepted_at IS NULL OR a.renter_accepted_at IS NULL
 OR (SELECT count(*) FROM public.profiles p WHERE p.id IN (b.owner_id,b.renter_id) AND p.verified_at IS NOT NULL AND p.verified_kind IS NOT NULL)<>2
 THEN RAISE EXCEPTION 'Checkout unavailable.' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT FROM public.secure_funding_events WHERE obligation_id=o.id)
 OR (o.kind='rental' AND o.installment_no>1 AND EXISTS(
 SELECT FROM public.secure_payment_obligations prior WHERE prior.booking_id=b.id
 AND (prior.kind='deposit' OR (prior.kind='rental' AND prior.installment_no<o.installment_no))
 AND NOT EXISTS(SELECT FROM public.secure_funding_events f WHERE f.obligation_id=prior.id)))
 THEN RAISE EXCEPTION 'Checkout requires reconciliation.' USING ERRCODE='40001'; END IF;
 -- Booking and attempt locks match the existing resolver's order.
 -- A stable event reference, not a caller-supplied event or amount.
 PERFORM public.resolve_sandbox_checkout(t.id,t.id,p_outcome,o.amount_centavos,'PHP');
 RETURN p_outcome;
END $$;
REVOKE ALL ON FUNCTION public.complete_self_service_sandbox(uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.complete_self_service_sandbox(uuid,uuid,uuid,text) TO service_role;
COMMIT;
