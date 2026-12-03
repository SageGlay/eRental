BEGIN;

ALTER TABLE public.listings
  ADD COLUMN rental_arrangement text NOT NULL DEFAULT 'standard'
    CHECK (rental_arrangement IN ('standard', 'fixed_term')),
  ADD COLUMN lease_min_months smallint NOT NULL DEFAULT 1,
  ADD COLUMN lease_max_months smallint NOT NULL DEFAULT 12,
  ADD COLUMN lease_advance_months smallint NOT NULL DEFAULT 1,
  ADD COLUMN viewing_preference text NOT NULL DEFAULT 'optional'
    CHECK (viewing_preference IN ('off', 'optional', 'encouraged')),
  ADD CONSTRAINT listing_lease_duration CHECK (
    lease_min_months BETWEEN 1 AND 12
    AND lease_max_months BETWEEN lease_min_months AND 12
    AND lease_advance_months BETWEEN 1 AND least(lease_min_months, 2)
  ),
  ADD CONSTRAINT listing_lease_monthly_price CHECK (
    rental_arrangement <> 'fixed_term' OR (price_period = 'month' AND price > 0)
  );

ALTER TABLE public.bookings
  ADD COLUMN lease_snapshot jsonb
    CHECK (lease_snapshot IS NULL OR (
      jsonb_typeof(lease_snapshot) = 'object'
      AND lease_snapshot->>'pricing_version' IS NOT DISTINCT FROM 'calendar_month_v1'
    ));
GRANT SELECT (lease_snapshot) ON public.bookings TO authenticated;

CREATE FUNCTION erental_events.guard_fixed_term_listing() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.rental_arrangement = 'fixed_term'
     AND EXISTS (SELECT FROM public.categories c WHERE c.id = NEW.category_id AND c.slug = 'residential-properties')
     AND (NEW.lease_advance_months <> 1 OR coalesce(NEW.deposit, 0) > 2 * NEW.price) THEN
    RAISE EXCEPTION 'The project policy for residential leases allows one advance period and a deposit of up to two months of rent.'
      USING ERRCODE = '22023';
  END IF;
  IF NEW.rental_arrangement = 'fixed_term' AND octet_length(NEW.details::text) > 20000 THEN
    RAISE EXCEPTION 'Property details are too long to include in the lease.' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER listing_fixed_term_policy
BEFORE INSERT OR UPDATE OF rental_arrangement, lease_advance_months, deposit, price, category_id, details ON public.listings
FOR EACH ROW EXECUTE FUNCTION erental_events.guard_fixed_term_listing();

-- Stored end dates remain inclusive. Each anniversary is computed from the original date.
-- Round a positive partial final period half up to an integer centavo.
CREATE FUNCTION erental_events.calendar_lease_billing(
  p_start date, p_end date, p_monthly bigint, p_deposit bigint,
  p_minimum integer, p_maximum integer, p_advance integer
) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE
  boundary date;
  period_start date;
  anniversary date;
  period_end date;
  amount bigint;
  rent bigint := 0;
  initial_rent bigint := 0;
  items jsonb := '[]'::jsonb;
  n integer;
