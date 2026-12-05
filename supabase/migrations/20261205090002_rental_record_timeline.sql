BEGIN;

-- The event stream assembles stored facts at read time. Source RLS still
-- applies, and only participants can open this consolidated rental view.
CREATE FUNCTION public.rental_record_timeline(
  p_booking uuid,
  p_before_at timestamptz DEFAULT NULL,
  p_before_key text DEFAULT NULL
) RETURNS TABLE (
  event_key text,
  kind text,
  state text,
  actor_role text,
  reference text,
  happened_at timestamptz
)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF (p_before_at IS NULL) <> (p_before_key IS NULL)
    OR p_before_key IS NOT NULL AND (char_length(p_before_key) NOT BETWEEN 1 AND 96 OR NOT isfinite(p_before_at))
  THEN
    RAISE EXCEPTION 'Invalid rental timeline cursor.' USING ERRCODE = '22023';
  END IF;

  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT FROM public.bookings b
    WHERE b.id = p_booking AND auth.uid() IN (b.owner_id, b.renter_id)
  ) THEN
    RAISE EXCEPTION 'Rental record unavailable.' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH booking AS (
    SELECT b.id, b.owner_id, b.renter_id, b.created_at
    FROM public.bookings b WHERE b.id = p_booking
  ), events(event_key, kind, state, actor_role, reference, happened_at) AS (
    SELECT 'booking:' || b.id, 'booking_created', NULL::text, 'renter', b.id::text, b.created_at
    FROM booking b
    WHERE NOT EXISTS (
      SELECT FROM public.rental_application_events a
      WHERE a.booking_id = b.id AND a.event_kind = 'submitted'
    )

    UNION ALL
    SELECT 'application:' || a.id,
      CASE a.event_kind WHEN 'submitted' THEN 'application_submitted' ELSE 'booking_status' END,
      a.status, CASE a.event_kind WHEN 'submitted' THEN 'renter' END,
      a.booking_id::text, a.recorded_at
    FROM public.rental_application_events a WHERE a.booking_id = p_booking

    UNION ALL
    SELECT step.kind || ':' || a.id, step.kind, NULL, step.actor_role, a.id::text, step.at
    FROM public.rental_agreements a
    CROSS JOIN LATERAL (VALUES
      ('agreement_published', 'owner', a.created_at),
      ('owner_accepted', 'owner', a.owner_accepted_at),
      ('renter_accepted', 'renter', a.renter_accepted_at)
    ) step(kind, actor_role, at)
    WHERE a.booking_id = p_booking AND step.at IS NOT NULL

    UNION ALL
    SELECT 'legacy:' || h.id, h.stage, NULL,
      CASE h.recorded_by WHEN b.owner_id THEN 'owner' WHEN b.renter_id THEN 'renter' END,
      h.id::text, h.recorded_at
    FROM public.rental_handovers h JOIN booking b ON b.id = h.booking_id

    UNION ALL
    SELECT step.kind || ':' || p.id, step.kind, p.kind, step.actor_role, p.id::text, step.at
    FROM public.simulated_payments p
    CROSS JOIN LATERAL (VALUES
      ('legacy_payment', 'renter', p.created_at),
      ('legacy_refund', NULL, p.refunded_at)
    ) step(kind, actor_role, at)
    WHERE p.booking_id = p_booking AND step.at IS NOT NULL

    UNION ALL
    SELECT 'funding:' || o.id, 'funding', o.kind, NULL, o.id::text, f.funded_at
    FROM public.secure_payment_obligations o
    JOIN public.secure_funding_events f ON f.obligation_id = o.id
    WHERE o.booking_id = p_booking

    UNION ALL
    SELECT 'release:' || o.id, 'release', o.kind, 'reviewer', o.id::text, r.released_at
    FROM public.secure_payment_obligations o
    JOIN public.secure_rental_releases r ON r.obligation_id = o.id
    WHERE o.booking_id = p_booking

    UNION ALL
    SELECT step.kind || ':' || h.id, step.kind, NULL, step.actor_role, h.id::text, step.at
    FROM public.secure_handover_evidence h
    CROSS JOIN LATERAL (VALUES
      ('handover_submitted', 'owner', h.submitted_at),
      ('handover_renter_ack', 'renter', h.renter_ack_at),
      ('handover_owner_ack', 'owner', h.owner_confirmed_at)
    ) step(kind, actor_role, at)
    WHERE h.booking_id = p_booking AND step.at IS NOT NULL
      AND h.method = 'physical'

    UNION ALL
    SELECT step.kind || ':' || h.id, step.kind, NULL, step.actor_role, h.id::text, step.at
    FROM public.secure_handover_evidence h
    CROSS JOIN LATERAL (VALUES
      ('continuity_submitted', 'owner', h.submitted_at),
      ('continuity_renter_ack', 'renter', h.renter_ack_at)
    ) step(kind, actor_role, at)
    WHERE h.booking_id = p_booking AND step.at IS NOT NULL
      AND h.method = 'continued_occupancy'

    UNION ALL
    SELECT 'handover_review:' || h.id,
      CASE WHEN h.method = 'continued_occupancy' THEN 'continuity_review' ELSE 'handover_review' END,
      d.decision, 'reviewer', h.id::text, d.decided_at
    FROM public.secure_handover_evidence h
    JOIN public.secure_handover_decisions d ON d.evidence_id = h.id
    WHERE h.booking_id = p_booking

    UNION ALL
    SELECT step.kind || ':' || r.id, step.kind, step.status, step.actor_role, r.id::text, step.at
    FROM public.secure_returns r
    CROSS JOIN LATERAL (VALUES
      ('return_submitted', NULL, 'owner', r.submitted_at),
      ('return_response', r.renter_response, 'renter', r.responded_at)
    ) step(kind, status, actor_role, at)
    WHERE r.booking_id = p_booking AND step.at IS NOT NULL

    UNION ALL
    SELECT step.kind || ':' || c.booking_id, step.kind, NULL,
      CASE step.actor WHEN b.owner_id THEN 'owner' WHEN b.renter_id THEN 'renter' END,
      c.booking_id::text, step.at
    FROM public.secure_cancellation_requests c JOIN booking b ON b.id = c.booking_id
    CROSS JOIN LATERAL (VALUES
      ('cancellation_requested', c.requested_by, c.requested_at),
      ('cancellation_confirmed', c.confirmed_by, c.confirmed_at)
    ) step(kind, actor, at)
    WHERE step.at IS NOT NULL

    UNION ALL
    SELECT 'settlement:' || s.booking_id,
      CASE WHEN s.continuation_id IS NOT NULL THEN 'continuity_settlement' ELSE 'settlement' END,
      s.outcome, 'reviewer', s.booking_id::text, s.settled_at
    FROM public.secure_transaction_settlements s WHERE s.booking_id = p_booking

    UNION ALL
    SELECT step.kind || ':' || c.id, step.kind, NULL,
      CASE WHEN step.kind = 'dispute_opened'
        THEN CASE c.opened_by WHEN b.owner_id THEN 'owner' WHEN b.renter_id THEN 'renter' ELSE 'reviewer' END
      END,
      c.id::text, step.at
    FROM public.secure_dispute_cases c JOIN booking b ON b.id = c.booking_id
    CROSS JOIN LATERAL (VALUES ('dispute_opened', c.opened_at), ('dispute_resolved', c.resolved_at)) step(kind, at)
    WHERE step.at IS NOT NULL

    UNION ALL
    SELECT 'audit:' || a.id,
      CASE a.entity
        WHEN 'secure_checkout_attempts' THEN 'checkout'
        WHEN 'secure_release_holds' THEN CASE a.action WHEN 'DELETE' THEN 'hold_cleared' ELSE 'hold_recorded' END
      END,
      CASE WHEN a.entity = 'secure_checkout_attempts' THEN a.state END,
      CASE a.actor_id WHEN b.owner_id THEN 'owner' WHEN b.renter_id THEN 'renter' END,
      a.reference, a.recorded_at
    FROM public.secure_transaction_audit a JOIN booking b ON b.id = a.booking_id
    WHERE a.entity = 'secure_release_holds'
      OR a.entity = 'secure_checkout_attempts' AND a.state IN ('pending', 'failed')
  )
  SELECT e.event_key, e.kind, e.state, e.actor_role, e.reference, e.happened_at
  FROM events e
  WHERE p_before_at IS NULL OR (e.happened_at, e.event_key) < (p_before_at, p_before_key)
  ORDER BY e.happened_at DESC, e.event_key DESC
  LIMIT 26;
END $$;

REVOKE ALL ON FUNCTION public.rental_record_timeline(uuid, timestamptz, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rental_record_timeline(uuid, timestamptz, text) TO authenticated;

COMMIT;
