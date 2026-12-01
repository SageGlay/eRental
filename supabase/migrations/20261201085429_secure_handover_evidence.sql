-- REVIEW PROPOSAL ONLY. After secure_sandbox_checkout.sql. No releases.
BEGIN;
DO $$ BEGIN
 IF to_regclass('public.secure_checkout_attempts') IS NULL OR to_regprocedure('extensions.digest(text,text)') IS NULL
 OR to_regprocedure('public.is_admin()') IS NULL THEN RAISE EXCEPTION 'Verify predecessors and crypto extension.'; END IF;
END $$;
CREATE TABLE public.secure_handover_evidence (
 id uuid PRIMARY KEY,
 booking_id uuid NOT NULL UNIQUE REFERENCES public.bookings(id) ON DELETE RESTRICT,
 agreement_id uuid NOT NULL REFERENCES public.rental_agreements(id) ON DELETE RESTRICT,
 photo_path text NOT NULL UNIQUE,
 condition text NOT NULL CHECK(condition IN('good','wear','existing_damage','damaged','other')),
 notes text NOT NULL CHECK(char_length(notes) BETWEEN 1 AND 2000),
 submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 renter_ack_at timestamptz,
 owner_confirmed_at timestamptz,
 CHECK(photo_path=booking_id::text||'/'||id::text||'.jpg'),
 CHECK(owner_confirmed_at IS NULL OR renter_ack_at IS NOT NULL)
);
CREATE TABLE erental_events.secure_handover_codes (
 evidence_id uuid PRIMARY KEY REFERENCES public.secure_handover_evidence(id) ON DELETE RESTRICT,
 code_hash bytea NOT NULL,
 issued_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL,
 consumed_at timestamptz
);
ALTER TABLE public.secure_handover_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE erental_events.secure_handover_codes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.secure_handover_evidence,erental_events.secure_handover_codes FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.secure_handover_evidence TO authenticated;
CREATE FUNCTION public.can_read_secure_handover(p_booking uuid,p_ready boolean)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM public.bookings b WHERE b.id=p_booking AND auth.uid() IS NOT NULL
 AND (auth.uid() IN(b.owner_id,b.renter_id) OR (p_ready AND public.is_admin())))
