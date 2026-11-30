-- REVIEW PROPOSAL ONLY. After platform_admin_controls.sql.
BEGIN;
ALTER TABLE public.categories ADD COLUMN active boolean NOT NULL DEFAULT true;
-- Existing category slugs and IDs remain stable for historical listings.
REVOKE INSERT,UPDATE,DELETE ON public.categories FROM PUBLIC,anon,authenticated;
REVOKE INSERT(id,slug,name,sort_order,active),UPDATE(id,slug,name,sort_order,active) ON public.categories FROM PUBLIC,anon,authenticated;
DROP POLICY IF EXISTS "admins delete categories" ON public.categories;
DROP POLICY IF EXISTS "admins insert categories" ON public.categories;
DROP POLICY IF EXISTS "admins update categories" ON public.categories;
GRANT SELECT(active) ON public.categories TO anon,authenticated;
CREATE TABLE public.marketplace_catalog (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 kind text NOT NULL CHECK(kind IN('barangay','landmark','amenity')),
 name text NOT NULL CHECK(char_length(name) BETWEEN 2 AND 100),
 active boolean NOT NULL DEFAULT true,
 UNIQUE(kind,name)
);
CREATE UNIQUE INDEX marketplace_catalog_name ON public.marketplace_catalog(kind,lower(name));
ALTER TABLE public.marketplace_catalog ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.marketplace_catalog FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.marketplace_catalog TO anon,authenticated;
CREATE POLICY marketplace_catalog_read ON public.marketplace_catalog FOR SELECT TO anon,authenticated USING(true);
CREATE FUNCTION public.admin_catalog_action(p_kind text,p_id text,p_name text,p_active boolean,p_reason text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE label text:=btrim(p_name); note text:=btrim(p_reason); key text; slug text;
BEGIN
 IF auth.uid() IS NULL OR NOT public.is_admin() OR p_kind IS NULL OR p_kind NOT IN('category','barangay','landmark','amenity') OR label IS NULL OR char_length(label) NOT BETWEEN 2 AND 100 OR p_active IS NULL OR note IS NULL OR char_length(note) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Catalog action unavailable.' USING ERRCODE='42501'; END IF;
 IF p_kind='category' THEN
  IF p_id IS NULL THEN
   slug:=trim(both '-' from regexp_replace(lower(label),'[^a-z0-9]+','-','g'));
   IF slug='' THEN RAISE EXCEPTION 'Category requires a usable slug.'; END IF;
   INSERT INTO public.categories(name,slug,active) VALUES(label,slug,p_active) RETURNING id::text INTO key;
  ELSE UPDATE public.categories SET name=label,active=p_active WHERE id=p_id::smallint RETURNING id::text INTO key; END IF;
 ELSE
  IF p_id IS NULL THEN INSERT INTO public.marketplace_catalog(kind,name,active) VALUES(p_kind,label,p_active) RETURNING id::text INTO key;
  ELSE UPDATE public.marketplace_catalog SET name=label,active=p_active WHERE id=p_id::uuid AND kind=p_kind RETURNING id::text INTO key; END IF;
 END IF;
 IF key IS NULL THEN RAISE EXCEPTION 'Catalog entry unavailable.'; END IF;
 PERFORM erental_events.admin_log(CASE WHEN p_id IS NULL THEN 'catalog_create' ELSE 'catalog_update' END,p_kind,key,note);
 RETURN key;
END $$;
CREATE FUNCTION erental_events.validate_marketplace_catalog() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE field text; v_kind text; val text; old_val text; old_details jsonb; amenities jsonb;
BEGIN
 IF TG_OP='UPDATE' THEN old_details:=OLD.details; END IF;
 IF TG_OP='INSERT' OR NEW.category_id IS DISTINCT FROM OLD.category_id THEN
  IF NOT EXISTS(SELECT FROM public.categories WHERE id=NEW.category_id AND active) THEN RAISE EXCEPTION 'Select an active category.'; END IF;
 END IF;
 FOREACH field IN ARRAY ARRAY['catalogBarangay','catalogLandmark'] LOOP
  v_kind:=CASE field WHEN 'catalogBarangay' THEN 'barangay' ELSE 'landmark' END;
  val:=NEW.details->>field;old_val:=old_details->>field;
  IF val IS NOT NULL AND val<>'' AND val IS DISTINCT FROM old_val AND NOT EXISTS(SELECT FROM public.marketplace_catalog c WHERE c.id::text=val AND c.kind=v_kind AND c.active) THEN RAISE EXCEPTION 'Select an active directory entry.'; END IF;
 END LOOP;
 amenities:=NEW.details->'catalogAmenities';
 IF amenities IS NOT NULL AND amenities IS DISTINCT FROM old_details->'catalogAmenities' THEN
  IF jsonb_typeof(amenities)<>'array' THEN RAISE EXCEPTION 'Invalid amenities.'; END IF;
  IF jsonb_array_length(amenities)>20 OR (SELECT count(DISTINCT value) FROM jsonb_array_elements_text(amenities))<>jsonb_array_length(amenities) OR EXISTS(SELECT FROM jsonb_array_elements_text(amenities) v(value) WHERE NOT EXISTS(SELECT FROM public.marketplace_catalog c WHERE c.id::text=v.value AND c.kind='amenity' AND (c.active OR coalesce(old_details->'catalogAmenities','[]'::jsonb) ? v.value))) THEN RAISE EXCEPTION 'Select up to twenty distinct active amenities.'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER marketplace_catalog_gate BEFORE INSERT OR UPDATE OF category_id,details ON public.listings FOR EACH ROW EXECUTE FUNCTION erental_events.validate_marketplace_catalog();
REVOKE ALL ON FUNCTION public.admin_catalog_action(text,text,text,boolean,text),erental_events.validate_marketplace_catalog() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.admin_catalog_action(text,text,text,boolean,text) TO authenticated;

CREATE TABLE public.marketplace_user_reports (
 id uuid PRIMARY KEY, reporter_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 subject_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 reason text NOT NULL CHECK(reason IN('fraud','harassment','misrepresentation','other')),
 details text NOT NULL CHECK(char_length(details) BETWEEN 1 AND 2000),
 status text NOT NULL DEFAULT 'open' CHECK(status IN('open','dismissed','substantiated')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 reviewer_id uuid REFERENCES public.profiles(id), reviewed_at timestamptz, decision_note text,
 CHECK(reporter_id<>subject_id), CHECK((status='open')=(reviewer_id IS NULL)), CHECK((status='open')=(reviewed_at IS NULL)),
 CHECK(status='open' OR (decision_note IS NOT NULL AND char_length(decision_note) BETWEEN 1 AND 1000))
);
CREATE UNIQUE INDEX marketplace_one_open_report ON public.marketplace_user_reports(reporter_id,subject_id) WHERE status='open';
ALTER TABLE public.marketplace_user_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.marketplace_user_reports FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.marketplace_user_reports TO authenticated;
CREATE POLICY marketplace_report_read ON public.marketplace_user_reports FOR SELECT TO authenticated USING(reporter_id=auth.uid() OR (public.is_admin() AND auth.uid() NOT IN(reporter_id,subject_id)));
CREATE FUNCTION public.report_marketplace_user(p_id uuid,p_subject uuid,p_reason text,p_details text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); note text:=btrim(p_details); existing uuid;
BEGIN
 IF actor IS NULL OR p_id IS NULL OR p_subject IS NULL OR actor=p_subject OR p_reason IS NULL OR p_reason NOT IN('fraud','harassment','misrepresentation','other') OR note IS NULL OR char_length(note) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Report unavailable.' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT FROM public.bookings WHERE (owner_id=actor AND renter_id=p_subject) OR (renter_id=actor AND owner_id=p_subject))
 AND NOT EXISTS(SELECT FROM public.conversations WHERE (owner_id=actor AND renter_id=p_subject) OR (renter_id=actor AND owner_id=p_subject))
 AND NOT EXISTS(SELECT FROM public.listings l WHERE l.owner_id=p_subject AND public.marketplace_listing_visible(l.id)) THEN RAISE EXCEPTION 'Report requires a marketplace relationship.' USING ERRCODE='42501'; END IF;
 SELECT id INTO existing FROM public.marketplace_user_reports WHERE id=p_id AND reporter_id=actor AND subject_id=p_subject AND reason=p_reason AND details=note;
 IF FOUND THEN RETURN existing; END IF;
 INSERT INTO public.marketplace_user_reports(id,reporter_id,subject_id,reason,details) VALUES(p_id,actor,p_subject,p_reason,note)
 ON CONFLICT(reporter_id,subject_id) WHERE status='open' DO NOTHING;
 SELECT id INTO existing FROM public.marketplace_user_reports WHERE reporter_id=actor AND subject_id=p_subject AND status='open';
 RETURN existing;
END $$;
CREATE FUNCTION public.admin_resolve_user_report(p_id uuid,p_decision text,p_note text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.marketplace_user_reports; actor uuid:=auth.uid(); note text:=btrim(p_note);
BEGIN
 IF actor IS NULL OR NOT public.is_admin() OR p_decision IS NULL OR p_decision NOT IN('dismissed','substantiated') OR note IS NULL OR char_length(note) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Review unavailable.' USING ERRCODE='42501'; END IF;
 SELECT * INTO r FROM public.marketplace_user_reports WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR actor IN(r.reporter_id,r.subject_id) THEN RAISE EXCEPTION 'Self-review prohibited.' USING ERRCODE='42501'; END IF;
 IF r.status<>'open' THEN
  IF r.reviewer_id=actor AND r.status=p_decision AND r.decision_note=note THEN RETURN; END IF;
  RAISE EXCEPTION 'Report already resolved.';
 END IF;
 UPDATE public.marketplace_user_reports SET status=p_decision,reviewer_id=actor,reviewed_at=clock_timestamp(),decision_note=note WHERE id=r.id;
 PERFORM erental_events.admin_log(p_decision,'user_report',r.id::text,note);
END $$;
REVOKE ALL ON FUNCTION public.report_marketplace_user(uuid,uuid,text,text),public.admin_resolve_user_report(uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.report_marketplace_user(uuid,uuid,text,text),public.admin_resolve_user_report(uuid,text,text) TO authenticated;

-- Admin-only bounded directory/oversight. No raw ID documents, messages,
-- payment credentials or financial writes. Exclude own transactions.
CREATE FUNCTION public.admin_marketplace_rows(p_section text,p_search text DEFAULT '',p_page integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); q text:=lower(btrim(coalesce(p_search,''))); result jsonb;
BEGIN
 IF actor IS NULL OR NOT public.is_admin() OR p_section IS NULL OR p_section NOT IN('accounts','listings','reports','catalog','transactions','audit') OR char_length(q)>120 OR p_page IS NULL OR p_page NOT BETWEEN 0 AND 10000 THEN RAISE EXCEPTION 'Workspace unavailable.' USING ERRCODE='42501'; END IF;
 IF p_section='accounts' THEN
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC,x.id),'[]') INTO result FROM (
 SELECT p.id,p.display_name,p.account_type,p.verified_kind,p.verified_at,p.created_at,s.user_id IS NOT NULL AS suspended,
 EXISTS(SELECT FROM public.admin_users a WHERE a.user_id=p.id) AS administrator
 FROM public.profiles p LEFT JOIN erental_events.account_suspensions s ON s.user_id=p.id
 WHERE q='' OR strpos(lower(coalesce(p.display_name,'')||' '||p.id::text),q)>0 ORDER BY p.created_at DESC,p.id LIMIT 26 OFFSET p_page*25) x;
 ELSIF p_section='listings' THEN
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC,x.id),'[]') INTO result FROM (
 SELECT l.id,l.owner_id,l.title,l.status,l.removed_by_admin,l.created_at,
 (SELECT count(*) FROM public.listing_photos p WHERE p.listing_id=l.id) AS photos,
 (SELECT count(*) FROM public.listing_reports r WHERE r.listing_id=l.id AND r.status='open') AS open_reports,
 EXISTS(SELECT FROM erental_events.listing_moderation m WHERE m.listing_id=l.id) AS restorable,
 p.expires_at AS promotion_until,erental_events.listing_quality_state(l.id) AS quality_state,erental_events.marketplace_suspended(l.owner_id) AS owner_suspended
 FROM public.listings l LEFT JOIN erental_events.listing_promotions p ON p.listing_id=l.id
 WHERE q='' OR strpos(lower(l.title||' '||l.id::text),q)>0 ORDER BY l.created_at DESC,l.id LIMIT 26 OFFSET p_page*25) x;
 ELSIF p_section='reports' THEN
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC,x.id),'[]') INTO result FROM (
 SELECT r.id,r.reporter_id,r.subject_id,r.reason,r.details,r.status,r.created_at,r.reviewed_at,r.decision_note
 FROM public.marketplace_user_reports r WHERE actor NOT IN(r.reporter_id,r.subject_id) AND (q='' OR strpos(lower(r.status||' '||r.reason||' '||r.id::text),q)>0)
 ORDER BY r.created_at DESC,r.id LIMIT 26 OFFSET p_page*25) x;
 ELSIF p_section='catalog' THEN
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.kind,x.name,x.id),'[]') INTO result FROM (
 SELECT * FROM (SELECT id::text,'category'::text AS kind,name,active FROM public.categories UNION ALL SELECT id::text,kind,name,active FROM public.marketplace_catalog) c
 WHERE q='' OR strpos(lower(c.kind||' '||c.name),q)>0 ORDER BY c.kind,c.name,c.id LIMIT 26 OFFSET p_page*25) x;
 ELSIF p_section='transactions' THEN
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC,x.id),'[]') INTO result FROM (
 SELECT b.id,b.status,b.start_date,b.end_date,b.created_at,l.title,
 public.secure_transaction_reconciliation(b.id) AS reconciliation,
 EXISTS(SELECT FROM public.secure_release_holds h WHERE h.booking_id=b.id AND b.status='accepted') AS frozen,
 EXISTS(SELECT FROM public.secure_dispute_cases c WHERE c.booking_id=b.id AND c.status<>'resolved') AS disputed
 FROM public.bookings b LEFT JOIN public.listings l ON l.id=b.listing_id WHERE b.secure_payment_required AND actor NOT IN(b.owner_id,b.renter_id)
 AND (q='' OR strpos(lower(coalesce(l.title,'')||' '||b.id::text||' '||b.status),q)>0)
 ORDER BY b.created_at DESC,b.id LIMIT 26 OFFSET p_page*25) x;
 ELSE
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.recorded_at DESC,x.id DESC),'[]') INTO result FROM (
 SELECT id,actor_id,action,subject_type,subject_id,reason,recorded_at FROM public.admin_activity
 WHERE q='' OR strpos(lower(action||' '||subject_type||' '||subject_id),q)>0 ORDER BY recorded_at DESC,id DESC LIMIT 26 OFFSET p_page*25) x;
 END IF;
 RETURN result;
