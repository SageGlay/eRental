BEGIN;

-- Drop the implicit two-decimal rounding on listing writes. The trigger checks
-- the original exact numeric value against the same range as the old columns.
-- Existing values, historical bookings, signed agreements and ledgers stay intact.
-- PostgreSQL requires removing the existing column-dependent trigger before
-- this type relaxation. The lock and replacement are in the same transaction.
DROP TRIGGER listing_fixed_term_policy ON public.listings;
ALTER TABLE public.listings
  ALTER COLUMN price TYPE numeric,
  ALTER COLUMN deposit TYPE numeric;
CREATE TRIGGER listing_fixed_term_policy
BEFORE INSERT OR UPDATE OF rental_arrangement, lease_advance_months, deposit, price, category_id, details
ON public.listings FOR EACH ROW EXECUTE FUNCTION erental_events.guard_fixed_term_listing();

CREATE FUNCTION erental_events.validate_listing_rental_amounts()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  check_price boolean;
  minimum_units integer;
BEGIN
  check_price := TG_OP = 'INSERT' OR NEW.price IS DISTINCT FROM OLD.price
      OR NEW.price_period IS DISTINCT FROM OLD.price_period
      OR NEW.rental_arrangement IS DISTINCT FROM OLD.rental_arrangement
      OR NEW.lease_min_months IS DISTINCT FROM OLD.lease_min_months
      OR (NEW.status = 'available'
          AND (OLD.status <> 'available' OR (OLD.removed_by_admin AND NOT NEW.removed_by_admin)));
  IF check_price THEN
    IF NEW.price IS NULL OR NEW.price NOT BETWEEN 0.01 AND 9999999999.99
       OR NEW.price <> trunc(NEW.price, 2) THEN
      RAISE EXCEPTION 'Enter a positive rental price with up to two decimal places.' USING ERRCODE = '22023';
    END IF;
    minimum_units := CASE WHEN NEW.rental_arrangement = 'fixed_term' THEN NEW.lease_min_months
      WHEN NEW.price_period = 'hour' THEN 24 ELSE 1 END;
    IF NEW.price * minimum_units > 9999999999.99 THEN
      RAISE EXCEPTION 'The minimum rental charge exceeds the supported amount.' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF NEW.deposit IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.deposit IS DISTINCT FROM OLD.deposit
          OR (NEW.status = 'available'
              AND (OLD.status <> 'available' OR (OLD.removed_by_admin AND NOT NEW.removed_by_admin))))
     AND (NEW.deposit NOT BETWEEN 0 AND 9999999999.99 OR NEW.deposit <> trunc(NEW.deposit, 2)) THEN
    RAISE EXCEPTION 'Enter a valid security deposit with up to two decimal places.' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER listings_validate_rental_amounts
BEFORE INSERT OR UPDATE OF price, price_period, deposit, status, removed_by_admin, rental_arrangement, lease_min_months
ON public.listings FOR EACH ROW EXECUTE FUNCTION erental_events.validate_listing_rental_amounts();

CREATE FUNCTION erental_events.manila_rental_date(p_instant timestamptz)
RETURNS date LANGUAGE sql IMMUTABLE STRICT SET search_path = '' AS $$
  SELECT (p_instant AT TIME ZONE 'Asia/Manila')::date;
$$;

CREATE FUNCTION erental_events.standard_rental_charge(
  p_price numeric, p_period text, p_deposit numeric, p_start date, p_end date
) RETURNS bigint LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE
  days integer;
  units numeric;
  cents numeric;
