-- REVIEW PROPOSAL ONLY. After secure_dashboards_analytics.sql and all predecessors.
BEGIN;
CREATE TABLE erental_events.account_suspensions (
 user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE RESTRICT,
 suspended_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 actor_id uuid NOT NULL REFERENCES public.profiles(id),
 reason text NOT NULL CHECK(char_length(reason) BETWEEN 1 AND 1000)
);
CREATE TABLE erental_events.listing_moderation (
 listing_id uuid PRIMARY KEY REFERENCES public.listings(id) ON DELETE RESTRICT,
 prior_status text NOT NULL CHECK(prior_status IN('available','unavailable')),
 reason text NOT NULL CHECK(char_length(reason) BETWEEN 1 AND 1000),
 moderated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE erental_events.listing_promotions (
 listing_id uuid PRIMARY KEY REFERENCES public.listings(id) ON DELETE RESTRICT,
 expires_at timestamptz NOT NULL, reason text NOT NULL CHECK(char_length(reason) BETWEEN 1 AND 1000)
);
CREATE TABLE public.admin_activity (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 actor_id uuid NOT NULL REFERENCES public.profiles(id),
 action text NOT NULL, subject_type text NOT NULL, subject_id text NOT NULL,
 reason text NOT NULL CHECK(char_length(reason) BETWEEN 1 AND 2000),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX admin_activity_time ON public.admin_activity(recorded_at DESC,id DESC);
ALTER TABLE erental_events.account_suspensions ENABLE ROW LEVEL SECURITY;
ALTER TABLE erental_events.listing_moderation ENABLE ROW LEVEL SECURITY;
ALTER TABLE erental_events.listing_promotions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_activity ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON erental_events.account_suspensions,erental_events.listing_moderation,erental_events.listing_promotions,public.admin_activity FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.admin_activity TO authenticated;
CREATE POLICY admin_activity_read ON public.admin_activity FOR SELECT TO authenticated USING(public.is_admin());
CREATE FUNCTION erental_events.admin_log(p_action text,p_type text,p_subject text,p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NULL OR NOT public.is_admin() THEN RAISE EXCEPTION 'Administrator access required.' USING ERRCODE='42501'; END IF;
 INSERT INTO public.admin_activity(actor_id,action,subject_type,subject_id,reason) VALUES(auth.uid(),p_action,p_type,p_subject,p_reason);
END $$;
CREATE FUNCTION erental_events.marketplace_suspended(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM erental_events.account_suspensions WHERE user_id=p_user)
$$;
CREATE FUNCTION public.my_marketplace_restriction() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT erental_events.marketplace_suspended(auth.uid())
$$;
-- Public listing visibility is not an account suspension directory.
CREATE FUNCTION public.marketplace_listing_visible(p_listing uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM public.listings l WHERE l.id=p_listing AND NOT l.removed_by_admin AND l.status IN('available','unavailable') AND NOT erental_events.marketplace_suspended(l.owner_id))
$$;
REVOKE ALL ON FUNCTION erental_events.admin_log(text,text,text,text),erental_events.marketplace_suspended(uuid),public.my_marketplace_restriction(),public.marketplace_listing_visible(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.my_marketplace_restriction() TO authenticated;
GRANT EXECUTE ON FUNCTION public.marketplace_listing_visible(uuid) TO anon,authenticated;
DROP POLICY IF EXISTS "admins update any listing" ON public.listings;
CREATE POLICY marketplace_visibility_guest ON public.listings AS RESTRICTIVE FOR SELECT TO anon USING(public.marketplace_listing_visible(id));
CREATE POLICY marketplace_visibility_member ON public.listings AS RESTRICTIVE FOR SELECT TO authenticated USING(owner_id=auth.uid() OR public.is_admin() OR public.marketplace_listing_visible(id));
-- Restriction means no new commercial activity. Existing financial settlement,
-- dispute evidence, read access and communication remain available.
CREATE FUNCTION erental_events.guard_marketplace_activity() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_TABLE_NAME='listings' THEN
  PERFORM 1 FROM public.profiles WHERE id=NEW.owner_id FOR SHARE;
  IF TG_OP='INSERT' OR (TG_OP='UPDATE' AND auth.uid()=NEW.owner_id AND NEW.status<>'removed') THEN
   IF erental_events.marketplace_suspended(NEW.owner_id) THEN RAISE EXCEPTION 'Marketplace activity suspended.' USING ERRCODE='42501'; END IF;
  END IF;
 ELSIF TG_TABLE_NAME='bookings' THEN
  IF TG_OP='INSERT' OR (TG_OP='UPDATE' AND OLD.status='pending' AND NEW.status='accepted') THEN
   PERFORM 1 FROM public.profiles WHERE id IN(NEW.renter_id,NEW.owner_id,(SELECT owner_id FROM public.listings WHERE id=NEW.listing_id)) ORDER BY id FOR SHARE;
   IF erental_events.marketplace_suspended(NEW.owner_id) OR erental_events.marketplace_suspended(NEW.renter_id) OR NOT public.marketplace_listing_visible(NEW.listing_id) OR NOT EXISTS(SELECT FROM public.listings l WHERE l.id=NEW.listing_id AND l.status='available')
   THEN RAISE EXCEPTION 'New rental activity restricted.' USING ERRCODE='42501'; END IF;
  END IF;
 ELSIF TG_TABLE_NAME IN('conversations','viewing_appointments') THEN
  PERFORM 1 FROM public.profiles WHERE id IN(NEW.owner_id,NEW.renter_id) ORDER BY id FOR SHARE;
  IF erental_events.marketplace_suspended(NEW.owner_id) OR erental_events.marketplace_suspended(NEW.renter_id) THEN RAISE EXCEPTION 'New conversation restricted.' USING ERRCODE='42501'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER marketplace_listing_gate BEFORE INSERT OR UPDATE ON public.listings FOR EACH ROW EXECUTE FUNCTION erental_events.guard_marketplace_activity();
CREATE TRIGGER marketplace_booking_gate BEFORE INSERT OR UPDATE OF status ON public.bookings FOR EACH ROW EXECUTE FUNCTION erental_events.guard_marketplace_activity();
CREATE TRIGGER marketplace_conversation_gate BEFORE INSERT ON public.conversations FOR EACH ROW EXECUTE FUNCTION erental_events.guard_marketplace_activity();
CREATE TRIGGER marketplace_viewing_gate BEFORE INSERT ON public.viewing_appointments FOR EACH ROW EXECUTE FUNCTION erental_events.guard_marketplace_activity();
REVOKE ALL ON FUNCTION erental_events.guard_marketplace_activity() FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.admin_account_action(p_user uuid,p_action text,p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); note text:=btrim(p_reason); changed integer;
BEGIN
 IF actor IS NULL OR NOT public.is_admin() OR actor=p_user OR p_user IS NULL OR p_action IS NULL OR p_action NOT IN('suspend','reinstate') OR note IS NULL OR char_length(note) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Account action unavailable.' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.profiles WHERE id=p_user FOR UPDATE;
 IF NOT FOUND OR EXISTS(SELECT FROM public.admin_users WHERE user_id=p_user) THEN RAISE EXCEPTION 'Account action unavailable.' USING ERRCODE='42501'; END IF;
 IF p_action='suspend' THEN
  INSERT INTO erental_events.account_suspensions(user_id,actor_id,reason) VALUES(p_user,actor,note) ON CONFLICT(user_id) DO NOTHING;
 ELSE DELETE FROM erental_events.account_suspensions WHERE user_id=p_user;
 END IF;
 GET DIAGNOSTICS changed=ROW_COUNT;
 IF changed>0 THEN PERFORM erental_events.admin_log(p_action,'account',p_user::text,note); END IF;
END $$;
CREATE TABLE erental_events.listing_quality_reviews (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 listing_id uuid NOT NULL REFERENCES public.listings(id) ON DELETE RESTRICT,
 listing_updated_at timestamptz NOT NULL,
 photo_signature text NOT NULL,
 decision text NOT NULL CHECK(decision IN('passed','needs_changes')),
 reviewer_id uuid NOT NULL REFERENCES public.profiles(id),
 reason text NOT NULL CHECK(char_length(reason) BETWEEN 1 AND 1000),
 reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX listing_quality_latest ON erental_events.listing_quality_reviews(listing_id,id DESC);
ALTER TABLE erental_events.listing_quality_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON erental_events.listing_quality_reviews FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION erental_events.listing_photo_signature(p_listing uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce(string_agg(p.id::text||':'||p.storage_path||':'||p.sort_order::text,',' ORDER BY p.id),'')
 FROM public.listing_photos p WHERE p.listing_id=p_listing
$$;
CREATE FUNCTION erental_events.listing_quality_state(p_listing uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce((SELECT CASE WHEN q.listing_updated_at=l.updated_at AND q.photo_signature=erental_events.listing_photo_signature(l.id) THEN q.decision ELSE 'stale' END FROM public.listings l JOIN erental_events.listing_quality_reviews q ON q.listing_id=l.id WHERE l.id=p_listing ORDER BY q.id DESC LIMIT 1),'unreviewed')
$$;
REVOKE ALL ON FUNCTION erental_events.listing_photo_signature(uuid),erental_events.listing_quality_state(uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.admin_review_listing_quality(p_listing uuid,p_decision text,p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE l public.listings; actor uuid:=auth.uid(); note text:=btrim(p_reason);
BEGIN
 IF actor IS NULL OR NOT public.is_admin() OR p_decision IS NULL OR p_decision NOT IN('passed','needs_changes') OR note IS NULL OR char_length(note) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Quality review unavailable.' USING ERRCODE='42501'; END IF;
 SELECT * INTO l FROM public.listings WHERE id=p_listing FOR UPDATE;
 IF NOT FOUND OR l.owner_id=actor OR NOT public.marketplace_listing_visible(l.id) THEN RAISE EXCEPTION 'Review unavailable.' USING ERRCODE='42501'; END IF;
 IF p_decision='passed' AND NOT EXISTS(SELECT FROM public.listing_photos WHERE listing_id=l.id) THEN RAISE EXCEPTION 'Photograph required for passing review.'; END IF;
 INSERT INTO erental_events.listing_quality_reviews(listing_id,listing_updated_at,photo_signature,decision,reviewer_id,reason)
 VALUES(l.id,l.updated_at,erental_events.listing_photo_signature(l.id),p_decision,actor,note);
 IF p_decision='needs_changes' THEN DELETE FROM erental_events.listing_promotions WHERE listing_id=l.id; END IF;
 PERFORM erental_events.admin_log('quality_'||p_decision,'listing',l.id::text,note);
END $$;
REVOKE ALL ON FUNCTION public.admin_review_listing_quality(uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.admin_review_listing_quality(uuid,text,text) TO authenticated;

CREATE FUNCTION public.admin_listing_action(p_listing uuid,p_action text,p_reason text,p_days integer DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE l public.listings; actor uuid:=auth.uid(); note text:=btrim(p_reason); m erental_events.listing_moderation;
BEGIN
 IF actor IS NULL OR NOT public.is_admin() OR p_action IS NULL OR p_action NOT IN('unpublish','restore','promote','unpromote') OR note IS NULL OR char_length(note) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Listing action unavailable.' USING ERRCODE='42501'; END IF;
 SELECT * INTO l FROM public.listings WHERE id=p_listing FOR UPDATE;
 IF NOT FOUND OR actor=l.owner_id THEN RAISE EXCEPTION 'Self-moderation is prohibited.' USING ERRCODE='42501'; END IF;
 IF p_action='unpublish' THEN
  IF l.status='removed' OR l.removed_by_admin THEN RETURN; END IF;
  INSERT INTO erental_events.listing_moderation(listing_id,prior_status,reason) VALUES(l.id,l.status,note);
  UPDATE public.listings SET status='removed',removed_by_admin=true WHERE id=l.id;
  DELETE FROM erental_events.listing_promotions WHERE listing_id=l.id;
 ELSIF p_action='restore' THEN
  SELECT * INTO m FROM erental_events.listing_moderation WHERE listing_id=l.id;
  IF NOT FOUND OR NOT l.removed_by_admin OR l.status<>'removed' OR erental_events.marketplace_suspended(l.owner_id) THEN RAISE EXCEPTION 'Only eligible listings unpublished through this workspace can be restored.'; END IF;
  UPDATE public.listings SET status=m.prior_status,removed_by_admin=false WHERE id=l.id;
  DELETE FROM erental_events.listing_moderation WHERE listing_id=l.id;
 ELSIF p_action='promote' THEN
  IF p_days IS NULL OR p_days NOT BETWEEN 1 AND 30 OR l.status<>'available' OR NOT public.marketplace_listing_visible(l.id) OR erental_events.listing_quality_state(l.id)<>'passed' OR NOT EXISTS(SELECT FROM public.listing_photos WHERE listing_id=l.id) THEN RAISE EXCEPTION 'Promotion requires a current passing quality review, available photographed listing and 1–30 days.'; END IF;
  INSERT INTO erental_events.listing_promotions(listing_id,expires_at,reason) VALUES(l.id,clock_timestamp()+make_interval(days=>p_days),note)
  ON CONFLICT(listing_id) DO UPDATE SET expires_at=excluded.expires_at,reason=excluded.reason;
 ELSE DELETE FROM erental_events.listing_promotions WHERE listing_id=l.id;
 END IF;
 PERFORM erental_events.admin_log(p_action,'listing',l.id::text,note);
END $$;
CREATE FUNCTION public.promoted_listing_ids() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT l.id FROM erental_events.listing_promotions p JOIN public.listings l ON l.id=p.listing_id
 WHERE p.expires_at>now() AND l.status='available' AND public.marketplace_listing_visible(l.id)
 AND erental_events.listing_quality_state(l.id)='passed' AND EXISTS(SELECT FROM public.listing_photos WHERE listing_id=l.id)
 ORDER BY p.expires_at,l.id LIMIT 12
$$;
REVOKE ALL ON FUNCTION public.admin_account_action(uuid,text,text),public.admin_listing_action(uuid,text,text,integer),public.promoted_listing_ids() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.admin_account_action(uuid,text,text),public.admin_listing_action(uuid,text,text,integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.promoted_listing_ids() TO anon,authenticated;

-- Existing moderation decisions use their original RPCs. Defense-in-depth:
-- capture decision metadata, reject conflicts of interest, no evidence content.
CREATE FUNCTION erental_events.audit_existing_moderation() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j jsonb:=to_jsonb(NEW); actor uuid:=auth.uid(); subject uuid; target uuid; reviewer uuid; note text;
BEGIN
 IF OLD.status IS NOT DISTINCT FROM NEW.status THEN RETURN NEW; END IF;
 reviewer:=coalesce((j->>'reviewed_by')::uuid,(j->>'resolved_by')::uuid);
 IF reviewer IS NULL THEN RETURN NEW; END IF;
 IF actor IS NULL OR reviewer<>actor OR NOT public.is_admin() THEN RAISE EXCEPTION 'Invalid moderation actor.' USING ERRCODE='42501'; END IF;
 IF TG_TABLE_NAME='verification_submissions' THEN subject:=(j->>'user_id')::uuid;
 ELSIF TG_TABLE_NAME='listing_reports' THEN subject:=(j->>'reporter_id')::uuid;SELECT owner_id INTO target FROM public.listings WHERE id=(j->>'listing_id')::uuid;
 ELSIF TG_TABLE_NAME='conversation_reports' THEN subject:=(j->>'reporter_id')::uuid;target:=(j->>'reported_user_id')::uuid;
 ELSIF TG_TABLE_NAME='review_disputes' THEN subject:=(j->>'submitted_by')::uuid;SELECT CASE WHEN r.owner_id=subject THEN r.reviewer_id ELSE r.owner_id END INTO target FROM public.reviews r WHERE r.id=(j->>'review_id')::uuid;
 END IF;
 IF actor=subject OR actor=target THEN RAISE EXCEPTION 'Self-review prohibited.' USING ERRCODE='42501'; END IF;
 note:=coalesce(nullif(btrim(j->>'admin_note'),''),'Decision recorded by existing moderation workflow.');
 PERFORM erental_events.admin_log(NEW.status,TG_TABLE_NAME,j->>'id',left(note,2000));
 RETURN NEW;
END $$;
CREATE TRIGGER admin_audit_verification AFTER UPDATE OF status ON public.verification_submissions FOR EACH ROW EXECUTE FUNCTION erental_events.audit_existing_moderation();
CREATE TRIGGER admin_audit_listing_report AFTER UPDATE OF status ON public.listing_reports FOR EACH ROW EXECUTE FUNCTION erental_events.audit_existing_moderation();
CREATE TRIGGER admin_audit_conversation_report AFTER UPDATE OF status ON public.conversation_reports FOR EACH ROW EXECUTE FUNCTION erental_events.audit_existing_moderation();
CREATE TRIGGER admin_audit_review_dispute AFTER UPDATE OF status ON public.review_disputes FOR EACH ROW EXECUTE FUNCTION erental_events.audit_existing_moderation();
REVOKE ALL ON FUNCTION erental_events.audit_existing_moderation() FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
