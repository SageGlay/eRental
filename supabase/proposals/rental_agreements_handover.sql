-- REVIEW PROPOSAL, NOT A VERSIONED MIGRATION.
-- Rehearse after all predecessor migrations and rental_application_screening.sql.
-- Native Storage authorization, grants and integration tests are release gates.
BEGIN;
DO $$
BEGIN
 IF to_regprocedure('erental_events.emit(uuid,text,text,uuid,uuid)') IS NULL
 OR to_regprocedure('erental_events.guard_booking_screening()') IS NULL
 OR NOT EXISTS (SELECT FROM pg_catalog.pg_class WHERE oid='public.bookings'::regclass AND relrowsecurity)
 OR NOT EXISTS (SELECT FROM pg_catalog.pg_class WHERE oid='storage.objects'::regclass AND relrowsecurity)
 OR has_table_privilege('authenticated','public.bookings','UPDATE')
 THEN RAISE EXCEPTION 'Verify predecessor migrations, booking grants and Storage RLS first.'; END IF;
END $$;

CREATE TABLE public.rental_agreements (
 id uuid PRIMARY KEY,
 booking_id uuid NOT NULL REFERENCES public.bookings(id) ON DELETE RESTRICT,
 version integer NOT NULL CHECK (version > 0),
 terms text NOT NULL CHECK (char_length(terms) BETWEEN 1 AND 8000),
 document_path text UNIQUE,
 owner_accepted_at timestamptz,
 renter_accepted_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(booking_id,version),
 CHECK (document_path IS NULL OR document_path = booking_id::text || '/' || id::text || '.pdf')
);
CREATE TABLE public.rental_handovers (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 booking_id uuid NOT NULL REFERENCES public.bookings(id) ON DELETE RESTRICT,
 stage text NOT NULL CHECK(stage IN ('check_in','check_out')),
 condition text NOT NULL CHECK(condition IN ('good','wear','existing_damage','damaged','other')),
 notes text NOT NULL CHECK(char_length(notes) BETWEEN 1 AND 2000),
 recorded_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(booking_id,stage)
);
ALTER TABLE public.rental_agreements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rental_handovers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rental_agreements,public.rental_handovers FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.rental_agreements,public.rental_handovers TO authenticated;
CREATE POLICY agreement_participant_read ON public.rental_agreements FOR SELECT TO authenticated
 USING(EXISTS(SELECT FROM public.bookings b WHERE b.id=booking_id AND auth.uid() IN (b.owner_id,b.renter_id)));
CREATE POLICY handover_participant_read ON public.rental_handovers FOR SELECT TO authenticated
 USING(EXISTS(SELECT FROM public.bookings b WHERE b.id=booking_id AND auth.uid() IN (b.owner_id,b.renter_id)));

INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 VALUES('rental-agreements','rental-agreements',false,5242880,ARRAY['application/pdf']);
-- These policies are scoped to a single private bucket; no client replacement/deletion.
-- Restrictive policies prevent broader permissive policies from bypassing the new bucket.
CREATE POLICY rental_agreement_upload ON storage.objects FOR INSERT TO authenticated
 WITH CHECK(bucket_id='rental-agreements' AND EXISTS(
 SELECT FROM public.bookings b WHERE b.id::text=split_part(name,'/',1)
 AND b.owner_id=auth.uid() AND b.status='accepted'
 AND name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}[.]pdf$'
 AND NOT EXISTS(SELECT FROM public.rental_handovers h WHERE h.booking_id=b.id)));
CREATE POLICY rental_agreement_download ON storage.objects FOR SELECT TO authenticated
 USING(bucket_id='rental-agreements' AND EXISTS(
 SELECT FROM public.rental_agreements a JOIN public.bookings b ON b.id=a.booking_id
 WHERE a.document_path=name AND auth.uid() IN(b.owner_id,b.renter_id)));
CREATE POLICY rental_agreement_insert_boundary ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
 WITH CHECK(bucket_id <> 'rental-agreements' OR EXISTS(
 SELECT FROM public.bookings b WHERE b.id::text=split_part(name,'/',1)
 AND b.owner_id=auth.uid() AND b.status='accepted'
 AND name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}[.]pdf$'
 AND NOT EXISTS(SELECT FROM public.rental_handovers h WHERE h.booking_id=b.id)));