BEGIN
  IF p_start IS NULL OR p_end IS NULL OR p_start NOT BETWEEN date '1900-01-01' AND date '9998-12-31'
     OR p_end NOT BETWEEN p_start AND date '9998-12-31' THEN
    RAISE EXCEPTION 'Invalid rental dates.' USING ERRCODE = '22023';
  END IF;
  days := p_end - p_start + 1;
  IF days > 366 THEN
    RAISE EXCEPTION 'Invalid rental dates.' USING ERRCODE = '22023';
  END IF;
  units := CASE p_period WHEN 'hour' THEN days * 24 WHEN 'day' THEN days
    WHEN 'week' THEN ceil(days / 7.0) WHEN 'month' THEN ceil(days / 30.0)
    WHEN 'year' THEN ceil(days / 365.0) END;
  IF p_price IS NULL OR p_price NOT BETWEEN 0.01 AND 9999999999.99
     OR p_price <> trunc(p_price, 2) OR units IS NULL
     OR (p_deposit IS NOT NULL AND (p_deposit NOT BETWEEN 0 AND 9999999999.99
         OR p_deposit <> trunc(p_deposit, 2))) THEN
    RAISE EXCEPTION 'Unsupported rental charge. Check the rental price and security deposit.' USING ERRCODE = '22023';
  END IF;
  cents := p_price * units * 100;
  IF cents > 999999999999 THEN
    RAISE EXCEPTION 'Unsupported rental charge. Choose a shorter rental period.' USING ERRCODE = '22023';
  END IF;
  RETURN cents::bigint;
END
$$;

CREATE FUNCTION erental_events.standard_rental_offer(
  p_listing uuid, p_price numeric, p_period text, p_deposit numeric, p_start date, p_end date
) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE
  rent bigint;
  deposit bigint;
BEGIN
  rent := erental_events.standard_rental_charge(p_price, p_period, p_deposit, p_start, p_end);
  deposit := (coalesce(p_deposit, 0) * 100)::bigint;
  RETURN jsonb_build_object(
    'listing_id', p_listing, 'start_date', p_start, 'end_date', p_end, 'currency', 'PHP',
    'unit_price_centavos', (p_price * 100)::bigint, 'price_period', p_period,
    'rental_centavos', rent, 'deposit_centavos', deposit, 'total_centavos', rent + deposit
  );
END
$$;

-- Use the same contact-pair then listing-share lock order as the existing
-- screening trigger. Listings can change between the initial read and lock.
CREATE FUNCTION erental_events.lock_rental_offer(p_listing uuid, p_actor uuid)
RETURNS public.listings LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  offer public.listings;
  listing_owner uuid;
BEGIN
  SELECT owner_id INTO listing_owner FROM public.listings WHERE id = p_listing
    AND status = 'available' AND NOT removed_by_admin;
  IF p_actor IS NULL OR NOT FOUND THEN
    RAISE EXCEPTION 'This listing is not available for rent.' USING ERRCODE = '42501';
  END IF;
  IF listing_owner = p_actor THEN
    RAISE EXCEPTION 'You can''t request your own listing.' USING ERRCODE = '42501';
  END IF;
  PERFORM erental_events.assert_contact_allowed(p_actor, listing_owner);
  SELECT * INTO offer FROM public.listings WHERE id = p_listing AND owner_id = listing_owner
    AND status = 'available' AND NOT removed_by_admin
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This listing is not available for rent.' USING ERRCODE = '42501';
  END IF;
  RETURN offer;
END
$$;

CREATE OR REPLACE FUNCTION public.prepare_booking()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  listing public.listings;
  business_day date;
