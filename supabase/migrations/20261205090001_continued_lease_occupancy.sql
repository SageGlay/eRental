BEGIN;

-- Existing evidence is physical. A continued-occupancy record has its own
-- participants, dates, signed successor agreement and original custody link,
-- but never a new handover photo or a claim that the item was returned.
ALTER TABLE public.secure_handover_evidence
  ALTER COLUMN photo_path DROP NOT NULL,
  ALTER COLUMN condition DROP NOT NULL,
  ADD COLUMN method text NOT NULL DEFAULT 'physical',
  ADD COLUMN continuation_from uuid REFERENCES public.secure_handover_evidence(id) ON DELETE RESTRICT,
  ADD CONSTRAINT secure_custody_evidence_method CHECK (
    (method = 'physical' AND continuation_from IS NULL AND photo_path IS NOT NULL AND condition IS NOT NULL)
    OR (method = 'continued_occupancy' AND continuation_from IS NOT NULL AND continuation_from <> id
        AND photo_path IS NULL AND condition IS NULL)
  );

ALTER TABLE public.secure_transaction_settlements
  ADD COLUMN continuation_id uuid UNIQUE REFERENCES public.secure_handover_evidence(id) ON DELETE RESTRICT,
  DROP CONSTRAINT secure_transaction_settlements_check,
  ADD CONSTRAINT secure_settlement_completion_evidence CHECK (
    (outcome = 'cancelled' AND return_id IS NULL AND continuation_id IS NULL)
    OR (outcome = 'completed' AND num_nonnulls(return_id, continuation_id) = 1)
  );

-- The physical handover RPCs and photo policies share this gate. Existing
-- physical evidence can finish review. A genuinely returned, settled source
-- can also be followed by a fresh physical transfer.
CREATE OR REPLACE FUNCTION erental_events.secure_handover_ready(p_booking uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT FROM public.bookings b
    WHERE b.id = p_booking
      AND (now() AT TIME ZONE 'Asia/Manila')::date BETWEEN b.start_date AND b.end_date
      AND erental_events.secure_handover_funded(b.id)
      AND (b.renewal_of IS NULL
        OR EXISTS (SELECT FROM public.secure_transaction_settlements s WHERE s.booking_id = b.renewal_of
          AND s.outcome = 'completed' AND s.return_id IS NOT NULL)
        OR EXISTS (SELECT FROM public.secure_handover_evidence h WHERE h.booking_id = b.id
          AND h.method = 'physical' AND h.review_status <> 'rejected'))
      AND NOT EXISTS (SELECT FROM public.secure_handover_evidence h WHERE h.booking_id = b.id
        AND h.method = 'continued_occupancy' AND h.review_status <> 'rejected')
  );
$$;

-- The two bookings are locked by callers during every write. Eligibility
-- and financial checks are shared, while review uses stored consent times.
CREATE FUNCTION erental_events.lease_continuation_basis(next_term public.bookings, prior public.bookings)
RETURNS uuid LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT h.id
  FROM public.secure_handover_evidence h
  JOIN public.secure_handover_decisions d ON d.evidence_id = h.id AND d.decision = 'approved'
  JOIN public.rental_agreements a ON a.id = h.agreement_id AND a.booking_id = prior.id
  WHERE h.booking_id = prior.id AND h.review_status = 'approved'
    AND h.renter_ack_at IS NOT NULL AND h.owner_confirmed_at IS NOT NULL
    AND a.secure_contract->'lease_billing' = prior.lease_snapshot
    AND (a.secure_contract->>'deposit_centavos')::bigint = (coalesce(prior.deposit, 0) * 100)::bigint
    AND prior.id = next_term.renewal_of AND prior.status = 'accepted'
    AND (prior.listing_id, prior.owner_id, prior.renter_id, prior.end_date + 1)
        = (next_term.listing_id, next_term.owner_id, next_term.renter_id, next_term.start_date)
    AND next_term.lease_snapshot->>'pricing_version' = 'calendar_month_v1'
    AND erental_events.lease_renewal_source_eligible(prior, false)
    AND erental_events.secure_handover_funded(next_term.id)
    AND erental_events.secure_recovery_balanced(prior.id)
    AND erental_events.secure_recovery_balanced(next_term.id)
    AND NOT EXISTS (SELECT FROM public.secure_release_holds x WHERE x.booking_id = next_term.id)
    AND NOT EXISTS (SELECT FROM public.secure_cancellation_requests x WHERE x.booking_id = next_term.id)
    AND NOT EXISTS (SELECT FROM public.secure_dispute_cases x
      WHERE x.booking_id IN (prior.id, next_term.id) AND x.status <> 'resolved')
    AND NOT EXISTS (SELECT FROM public.secure_checkout_attempts t JOIN public.secure_payment_obligations o ON o.id = t.obligation_id
      WHERE o.booking_id IN (prior.id, next_term.id) AND t.status = 'pending')
    AND NOT EXISTS (SELECT FROM public.secure_payment_obligations o WHERE o.booking_id = prior.id
      AND (NOT EXISTS (SELECT FROM public.secure_funding_events f WHERE f.obligation_id = o.id)
        OR (o.kind = 'rental' AND NOT EXISTS (SELECT FROM public.secure_rental_releases l WHERE l.obligation_id = o.id))))
    AND NOT EXISTS (SELECT FROM public.bookings b WHERE b.listing_id = next_term.listing_id AND b.id <> next_term.id
      AND b.status = 'accepted' AND b.stay && next_term.stay);