CREATE POLICY rental_agreement_select_boundary ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
 USING(bucket_id <> 'rental-agreements' OR EXISTS(
 SELECT FROM public.rental_agreements a JOIN public.bookings b ON b.id=a.booking_id
 WHERE a.document_path=name AND auth.uid() IN(b.owner_id,b.renter_id)));
-- Anonymous users have no booking SELECT grant; do not reference private tables
-- in their restrictive predicates, which could break unrelated bucket queries.
CREATE POLICY rental_agreement_anon_insert_boundary ON storage.objects AS RESTRICTIVE FOR INSERT TO anon
 WITH CHECK(bucket_id <> 'rental-agreements');
CREATE POLICY rental_agreement_anon_select_boundary ON storage.objects AS RESTRICTIVE FOR SELECT TO anon
 USING(bucket_id <> 'rental-agreements');
CREATE POLICY rental_agreement_no_replace ON storage.objects AS RESTRICTIVE FOR UPDATE TO PUBLIC
 USING(bucket_id <> 'rental-agreements') WITH CHECK(bucket_id <> 'rental-agreements');
CREATE POLICY rental_agreement_no_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO PUBLIC
 USING(bucket_id <> 'rental-agreements');

ALTER TABLE public.notifications DROP CONSTRAINT notifications_event_type_check,
 ADD CONSTRAINT notifications_event_type_check CHECK(event_type IN(
 'booking_requested','booking_accepted','booking_rejected','booking_cancelled','rental_completed',
 'inquiry_received','message_received','simulated_payment_recorded','simulated_refund_recorded',
 'verification_approved','verification_rejected','viewing_requested','viewing_confirmed',
 'viewing_declined','viewing_reschedule_proposed','viewing_reschedule_accepted',
 'viewing_reschedule_declined','viewing_cancelled','viewing_completed','review_published',
 'review_response_published','review_dispute_resolved','review_visibility_updated','conversation_report_resolved',
 'rental_agreement_published','rental_agreement_accepted','rental_agreement_mutual','rental_check_in','rental_check_out'));

CREATE FUNCTION public.publish_rental_agreement(p_booking uuid,p_version_id uuid,p_terms text,p_attach boolean)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; a public.rental_agreements; next_version integer; path text; note text:=btrim(p_terms);
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking AND owner_id=auth.uid() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Rental unavailable.' USING ERRCODE='42501'; END IF;
 IF p_version_id IS NULL OR p_attach IS NULL OR note IS NULL OR char_length(note) NOT BETWEEN 1 AND 8000
 THEN RAISE EXCEPTION 'Enter agreement terms.' USING ERRCODE='22023'; END IF;
 IF p_attach THEN path:=b.id::text||'/'||p_version_id::text||'.pdf'; END IF;
 SELECT * INTO a FROM public.rental_agreements WHERE id=p_version_id;
 IF FOUND THEN
   IF a.booking_id=b.id AND a.terms=note AND a.document_path IS NOT DISTINCT FROM path THEN RETURN a.id; END IF;
   RAISE EXCEPTION 'Agreement reference already used.' USING ERRCODE='23505';
 END IF;
 IF b.status<>'accepted' OR EXISTS(SELECT FROM public.rental_handovers WHERE booking_id=b.id)
 THEN RAISE EXCEPTION 'Agreement cannot be revised after handover or rental closure.' USING ERRCODE='22023'; END IF;
 IF path IS NOT NULL AND NOT EXISTS(SELECT FROM storage.objects o
 WHERE o.bucket_id='rental-agreements' AND o.name=path
 AND o.metadata->>'mimetype'='application/pdf'
 AND CASE WHEN (o.metadata->>'size') ~ '^[0-9]{1,8}$' THEN (o.metadata->>'size')::bigint BETWEEN 5 AND 5242880 ELSE false END)
 THEN RAISE EXCEPTION 'Private PDF upload is not confirmed.' USING ERRCODE='22023'; END IF;
 SELECT coalesce(max(version),0)+1 INTO next_version FROM public.rental_agreements WHERE booking_id=b.id;
 INSERT INTO public.rental_agreements(id,booking_id,version,terms,document_path)
 VALUES(p_version_id,b.id,next_version,note,path);
 PERFORM erental_events.emit(b.renter_id,'renter','rental_agreement_published',b.id,p_version_id);
 RETURN p_version_id;