BEGIN
  IF p_start IS NULL OR p_end IS NULL OR NOT isfinite(p_start) OR NOT isfinite(p_end)
     OR p_start < date '1900-01-01' OR p_end > date '9998-12-31' OR p_end < p_start
     OR p_monthly IS NULL OR p_monthly NOT BETWEEN 1 AND 999999999999
     OR p_deposit IS NULL OR p_deposit NOT BETWEEN 0 AND 999999999999
     OR p_minimum IS NULL OR p_minimum NOT BETWEEN 1 AND 12
     OR p_maximum IS NULL OR p_maximum NOT BETWEEN p_minimum AND 12
     OR p_advance IS NULL OR p_advance NOT BETWEEN 1 AND least(p_minimum, 2) THEN
    RAISE EXCEPTION 'Invalid fixed-term lease dates or charges.' USING ERRCODE = '22023';
  END IF;
  boundary := p_end + 1;
  IF boundary < (p_start + make_interval(months => p_minimum))::date
     OR boundary > (p_start + make_interval(months => p_maximum))::date THEN
    RAISE EXCEPTION 'Choose dates within the listing''s minimum and maximum calendar-month lease duration.'
      USING ERRCODE = '22023';
  END IF;

  FOR n IN 1..p_maximum LOOP
    period_start := (p_start + make_interval(months => n - 1))::date;
    EXIT WHEN period_start >= boundary;
    anniversary := (p_start + make_interval(months => n))::date;
    period_end := least(anniversary, boundary);
    amount := round((p_monthly::numeric * (period_end - period_start)) / (anniversary - period_start))::bigint;
    IF amount <= 0 THEN
      RAISE EXCEPTION 'The prorated bill must be at least one centavo.' USING ERRCODE = '22023';
    END IF;
    rent := rent + amount;
    IF n <= p_advance THEN
      initial_rent := initial_rent + amount;
    END IF;
    items := items || jsonb_build_array(jsonb_build_object(
      'installment_no', n, 'start_date', period_start, 'end_date', period_end - 1,
      'due_date', period_start, 'amount_centavos', amount, 'prorated', period_end < anniversary
    ));
  END LOOP;

  IF rent > 999999999999 THEN
    RAISE EXCEPTION 'The total lease charge exceeds the supported amount.' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object(
    'pricing_version', 'calendar_month_v1', 'start_date', p_start, 'end_date', p_end,
    'monthly_centavos', p_monthly, 'rental_centavos', rent, 'deposit_centavos', p_deposit,
    'total_centavos', rent + p_deposit, 'initial_centavos', initial_rent + p_deposit,
    'advance_months', p_advance, 'min_months', p_minimum, 'max_months', p_maximum,
    'schedule', items
  );
END;
$$;

CREATE FUNCTION erental_events.fixed_term_offer(
  p_listing public.listings, p_start date, p_end date
) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT erental_events.calendar_lease_billing(
    p_start, p_end, (p_listing.price * 100)::bigint, (coalesce(p_listing.deposit, 0) * 100)::bigint,
    p_listing.lease_min_months, p_listing.lease_max_months, p_listing.lease_advance_months
  ) || jsonb_build_object(
    'listing_id', p_listing.id, 'listing_title', p_listing.title,
    'category_slug', (SELECT c.slug FROM public.categories c WHERE c.id = p_listing.category_id),
    'listing_terms', coalesce(p_listing.terms, ''), 'property_details', p_listing.details
  )
$$;

