BEGIN;

-- Preserve both reviewed snapshots and every terminal decision. A proposal
-- itself records the proposer's consent. Accepting requires the other party.
CREATE TABLE erental_events.rental_amendment_proposals (
  id uuid PRIMARY KEY,
  booking_id uuid NOT NULL REFERENCES public.bookings(id) ON DELETE RESTRICT,
  proposed_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  original_quote jsonb NOT NULL CHECK (jsonb_typeof(original_quote) = 'object'),
  proposed_quote jsonb NOT NULL CHECK (jsonb_typeof(proposed_quote) = 'object'),
  proposed_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK (expires_at > proposed_at)
);

CREATE INDEX rental_amendment_proposals_history
  ON erental_events.rental_amendment_proposals (booking_id, proposed_at DESC, id DESC);

CREATE TABLE erental_events.rental_amendment_decisions (
  proposal_id uuid PRIMARY KEY REFERENCES erental_events.rental_amendment_proposals(id) ON DELETE RESTRICT,
  decided_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  decision text NOT NULL CHECK (decision IN ('accepted', 'rejected', 'withdrawn')),
  decided_at timestamptz NOT NULL,
  applied_xact xid8,
  CHECK ((decision = 'accepted') = (applied_xact IS NOT NULL))
);

ALTER TABLE erental_events.rental_amendment_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE erental_events.rental_amendment_decisions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON erental_events.rental_amendment_proposals, erental_events.rental_amendment_decisions
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION erental_events.rental_amendment_eligible(b public.bookings)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT b.status = 'accepted'
    AND isfinite(b.start_date) AND isfinite(b.end_date)
    AND b.start_date > (clock_timestamp() AT TIME ZONE 'Asia/Manila')::date
    AND b.renewal_of IS NULL
    AND EXISTS (
      SELECT FROM public.listings l
      WHERE l.id = b.listing_id AND l.owner_id = b.owner_id
        AND l.status = 'available' AND NOT l.removed_by_admin
    )
    AND NOT erental_events.marketplace_suspended(b.owner_id)
    AND NOT erental_events.marketplace_suspended(b.renter_id)
    AND NOT EXISTS (SELECT FROM public.bookings s WHERE s.renewal_of = b.id)
    AND NOT EXISTS (SELECT FROM public.rental_agreements a WHERE a.booking_id = b.id)
    AND NOT EXISTS (SELECT FROM public.simulated_payments p WHERE p.booking_id = b.id)
    AND NOT EXISTS (SELECT FROM public.secure_payment_obligations o WHERE o.booking_id = b.id)
    AND NOT EXISTS (SELECT FROM public.rental_handovers h WHERE h.booking_id = b.id)
    AND NOT EXISTS (SELECT FROM public.secure_handover_evidence h WHERE h.booking_id = b.id)
    AND NOT EXISTS (SELECT FROM public.secure_returns r WHERE r.booking_id = b.id)
    AND NOT EXISTS (SELECT FROM public.secure_cancellation_requests c WHERE c.booking_id = b.id)
    AND NOT EXISTS (SELECT FROM public.secure_transaction_settlements s WHERE s.booking_id = b.id)
    AND NOT EXISTS (SELECT FROM public.secure_release_holds h WHERE h.booking_id = b.id)
    AND NOT EXISTS (SELECT FROM public.secure_dispute_cases c WHERE c.booking_id = b.id AND c.status <> 'resolved')
$$;

-- Keep the approved rate, deposit, and lease terms. The quote changes only
-- the date-based amounts and schedule. Use exact numeric arithmetic.
CREATE FUNCTION erental_events.rental_amendment_amounts(b public.bookings, p_start date, p_end date)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE
  days integer;
  units numeric;
  rental bigint;
  deposit bigint := (b.deposit * 100)::bigint;