END $$;

CREATE FUNCTION public.accept_rental_agreement(p_booking uuid,p_version_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; a public.rental_agreements; actor uuid:=auth.uid(); other_id uuid; other_role text;
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking AND actor IN(owner_id,renter_id) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Rental unavailable.' USING ERRCODE='42501'; END IF;
 SELECT * INTO a FROM public.rental_agreements WHERE booking_id=b.id ORDER BY version DESC LIMIT 1;
 IF b.status<>'accepted' OR a.id IS DISTINCT FROM p_version_id OR p_version_id IS NULL
 THEN RAISE EXCEPTION 'Review the current agreement version.' USING ERRCODE='40001'; END IF;
 IF actor=b.owner_id THEN
   IF a.owner_accepted_at IS NOT NULL THEN RETURN; END IF;
   UPDATE public.rental_agreements SET owner_accepted_at=clock_timestamp() WHERE id=a.id RETURNING * INTO a;
   other_id:=b.renter_id; other_role:='renter';
 ELSE
   IF a.renter_accepted_at IS NOT NULL THEN RETURN; END IF;
   UPDATE public.rental_agreements SET renter_accepted_at=clock_timestamp() WHERE id=a.id RETURNING * INTO a;
   other_id:=b.owner_id; other_role:='owner';
 END IF;
 IF a.owner_accepted_at IS NOT NULL AND a.renter_accepted_at IS NOT NULL THEN
   PERFORM erental_events.emit(b.owner_id,'owner','rental_agreement_mutual',b.id,a.id);
   PERFORM erental_events.emit(b.renter_id,'renter','rental_agreement_mutual',b.id,a.id);
 ELSE
   PERFORM erental_events.emit(other_id,other_role,'rental_agreement_accepted',b.id,a.id);
 END IF;
END $$;

CREATE FUNCTION public.record_rental_handover(p_booking uuid,p_stage text,p_condition text,p_notes text)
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
 IF p_stage='check_in' AND b.start_date>current_date THEN RAISE EXCEPTION 'Rental has not started.' USING ERRCODE='22023'; END IF;
 IF p_stage='check_out' AND NOT EXISTS(SELECT FROM public.rental_handovers WHERE booking_id=b.id AND stage='check_in')
 THEN RAISE EXCEPTION 'Record check-in first.' USING ERRCODE='22023'; END IF;
 INSERT INTO public.rental_handovers(booking_id,stage,condition,notes,recorded_by)
 VALUES(b.id,p_stage,p_condition,note,b.owner_id) RETURNING * INTO h;
 PERFORM erental_events.emit(b.renter_id,'renter',CASE WHEN p_stage='check_in' THEN 'rental_check_in' ELSE 'rental_check_out' END,b.id,h.id);
 RETURN h.id;
END $$;

-- Opt-in lifecycle: a published agreement activates the managed completion gate.
-- Historical bookings with no agreement keep existing completion rules.
CREATE FUNCTION erental_events.guard_managed_completion() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.rental_agreements;
BEGIN
 IF OLD.status='accepted' AND NEW.status='completed' THEN
 SELECT * INTO a FROM public.rental_agreements WHERE booking_id=OLD.id ORDER BY version DESC LIMIT 1;
 IF FOUND AND (a.owner_accepted_at IS NULL OR a.renter_accepted_at IS NULL
 OR NOT EXISTS(SELECT FROM public.rental_handovers WHERE booking_id=OLD.id AND stage='check_out'))
 THEN RAISE EXCEPTION 'Accept the agreement and record check-in and return before completing this rental.' USING ERRCODE='22023'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER bookings_guard_managed_completion BEFORE UPDATE OF status ON public.bookings
 FOR EACH ROW EXECUTE FUNCTION erental_events.guard_managed_completion();
REVOKE ALL ON FUNCTION public.publish_rental_agreement(uuid,uuid,text,boolean),public.accept_rental_agreement(uuid,uuid),public.record_rental_handover(uuid,text,text,text),erental_events.guard_managed_completion() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.publish_rental_agreement(uuid,uuid,text,boolean),public.accept_rental_agreement(uuid,uuid),public.record_rental_handover(uuid,text,text,text) TO authenticated;
COMMIT;
