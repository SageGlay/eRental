BEGIN;

-- Storage, physical evidence writes, the action center, and the participant
-- status endpoint use the same predicate. The private date argument supports
-- evaluating a Philippine calendar day without altering the database timezone.
CREATE FUNCTION erental_events.physical_handover_status(p_booking uuid, p_day date)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce((
    SELECT CASE
      WHEN NOT b.secure_payment_required OR b.status <> 'accepted' THEN 'unavailable'
      WHEN EXISTS (SELECT FROM public.secure_release_holds h WHERE h.booking_id = b.id)
        OR EXISTS (SELECT FROM public.secure_cancellation_requests c WHERE c.booking_id = b.id)
        OR EXISTS (SELECT FROM public.secure_dispute_cases d WHERE d.booking_id = b.id AND d.status <> 'resolved')
        OR EXISTS (SELECT FROM public.secure_transaction_settlements s WHERE s.booking_id = b.id)
        THEN 'paused'
      WHEN EXISTS (SELECT FROM public.secure_handover_evidence h WHERE h.booking_id = b.id
          AND h.method = 'continued_occupancy' AND h.review_status <> 'rejected')
        OR (b.renewal_of IS NOT NULL
          AND NOT EXISTS (SELECT FROM public.secure_transaction_settlements s WHERE s.booking_id = b.renewal_of
            AND s.outcome = 'completed' AND s.return_id IS NOT NULL)
          AND NOT EXISTS (SELECT FROM public.secure_handover_evidence h WHERE h.booking_id = b.id
            AND h.method = 'physical' AND h.review_status <> 'rejected'))
        THEN 'continued_occupancy'
      WHEN p_day > b.end_date THEN 'ended'
      WHEN NOT erental_events.secure_handover_funded(b.id) THEN 'requirements'
      WHEN p_day < b.start_date THEN 'scheduled'
      WHEN p_day BETWEEN b.start_date AND b.end_date THEN 'open'
      ELSE 'unavailable'
    END
    FROM public.bookings b WHERE b.id = p_booking
  ), 'unavailable');
$$;

REVOKE ALL ON FUNCTION erental_events.physical_handover_status(uuid, date)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION erental_events.secure_handover_ready(p_booking uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT erental_events.physical_handover_status(p_booking, (now() AT TIME ZONE 'Asia/Manila')::date) = 'open';
$$;

CREATE FUNCTION public.secure_handover_eligibility(p_booking uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  business_day date := (now() AT TIME ZONE 'Asia/Manila')::date;
  b public.bookings;
  h public.secure_handover_evidence;
  eligibility text;
  next_action text;
BEGIN
  SELECT * INTO b FROM public.bookings
  WHERE id = p_booking AND actor IN (owner_id, renter_id) AND secure_payment_required;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Handover unavailable.' USING ERRCODE = '42501';
  END IF;

  eligibility := erental_events.physical_handover_status(b.id, business_day);
  IF eligibility = 'open' THEN
    SELECT * INTO h FROM public.secure_handover_evidence
    WHERE booking_id = b.id AND method = 'physical' AND review_status <> 'rejected';
    next_action := CASE
      WHEN h.id IS NULL AND actor = b.owner_id THEN 'submit'
      WHEN h.review_status = 'pending' AND h.owner_confirmed_at IS NULL AND actor = b.renter_id THEN 'issue'
      WHEN h.review_status = 'pending' AND h.owner_confirmed_at IS NULL AND h.renter_ack_at IS NOT NULL
        AND actor = b.owner_id THEN 'confirm'
    END;
  END IF;

  RETURN jsonb_build_object('status', eligibility, 'as_of', business_day,
    'opens_on', b.start_date, 'closes_on', b.end_date, 'action', next_action,
    'evidence_id', CASE WHEN next_action IN ('issue', 'confirm') THEN h.id END);
END;
$$;

REVOKE ALL ON FUNCTION public.secure_handover_eligibility(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.secure_handover_eligibility(uuid) TO authenticated;

COMMIT;