END $$;
CREATE FUNCTION public.admin_marketplace_overview() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); result jsonb; today date:=(now() AT TIME ZONE 'Asia/Manila')::date; coverage date;
BEGIN
 IF actor IS NULL OR NOT public.is_admin() THEN RAISE EXCEPTION 'Workspace unavailable.' USING ERRCODE='42501'; END IF;
 SELECT begins_on INTO coverage FROM erental_events.analytics_coverage WHERE id=true;
 WITH scoped AS MATERIALIZED(SELECT b.id,b.status,b.created_at,b.secure_payment_required FROM public.bookings b WHERE actor NOT IN(b.owner_id,b.renter_id)),
 checked AS MATERIALIZED(SELECT public.secure_transaction_reconciliation(id) AS q FROM scoped WHERE secure_payment_required),
 money AS(SELECT coalesce(bool_and((q->>'balanced')::boolean),true) AS balanced,coalesce(sum((q->>'funded_centavos')::numeric),0) AS funded,coalesce(sum((q->>'released_centavos')::numeric),0) AS released,coalesce(sum((q->>'held_centavos')::numeric),0) AS held,coalesce(sum((q->>'refunded_centavos')::numeric),0) AS refunded,coalesce(sum((q->>'deducted_centavos')::numeric),0) AS deducted FROM checked),
 months AS(SELECT g::date AS month FROM generate_series(date_trunc('month',today::timestamp)-interval '5 months',date_trunc('month',today::timestamp),interval '1 month') g),
 trend AS(SELECT m.month,(SELECT count(*) FROM public.profiles p WHERE (p.created_at AT TIME ZONE 'Asia/Manila')::date>=m.month AND (p.created_at AT TIME ZONE 'Asia/Manila')::date<(m.month+interval '1 month')::date) AS registrations,(SELECT count(*) FROM scoped b WHERE (b.created_at AT TIME ZONE 'Asia/Manila')::date>=m.month AND (b.created_at AT TIME ZONE 'Asia/Manila')::date<(m.month+interval '1 month')::date) AS applications,
 (SELECT count(*) FROM public.listings l WHERE (l.created_at AT TIME ZONE 'Asia/Manila')::date>=m.month AND (l.created_at AT TIME ZONE 'Asia/Manila')::date<(m.month+interval '1 month')::date) AS listings,
 (SELECT count(*) FROM public.conversations c WHERE actor NOT IN(c.owner_id,c.renter_id) AND (c.created_at AT TIME ZONE 'Asia/Manila')::date>=m.month AND (c.created_at AT TIME ZONE 'Asia/Manila')::date<(m.month+interval '1 month')::date) AS inquiries,
 (SELECT CASE WHEN coverage IS NULL OR m.month<coverage THEN NULL ELSE count(*) END FROM erental_events.analytics_daily_views v WHERE v.view_day>=m.month AND v.view_day<(m.month+interval '1 month')::date) AS views,
 (SELECT coalesce(sum(f.amount_centavos),0) FROM public.secure_funding_events f JOIN public.secure_payment_obligations o ON o.id=f.obligation_id JOIN scoped b ON b.id=o.booking_id WHERE b.secure_payment_required AND o.kind='rental' AND (f.funded_at AT TIME ZONE 'Asia/Manila')::date>=m.month AND (f.funded_at AT TIME ZONE 'Asia/Manila')::date<(m.month+interval '1 month')::date) AS rent_funded,
 (SELECT coalesce(sum(r.amount_centavos),0) FROM public.secure_rental_releases r JOIN public.secure_payment_obligations o ON o.id=r.obligation_id JOIN scoped b ON b.id=o.booking_id WHERE b.secure_payment_required AND o.kind='rental' AND (r.released_at AT TIME ZONE 'Asia/Manila')::date>=m.month AND (r.released_at AT TIME ZONE 'Asia/Manila')::date<(m.month+interval '1 month')::date) AS rent_released FROM months m)
 SELECT jsonb_build_object('as_of',today,'accounts',(SELECT count(*) FROM public.profiles),'suspended',(SELECT count(*) FROM erental_events.account_suspensions),'verified',(SELECT count(*) FROM public.profiles WHERE verified_at IS NOT NULL),
 'visible_listings',(SELECT count(*) FROM public.listings l WHERE public.marketplace_listing_visible(l.id)),
 'listing_reports',(SELECT count(*) FROM public.listing_reports r JOIN public.listings l ON l.id=r.listing_id WHERE r.status='open' AND actor NOT IN(r.reporter_id,l.owner_id)),
 'user_reports',(SELECT count(*) FROM public.marketplace_user_reports r WHERE r.status='open' AND actor NOT IN(r.reporter_id,r.subject_id)),
 'verification_pending',(SELECT count(*) FROM public.verification_submissions WHERE status='pending' AND user_id<>actor),
 'applications_pending',(SELECT count(*) FROM scoped WHERE status='pending'),
 'secure_bookings',(SELECT count(*) FROM scoped WHERE secure_payment_required),
 'disputes',(SELECT count(*) FROM public.secure_dispute_cases c JOIN scoped b ON b.id=c.booking_id WHERE c.status<>'resolved'),
 'handover_pending',(SELECT count(*) FROM public.secure_handover_evidence h JOIN scoped b ON b.id=h.booking_id WHERE h.review_status='pending' AND h.owner_confirmed_at IS NOT NULL AND b.status='accepted'),
 'return_pending',(SELECT count(*) FROM public.secure_returns r JOIN scoped b ON b.id=r.booking_id WHERE r.renter_response IS NOT NULL AND b.status='accepted'),
 'balanced',money.balanced,'funded',CASE WHEN money.balanced THEN money.funded END,'released',CASE WHEN money.balanced THEN money.released END,'held',CASE WHEN money.balanced THEN money.held END,'refunded',CASE WHEN money.balanced THEN money.refunded END,'deducted',CASE WHEN money.balanced THEN money.deducted END,
 'view_coverage_start',coverage,'months',(SELECT jsonb_agg(CASE WHEN money.balanced THEN to_jsonb(t) ELSE to_jsonb(t)||jsonb_build_object('rent_funded',NULL,'rent_released',NULL) END ORDER BY month) FROM trend t))
 INTO result FROM money;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.admin_marketplace_rows(text,text,integer),public.admin_marketplace_overview() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.admin_marketplace_rows(text,text,integer),public.admin_marketplace_overview() TO authenticated;
COMMIT;