CREATE FUNCTION public.fixed_term_lease_quote(p_listing uuid, p_start date, p_end date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  listing public.listings;
BEGIN
  SELECT * INTO listing FROM public.listings l WHERE l.id = p_listing
    AND l.rental_arrangement = 'fixed_term' AND l.status = 'available'
    AND public.marketplace_listing_visible(l.id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This listing is not available as a fixed-term lease.' USING ERRCODE = '42501';
  END IF;
  IF p_start < (now() AT TIME ZONE 'Asia/Manila')::date THEN
    RAISE EXCEPTION 'The lease commencement cannot be in the past.' USING ERRCODE = '22023';
  END IF;
  RETURN erental_events.fixed_term_offer(listing, p_start, p_end);
END;
$$;

-- Preserve legacy direct booking inserts. A fixed-term offer instead requires the
-- exact reviewed quote through the authenticated RPC; legacy clients fail closed.
CREATE OR REPLACE FUNCTION public.prepare_booking()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  listing public.listings;
BEGIN
  SELECT * INTO listing FROM public.listings WHERE id = NEW.listing_id;
  IF NOT FOUND OR listing.status <> 'available' OR listing.removed_by_admin THEN
    RAISE EXCEPTION 'This listing is not available for rent.';
  END IF;
  IF listing.owner_id = NEW.renter_id THEN RAISE EXCEPTION 'You can''t request your own listing.'; END IF;
  IF listing.rental_arrangement = 'fixed_term' THEN
    IF NEW.lease_snapshot IS NULL THEN
      RAISE EXCEPTION 'Review the current fixed-term lease quote before applying.' USING ERRCODE = '22023';
    END IF;
    IF NEW.start_date < (now() AT TIME ZONE 'Asia/Manila')::date THEN
      RAISE EXCEPTION 'The lease commencement cannot be in the past.' USING ERRCODE = '22023';
    END IF;
  ELSE
    IF NEW.lease_snapshot IS NOT NULL THEN
      RAISE EXCEPTION 'The rental arrangement changed. Refresh before applying.' USING ERRCODE = '40001';
    END IF;
    IF NEW.start_date < current_date THEN RAISE EXCEPTION 'The start date can''t be in the past.'; END IF;
    IF NEW.end_date < NEW.start_date THEN RAISE EXCEPTION 'The end date can''t be before the start date.'; END IF;
    IF NEW.end_date - NEW.start_date > 365 THEN RAISE EXCEPTION 'A rental can''t be longer than 365 days.'; END IF;
  END IF;
  IF EXISTS (SELECT FROM public.bookings b WHERE b.listing_id = NEW.listing_id AND b.status = 'accepted'
     AND b.stay && daterange(NEW.start_date, NEW.end_date, '[]')) THEN
    RAISE EXCEPTION 'Those dates are already booked.';
  END IF;
  NEW.owner_id := listing.owner_id;
  NEW.price := listing.price;
  NEW.price_period := listing.price_period;
  NEW.status := 'pending';
  NEW.owner_response := NULL;
  RETURN NEW;
END;
$$;

-- The earlier screening trigger acquires the listing share lock. Check all
-- current lease terms under that same lock, including JSON details and deposit.
CREATE FUNCTION erental_events.guard_lease_snapshot()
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

  IF NEW.lease_snapshot IS DISTINCT FROM OLD.lease_snapshot THEN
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

CREATE TRIGGER bookings_zlease_snapshot BEFORE INSERT OR UPDATE ON public.bookings
FOR EACH ROW EXECUTE FUNCTION erental_events.guard_lease_snapshot();

CREATE FUNCTION public.request_fixed_term_lease(
  p_listing uuid, p_start date, p_end date, p_quote jsonb, p_message text, p_answers jsonb
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  existing uuid;
BEGIN
  IF actor IS NULL OR p_quote IS NULL OR jsonb_typeof(p_quote) <> 'object'
     OR octet_length(p_quote::text) > 50000 OR p_start IS NULL OR p_end IS NULL THEN
    RAISE EXCEPTION 'Sign in and review a lease quote before applying.' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.bookings(listing_id, renter_id, start_date, end_date, lease_snapshot, message, application_answers)
  VALUES (p_listing, actor, p_start, p_end, p_quote, p_message, coalesce(p_answers, '{}'::jsonb))
  ON CONFLICT (listing_id, renter_id) WHERE status = 'pending' DO NOTHING
  RETURNING id INTO existing;
  IF existing IS NOT NULL THEN
    RETURN existing;
  END IF;
  SELECT id INTO existing FROM public.bookings
  WHERE listing_id = p_listing AND renter_id = actor AND status = 'pending'
    AND start_date = p_start AND end_date = p_end AND lease_snapshot = p_quote
    AND message IS NOT DISTINCT FROM p_message
    AND application_answers = coalesce(p_answers, '{}'::jsonb) - 'rules_text'
    AND (coalesce(p_answers, '{}'::jsonb)->>'rules_text') IS NOT DISTINCT FROM application_terms;
  IF existing IS NULL THEN
    RAISE EXCEPTION 'An application for this listing is already pending.' USING ERRCODE = '23505';
  END IF;
  RETURN existing;
END;
$$;

CREATE FUNCTION erental_events.guard_viewing_preference()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF EXISTS (SELECT FROM public.listings l WHERE l.id = NEW.listing_id AND l.viewing_preference = 'off') THEN
    RAISE EXCEPTION 'This listing does not offer new viewings.' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER viewing_preference_gate BEFORE INSERT ON public.viewing_appointments
FOR EACH ROW EXECUTE FUNCTION erental_events.guard_viewing_preference();

-- Preserve the standard contract body and signature behind the new dispatcher.
ALTER FUNCTION public.publish_secure_contract(uuid, uuid, integer, text) SET SCHEMA erental_events;
ALTER FUNCTION erental_events.publish_secure_contract(uuid, uuid, integer, text) RENAME TO publish_standard_contract;

CREATE FUNCTION public.publish_secure_contract(p_booking uuid, p_contract uuid, p_count integer, p_terms text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  booking public.bookings;
  agreement public.rental_agreements;
  schedule jsonb;
  checked jsonb;
  note text := btrim(p_terms);
BEGIN
  SELECT * INTO booking FROM public.bookings WHERE id = p_booking AND owner_id = auth.uid() FOR UPDATE;
  IF NOT FOUND OR NOT booking.secure_payment_required OR booking.status <> 'accepted' THEN
    RAISE EXCEPTION 'Rental unavailable.' USING ERRCODE = '42501';
  END IF;
  IF booking.lease_snapshot IS NULL THEN
    RETURN erental_events.publish_standard_contract(p_booking, p_contract, p_count, p_terms);
  END IF;
  checked := erental_events.calendar_lease_billing(
    booking.start_date, booking.end_date, (booking.price * 100)::bigint, (coalesce(booking.deposit, 0) * 100)::bigint,
    (booking.lease_snapshot->>'min_months')::integer, (booking.lease_snapshot->>'max_months')::integer,
    (booking.lease_snapshot->>'advance_months')::integer
  );
  IF (booking.lease_snapshot - ARRAY['listing_id', 'listing_title', 'category_slug', 'listing_terms', 'property_details'])
       IS DISTINCT FROM checked OR booking.lease_snapshot->>'listing_id' IS DISTINCT FROM booking.listing_id::text THEN
    RAISE EXCEPTION 'Lease quote requires reconciliation.' USING ERRCODE = '40001';
  END IF;
  schedule := checked->'schedule';
  IF p_contract IS NULL OR p_count IS DISTINCT FROM jsonb_array_length(schedule)
     OR note IS NULL OR char_length(note) NOT BETWEEN 1 AND 4000 THEN
    RAISE EXCEPTION 'The lease must use the quoted calendar billing schedule and valid terms.' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO agreement FROM public.rental_agreements WHERE booking_id = booking.id;
  IF FOUND THEN
    IF agreement.id = p_contract AND agreement.terms = note AND agreement.secure_contract->'lease_billing' = booking.lease_snapshot THEN
      RETURN agreement.id;
    END IF;
    RAISE EXCEPTION 'Contract already published; no revisions in this increment.';
  END IF;
  IF (SELECT count(*) FROM public.profiles p WHERE p.id IN (booking.owner_id, booking.renter_id)
      AND p.verified_at IS NOT NULL AND p.verified_kind IS NOT NULL) <> 2 THEN
    RAISE EXCEPTION 'Both participants must be verified.' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.rental_agreements(id, booking_id, version, terms, secure_contract)
  VALUES (p_contract, booking.id, 1, note, jsonb_build_object(
    'schema_version', 1, 'currency', 'PHP', 'mode', 'sandbox_only', 'pricing_version', checked->>'pricing_version',
    'booking_id', booking.id, 'owner_id', booking.owner_id, 'renter_id', booking.renter_id,
    'listing_id', booking.listing_id, 'listing_title', booking.lease_snapshot->>'listing_title',
    'start_date', booking.start_date, 'end_date', booking.end_date, 'rental_centavos', checked->'rental_centavos',
    'deposit_centavos', checked->'deposit_centavos', 'installment_count', p_count, 'lease_billing', booking.lease_snapshot,
    'payment_policy', 'Fund the required advance rental periods and separate deposit before handover. Rent releases follow each period and authorized review. The deposit stays held until settlement.',
    'dispute_policy', 'Freeze applicable held funds during disputes. No unilateral deduction. Cancellation, release and refund require reviewed resolution.'
  ));
  INSERT INTO public.secure_payment_obligations(booking_id, agreement_id, kind, installment_no, amount_centavos, due_date)
  SELECT booking.id, p_contract, 'rental', row.installment_no, row.amount_centavos, row.due_date
  FROM jsonb_to_recordset(schedule) AS row(installment_no integer, amount_centavos bigint, due_date date);
  IF (checked->>'deposit_centavos')::bigint > 0 THEN
    INSERT INTO public.secure_payment_obligations(booking_id, agreement_id, kind, installment_no, amount_centavos, due_date)
    VALUES (booking.id, p_contract, 'deposit', 0, (checked->>'deposit_centavos')::bigint, booking.start_date);
  END IF;
  PERFORM erental_events.emit(booking.renter_id, 'renter', 'rental_agreement_published', booking.id, p_contract);
  RETURN p_contract;
END;
$$;

-- Validate every initial slot and its trusted checkout. Advance funding does not
-- redefine the due date used by the existing release-order and release-date gates.
CREATE FUNCTION erental_events.fixed_term_initial_funded(p_booking uuid, p_agreement uuid, p_snapshot jsonb)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH required AS (
    SELECT 'rental'::text AS kind, s.installment_no, s.amount_centavos, s.due_date
    FROM jsonb_to_recordset(p_snapshot->'schedule') AS s(installment_no integer, amount_centavos bigint, due_date date)
    WHERE s.installment_no BETWEEN 1 AND (p_snapshot->>'advance_months')::integer
    UNION ALL
    SELECT 'deposit', 0, (p_snapshot->>'deposit_centavos')::bigint, (p_snapshot->>'start_date')::date
    WHERE (p_snapshot->>'deposit_centavos')::bigint > 0
  )
  SELECT (SELECT count(*) FROM required) =
      (p_snapshot->>'advance_months')::integer + ((p_snapshot->>'deposit_centavos')::bigint > 0)::integer
    AND NOT EXISTS (
      SELECT FROM required r WHERE NOT EXISTS (
        SELECT FROM public.secure_payment_obligations o
        JOIN public.secure_funding_events f ON f.obligation_id = o.id AND f.amount_centavos = o.amount_centavos
        JOIN public.secure_checkout_attempts a ON a.id = f.sandbox_reference AND a.obligation_id = o.id
          AND a.status = 'succeeded' AND a.currency = 'PHP' AND a.amount_centavos = o.amount_centavos
        WHERE o.booking_id = p_booking AND o.agreement_id = p_agreement AND o.kind = r.kind
          AND o.installment_no = r.installment_no AND o.amount_centavos = r.amount_centavos AND o.due_date = r.due_date
      )
    )
$$;

CREATE OR REPLACE FUNCTION erental_events.secure_handover_ready(p_booking uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(
 SELECT FROM public.bookings b JOIN public.rental_agreements a ON a.booking_id=b.id
 WHERE b.id=p_booking AND b.secure_payment_required AND b.status='accepted'
 AND b.start_date<=(now() AT TIME ZONE 'Asia/Manila')::date AND b.end_date>=(now() AT TIME ZONE 'Asia/Manila')::date
 AND a.secure_contract IS NOT NULL AND a.owner_accepted_at IS NOT NULL AND a.renter_accepted_at IS NOT NULL
 AND (SELECT count(*) FROM public.profiles p WHERE p.id IN(b.owner_id,b.renter_id) AND p.verified_at IS NOT NULL AND p.verified_kind IS NOT NULL)=2
 AND (b.lease_snapshot IS NULL OR (a.secure_contract->'lease_billing' = b.lease_snapshot
   AND erental_events.fixed_term_initial_funded(b.id, a.id, b.lease_snapshot)))
 AND NOT EXISTS(SELECT FROM public.simulated_payments p WHERE p.booking_id=b.id)
 AND EXISTS(SELECT FROM public.secure_payment_obligations o WHERE o.booking_id=b.id AND o.agreement_id=a.id AND o.kind='rental' AND o.installment_no=1)
 AND (SELECT coalesce(sum(o.amount_centavos),0) FROM public.secure_payment_obligations o WHERE o.booking_id=b.id AND o.kind='deposit')=(a.secure_contract->>'deposit_centavos')::bigint
 AND NOT EXISTS(SELECT FROM public.secure_payment_obligations o WHERE o.booking_id=b.id
 AND (o.kind='deposit' OR o.installment_no=1)
 AND (o.agreement_id<>a.id OR NOT EXISTS(SELECT FROM public.secure_funding_events f WHERE f.obligation_id=o.id AND f.amount_centavos=o.amount_centavos)))
 )
$$;

CREATE OR REPLACE FUNCTION erental_events.secure_handover_funded(p_booking uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(
 SELECT FROM public.bookings b JOIN public.rental_agreements a ON a.booking_id=b.id
 WHERE b.id=p_booking AND b.secure_payment_required AND b.status='accepted'
 AND a.secure_contract IS NOT NULL AND a.owner_accepted_at IS NOT NULL AND a.renter_accepted_at IS NOT NULL
 AND (SELECT count(*) FROM public.profiles p WHERE p.id IN(b.owner_id,b.renter_id) AND p.verified_at IS NOT NULL AND p.verified_kind IS NOT NULL)=2
 AND (b.lease_snapshot IS NULL OR (a.secure_contract->'lease_billing' = b.lease_snapshot
   AND erental_events.fixed_term_initial_funded(b.id, a.id, b.lease_snapshot)))
 AND NOT EXISTS(SELECT FROM public.simulated_payments p WHERE p.booking_id=b.id)
 AND EXISTS(SELECT FROM public.secure_payment_obligations o WHERE o.booking_id=b.id AND o.agreement_id=a.id AND o.kind='rental' AND o.installment_no=1)
 AND (SELECT coalesce(sum(o.amount_centavos),0) FROM public.secure_payment_obligations o WHERE o.booking_id=b.id AND o.kind='deposit')=(a.secure_contract->>'deposit_centavos')::bigint
 AND NOT EXISTS(SELECT FROM public.secure_payment_obligations o WHERE o.booking_id=b.id
 AND (o.kind='deposit' OR o.installment_no=1)
 AND (o.agreement_id<>a.id OR NOT EXISTS(SELECT FROM public.secure_funding_events f WHERE f.obligation_id=o.id AND f.amount_centavos=o.amount_centavos)))
 )
$$;

REVOKE ALL ON FUNCTION
  erental_events.guard_fixed_term_listing(),
  erental_events.calendar_lease_billing(date, date, bigint, bigint, integer, integer, integer),
  erental_events.fixed_term_offer(public.listings, date, date),
  erental_events.guard_lease_snapshot(),
  erental_events.guard_viewing_preference(),
  erental_events.publish_standard_contract(uuid, uuid, integer, text),
  erental_events.fixed_term_initial_funded(uuid, uuid, jsonb),
  public.fixed_term_lease_quote(uuid, date, date),
  public.request_fixed_term_lease(uuid, date, date, jsonb, text, jsonb),
  public.publish_secure_contract(uuid, uuid, integer, text)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fixed_term_lease_quote(uuid, date, date) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_fixed_term_lease(uuid, date, date, jsonb, text, jsonb),
  public.publish_secure_contract(uuid, uuid, integer, text) TO authenticated;

COMMIT;
