BEGIN;

ALTER TABLE public.bookings
  ADD COLUMN renewal_of uuid REFERENCES public.bookings(id) ON DELETE RESTRICT,
  ADD COLUMN renewal_request_id uuid UNIQUE,
  ADD CONSTRAINT linked_lease_renewal CHECK (
    (renewal_of IS NULL) = (renewal_request_id IS NULL)
    AND (renewal_of IS NULL OR (renewal_of <> id AND lease_snapshot IS NOT NULL))
  );

CREATE INDEX booking_renewal_history ON public.bookings (renewal_of, created_at DESC)
  WHERE renewal_of IS NOT NULL;
CREATE UNIQUE INDEX booking_one_live_renewal ON public.bookings (renewal_of)
  WHERE renewal_of IS NOT NULL AND status IN ('pending', 'accepted', 'completed');

-- The existing participant SELECT policy applies. Neither link nor request
-- identity is in the authenticated INSERT or UPDATE column grants.
GRANT SELECT (renewal_of) ON public.bookings TO authenticated;

CREATE FUNCTION erental_events.lease_renewal_source_eligible(p_prior public.bookings, p_requesting boolean)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce(
    p_prior.secure_payment_required
    AND p_prior.lease_snapshot->>'pricing_version' = 'calendar_month_v1'
    AND p_prior.status IN ('accepted', 'completed')
    AND (NOT p_requesting OR (
      p_prior.status = 'accepted'
      AND (now() AT TIME ZONE 'Asia/Manila')::date BETWEEN p_prior.start_date AND p_prior.end_date
    ))
    AND EXISTS (
      SELECT FROM public.rental_agreements a
      JOIN public.secure_handover_evidence h ON h.agreement_id = a.id AND h.booking_id = a.booking_id
      WHERE a.booking_id = p_prior.id AND a.secure_contract->>'pricing_version' = 'calendar_month_v1'
        AND a.owner_accepted_at IS NOT NULL AND a.renter_accepted_at IS NOT NULL
        AND h.review_status = 'approved'
    )
    AND NOT EXISTS (SELECT FROM public.secure_release_holds h WHERE h.booking_id = p_prior.id)
    AND NOT EXISTS (SELECT FROM public.secure_cancellation_requests c WHERE c.booking_id = p_prior.id)
    AND NOT EXISTS (SELECT FROM public.secure_dispute_cases c WHERE c.booking_id = p_prior.id AND c.status <> 'resolved')
    AND (
      (p_prior.status = 'accepted' AND NOT EXISTS (SELECT FROM public.secure_returns r WHERE r.booking_id = p_prior.id))
      OR (p_prior.status = 'completed' AND EXISTS (
        SELECT FROM public.secure_transaction_settlements s WHERE s.booking_id = p_prior.id AND s.outcome = 'completed'
      ))
    ), false
  );
$$;