BEGIN
  IF p_start IS NULL OR p_end IS NULL OR NOT isfinite(p_start) OR NOT isfinite(p_end)
     OR p_start < date '1900-01-01' OR p_end > date '9998-12-31' OR p_end < p_start THEN
    RAISE EXCEPTION 'Enter a valid rental date range.' USING ERRCODE = '22023';
  END IF;
  IF b.lease_snapshot IS NOT NULL THEN
    RETURN b.lease_snapshot || erental_events.calendar_lease_billing(
      p_start, p_end, (b.lease_snapshot->>'monthly_centavos')::bigint,
      (b.lease_snapshot->>'deposit_centavos')::bigint, (b.lease_snapshot->>'min_months')::integer,
      (b.lease_snapshot->>'max_months')::integer, (b.lease_snapshot->>'advance_months')::integer
    );
  END IF;

  days := p_end - p_start + 1;
  units := CASE b.price_period
    WHEN 'hour' THEN days * 24
    WHEN 'day' THEN days
    WHEN 'week' THEN ceil(days / 7.0)
    WHEN 'month' THEN ceil(days / 30.0)
    WHEN 'year' THEN ceil(days / 365.0)
  END;
  IF days > 366 OR units IS NULL OR b.price < 0 OR (b.secure_payment_required AND b.price = 0)
     OR b.price * units > 9999999999.99 OR deposit NOT BETWEEN 0 AND 999999999999 THEN
    RAISE EXCEPTION 'The revised dates or total charge are outside the supported range.' USING ERRCODE = '22023';
  END IF;
  rental := (b.price * units * 100)::bigint;
  RETURN jsonb_build_object(
    'pricing_version', 'booking_rate_v1', 'start_date', p_start, 'end_date', p_end,
    'rate_centavos', (b.price * 100)::bigint, 'rate_period', b.price_period,
    'rental_centavos', rental, 'deposit_centavos', deposit, 'total_centavos', rental + deposit
  );
END;
$$;

CREATE FUNCTION erental_events.available_rental_amendment(b public.bookings, p_start date, p_end date)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  quote jsonb;
  requested daterange;
BEGIN
  IF NOT erental_events.rental_amendment_eligible(b) THEN
    RAISE EXCEPTION 'The rental cannot be amended at its current stage.' USING ERRCODE = '42501';
  END IF;
  quote := erental_events.rental_amendment_amounts(b, p_start, p_end);
  IF p_start <= (clock_timestamp() AT TIME ZONE 'Asia/Manila')::date
     OR (p_start, p_end) = (b.start_date, b.end_date) THEN
    RAISE EXCEPTION 'Choose different future dates for the amendment.' USING ERRCODE = '22023';
  END IF;
  requested := daterange(p_start, p_end, '[]');
  IF EXISTS (
    SELECT FROM public.listing_availability_blocks v
    WHERE v.listing_id = b.listing_id AND v.removed_at IS NULL
      AND daterange(v.start_date, v.end_date, '[]') && requested
  ) OR EXISTS (
    SELECT FROM public.bookings v
    WHERE v.listing_id = b.listing_id AND v.id <> b.id AND v.status = 'accepted' AND v.stay && requested
  ) THEN
    RAISE EXCEPTION 'The proposed dates are unavailable.' USING ERRCODE = '23P01';
  END IF;
  RETURN quote || jsonb_build_object('base_revision', extract(epoch FROM b.updated_at));
END;
$$;

CREATE FUNCTION public.rental_amendment_quote(p_booking uuid, p_start date, p_end date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE b public.bookings;
BEGIN
  SELECT * INTO b FROM public.bookings
  WHERE id = p_booking AND auth.uid() IN (owner_id, renter_id);
  IF NOT FOUND THEN RAISE EXCEPTION 'Rental unavailable.' USING ERRCODE = '42501'; END IF;
  RETURN erental_events.available_rental_amendment(b, p_start, p_end);
END;
$$;

CREATE FUNCTION public.rental_amendments(
  p_booking uuid, p_before timestamptz DEFAULT NULL, p_before_id uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  b public.bookings;
  now_at timestamptz := clock_timestamp();
  eligible boolean;
  history jsonb;
  pending boolean;
BEGIN
  SELECT * INTO b FROM public.bookings
  WHERE id = p_booking AND auth.uid() IN (owner_id, renter_id);
  IF NOT FOUND THEN RAISE EXCEPTION 'Rental unavailable.' USING ERRCODE = '42501'; END IF;
  IF (p_before IS NULL) <> (p_before_id IS NULL) THEN
    RAISE EXCEPTION 'Invalid history cursor.' USING ERRCODE = '22023';
  END IF;
  eligible := erental_events.rental_amendment_eligible(b);
  pending := EXISTS (
    SELECT FROM erental_events.rental_amendment_proposals a
    LEFT JOIN erental_events.rental_amendment_decisions d ON d.proposal_id = a.id
    WHERE a.booking_id = b.id AND a.expires_at > now_at AND d.proposal_id IS NULL
  );
  SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.proposed_at DESC, v.id DESC), '[]'::jsonb)
  INTO history
  FROM (
    SELECT a.id, a.proposed_by, a.original_quote, a.proposed_quote, a.proposed_at,
      a.expires_at, d.decided_by, d.decided_at, coalesce(d.decision,
        CASE WHEN a.expires_at <= now_at THEN 'expired' WHEN NOT eligible THEN 'unavailable' ELSE 'pending' END
      ) AS status
    FROM erental_events.rental_amendment_proposals a
    LEFT JOIN erental_events.rental_amendment_decisions d ON d.proposal_id = a.id
    WHERE a.booking_id = b.id AND (p_before IS NULL OR (a.proposed_at, a.id) < (p_before, p_before_id))
    ORDER BY a.proposed_at DESC, a.id DESC LIMIT 21
  ) v;

  RETURN jsonb_build_object(
    'booking_id', b.id, 'start_date', b.start_date, 'end_date', b.end_date,
    'can_propose', eligible AND NOT pending, 'has_more', jsonb_array_length(history) = 21,
    'proposals', history - 20
  );
