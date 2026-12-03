BEGIN;

-- A private write marker makes concurrent changes visible at READ COMMITTED and
-- forces serialization failure at stronger snapshot levels. No backfill is needed.
CREATE TABLE erental_events.listing_availability_serial (
  listing_id uuid PRIMARY KEY REFERENCES public.listings(id) ON DELETE CASCADE,
  revision bigint NOT NULL DEFAULT 1
);
ALTER TABLE erental_events.listing_availability_serial ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON erental_events.listing_availability_serial FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION erental_events.serialize_listing_availability(p_listing_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- Callers have already taken their listing/profile locks. Never wait here
  -- while holding a booking row: acceptance may auto-decline that row.
  IF NOT pg_try_advisory_xact_lock(hashtextextended('erental_listing_availability:' || p_listing_id::text, 0)) THEN
    RAISE EXCEPTION 'Availability changed while this request was being processed. Refresh and try again.' USING ERRCODE = '40001';
  END IF;
  INSERT INTO erental_events.listing_availability_serial(listing_id) VALUES (p_listing_id)
  ON CONFLICT (listing_id) DO UPDATE SET revision = listing_availability_serial.revision + 1;
END;
$$;
REVOKE ALL ON FUNCTION erental_events.serialize_listing_availability(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE public.listing_availability_blocks (
  id uuid PRIMARY KEY,
  listing_id uuid NOT NULL REFERENCES public.listings(id) ON DELETE CASCADE,
  start_date date NOT NULL,
  end_date date NOT NULL,
  category text NOT NULL CHECK (category IN ('maintenance', 'renovation', 'personal', 'closure', 'other')),
  note text CHECK (char_length(note) <= 500),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  removed_at timestamptz,
  CHECK (isfinite(start_date) AND isfinite(end_date) AND start_date <= end_date)
);
CREATE INDEX listing_availability_blocks_active_idx ON public.listing_availability_blocks(listing_id, start_date, end_date)
WHERE removed_at IS NULL;
ALTER TABLE public.listing_availability_blocks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.listing_availability_blocks FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.listing_availability_blocks TO authenticated;
CREATE POLICY listing_availability_blocks_owner_read ON public.listing_availability_blocks FOR SELECT TO authenticated
USING (EXISTS (
  SELECT FROM public.listings l WHERE l.id = listing_id AND l.owner_id = (SELECT auth.uid())
));

CREATE FUNCTION public.create_listing_availability_block(
  p_id uuid, p_listing_id uuid, p_start_date date, p_end_date date, p_category text, p_note text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  owner_note text := nullif(btrim(p_note), '');
  previous public.listing_availability_blocks;
  conflict_id uuid;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'Only the listing owner can manage availability.' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.listings l
    WHERE l.id = p_listing_id AND l.owner_id = actor AND l.status <> 'removed' AND NOT l.removed_by_admin
    FOR SHARE;
  IF NOT FOUND OR erental_events.marketplace_suspended(actor) THEN
    RAISE EXCEPTION 'Only an eligible listing owner can manage availability.' USING ERRCODE = '42501';
  END IF;
  IF p_id IS NULL OR p_start_date IS NULL OR p_end_date IS NULL OR NOT isfinite(p_start_date) OR NOT isfinite(p_end_date)
    OR p_end_date < p_start_date OR p_category IS NULL OR p_category NOT IN ('maintenance', 'renovation', 'personal', 'closure', 'other')
    OR char_length(owner_note) > 500 THEN
    RAISE EXCEPTION 'Enter a valid date range and block reason.' USING ERRCODE = '22023';
  END IF;
  PERFORM erental_events.serialize_listing_availability(p_listing_id);
  SELECT * INTO previous FROM public.listing_availability_blocks b WHERE b.id = p_id;
  IF FOUND THEN
    IF (previous.listing_id, previous.created_by, previous.start_date, previous.end_date, previous.category, previous.note)
       IS NOT DISTINCT FROM (p_listing_id, actor, p_start_date, p_end_date, p_category, owner_note) THEN
      RETURN previous.id;
    END IF;
    RAISE EXCEPTION 'The availability block could not be saved.' USING ERRCODE = '23505';
  END IF;
  IF p_start_date < (now() AT TIME ZONE 'Asia/Manila')::date THEN
    RAISE EXCEPTION 'A new block cannot start in the past.' USING ERRCODE = '22023';
  END IF;
  SELECT b.id INTO conflict_id FROM public.bookings b
    WHERE b.listing_id = p_listing_id AND b.status = 'accepted'
      AND b.stay && daterange(p_start_date, p_end_date, '[]')
    ORDER BY b.start_date, b.id LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'The block overlaps a confirmed rental.' USING ERRCODE = '23P01', DETAIL = conflict_id::text;
  END IF;
  INSERT INTO public.listing_availability_blocks(id, listing_id, start_date, end_date, category, note, created_by)
  VALUES (p_id, p_listing_id, p_start_date, p_end_date, p_category, owner_note, actor);
  RETURN p_id;
END;
$$;

CREATE FUNCTION public.remove_listing_availability_block(p_listing_id uuid, p_block_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid := auth.uid();
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'Only the listing owner can manage availability.' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.listings l
    WHERE l.id = p_listing_id AND l.owner_id = actor AND l.status <> 'removed' AND NOT l.removed_by_admin
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only the listing owner can manage availability.' USING ERRCODE = '42501';
  END IF;
  PERFORM erental_events.serialize_listing_availability(p_listing_id);
  UPDATE public.listing_availability_blocks b SET removed_at = clock_timestamp()
    WHERE b.id = p_block_id AND b.listing_id = p_listing_id AND b.removed_at IS NULL;
  IF NOT FOUND AND NOT EXISTS (
    SELECT FROM public.listing_availability_blocks b WHERE b.id = p_block_id AND b.listing_id = p_listing_id
  ) THEN
    RAISE EXCEPTION 'Availability block unavailable.' USING ERRCODE = '42501';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.create_listing_availability_block(uuid, uuid, date, date, text, text),
  public.remove_listing_availability_block(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_listing_availability_block(uuid, uuid, date, date, text, text),
  public.remove_listing_availability_block(uuid, uuid) TO authenticated;

CREATE FUNCTION erental_events.guard_booking_availability() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE requested daterange := daterange(NEW.start_date, NEW.end_date, '[]');
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.status <> 'accepted' OR (
      OLD.status = 'accepted' AND (NEW.listing_id, NEW.start_date, NEW.end_date) = (OLD.listing_id, OLD.start_date, OLD.end_date)
    ) THEN RETURN NEW; END IF;
  END IF;
  PERFORM 1 FROM public.listings l WHERE l.id = NEW.listing_id AND l.owner_id = NEW.owner_id
    AND l.status = 'available' AND NOT l.removed_by_admin
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This listing is not available for rent.' USING ERRCODE = '22023';
  END IF;
  PERFORM erental_events.serialize_listing_availability(NEW.listing_id);
  IF EXISTS (
    SELECT FROM public.listing_availability_blocks b
    WHERE b.listing_id = NEW.listing_id AND b.removed_at IS NULL AND daterange(b.start_date, b.end_date, '[]') && requested
  ) THEN
    RAISE EXCEPTION 'The selected dates are unavailable.' USING ERRCODE = '23P01';
  END IF;
  IF EXISTS (
    SELECT FROM public.bookings b WHERE b.listing_id = NEW.listing_id AND b.status = 'accepted'
      AND b.id <> NEW.id AND b.stay && requested
  ) THEN
    RAISE EXCEPTION 'Those dates are already booked.' USING ERRCODE = '23P01';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER zzz_booking_availability BEFORE INSERT OR UPDATE OF status, listing_id, start_date, end_date ON public.bookings
FOR EACH ROW EXECUTE FUNCTION erental_events.guard_booking_availability();
REVOKE ALL ON FUNCTION erental_events.guard_booking_availability() FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION erental_events.guard_owner_listing_removal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- The established administrator moderation route keeps its own audit and rule.
  IF NEW.status = 'removed' AND OLD.status <> 'removed' AND NOT NEW.removed_by_admin AND auth.uid() = OLD.owner_id THEN
    PERFORM erental_events.serialize_listing_availability(OLD.id);
    IF EXISTS (SELECT FROM public.bookings b WHERE b.listing_id = OLD.id AND b.status = 'accepted') THEN
      RAISE EXCEPTION 'Resolve confirmed rentals before removing this listing.' USING ERRCODE = '23P01';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER listings_owner_removal_guard BEFORE UPDATE OF status ON public.listings
FOR EACH ROW EXECUTE FUNCTION erental_events.guard_owner_listing_removal();
REVOKE ALL ON FUNCTION erental_events.guard_owner_listing_removal() FROM PUBLIC, anon, authenticated, service_role;

-- Existing callers keep the same date-only RPC shape. Owner notes and account
-- references stay behind the private owner read policy above.
CREATE OR REPLACE FUNCTION public.listing_booked_ranges(p_listing_id uuid)
RETURNS TABLE(start_date date, end_date date)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE business_date date := (now() AT TIME ZONE 'Asia/Manila')::date;
BEGIN
  IF NOT EXISTS (
    SELECT FROM public.listings l WHERE l.id = p_listing_id AND NOT l.removed_by_admin
      AND ((l.owner_id = auth.uid() AND l.status IN ('available', 'unavailable'))
        OR (l.status = 'available' AND public.marketplace_listing_visible(l.id)))
  ) THEN
    RAISE EXCEPTION 'Rental availability unavailable.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT ranges.start_date, ranges.end_date FROM (
      SELECT b.start_date, b.end_date FROM public.bookings b
        WHERE b.listing_id = p_listing_id AND b.status = 'accepted' AND b.end_date >= business_date
      UNION
      SELECT b.start_date, b.end_date FROM public.listing_availability_blocks b
        WHERE b.listing_id = p_listing_id AND b.removed_at IS NULL AND b.end_date >= business_date
    ) ranges ORDER BY ranges.start_date, ranges.end_date;
END;
$$;
REVOKE ALL ON FUNCTION public.listing_booked_ranges(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.listing_booked_ranges(uuid) TO anon, authenticated;

COMMIT;