CREATE FUNCTION public.lease_renewal_details(p_booking uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  prior public.bookings;
  actor uuid := auth.uid();
BEGIN
  SELECT * INTO prior FROM public.bookings b WHERE b.id = p_booking AND actor IN (b.renter_id, b.owner_id)
    AND b.lease_snapshot->>'pricing_version' = 'calendar_month_v1';
  IF NOT FOUND THEN RAISE EXCEPTION 'Lease renewal unavailable.' USING ERRCODE = '42501'; END IF;

  RETURN jsonb_build_object(
    'listing_id', prior.listing_id,
    'start_date', prior.end_date + 1,
    'can_request', actor = prior.renter_id
      AND erental_events.lease_renewal_source_eligible(prior, true)
      AND EXISTS (SELECT FROM public.listings l WHERE l.id = prior.listing_id AND l.owner_id = prior.owner_id
        AND l.status = 'available' AND NOT l.removed_by_admin AND l.rental_arrangement = 'fixed_term')
      AND NOT EXISTS (SELECT FROM public.bookings b WHERE b.renewal_of = prior.id AND b.status IN ('pending', 'accepted', 'completed')),
    'successors', (
      SELECT coalesce(jsonb_agg(to_jsonb(child) ORDER BY child.created_at DESC, child.id), '[]'::jsonb)
      FROM (SELECT b.id, b.status, b.start_date, b.end_date, b.created_at,
          CASE WHEN actor = prior.renter_id THEN b.renewal_request_id END AS request_id
        FROM public.bookings b
        WHERE b.renewal_of = prior.id AND b.renter_id = prior.renter_id AND b.owner_id = prior.owner_id
        ORDER BY b.created_at DESC, b.id LIMIT 12) child
    )
  );
END;
$$;

CREATE FUNCTION public.request_lease_renewal(
  p_booking uuid, p_request uuid, p_end date, p_quote jsonb, p_message text, p_answers jsonb
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  prior public.bookings;
  replay public.bookings;
  actor uuid := auth.uid();
  successor uuid;
  successor_owner uuid;
  answers jsonb := coalesce(p_answers, '{}'::jsonb);
BEGIN
  SELECT * INTO prior FROM public.bookings b WHERE b.id = p_booking AND b.renter_id = actor
    AND b.lease_snapshot->>'pricing_version' = 'calendar_month_v1' FOR UPDATE;
  IF NOT FOUND OR p_request IS NULL OR p_end IS NULL OR jsonb_typeof(p_quote) IS DISTINCT FROM 'object'
      OR octet_length(p_quote::text) > 50000 OR jsonb_typeof(answers) <> 'object' THEN
    RAISE EXCEPTION 'Lease renewal unavailable.' USING ERRCODE = '42501';
  END IF;

  -- An interrupted response can be retried with exactly the same payload,
  -- even after review. A different request never relabels an existing booking.
  SELECT * INTO replay FROM public.bookings b WHERE b.renewal_of = prior.id AND b.renewal_request_id = p_request;
  IF FOUND THEN
    IF replay.end_date = p_end AND replay.lease_snapshot = p_quote AND replay.message IS NOT DISTINCT FROM p_message
       AND replay.application_answers = answers - 'rules_text'
       AND replay.application_terms IS NOT DISTINCT FROM answers->>'rules_text' THEN
      RETURN replay.id;
    END IF;
    RAISE EXCEPTION 'Review the existing renewal before submitting again.' USING ERRCODE = '23505';
  END IF;

  IF NOT erental_events.lease_renewal_source_eligible(prior, true) THEN
    RAISE EXCEPTION 'Lease renewal unavailable.' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT FROM public.bookings b WHERE b.renewal_of = prior.id AND b.status IN ('pending', 'accepted', 'completed')) THEN
    RAISE EXCEPTION 'A renewal already exists for this lease.' USING ERRCODE = '23505';
  END IF;

  -- The same booking prepare, screening, lease quote and availability triggers
  -- used by request_fixed_term_lease govern this new linked application.
  INSERT INTO public.bookings (
    listing_id, renter_id, start_date, end_date, lease_snapshot, message, application_answers, renewal_of, renewal_request_id
  ) VALUES (
    prior.listing_id, actor, prior.end_date + 1, p_end, p_quote, p_message, answers, prior.id, p_request
  ) RETURNING id, owner_id INTO successor, successor_owner;
  IF successor_owner IS DISTINCT FROM prior.owner_id THEN
    RAISE EXCEPTION 'Lease renewal unavailable.' USING ERRCODE = '42501';
  END IF;
  RETURN successor;
END;
$$;

CREATE FUNCTION erental_events.guard_lease_renewal_link()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  prior public.bookings;
BEGIN
  IF (NEW.renewal_of, NEW.renewal_request_id) IS DISTINCT FROM (OLD.renewal_of, OLD.renewal_request_id) THEN
    RAISE EXCEPTION 'The renewal link cannot change.' USING ERRCODE = '42501';
  END IF;
  IF OLD.renewal_of IS NOT NULL AND OLD.status = 'pending' AND NEW.status = 'accepted' THEN
    -- This UPDATE already owns the successor row. Fail fast if settlement or
    -- another action has the predecessor, rather than waiting while holding it.
    BEGIN
      SELECT * INTO prior FROM public.bookings b WHERE b.id = OLD.renewal_of FOR SHARE NOWAIT;
    EXCEPTION WHEN lock_not_available THEN
      RAISE EXCEPTION 'The original lease changed during approval. Refresh and try again.' USING ERRCODE = '40001';
    END;
    IF NOT FOUND OR auth.uid() IS DISTINCT FROM OLD.owner_id
       OR (prior.listing_id, prior.renter_id, prior.owner_id, prior.end_date + 1)
          IS DISTINCT FROM (OLD.listing_id, OLD.renter_id, OLD.owner_id, OLD.start_date)
       OR NOT erental_events.lease_renewal_source_eligible(prior, false) THEN
      RAISE EXCEPTION 'The original lease no longer qualifies for renewal.' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER bookings_renewal_link_guard BEFORE UPDATE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION erental_events.guard_lease_renewal_link();

REVOKE ALL ON FUNCTION erental_events.lease_renewal_source_eligible(public.bookings, boolean),
  erental_events.guard_lease_renewal_link(), public.lease_renewal_details(uuid),
  public.request_lease_renewal(uuid, uuid, date, jsonb, text, jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lease_renewal_details(uuid),
  public.request_lease_renewal(uuid, uuid, date, jsonb, text, jsonb) TO authenticated;

COMMIT;