END;
$$;

CREATE FUNCTION public.propose_rental_amendment(
  p_booking uuid, p_proposal uuid, p_start date, p_end date, p_quote jsonb
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  b public.bookings;
  prior erental_events.rental_amendment_proposals;
  quote jsonb;
  now_at timestamptz;
  expires_at timestamptz;
BEGIN
  SELECT * INTO b FROM public.bookings
  WHERE id = p_booking AND actor IN (owner_id, renter_id) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Rental unavailable.' USING ERRCODE = '42501'; END IF;
  IF p_proposal IS NULL OR p_quote IS NULL OR jsonb_typeof(p_quote) <> 'object'
     OR octet_length(p_quote::text) > 50000 THEN
    RAISE EXCEPTION 'Review the revised quote first.' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO prior FROM erental_events.rental_amendment_proposals WHERE id = p_proposal;
  IF FOUND THEN
    IF prior.booking_id = b.id AND prior.proposed_by = actor AND prior.proposed_quote = p_quote
       AND (p_quote->>'start_date')::date IS NOT DISTINCT FROM p_start
       AND (p_quote->>'end_date')::date IS NOT DISTINCT FROM p_end THEN
      RETURN prior.id;
    END IF;
    RAISE EXCEPTION 'Amendment reference unavailable.' USING ERRCODE = '23505';
  END IF;

  now_at := clock_timestamp();
  IF EXISTS (
    SELECT FROM erental_events.rental_amendment_proposals a
    LEFT JOIN erental_events.rental_amendment_decisions d ON d.proposal_id = a.id
    WHERE a.booking_id = b.id AND a.expires_at > now_at AND d.proposal_id IS NULL
  ) THEN
    RAISE EXCEPTION 'Resolve the existing proposal first.' USING ERRCODE = '23505';
  END IF;
  quote := erental_events.available_rental_amendment(b, p_start, p_end);
  IF quote IS DISTINCT FROM p_quote THEN
    RAISE EXCEPTION 'Review the updated quote before proposing changes.' USING ERRCODE = '40001';
  END IF;
  expires_at := least(now_at + interval '72 hours',
    least(b.start_date, p_start)::timestamp AT TIME ZONE 'Asia/Manila');
  INSERT INTO erental_events.rental_amendment_proposals VALUES (
    p_proposal, b.id, actor, erental_events.rental_amendment_amounts(b, b.start_date, b.end_date),
    quote, now_at, expires_at
  );
  RETURN p_proposal;
END;
$$;

CREATE FUNCTION public.decide_rental_amendment(p_booking uuid, p_proposal uuid, p_decision text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  b public.bookings;
  amendment erental_events.rental_amendment_proposals;
  prior erental_events.rental_amendment_decisions;
  now_at timestamptz;
  new_start date;
  new_end date;
BEGIN
  IF p_decision IS NULL OR p_decision NOT IN ('accepted', 'rejected', 'withdrawn') THEN
    RAISE EXCEPTION 'Invalid amendment decision.' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO b FROM public.bookings
  WHERE id = p_booking AND actor IN (owner_id, renter_id) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Rental unavailable.' USING ERRCODE = '42501'; END IF;
  SELECT * INTO amendment FROM erental_events.rental_amendment_proposals
  WHERE id = p_proposal AND booking_id = b.id;
  IF NOT FOUND OR (actor = amendment.proposed_by) <> (p_decision = 'withdrawn') THEN
    RAISE EXCEPTION 'This participant cannot make that decision.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO prior FROM erental_events.rental_amendment_decisions WHERE proposal_id = amendment.id;
  IF FOUND THEN
    IF prior.decided_by = actor AND prior.decision = p_decision THEN RETURN prior.decision; END IF;
    RAISE EXCEPTION 'This proposal already has a decision.' USING ERRCODE = '40001';
  END IF;

  now_at := clock_timestamp();
  IF amendment.expires_at <= now_at THEN
    RAISE EXCEPTION 'This amendment proposal has expired.' USING ERRCODE = '40001';
  END IF;
  IF p_decision = 'accepted' THEN
    new_start := (amendment.proposed_quote->>'start_date')::date;
    new_end := (amendment.proposed_quote->>'end_date')::date;
    IF amendment.original_quote IS DISTINCT FROM erental_events.rental_amendment_amounts(b, b.start_date, b.end_date)
       OR amendment.proposed_quote IS DISTINCT FROM erental_events.available_rental_amendment(b, new_start, new_end) THEN
      RAISE EXCEPTION 'The rental changed. Review a fresh proposal.' USING ERRCODE = '40001';
    END IF;
  END IF;

  INSERT INTO erental_events.rental_amendment_decisions VALUES (
    amendment.id, actor, p_decision, now_at,
    CASE WHEN p_decision = 'accepted' THEN pg_current_xact_id() END
  );

  IF p_decision = 'accepted' THEN
    -- The existing availability update trigger takes the listing concurrency
    -- lock and rechecks accepted rentals and maintenance blocks under that lock.
    -- Any conflict rolls back this update and the recorded decision together.
    UPDATE public.bookings SET start_date = new_start, end_date = new_end,
      lease_snapshot = CASE WHEN b.lease_snapshot IS NOT NULL THEN amendment.proposed_quote - 'base_revision' END
    WHERE id = b.id;
  END IF;
  RETURN p_decision;
END;
$$;

-- The original immutable-field guards permit only a matching consent recorded
-- by the amendment RPC in this same transaction. A historical decision cannot
-- authorize a later edit, and no application role can insert a decision row.
CREATE FUNCTION erental_events.authorized_rental_amendment(old_booking public.bookings, new_booking public.bookings)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT old_booking.status = 'accepted' AND new_booking.status = 'accepted' AND EXISTS (
    SELECT FROM erental_events.rental_amendment_proposals a
    JOIN erental_events.rental_amendment_decisions d ON d.proposal_id = a.id
    WHERE a.booking_id = old_booking.id AND d.decided_by = auth.uid()
      AND d.decision = 'accepted' AND d.applied_xact = pg_current_xact_id_if_assigned()
      AND (a.original_quote->>'start_date')::date = old_booking.start_date
      AND (a.original_quote->>'end_date')::date = old_booking.end_date
      AND (a.proposed_quote->>'start_date')::date = new_booking.start_date
      AND (a.proposed_quote->>'end_date')::date = new_booking.end_date
      AND new_booking.lease_snapshot IS NOT DISTINCT FROM
        CASE WHEN old_booking.lease_snapshot IS NOT NULL THEN a.proposed_quote - 'base_revision' END
  )
$$;

CREATE OR REPLACE FUNCTION erental_events.guard_secure_booking() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='INSERT' THEN NEW.secure_payment_required:=true; RETURN NEW; END IF;
 IF NEW.secure_payment_required IS DISTINCT FROM OLD.secure_payment_required THEN
  RAISE EXCEPTION 'Payment mode cannot change.' USING ERRCODE='42501'; END IF;
 IF NOT OLD.secure_payment_required THEN RETURN NEW; END IF;
 IF (NEW.price,NEW.deposit,NEW.price_period,NEW.owner_id,NEW.renter_id,NEW.listing_id)
 IS DISTINCT FROM (OLD.price,OLD.deposit,OLD.price_period,OLD.owner_id,OLD.renter_id,OLD.listing_id)
 OR ((NEW.start_date, NEW.end_date) IS DISTINCT FROM (OLD.start_date, OLD.end_date)
     AND NOT erental_events.authorized_rental_amendment(OLD, NEW))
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

CREATE OR REPLACE FUNCTION erental_events.guard_lease_snapshot()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  listing public.listings;
  checked jsonb;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT * INTO listing FROM public.listings WHERE id = NEW.listing_id;
    IF listing.rental_arrangement = 'fixed_term' THEN
      checked := erental_events.fixed_term_offer(listing, NEW.start_date, NEW.end_date);
      IF NEW.lease_snapshot IS DISTINCT FROM checked THEN
        RAISE EXCEPTION 'Lease terms changed. Review a fresh quote before applying.' USING ERRCODE = '40001';
      END IF;
      NEW.lease_snapshot := checked;
      NEW.deposit := (checked->>'deposit_centavos')::numeric / 100;
    ELSIF NEW.lease_snapshot IS NOT NULL THEN
      RAISE EXCEPTION 'The rental arrangement changed. Refresh before applying.' USING ERRCODE = '40001';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.lease_snapshot IS DISTINCT FROM OLD.lease_snapshot
     AND NOT erental_events.authorized_rental_amendment(OLD, NEW) THEN
    RAISE EXCEPTION 'The quoted lease terms cannot change.' USING ERRCODE = '42501';
  END IF;
  IF OLD.lease_snapshot IS NULL OR OLD.status <> 'pending' OR NEW.status <> 'accepted' THEN
    RETURN NEW;
  END IF;
  IF auth.uid() IS DISTINCT FROM OLD.owner_id THEN
    RAISE EXCEPTION 'Only the owner can approve the lease application.' USING ERRCODE = '42501';
  END IF;
  IF OLD.start_date < (now() AT TIME ZONE 'Asia/Manila')::date THEN
    RAISE EXCEPTION 'The quoted lease commencement has passed.' USING ERRCODE = '22023';
  END IF;
  -- Approval honors the applicant's exact quote, even if the owner revised
  -- prices or duration limits for subsequent offers.
  PERFORM erental_events.calendar_lease_billing(
    OLD.start_date, OLD.end_date, (OLD.lease_snapshot->>'monthly_centavos')::bigint,
    (OLD.lease_snapshot->>'deposit_centavos')::bigint, (OLD.lease_snapshot->>'min_months')::integer,
    (OLD.lease_snapshot->>'max_months')::integer, (OLD.lease_snapshot->>'advance_months')::integer
  );
  RETURN NEW;
END;
$$;

-- Lock before pricing a grandfathered payment. Previously the first lock was
-- taken at INSERT, after the amount was calculated from unlocked booking dates.
create or replace function public.simulate_payment(p_booking_id uuid)
returns setof public.simulated_payments
language plpgsql security definer set search_path = '' as $$
declare b record; days int; units numeric; rental numeric;
begin
  select * into b from public.bookings where id = p_booking_id and renter_id = (select auth.uid()) for update;
  if not found or b.renter_id is distinct from (select auth.uid()) then
    raise exception 'Booking not found.';
  end if;
  if b.status <> 'accepted' then raise exception 'Only confirmed bookings can be paid.'; end if;
  if exists (select 1 from public.simulated_payments where booking_id = b.id and kind = 'rental') then
    raise exception 'This booking is already paid (simulated).';
  end if;
  days := b.end_date - b.start_date + 1;
  units := case b.price_period
    when 'hour' then days * 24
    when 'day' then days
    when 'week' then ceil(days / 7.0)
    when 'month' then ceil(days / 30.0)
    else ceil(days / 365.0) end;
  rental := b.price * units;
  return query insert into public.simulated_payments (booking_id, payer_id, kind, amount)
    values (b.id, b.renter_id, 'rental', rental) returning *;
  if b.deposit > 0 then
    return query insert into public.simulated_payments (booking_id, payer_id, kind, amount)
      values (b.id, b.renter_id, 'deposit', b.deposit) returning *;
  end if;
end;
$$;

create or replace function public.decline_overlapping_requests()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status = 'accepted' and (old.status <> 'accepted' or new.stay is distinct from old.stay) then
    update public.bookings set status = 'rejected', owner_response = 'Dates no longer available'
    where listing_id = new.listing_id and status = 'pending' and id <> new.id and stay && new.stay;
  end if;
  return null;
end;
$$;

REVOKE ALL ON FUNCTION
  erental_events.rental_amendment_eligible(public.bookings),
  erental_events.rental_amendment_amounts(public.bookings, date, date),
  erental_events.available_rental_amendment(public.bookings, date, date),
  erental_events.authorized_rental_amendment(public.bookings, public.bookings),
  public.rental_amendment_quote(uuid, date, date),
  public.rental_amendments(uuid, timestamptz, uuid),
  public.propose_rental_amendment(uuid, uuid, date, date, jsonb),
  public.decide_rental_amendment(uuid, uuid, text)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
  public.rental_amendment_quote(uuid, date, date),
  public.rental_amendments(uuid, timestamptz, uuid),
  public.propose_rental_amendment(uuid, uuid, date, date, jsonb),
  public.decide_rental_amendment(uuid, uuid, text)
TO authenticated;

COMMIT;
