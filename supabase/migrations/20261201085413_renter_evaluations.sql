-- REVIEW PROPOSAL: not a versioned migration; requires disposable rehearsal.
BEGIN;
DO $$
BEGIN
  IF to_regprocedure('erental_events.guard_managed_completion()') IS NULL
  OR NOT EXISTS (SELECT FROM pg_catalog.pg_class WHERE oid='public.bookings'::regclass AND relrowsecurity)
  OR has_any_column_privilege('anon','public.bookings','SELECT,INSERT,UPDATE')
  THEN RAISE EXCEPTION 'Verify rental management predecessors and booking authorization first.'; END IF;
END $$;

CREATE TABLE public.renter_evaluations (
 booking_id uuid PRIMARY KEY REFERENCES public.bookings(id) ON DELETE RESTRICT,
 owner_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 renter_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 payment_rating smallint NOT NULL CHECK(payment_rating BETWEEN 1 AND 5),
 conduct_rating smallint NOT NULL CHECK(conduct_rating BETWEEN 1 AND 5),
 property_care_rating smallint NOT NULL CHECK(property_care_rating BETWEEN 1 AND 5),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(owner_id<>renter_id)
);
CREATE INDEX renter_evaluation_subject_idx ON public.renter_evaluations(renter_id,owner_id);
CREATE INDEX renter_evaluation_author_idx ON public.renter_evaluations(owner_id,created_at DESC);
ALTER TABLE public.renter_evaluations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.renter_evaluations FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.renter_evaluations TO authenticated;
CREATE POLICY evaluation_author_read ON public.renter_evaluations FOR SELECT TO authenticated
 USING(owner_id=(SELECT auth.uid()));

CREATE FUNCTION public.submit_renter_evaluation(p_booking uuid,p_payment integer,p_conduct integer,p_care integer)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; e public.renter_evaluations; actor uuid:=auth.uid();
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking AND owner_id=actor FOR UPDATE;
 IF NOT FOUND OR b.status<>'completed' THEN
  RAISE EXCEPTION 'Evaluation unavailable.' USING ERRCODE='42501';
 END IF;
 IF p_payment IS NULL OR p_conduct IS NULL OR p_care IS NULL OR
 p_payment NOT BETWEEN 1 AND 5 OR p_conduct NOT BETWEEN 1 AND 5 OR p_care NOT BETWEEN 1 AND 5 THEN
  RAISE EXCEPTION 'Choose all three ratings from 1 to 5.' USING ERRCODE='22023';
 END IF;
 SELECT * INTO e FROM public.renter_evaluations WHERE booking_id=b.id;
 IF FOUND THEN
   IF (e.owner_id,e.renter_id,e.payment_rating,e.conduct_rating,e.property_care_rating)
      IS NOT DISTINCT FROM (b.owner_id,b.renter_id,p_payment,p_conduct,p_care) THEN RETURN b.id; END IF;
   RAISE EXCEPTION 'An evaluation already exists.' USING ERRCODE='23505';
 END IF;
 INSERT INTO public.renter_evaluations(booking_id,owner_id,renter_id,payment_rating,conduct_rating,property_care_rating)
 VALUES(b.id,b.owner_id,b.renter_id,p_payment,p_conduct,p_care);
 RETURN b.id;
END $$;

-- Scope screening to a real pending application submitted to the current listing owner.
-- No arbitrary user-id lookup, no public reputation endpoint or comments. Suppress
-- the aggregate unless at least three distinct OTHER owners have rated this renter.
CREATE FUNCTION public.applicant_evaluation_summary(p_booking uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; result jsonb; actor uuid:=auth.uid();
BEGIN
 SELECT bookings.* INTO b FROM public.bookings JOIN public.listings l ON l.id=bookings.listing_id
 WHERE bookings.id=p_booking AND bookings.owner_id=actor AND bookings.status='pending'
 AND l.owner_id=actor AND l.status='available' AND NOT l.removed_by_admin;
 IF NOT FOUND THEN RAISE EXCEPTION 'Applicant summary unavailable.' USING ERRCODE='42501'; END IF;
 SELECT CASE WHEN count(DISTINCT e.owner_id)>=3 THEN
 jsonb_build_object('available',true,'payment',round(avg(e.payment_rating),1),'conduct',round(avg(e.conduct_rating),1),'care',round(avg(e.property_care_rating),1))
 ELSE jsonb_build_object('available',false) END INTO result
 FROM public.renter_evaluations e JOIN public.bookings previous ON previous.id=e.booking_id
 WHERE e.renter_id=b.renter_id AND e.owner_id<>actor AND previous.status='completed'
 AND previous.renter_id=e.renter_id AND previous.owner_id=e.owner_id
 AND e.created_at<=b.created_at;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.submit_renter_evaluation(uuid,integer,integer,integer),public.applicant_evaluation_summary(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.submit_renter_evaluation(uuid,integer,integer,integer),public.applicant_evaluation_summary(uuid) TO authenticated;
COMMIT;