BEGIN
  IF auth.uid() IS DISTINCT FROM NEW.renter_id THEN
    RAISE EXCEPTION 'Sign in to submit your rental application.' USING ERRCODE = '42501';
  END IF;
  listing := erental_events.lock_rental_offer(NEW.listing_id, NEW.renter_id);
  business_day := erental_events.manila_rental_date(clock_timestamp());
  IF listing.rental_arrangement = 'fixed_term' THEN
    IF NEW.lease_snapshot IS NULL THEN
      RAISE EXCEPTION 'Review the current fixed-term lease quote before applying.' USING ERRCODE = '22023';
    END IF;
    IF NEW.start_date < business_day THEN
      RAISE EXCEPTION 'The lease commencement cannot be in the past.' USING ERRCODE = '22023';
    END IF;
  ELSE
    IF NEW.lease_snapshot IS NOT NULL THEN
      RAISE EXCEPTION 'The rental arrangement changed. Refresh before applying.' USING ERRCODE = '40001';
    END IF;
    IF NEW.start_date < business_day THEN
      RAISE EXCEPTION 'The start date can''t be in the past.' USING ERRCODE = '22023';
    END IF;
    -- During database-first release, older clients can still submit directly.
    -- Their server-computed quote is validated under the same listing share
    -- lock as their snapshot. The current client supplies its exact prior quote.
    PERFORM erental_events.standard_rental_charge(
      listing.price, listing.price_period, listing.deposit, NEW.start_date, NEW.end_date);
  END IF;
  IF EXISTS (SELECT FROM public.bookings b WHERE b.listing_id = NEW.listing_id AND b.status = 'accepted'
     AND b.stay && daterange(NEW.start_date, NEW.end_date, '[]')) THEN
    RAISE EXCEPTION 'Those dates are already booked.' USING ERRCODE = '23P01';
  END IF;
  NEW.owner_id := listing.owner_id;
  NEW.price := listing.price;
  NEW.price_period := listing.price_period;
  NEW.status := 'pending';
  NEW.owner_response := NULL;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.standard_rental_quote(p_listing uuid, p_start date, p_end date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  listing public.listings;
  quote jsonb;
BEGIN
  IF p_start IS NULL OR p_end IS NULL OR NOT isfinite(p_start) OR NOT isfinite(p_end)
     OR p_start < erental_events.manila_rental_date(statement_timestamp()) THEN
    RAISE EXCEPTION 'Invalid rental dates.' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO listing FROM public.listings l
  WHERE l.id = p_listing AND l.status = 'available' AND l.rental_arrangement = 'standard'
    AND public.marketplace_listing_visible(l.id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Rental quote unavailable.' USING ERRCODE = '42501';
  END IF;
  quote := erental_events.standard_rental_offer(
    listing.id, listing.price, listing.price_period, listing.deposit, p_start, p_end);
  IF EXISTS (
    SELECT FROM public.listing_booked_ranges(p_listing) r
    WHERE r.start_date <= p_end AND r.end_date >= p_start
  ) THEN RAISE EXCEPTION 'Dates unavailable.' USING ERRCODE = '23P01'; END IF;
  RETURN quote;
END
$$;

CREATE FUNCTION public.request_standard_rental(
  p_listing uuid, p_start date, p_end date, p_quote jsonb, p_message text, p_answers jsonb,
  p_request uuid DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  operation_id uuid := coalesce(p_request, gen_random_uuid());
  answers jsonb := coalesce(p_answers, '{}'::jsonb);
  listing public.listings;
  existing public.bookings;
  result uuid;
BEGIN
  IF actor IS NULL OR p_quote IS NULL OR jsonb_typeof(p_quote) <> 'object'
     OR octet_length(p_quote::text) > 2000 OR p_start IS NULL OR p_end IS NULL THEN
    RAISE EXCEPTION 'Sign in and check the rental quote before applying.' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(answers) <> 'object' OR octet_length(answers::text) > 20000 THEN
    RAISE EXCEPTION 'Invalid application answers.' USING ERRCODE = '22023';
  END IF;

  IF p_request IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(actor::text || ':' || p_request::text, 6010900));
    SELECT * INTO existing FROM public.bookings WHERE id = operation_id AND renter_id = actor;
    IF FOUND THEN
      IF (existing.listing_id, existing.start_date, existing.end_date)
         IS NOT DISTINCT FROM (p_listing, p_start, p_end)
         AND existing.lease_snapshot IS NULL AND existing.message IS NOT DISTINCT FROM p_message
         AND existing.application_answers = answers - 'rules_text'
         AND existing.application_terms IS NOT DISTINCT FROM (answers->>'rules_text')
         AND p_quote = erental_events.standard_rental_offer(existing.listing_id, existing.price,
           existing.price_period, existing.deposit, existing.start_date, existing.end_date) THEN
        RETURN existing.id;
      END IF;
      RAISE EXCEPTION 'Rental request reference conflict.' USING ERRCODE = '23505';
    END IF;
  END IF;

  listing := erental_events.lock_rental_offer(p_listing, actor);
  IF listing.rental_arrangement <> 'standard'
     OR p_quote IS DISTINCT FROM erental_events.standard_rental_offer(
       listing.id, listing.price, listing.price_period, listing.deposit, p_start, p_end) THEN
    RAISE EXCEPTION 'Rental charges changed. Check the current quote before applying.' USING ERRCODE = '40001';
  END IF;
  -- prepare_booking revalidates the business date under the locked offer.
  -- Screening, holds and date-conflict triggers remain authoritative.
  INSERT INTO public.bookings(id, listing_id, renter_id, start_date, end_date, message, application_answers)
  VALUES (operation_id, p_listing, actor, p_start, p_end, p_message, answers)
  ON CONFLICT (listing_id, renter_id) WHERE status = 'pending' DO NOTHING
  RETURNING id INTO result;
  IF result IS NOT NULL THEN RETURN result; END IF;

  SELECT * INTO existing FROM public.bookings WHERE listing_id = p_listing AND renter_id = actor
    AND status = 'pending' AND start_date = p_start AND end_date = p_end AND lease_snapshot IS NULL
    AND message IS NOT DISTINCT FROM p_message
    AND application_answers = answers - 'rules_text'
    AND application_terms IS NOT DISTINCT FROM (answers->>'rules_text')
    AND (price, price_period, deposit) = (listing.price, listing.price_period, coalesce(listing.deposit, 0));
  IF FOUND THEN RETURN existing.id; END IF;
  RAISE EXCEPTION 'An application for this listing is already pending.' USING ERRCODE = '23505';
END
$$;

CREATE FUNCTION erental_events.guard_standard_rental_approval()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF OLD.lease_snapshot IS NULL AND OLD.status = 'pending' AND NEW.status = 'accepted' THEN
    IF OLD.start_date < erental_events.manila_rental_date(clock_timestamp()) THEN
      RAISE EXCEPTION 'The rental start date has passed.' USING ERRCODE = '22023';
    END IF;
    PERFORM erental_events.standard_rental_charge(
      OLD.price, OLD.price_period, OLD.deposit, OLD.start_date, OLD.end_date);
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER bookings_guard_standard_rental_approval
BEFORE UPDATE OF status ON public.bookings
FOR EACH ROW EXECUTE FUNCTION erental_events.guard_standard_rental_approval();

-- Preserve the established lifecycle and authorization rules with Manila calendar dates.

CREATE OR REPLACE FUNCTION public.guard_booking_update()
returns trigger language plpgsql set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  is_renter boolean := (select auth.uid()) = old.renter_id;
  is_owner boolean := (select auth.uid()) = old.owner_id;
begin
  if current_user not in ('anon', 'authenticated') then return new; end if;  -- server-side maintenance only
  if (new.listing_id, new.renter_id, new.owner_id, new.start_date, new.end_date, new.message, new.price, new.price_period, new.created_at)
     is distinct from
     (old.listing_id, old.renter_id, old.owner_id, old.start_date, old.end_date, old.message, old.price, old.price_period, old.created_at) then
    raise exception 'Only the status can be changed.';
  end if;
  if new.status = old.status then
    if new.owner_response is distinct from old.owner_response then raise exception 'Only the status can be changed.'; end if;
    return new;
  end if;
  if new.owner_response is distinct from old.owner_response and not is_owner then
    raise exception 'Only the owner can add a response.';
  end if;
  if not (
    (old.status = 'pending'  and new.status = 'cancelled' and is_renter) or
    (old.status = 'pending'  and new.status in ('accepted', 'rejected') and is_owner) or
    (old.status = 'accepted' and new.status = 'cancelled' and (is_renter or is_owner) and old.start_date > (clock_timestamp() AT TIME ZONE 'Asia/Manila')::date) or
    (old.status = 'accepted' and new.status = 'completed' and is_owner and old.end_date <= (clock_timestamp() AT TIME ZONE 'Asia/Manila')::date)
  ) then
    raise exception 'That change isn''t allowed.';
  end if;
  return new;
end;
$$;

CREATE OR REPLACE FUNCTION erental_events.guard_booking_screening() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE rental public.listings;
BEGIN
  IF (NEW.application_requirement_mask,NEW.application_answers,NEW.application_terms)
     IS DISTINCT FROM (OLD.application_requirement_mask,OLD.application_answers,OLD.application_terms) THEN
    RAISE EXCEPTION 'Application snapshots cannot be modified.' USING ERRCODE='42501';
  END IF;
  IF OLD.application_requirement_mask <> 0 AND OLD.status='pending' AND NEW.status='accepted' THEN
    IF auth.uid() IS DISTINCT FROM OLD.owner_id THEN
      RAISE EXCEPTION 'Only the owner can approve this application.' USING ERRCODE='42501';
    END IF;
    SELECT * INTO rental FROM public.listings WHERE id=OLD.listing_id FOR SHARE;
    IF NOT FOUND OR rental.owner_id IS DISTINCT FROM OLD.owner_id OR rental.status <> 'available' OR rental.removed_by_admin OR OLD.start_date < erental_events.manila_rental_date(clock_timestamp()) THEN
      RAISE EXCEPTION 'The rental is no longer eligible for approval.' USING ERRCODE='22023';
    END IF;
    -- The existing exclusion constraint remains authoritative for overlaps.
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.record_rental_handover(p_booking uuid,p_stage text,p_condition text,p_notes text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; a public.rental_agreements; h public.rental_handovers; note text:=btrim(p_notes);
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking AND owner_id=auth.uid() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Rental unavailable.' USING ERRCODE='42501'; END IF;
 IF p_stage IS NULL OR p_stage NOT IN('check_in','check_out') OR p_condition IS NULL OR
 p_condition NOT IN('good','wear','existing_damage','damaged','other') OR note IS NULL OR char_length(note) NOT BETWEEN 1 AND 2000
 THEN RAISE EXCEPTION 'Enter valid condition notes.' USING ERRCODE='22023'; END IF;
 SELECT * INTO h FROM public.rental_handovers WHERE booking_id=b.id AND stage=p_stage;
 IF FOUND THEN
   IF h.condition=p_condition AND h.notes=note THEN RETURN h.id; END IF;
   RAISE EXCEPTION 'This handover was already recorded.' USING ERRCODE='23505';
 END IF;
 SELECT * INTO a FROM public.rental_agreements WHERE booking_id=b.id ORDER BY version DESC LIMIT 1;
 IF b.status<>'accepted' OR a.id IS NULL OR a.owner_accepted_at IS NULL OR a.renter_accepted_at IS NULL
 THEN RAISE EXCEPTION 'Both participants must accept the current agreement.' USING ERRCODE='22023'; END IF;
 IF p_stage='check_in' AND b.start_date>erental_events.manila_rental_date(clock_timestamp()) THEN RAISE EXCEPTION 'Rental has not started.' USING ERRCODE='22023'; END IF;
 IF p_stage='check_out' AND NOT EXISTS(SELECT FROM public.rental_handovers WHERE booking_id=b.id AND stage='check_in')
 THEN RAISE EXCEPTION 'Record check-in first.' USING ERRCODE='22023'; END IF;
 INSERT INTO public.rental_handovers(booking_id,stage,condition,notes,recorded_by)
 VALUES(b.id,p_stage,p_condition,note,b.owner_id) RETURNING * INTO h;
 PERFORM erental_events.emit(b.renter_id,'renter',CASE WHEN p_stage='check_in' THEN 'rental_check_in' ELSE 'rental_check_out' END,b.id,h.id);
 RETURN h.id;
END $$;

CREATE OR REPLACE FUNCTION erental_events.publish_standard_contract(p_booking uuid,p_contract uuid,p_count integer,p_terms text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; a public.rental_agreements; days integer; total bigint; dep bigint; i integer; note text:=btrim(p_terms); snapshot jsonb;
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking AND owner_id=auth.uid() FOR UPDATE;
 IF NOT FOUND OR NOT b.secure_payment_required OR b.status<>'accepted' THEN RAISE EXCEPTION 'Rental unavailable.' USING ERRCODE='42501'; END IF;
 IF p_contract IS NULL OR p_count IS NULL OR p_count NOT BETWEEN 1 AND 12 OR note IS NULL OR char_length(note) NOT BETWEEN 1 AND 4000
 THEN RAISE EXCEPTION 'Invalid contract terms or payment plan.'; END IF;
 SELECT * INTO a FROM public.rental_agreements WHERE booking_id=b.id;
 IF FOUND THEN
  IF a.id=p_contract AND a.terms=note AND (a.secure_contract->>'installment_count')::integer=p_count THEN RETURN a.id; END IF;
  RAISE EXCEPTION 'Contract already published; no revisions in this increment.';
 END IF;
 IF (SELECT count(*) FROM public.profiles p WHERE p.id IN(b.owner_id,b.renter_id) AND p.verified_at IS NOT NULL AND p.verified_kind IS NOT NULL)<>2
 THEN RAISE EXCEPTION 'Both participants must be verified.' USING ERRCODE='42501'; END IF;
 days:=b.end_date-b.start_date+1;
 total:=erental_events.standard_rental_charge(b.price,b.price_period,b.deposit,b.start_date,b.end_date); dep:=(coalesce(b.deposit,0)*100)::bigint;
 IF p_count>days OR p_count>total OR dep<0 OR dep>999999999999 THEN RAISE EXCEPTION 'Invalid installment count or deposit.'; END IF;
 snapshot:=jsonb_build_object('schema_version',1,'currency','PHP','mode','sandbox_only','booking_id',b.id,'owner_id',b.owner_id,'renter_id',b.renter_id,
 'listing_id',b.listing_id,'listing_title',(SELECT title FROM public.listings WHERE id=b.listing_id),'start_date',b.start_date,'end_date',b.end_date,
 'rental_centavos',total,'deposit_centavos',dep,'installment_count',p_count,
 'payment_policy','Online only. First rental installment and full required deposit before handover. Rental funds held until authorized verification; deposit held until return settlement.',
 'dispute_policy','Freeze applicable held funds during disputes. No unilateral deduction. Cancellation, release and refund require reviewed resolution.');
 INSERT INTO public.rental_agreements(id,booking_id,version,terms,secure_contract) VALUES(p_contract,b.id,1,note,snapshot);
 FOR i IN 1..p_count LOOP
  INSERT INTO public.secure_payment_obligations(booking_id,agreement_id,kind,installment_no,amount_centavos,due_date)
  VALUES(b.id,p_contract,'rental',i,total/p_count+CASE WHEN i<=total%p_count THEN 1 ELSE 0 END,
   b.start_date+CASE WHEN p_count=1 THEN 0 ELSE ((i-1)*(days-1))/(p_count-1) END);
 END LOOP;
 IF dep>0 THEN INSERT INTO public.secure_payment_obligations(booking_id,agreement_id,kind,installment_no,amount_centavos,due_date)
 VALUES(b.id,p_contract,'deposit',0,dep,b.start_date); END IF;
 PERFORM erental_events.emit(b.renter_id,'renter','rental_agreement_published',b.id,p_contract);
 RETURN p_contract;
END $$;

REVOKE ALL ON FUNCTION erental_events.validate_listing_rental_amounts(),
  erental_events.manila_rental_date(timestamptz),
  erental_events.standard_rental_charge(numeric, text, numeric, date, date),
  erental_events.standard_rental_offer(uuid, numeric, text, numeric, date, date),
  erental_events.lock_rental_offer(uuid, uuid),
  erental_events.guard_standard_rental_approval(),
  public.request_standard_rental(uuid, date, date, jsonb, text, jsonb, uuid)
  FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.request_standard_rental(uuid, date, date, jsonb, text, jsonb, uuid)
  TO authenticated;

COMMIT;