$$;

CREATE FUNCTION erental_events.lease_continuation_confirmed_in_term(
  term public.bookings, evidence public.secure_handover_evidence
) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT coalesce(
    evidence.method = 'continued_occupancy'
    AND (evidence.owner_confirmed_at AT TIME ZONE 'Asia/Manila')::date BETWEEN term.start_date AND term.end_date
    AND (evidence.renter_ack_at AT TIME ZONE 'Asia/Manila')::date BETWEEN term.start_date AND term.end_date,
    false
  );
$$;

CREATE FUNCTION public.lease_continuation_status(p_booking uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  next_term public.bookings;
  prior public.bookings;
  evidence public.secure_handover_evidence;
BEGIN
  SELECT * INTO next_term FROM public.bookings b
  WHERE b.id = p_booking AND auth.uid() IN (b.owner_id, b.renter_id) AND b.renewal_of IS NOT NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Lease continuation unavailable.' USING ERRCODE = '42501'; END IF;
  SELECT * INTO prior FROM public.bookings WHERE id = next_term.renewal_of;
  SELECT * INTO evidence FROM public.secure_handover_evidence h
  WHERE h.booking_id = next_term.id AND h.review_status <> 'rejected';

  RETURN jsonb_build_object(
    'method', CASE WHEN evidence.id IS NOT NULL THEN evidence.method
      WHEN EXISTS (SELECT FROM public.secure_transaction_settlements s
        WHERE s.booking_id = prior.id AND s.outcome = 'completed' AND s.return_id IS NOT NULL) THEN 'physical'
      ELSE 'continued_occupancy' END,
    'eligible', erental_events.lease_continuation_basis(next_term, prior) IS NOT NULL
      AND ((now() AT TIME ZONE 'Asia/Manila')::date BETWEEN next_term.start_date AND next_term.end_date
        OR erental_events.lease_continuation_confirmed_in_term(next_term, evidence)),
    'hold', EXISTS (SELECT FROM public.secure_release_holds x WHERE x.booking_id = next_term.id),
    'deposit_centavos', (coalesce(prior.deposit, 0) * 100)::bigint,
    'evidence', CASE WHEN evidence.method = 'continued_occupancy' THEN jsonb_build_object(
      'id', evidence.id, 'review_status', evidence.review_status, 'submitted_at', evidence.submitted_at,
      'renter_ack_at', evidence.renter_ack_at, 'owner_confirmed_at', evidence.owner_confirmed_at
    ) END
  );
END;
$$;

CREATE FUNCTION public.acknowledge_lease_continuation(p_booking uuid, p_evidence uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  next_term public.bookings;
  prior public.bookings;
  evidence public.secure_handover_evidence;
  prior_evidence uuid;
  next_agreement uuid;
  acknowledged_at timestamptz;
  actor uuid := auth.uid();
BEGIN
  SELECT * INTO next_term FROM public.bookings b
  WHERE b.id = p_booking AND actor IN (b.owner_id, b.renter_id) AND b.renewal_of IS NOT NULL FOR UPDATE;
  IF NOT FOUND OR p_evidence IS NULL THEN
    RAISE EXCEPTION 'Lease continuation unavailable.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO evidence FROM public.secure_handover_evidence h
  WHERE h.id = p_evidence AND h.booking_id = next_term.id AND h.method = 'continued_occupancy';
  IF FOUND AND (actor = next_term.owner_id OR evidence.renter_ack_at IS NOT NULL) THEN RETURN evidence.id; END IF;
  BEGIN
    SELECT * INTO prior FROM public.bookings WHERE id = next_term.renewal_of FOR UPDATE NOWAIT;
  EXCEPTION WHEN lock_not_available THEN
    RAISE EXCEPTION 'The prior lease is being updated. Refresh and try again.' USING ERRCODE = '40001';
  END;
  prior_evidence := erental_events.lease_continuation_basis(next_term, prior);
  acknowledged_at := clock_timestamp();
  IF prior_evidence IS NULL OR (acknowledged_at AT TIME ZONE 'Asia/Manila')::date
    NOT BETWEEN next_term.start_date AND next_term.end_date THEN
    RAISE EXCEPTION 'Both leases must qualify and the original term must be fully reconciled.' USING ERRCODE = '22023';
  END IF;

  IF actor = next_term.owner_id THEN
    IF EXISTS (SELECT FROM public.secure_handover_evidence h
      WHERE h.booking_id = next_term.id AND h.review_status <> 'rejected') THEN
      RAISE EXCEPTION 'An acknowledgment already exists. Refresh the rental record.' USING ERRCODE = '40001';
    END IF;
    SELECT a.id INTO STRICT next_agreement FROM public.rental_agreements a WHERE a.booking_id = next_term.id;
    INSERT INTO public.secure_handover_evidence (id, booking_id, agreement_id, notes, method, continuation_from, submitted_at)
    VALUES (p_evidence, next_term.id, next_agreement,
      'The renter retains possession. Both participants must agree to a full simulated refund of the original deposit. The successor deposit remains separate.',
      'continued_occupancy', prior_evidence, acknowledged_at);
  ELSE
    IF evidence.id IS NULL OR evidence.review_status <> 'pending' OR evidence.continuation_from <> prior_evidence THEN
      RAISE EXCEPTION 'Review the current acknowledgment before confirming.' USING ERRCODE = '40001';
    END IF;
    -- The owner gave consent at submission. This records renter consent and
    -- makes the existing independent review queue eligible in the same write.
    UPDATE public.secure_handover_evidence SET renter_ack_at = acknowledged_at, owner_confirmed_at = submitted_at
    WHERE id = evidence.id;
  END IF;
  RETURN p_evidence;
END;
$$;

CREATE FUNCTION erental_events.settle_continued_predecessor(p_booking uuid, p_evidence uuid, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  next_term public.bookings;
  prior public.bookings;
  evidence public.secure_handover_evidence;
  reviewer uuid := auth.uid();
BEGIN
  SELECT * INTO next_term FROM public.bookings WHERE id = p_booking FOR UPDATE;
  IF NOT FOUND OR NOT public.is_admin() OR reviewer IS NULL OR reviewer IN (next_term.owner_id, next_term.renter_id) THEN
    RAISE EXCEPTION 'Independent review required.' USING ERRCODE = '42501';
  END IF;
  BEGIN
    SELECT * INTO prior FROM public.bookings WHERE id = next_term.renewal_of FOR UPDATE NOWAIT;
  EXCEPTION WHEN lock_not_available THEN
    RAISE EXCEPTION 'The prior lease changed during review. Refresh and try again.' USING ERRCODE = '40001';
  END;
  SELECT * INTO evidence FROM public.secure_handover_evidence h
  WHERE h.id = p_evidence AND h.booking_id = next_term.id AND h.method = 'continued_occupancy' AND h.review_status = 'approved'
    AND h.renter_ack_at IS NOT NULL AND h.owner_confirmed_at IS NOT NULL
    AND EXISTS (SELECT FROM public.secure_handover_decisions d WHERE d.evidence_id = h.id
      AND d.reviewer_id = reviewer AND d.decision = 'approved');
  IF NOT FOUND OR evidence.continuation_from IS DISTINCT FROM erental_events.lease_continuation_basis(next_term, prior) THEN
    RAISE EXCEPTION 'Continuation eligibility or financial reconciliation changed.' USING ERRCODE = '40001';
  END IF;

  INSERT INTO public.secure_transaction_settlements (booking_id, outcome, continuation_id, reviewer_id, reason)
  VALUES (prior.id, 'completed', evidence.id, reviewer, p_reason);
  INSERT INTO public.secure_terminal_allocations (obligation_id, booking_id, refund_centavos, deduction_centavos)
  SELECT o.id, prior.id, f.amount_centavos, 0
  FROM public.secure_payment_obligations o JOIN public.secure_funding_events f ON f.obligation_id = o.id
  WHERE o.booking_id = prior.id AND o.kind = 'deposit';
  UPDATE public.bookings SET status = 'completed' WHERE id = prior.id;
  PERFORM erental_events.emit(prior.owner_id, 'owner', 'secure_transaction_settled', prior.id, prior.id);
  PERFORM erental_events.emit(prior.renter_id, 'renter', 'secure_transaction_settled', prior.id, prior.id);
END;
$$;

REVOKE ALL ON FUNCTION erental_events.lease_continuation_basis(public.bookings, public.bookings),
  erental_events.lease_continuation_confirmed_in_term(public.bookings, public.secure_handover_evidence),
  erental_events.settle_continued_predecessor(uuid, uuid, text),
  public.lease_continuation_status(uuid), public.acknowledge_lease_continuation(uuid, uuid)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lease_continuation_status(uuid), public.acknowledge_lease_continuation(uuid, uuid)
TO authenticated;

CREATE OR REPLACE FUNCTION public.review_secure_handover(p_booking uuid,p_evidence uuid,p_decision text,p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; h public.secure_handover_evidence; d public.secure_handover_decisions; first_id uuid; note text:=btrim(p_reason); actor uuid:=auth.uid(); event text;
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking FOR UPDATE;
 IF NOT FOUND OR NOT public.is_admin() OR actor IS NULL OR actor IN(b.owner_id,b.renter_id) OR NOT b.secure_payment_required OR b.status<>'accepted'
 OR p_decision IS NULL OR p_decision NOT IN('approved','rejected') OR note IS NULL OR char_length(note) NOT BETWEEN 1 AND 1000
 THEN RAISE EXCEPTION 'Review unavailable.' USING ERRCODE='42501'; END IF;
 SELECT * INTO h FROM public.secure_handover_evidence WHERE id=p_evidence AND booking_id=b.id FOR UPDATE;
 IF NOT FOUND OR ((h.owner_confirmed_at IS NULL OR h.renter_ack_at IS NULL)
   AND NOT (p_decision='rejected' AND h.method='continued_occupancy' AND EXISTS (
    SELECT FROM public.secure_transaction_settlements s WHERE s.booking_id=b.renewal_of AND s.return_id IS NOT NULL
   ))) THEN RAISE EXCEPTION 'Both acknowledgments required.'; END IF;
 SELECT * INTO d FROM public.secure_handover_decisions WHERE evidence_id=h.id;
 IF FOUND THEN
  IF d.reviewer_id=actor AND d.decision=p_decision AND d.reason=note THEN RETURN; END IF;
  RAISE EXCEPTION 'Evidence already reviewed.' USING ERRCODE='40001';
 END IF;
 IF h.review_status<>'pending' THEN RAISE EXCEPTION 'Evidence is no longer pending.'; END IF;
 IF p_decision='approved' THEN
  IF NOT erental_events.secure_handover_funded(b.id)
   OR (CASE WHEN h.method = 'continued_occupancy' THEN NOT erental_events.lease_continuation_confirmed_in_term(b,h)
     ELSE (greatest(h.owner_confirmed_at, h.renter_ack_at) AT TIME ZONE 'Asia/Manila')::date NOT BETWEEN b.start_date AND b.end_date END)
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
 IF p_decision='approved' THEN
  IF h.method='continued_occupancy' THEN
   PERFORM erental_events.settle_continued_predecessor(b.id,h.id,note);
  END IF;
  PERFORM erental_events.record_secure_rental_release(b.id,first_id,h.id,note);
 END IF;
 -- Continuation has separate audit provenance. Do not announce a new transfer.
 IF h.method='continued_occupancy' THEN RETURN; END IF;
 event:=CASE WHEN p_decision='approved' THEN 'secure_handover_approved' ELSE 'secure_handover_rejected' END;
 PERFORM erental_events.emit(b.owner_id,'owner',event,b.id,h.id);
 PERFORM erental_events.emit(b.renter_id,'renter',event,b.id,h.id);
END $$;

CREATE OR REPLACE FUNCTION public.secure_handover_queue(p_page integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 IF NOT public.is_admin() OR auth.uid() IS NULL OR p_page IS NULL OR p_page NOT BETWEEN 0 AND 10000 THEN RAISE EXCEPTION 'Review unavailable.' USING ERRCODE='42501'; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.owner_confirmed_at,q.id),'[]'::jsonb) INTO result FROM (
 SELECT h.id,h.booking_id,h.photo_path,h.condition,h.notes,h.submitted_at,h.renter_ack_at,h.owner_confirmed_at,h.review_status,
 h.method,h.continuation_from,prior.start_date AS prior_start_date,prior.end_date AS prior_end_date,
 CASE WHEN h.method='continued_occupancy' THEN erental_events.lease_continuation_confirmed_in_term(b,h)
   AND erental_events.lease_continuation_basis(b,prior) = h.continuation_from END AS continuation_eligible,
 CASE WHEN h.method='continued_occupancy' THEN (coalesce(prior.deposit,0)*100)::bigint END AS prior_deposit_centavos,
 a.secure_contract->>'listing_title' AS title,b.start_date,b.end_date,
 EXISTS(SELECT FROM public.secure_release_holds x WHERE x.booking_id=b.id) AS frozen,
 (SELECT x.reason FROM public.secure_release_holds x WHERE x.booking_id=b.id) AS hold_reason,
 coalesce((SELECT jsonb_agg(jsonb_build_object('id',o.id,'installment_no',o.installment_no,'amount_centavos',o.amount_centavos,'due_date',o.due_date)
 ORDER BY o.installment_no) FROM public.secure_payment_obligations o JOIN public.secure_funding_events f ON f.obligation_id=o.id
 JOIN public.secure_checkout_attempts t ON t.id=f.sandbox_reference AND t.obligation_id=o.id AND t.status='succeeded'
 WHERE o.booking_id=b.id AND o.kind='rental' AND o.agreement_id=h.agreement_id AND o.due_date<=(now() AT TIME ZONE 'Asia/Manila')::date
 AND NOT EXISTS(SELECT FROM public.secure_rental_releases r WHERE r.obligation_id=o.id)), '[]'::jsonb) AS due_releases
 FROM public.secure_handover_evidence h JOIN public.bookings b ON b.id=h.booking_id JOIN public.rental_agreements a ON a.id=h.agreement_id
 LEFT JOIN public.bookings prior ON prior.id=b.renewal_of
 WHERE (h.owner_confirmed_at IS NOT NULL OR (
   h.method='continued_occupancy' AND EXISTS (SELECT FROM public.secure_transaction_settlements s
     WHERE s.booking_id=b.renewal_of AND s.return_id IS NOT NULL)
 ))
 AND h.review_status IN('pending','approved') AND b.status='accepted' AND auth.uid() NOT IN(b.owner_id,b.renter_id)
 ORDER BY h.owner_confirmed_at,h.id LIMIT 25 OFFSET p_page*25) q;
 RETURN result;
END $$;

-- A documented assertion of continuing custody requires investigation. It
-- cannot be closed through the no-transfer refund path, even if the other
-- participant has not acknowledged or the submission was rejected.
CREATE OR REPLACE FUNCTION erental_events.block_open_case_settlement()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF EXISTS (SELECT FROM public.secure_dispute_cases c WHERE c.booking_id=NEW.booking_id AND c.status<>'resolved') THEN
    RAISE EXCEPTION 'Resolve the open dispute before settlement.';
  END IF;
  IF NEW.outcome = 'cancelled' AND NOT NEW.negotiated
    AND EXISTS (SELECT FROM public.secure_handover_evidence h WHERE h.booking_id=NEW.booking_id AND h.method='continued_occupancy') THEN
    RAISE EXCEPTION 'Recorded occupancy requires independent investigation and reviewed resolution.';
  END IF;
  RETURN NEW;
END;
$$;

COMMIT;
