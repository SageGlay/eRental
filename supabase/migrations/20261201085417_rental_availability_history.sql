-- REVIEW PROPOSAL: not a versioned migration. Rehearse on disposable PostgreSQL
-- after the previous three rental management proposals. Never apply directly to production.
BEGIN;
DO $$
BEGIN
 IF to_regprocedure('public.listing_booked_ranges(uuid)') IS NULL
 OR to_regprocedure('erental_events.guard_managed_completion()') IS NULL
 OR NOT EXISTS (SELECT FROM pg_catalog.pg_class WHERE oid='public.bookings'::regclass AND relrowsecurity)
 THEN RAISE EXCEPTION 'Verify the existing rental management and booking contracts first.'; END IF;
END $$;
-- Keep the existing date-only RPC contract but authorize the source listing.
-- The public receives accepted date ranges only, not participant/booking IDs.
CREATE OR REPLACE FUNCTION public.listing_booked_ranges(p_listing_id uuid)
RETURNS TABLE(start_date date,end_date date)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT EXISTS (SELECT FROM public.listings l WHERE l.id=p_listing_id
   AND NOT l.removed_by_admin AND (l.status='available' OR (l.status='unavailable' AND l.owner_id=auth.uid())))
 THEN RAISE EXCEPTION 'Rental availability unavailable.' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT b.start_date,b.end_date FROM public.bookings b
 WHERE b.listing_id=p_listing_id AND b.status='accepted' AND b.end_date>=current_date
 ORDER BY b.start_date,b.end_date;
END $$;
REVOKE ALL ON FUNCTION public.listing_booked_ranges(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.listing_booked_ranges(uuid) TO anon,authenticated;

CREATE TABLE public.rental_application_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 booking_id uuid NOT NULL REFERENCES public.bookings(id) ON DELETE RESTRICT,
 previous_status text CHECK(previous_status IN('pending','accepted','rejected','cancelled','completed')),
 status text NOT NULL CHECK(status IN('pending','accepted','rejected','cancelled','completed')),
 event_kind text NOT NULL CHECK(event_kind IN('submitted','transition')),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((event_kind='submitted' AND previous_status IS NULL AND status='pending') OR
       (event_kind='transition' AND previous_status IS NOT NULL AND previous_status<>status))
);
CREATE INDEX rental_application_events_booking_idx ON public.rental_application_events(booking_id,id);
ALTER TABLE public.rental_application_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rental_application_events FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.rental_application_events TO authenticated;
CREATE POLICY rental_application_history_participant ON public.rental_application_events FOR SELECT TO authenticated
 USING(EXISTS(SELECT FROM public.bookings b WHERE b.id=booking_id AND auth.uid() IN(b.renter_id,b.owner_id)));
CREATE FUNCTION erental_events.record_application_status() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.status='pending' THEN
   INSERT INTO public.rental_application_events(booking_id,status,event_kind) VALUES(NEW.id,NEW.status,'submitted');
  END IF;
 ELSIF OLD.status IS DISTINCT FROM NEW.status THEN
  INSERT INTO public.rental_application_events(booking_id,previous_status,status,event_kind)
  VALUES(NEW.id,OLD.status,NEW.status,'transition');
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER rental_application_history AFTER INSERT OR UPDATE OF status ON public.bookings
 FOR EACH ROW EXECUTE FUNCTION erental_events.record_application_status();
REVOKE ALL ON FUNCTION erental_events.record_application_status() FROM PUBLIC,anon,authenticated,service_role;
-- No synthetic history/backfill: older bookings retain their authoritative current status.
-- Existing booking notification triggers are not duplicated or modified.
COMMIT;