$$;
REVOKE ALL ON FUNCTION public.can_read_secure_handover(uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
-- Avoid accepting a caller-supplied ready flag as authority: the helper is
-- only for row policies; it returns no evidence itself.
GRANT EXECUTE ON FUNCTION public.can_read_secure_handover(uuid,boolean) TO authenticated;
CREATE POLICY secure_handover_read ON public.secure_handover_evidence FOR SELECT TO authenticated
 USING(public.can_read_secure_handover(booking_id,owner_confirmed_at IS NOT NULL));

CREATE FUNCTION erental_events.secure_handover_ready(p_booking uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(
 SELECT FROM public.bookings b JOIN public.rental_agreements a ON a.booking_id=b.id
 WHERE b.id=p_booking AND b.secure_payment_required AND b.status='accepted'
 AND b.start_date<=(now() AT TIME ZONE 'Asia/Manila')::date AND b.end_date>=(now() AT TIME ZONE 'Asia/Manila')::date
 AND a.secure_contract IS NOT NULL AND a.owner_accepted_at IS NOT NULL AND a.renter_accepted_at IS NOT NULL
 AND (SELECT count(*) FROM public.profiles p WHERE p.id IN(b.owner_id,b.renter_id) AND p.verified_at IS NOT NULL AND p.verified_kind IS NOT NULL)=2
 AND NOT EXISTS(SELECT FROM public.simulated_payments p WHERE p.booking_id=b.id)
 AND EXISTS(SELECT FROM public.secure_payment_obligations o WHERE o.booking_id=b.id AND o.agreement_id=a.id AND o.kind='rental' AND o.installment_no=1)
 AND (SELECT coalesce(sum(o.amount_centavos),0) FROM public.secure_payment_obligations o WHERE o.booking_id=b.id AND o.kind='deposit')=(a.secure_contract->>'deposit_centavos')::bigint
 AND NOT EXISTS(SELECT FROM public.secure_payment_obligations o WHERE o.booking_id=b.id
 AND (o.kind='deposit' OR o.installment_no=1)
 AND (o.agreement_id<>a.id OR NOT EXISTS(SELECT FROM public.secure_funding_events f WHERE f.obligation_id=o.id AND f.amount_centavos=o.amount_centavos)))
 )
$$;
REVOKE ALL ON FUNCTION erental_events.secure_handover_ready(uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.can_upload_secure_handover(p_name text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM public.bookings b WHERE b.id::text=split_part(p_name,'/',1)
 AND b.owner_id=auth.uid() AND p_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}[.]jpg$'
 AND erental_events.secure_handover_ready(b.id)
 AND NOT EXISTS(SELECT FROM public.secure_handover_evidence h WHERE h.booking_id=b.id))
$$;
REVOKE ALL ON FUNCTION public.can_upload_secure_handover(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.can_upload_secure_handover(text) TO authenticated;
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 VALUES('secure-handover-photos','secure-handover-photos',false,5242880,ARRAY['image/jpeg']);
CREATE POLICY secure_photo_insert ON storage.objects FOR INSERT TO authenticated
 WITH CHECK(bucket_id='secure-handover-photos' AND public.can_upload_secure_handover(name));
CREATE POLICY secure_photo_insert_boundary ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
 WITH CHECK(bucket_id<>'secure-handover-photos' OR public.can_upload_secure_handover(name));
CREATE POLICY secure_photo_read ON storage.objects FOR SELECT TO authenticated
 USING(bucket_id='secure-handover-photos' AND EXISTS(SELECT FROM public.secure_handover_evidence h WHERE h.photo_path=name));
CREATE POLICY secure_photo_read_boundary ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
 USING(bucket_id<>'secure-handover-photos' OR EXISTS(SELECT FROM public.secure_handover_evidence h WHERE h.photo_path=name));
CREATE POLICY secure_photo_anon_insert ON storage.objects AS RESTRICTIVE FOR INSERT TO anon WITH CHECK(bucket_id<>'secure-handover-photos');
CREATE POLICY secure_photo_anon_read ON storage.objects AS RESTRICTIVE FOR SELECT TO anon USING(bucket_id<>'secure-handover-photos');
CREATE POLICY secure_photo_no_update ON storage.objects AS RESTRICTIVE FOR UPDATE TO PUBLIC USING(bucket_id<>'secure-handover-photos') WITH CHECK(bucket_id<>'secure-handover-photos');
CREATE POLICY secure_photo_no_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO PUBLIC USING(bucket_id<>'secure-handover-photos');
ALTER TABLE public.notifications DROP CONSTRAINT notifications_event_type_check,
 ADD CONSTRAINT notifications_event_type_check CHECK(event_type IN(
 'booking_requested','booking_accepted','booking_rejected','booking_cancelled','rental_completed',
 'inquiry_received','message_received','simulated_payment_recorded','simulated_refund_recorded',
 'verification_approved','verification_rejected','viewing_requested','viewing_confirmed',
 'viewing_declined','viewing_reschedule_proposed','viewing_reschedule_accepted',
 'viewing_reschedule_declined','viewing_cancelled','viewing_completed','review_published',
 'review_response_published','review_dispute_resolved','review_visibility_updated','conversation_report_resolved',
 'rental_agreement_published','rental_agreement_accepted','rental_agreement_mutual','rental_check_in','rental_check_out','secure_handover_submitted','secure_handover_ready'));
CREATE FUNCTION public.submit_secure_handover(p_booking uuid,p_evidence uuid,p_condition text,p_notes text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; h public.secure_handover_evidence; a uuid; path text; note text:=btrim(p_notes);
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking AND owner_id=auth.uid() FOR UPDATE;
 IF NOT FOUND OR p_evidence IS NULL OR p_condition IS NULL OR p_condition NOT IN('good','wear','existing_damage','damaged','other')
 OR note IS NULL OR char_length(note) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Handover unavailable.' USING ERRCODE='42501'; END IF;
 SELECT * INTO h FROM public.secure_handover_evidence WHERE booking_id=b.id;
 IF FOUND THEN
  IF h.id=p_evidence AND h.condition=p_condition AND h.notes=note THEN RETURN h.id; END IF;
  RAISE EXCEPTION 'Evidence already submitted.';
 END IF;
 IF NOT erental_events.secure_handover_ready(b.id) THEN RAISE EXCEPTION 'Contract, funding, verification and rental dates must qualify.'; END IF;
 SELECT id INTO a FROM public.rental_agreements WHERE booking_id=b.id AND secure_contract IS NOT NULL;
 path:=b.id::text||'/'||p_evidence::text||'.jpg';
 IF NOT EXISTS(SELECT FROM storage.objects o WHERE o.bucket_id='secure-handover-photos' AND o.name=path
 AND o.metadata->>'mimetype'='image/jpeg' AND CASE WHEN o.metadata->>'size' ~ '^[0-9]{1,8}$' THEN (o.metadata->>'size')::bigint BETWEEN 4 AND 5242880 ELSE false END)
 THEN RAISE EXCEPTION 'Private JPEG upload not confirmed.'; END IF;
 INSERT INTO public.secure_handover_evidence(id,booking_id,agreement_id,photo_path,condition,notes) VALUES(p_evidence,b.id,a,path,p_condition,note);
 PERFORM erental_events.emit(b.renter_id,'renter','secure_handover_submitted',b.id,p_evidence);
 RETURN p_evidence;
END $$;
-- Renter requests a high-entropy single-use code only after actual receipt.
-- It is not a 6-digit guessable PIN. Only the hash is persisted.
CREATE FUNCTION public.issue_secure_handover_code(p_booking uuid,p_evidence uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; h public.secure_handover_evidence; token uuid:=gen_random_uuid(); now_at timestamptz:=clock_timestamp();
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking AND renter_id=auth.uid() FOR UPDATE;
 IF NOT FOUND OR NOT erental_events.secure_handover_ready(b.id) THEN RAISE EXCEPTION 'Handover unavailable.' USING ERRCODE='42501'; END IF;
 SELECT * INTO h FROM public.secure_handover_evidence WHERE id=p_evidence AND booking_id=b.id FOR UPDATE;
 IF NOT FOUND OR h.owner_confirmed_at IS NOT NULL THEN RAISE EXCEPTION 'Handover unavailable.'; END IF;
 IF EXISTS(SELECT FROM erental_events.secure_handover_codes WHERE evidence_id=h.id AND issued_at>now_at-interval '30 seconds')
 THEN RAISE EXCEPTION 'Wait 30 seconds before replacing a code.'; END IF;
 INSERT INTO erental_events.secure_handover_codes(evidence_id,code_hash,issued_at,expires_at)
 VALUES(h.id,extensions.digest(token::text,'sha256'),now_at,now_at+interval '10 minutes')
 ON CONFLICT(evidence_id) DO UPDATE SET code_hash=excluded.code_hash,issued_at=excluded.issued_at,expires_at=excluded.expires_at,consumed_at=NULL;
 UPDATE public.secure_handover_evidence SET renter_ack_at=coalesce(renter_ack_at,now_at) WHERE id=h.id;
 RETURN token;
END $$;
CREATE FUNCTION public.confirm_secure_handover(p_booking uuid,p_evidence uuid,p_code uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; h public.secure_handover_evidence; changed integer;
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking AND owner_id=auth.uid() FOR UPDATE;
 IF NOT FOUND OR NOT erental_events.secure_handover_ready(b.id) THEN RAISE EXCEPTION 'Handover unavailable.' USING ERRCODE='42501'; END IF;
 SELECT * INTO h FROM public.secure_handover_evidence WHERE id=p_evidence AND booking_id=b.id FOR UPDATE;
 IF NOT FOUND OR h.renter_ack_at IS NULL OR p_code IS NULL THEN RAISE EXCEPTION 'Handover unavailable.'; END IF;
 IF h.owner_confirmed_at IS NOT NULL THEN
  IF EXISTS(SELECT FROM erental_events.secure_handover_codes WHERE evidence_id=h.id AND consumed_at IS NOT NULL AND code_hash=extensions.digest(p_code::text,'sha256')) THEN RETURN; END IF;
  RAISE EXCEPTION 'Handover already confirmed.';
 END IF;
 UPDATE erental_events.secure_handover_codes SET consumed_at=clock_timestamp()
 WHERE evidence_id=h.id AND consumed_at IS NULL AND expires_at>clock_timestamp() AND code_hash=extensions.digest(p_code::text,'sha256');
 GET DIAGNOSTICS changed=ROW_COUNT;
 IF changed<>1 THEN RAISE EXCEPTION 'Code invalid or expired.' USING ERRCODE='22023'; END IF;
 UPDATE public.secure_handover_evidence SET owner_confirmed_at=clock_timestamp() WHERE id=h.id;
 PERFORM erental_events.emit(b.renter_id,'renter','secure_handover_ready',b.id,h.id);
END $$;

CREATE FUNCTION public.secure_handover_queue(p_page integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 IF NOT public.is_admin() OR auth.uid() IS NULL OR p_page IS NULL OR p_page NOT BETWEEN 0 AND 10000 THEN RAISE EXCEPTION 'Review unavailable.' USING ERRCODE='42501'; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.owner_confirmed_at,q.id),'[]'::jsonb) INTO result FROM (
 SELECT h.id,h.booking_id,h.photo_path,h.condition,h.notes,h.submitted_at,h.renter_ack_at,h.owner_confirmed_at,
 a.secure_contract->>'listing_title' AS title,b.start_date,b.end_date
 FROM public.secure_handover_evidence h JOIN public.bookings b ON b.id=h.booking_id JOIN public.rental_agreements a ON a.id=h.agreement_id
 WHERE h.owner_confirmed_at IS NOT NULL AND b.status='accepted' AND auth.uid() NOT IN(b.owner_id,b.renter_id)
 ORDER BY h.owner_confirmed_at,h.id LIMIT 25 OFFSET p_page*25) q;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.submit_secure_handover(uuid,uuid,text,text),public.issue_secure_handover_code(uuid,uuid),public.confirm_secure_handover(uuid,uuid,uuid),public.secure_handover_queue(integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.submit_secure_handover(uuid,uuid,text,text),public.issue_secure_handover_code(uuid,uuid),public.confirm_secure_handover(uuid,uuid,uuid),public.secure_handover_queue(integer) TO authenticated;
COMMIT;
