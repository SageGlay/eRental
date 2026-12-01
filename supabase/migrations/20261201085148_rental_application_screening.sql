-- REVIEW PROPOSAL: generate a versioned migration using the Supabase CLI only
-- after rehearsing the predecessor chain and this transaction on disposable PostgreSQL.
-- DO NOT execute on production or mark as applied. No schema changes were deployed.
BEGIN;
DO $$
BEGIN
  IF to_regprocedure('erental_events.assert_contact_allowed(uuid,uuid)') IS NULL
     OR to_regprocedure('erental_events.emit(uuid,text,text,uuid,uuid)') IS NULL
     OR to_regprocedure('public.prepare_booking()') IS NULL
     OR to_regprocedure('public.guard_booking_update()') IS NULL
     OR NOT EXISTS (SELECT FROM pg_catalog.pg_constraint WHERE conrelid = 'public.bookings'::regclass AND contype = 'x')
     OR NOT EXISTS (SELECT FROM pg_catalog.pg_trigger WHERE tgrelid = 'public.bookings'::regclass AND tgname = 'bookings_prepare' AND tgenabled IN ('O','A'))
     OR has_table_privilege('authenticated','public.bookings','INSERT,UPDATE')
     OR has_any_column_privilege('anon','public.bookings','SELECT,INSERT,UPDATE') THEN
    RAISE EXCEPTION 'Verify the authoritative booking and communication trust contracts first.';
  END IF;
END $$;

-- Bit 1: rental purpose; bit 2: number of users; bit 4: terms acknowledgment.
-- A zero mask preserves existing listings and historical bookings.
ALTER TABLE public.listings ADD COLUMN application_requirement_mask smallint NOT NULL DEFAULT 0
  CHECK (application_requirement_mask BETWEEN 0 AND 7);
ALTER TABLE public.bookings
  ADD COLUMN application_requirement_mask smallint NOT NULL DEFAULT 0 CHECK (application_requirement_mask BETWEEN 0 AND 7),
  ADD COLUMN application_answers jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(application_answers) = 'object'),
  ADD COLUMN application_terms text;
GRANT INSERT(application_answers) ON public.bookings TO authenticated;
GRANT SELECT(application_requirement_mask, application_answers, application_terms) ON public.bookings TO authenticated;
-- Snapshot columns are not client-writable. Existing participant SELECT RLS is retained.

CREATE FUNCTION erental_events.guard_listing_screening() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.application_requirement_mask <> 0 AND auth.uid() IS DISTINCT FROM NEW.owner_id THEN
      RAISE EXCEPTION 'Only the listing owner configures screening.' USING ERRCODE='42501';
    END IF;
  ELSIF NEW.application_requirement_mask IS DISTINCT FROM OLD.application_requirement_mask
     AND (auth.uid() IS DISTINCT FROM OLD.owner_id OR NEW.owner_id IS DISTINCT FROM OLD.owner_id OR OLD.removed_by_admin OR NEW.removed_by_admin) THEN
    RAISE EXCEPTION 'Only the listing owner configures screening.' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER listings_guard_screening BEFORE INSERT OR UPDATE ON public.listings
FOR EACH ROW EXECUTE FUNCTION erental_events.guard_listing_screening();

CREATE FUNCTION erental_events.validate_booking_screening() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  rental public.listings;
  answers jsonb := NEW.application_answers;
  expected_keys text[] := ARRAY[]::text[];
  mask smallint;
  actor uuid := auth.uid();
BEGIN
  -- Runs after the established prepare_booking trigger. Never trust the caller's owner.
  IF actor IS NULL OR actor IS DISTINCT FROM NEW.renter_id OR NEW.owner_id IS NULL THEN
    RAISE EXCEPTION 'Sign in to submit your rental application.' USING ERRCODE='42501';
  END IF;
  PERFORM erental_events.assert_contact_allowed(actor, NEW.owner_id);
  SELECT * INTO rental FROM public.listings WHERE id=NEW.listing_id FOR SHARE;
  IF NOT FOUND OR rental.owner_id IS DISTINCT FROM NEW.owner_id OR rental.status <> 'available' OR rental.removed_by_admin
     OR rental.price IS DISTINCT FROM NEW.price OR rental.price_period IS DISTINCT FROM NEW.price_period THEN
    RAISE EXCEPTION 'Rental details changed. Reload before applying.' USING ERRCODE='40001';
  END IF;
  mask := rental.application_requirement_mask;
  IF answers IS NULL OR jsonb_typeof(answers) IS DISTINCT FROM 'object' OR octet_length(answers::text) > 20000 THEN
    RAISE EXCEPTION 'Invalid application answers.' USING ERRCODE='22023';
  END IF;
  IF (mask & 1) <> 0 THEN
    expected_keys := array_append(expected_keys,'purpose');
    IF jsonb_typeof(answers->'purpose') IS DISTINCT FROM 'string' OR coalesce(answers->>'purpose','') NOT IN ('personal','work','event','other') THEN
      RAISE EXCEPTION 'Select a rental purpose.' USING ERRCODE='22023';
    END IF;
  END IF;
  IF (mask & 2) <> 0 THEN
    expected_keys := array_append(expected_keys,'people_count');
    IF jsonb_typeof(answers->'people_count') IS DISTINCT FROM 'number' OR coalesce(answers->>'people_count','') !~ '^[1-9][0-9]{0,3}$' THEN
      RAISE EXCEPTION 'Enter a whole number of users from 1 to 9999.' USING ERRCODE='22023';
    END IF;
  END IF;
  IF (mask & 4) <> 0 THEN
    expected_keys := array_append(array_append(expected_keys,'rules_acknowledged'),'rules_text');
    IF answers->'rules_acknowledged' IS DISTINCT FROM 'true'::jsonb
       OR answers->'rules_text' IS DISTINCT FROM to_jsonb(coalesce(rental.terms,'')) THEN
      RAISE EXCEPTION 'Review the current rental rules and acknowledge them.' USING ERRCODE='22023';
    END IF;
    NEW.application_terms := coalesce(rental.terms,'');
  ELSE
    NEW.application_terms := NULL;
  END IF;
  IF EXISTS (SELECT FROM jsonb_object_keys(answers) AS k(key) WHERE NOT (k.key = ANY(expected_keys))) THEN
    RAISE EXCEPTION 'Application requirements changed. Reload before applying.' USING ERRCODE='22023';
  END IF;
  NEW.application_requirement_mask := mask;
  NEW.application_answers := answers - 'rules_text';
  RETURN NEW;
END $$;
CREATE TRIGGER bookings_screening_insert BEFORE INSERT ON public.bookings
FOR EACH ROW EXECUTE FUNCTION erental_events.validate_booking_screening();

CREATE FUNCTION erental_events.guard_booking_screening() RETURNS trigger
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
    IF NOT FOUND OR rental.owner_id IS DISTINCT FROM OLD.owner_id OR rental.status <> 'available' OR rental.removed_by_admin OR OLD.start_date < current_date THEN
      RAISE EXCEPTION 'The rental is no longer eligible for approval.' USING ERRCODE='22023';
    END IF;
    -- The existing exclusion constraint remains authoritative for overlaps.
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER bookings_screening_update BEFORE UPDATE ON public.bookings
FOR EACH ROW EXECUTE FUNCTION erental_events.guard_booking_screening();
REVOKE ALL ON FUNCTION erental_events.guard_listing_screening(), erental_events.validate_booking_screening(), erental_events.guard_booking_screening()
FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
