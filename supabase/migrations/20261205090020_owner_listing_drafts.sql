BEGIN;

CREATE TABLE public.owner_listing_drafts (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  source_listing_id uuid REFERENCES public.listings(id) ON DELETE SET NULL,
  form jsonb NOT NULL,
  details jsonb NOT NULL,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  published_id uuid REFERENCES public.listings(id) ON DELETE SET NULL UNIQUE
);
CREATE INDEX owner_listing_drafts_owner_updated_idx
  ON public.owner_listing_drafts (owner_id, updated_at DESC, id) WHERE published_id IS NULL;
ALTER TABLE public.owner_listing_drafts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.owner_listing_drafts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.owner_listing_drafts TO authenticated;
CREATE POLICY owner_listing_drafts_read ON public.owner_listing_drafts FOR SELECT TO authenticated
  USING (owner_id = (SELECT auth.uid()));

-- Match the fields from categoryFields.js. Never duplicate arbitrary JSON keys
-- where old clients or imports might have put references to non-listing data.
CREATE FUNCTION erental_events.owner_draft_details(p_category integer, p_details jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
  FROM jsonb_each(p_details) e
  WHERE (jsonb_typeof(e.value) IN ('string', 'number', 'boolean')
    AND e.key = ANY (CASE (SELECT c.slug FROM public.categories c WHERE c.id = p_category)
      WHEN 'vehicles-transportation' THEN ARRAY['vehicleType', 'makeModel', 'year', 'withDriver']
      WHEN 'residential-properties' THEN ARRAY['propertyType', 'floorArea', 'bedrooms', 'bathrooms',
        'furnished', 'maximumOccupants', 'parking', 'internet', 'water', 'electricity', 'laundry',
        'cooling', 'kitchen', 'pets', 'smoking', 'occupancyConditions']
      WHEN 'commercial-properties' THEN ARRAY['spaceType', 'floorArea', 'floorLevel', 'parking',
        'intendedUse', 'furnishings', 'utilities', 'restroom', 'loadingAccess', 'operatingHours', 'signage', 'useRestrictions']
      WHEN 'land-lots' THEN ARRAY['lotArea', 'intendedUse', 'roadAccess', 'utilities', 'fencing', 'parking', 'siteAccess', 'useRestrictions']
      WHEN 'tools-machinery-equipment' THEN ARRAY['equipmentType', 'brandModel', 'operatorIncluded']
      WHEN 'electronics-gadgets' THEN ARRAY['itemType', 'brandModel', 'accessories']
      WHEN 'events-parties-recreation' THEN ARRAY['itemType', 'quantity', 'setupIncluded']
      WHEN 'furniture-household' THEN ARRAY['itemType', 'quantity']
      WHEN 'clothing-special-occasion' THEN ARRAY['itemType', 'size', 'occasion']
      ELSE ARRAY[]::text[] END))
  OR (jsonb_typeof(e.value) = 'string' AND e.key IN ('catalogBarangay', 'catalogLandmark') AND EXISTS (
    SELECT FROM public.marketplace_catalog c WHERE c.id::text = (e.value #>> '{}') AND c.active
      AND c.kind = CASE e.key WHEN 'catalogBarangay' THEN 'barangay' ELSE 'landmark' END
  ))
  OR (e.key = 'catalogAmenities' AND jsonb_typeof(e.value) = 'array' AND
    CASE WHEN jsonb_typeof(e.value) = 'array' THEN jsonb_array_length(e.value) <= 20
      AND NOT EXISTS (SELECT FROM jsonb_array_elements_text(e.value) a(value) WHERE NOT EXISTS (
        SELECT FROM public.marketplace_catalog c WHERE c.id::text = a.value AND c.active AND c.kind = 'amenity'
      ))
      AND (SELECT count(DISTINCT value) FROM jsonb_array_elements_text(e.value)) = jsonb_array_length(e.value)
    ELSE false END);
$$;
REVOKE ALL ON FUNCTION erental_events.owner_draft_details(integer, jsonb) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.save_owner_listing_draft(p_id uuid, p_revision integer, p_form jsonb, p_details jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  draft public.owner_listing_drafts;
  category integer;
  clean_details jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'Draft unavailable.' USING ERRCODE = '42501'; END IF;
  IF p_id IS NULL OR p_revision IS NULL OR p_revision < 0
    OR jsonb_typeof(p_form) IS DISTINCT FROM 'object' OR jsonb_typeof(p_details) IS DISTINCT FROM 'object'
    OR octet_length(p_form::text) > 40000 OR octet_length(p_details::text) > 18000
    OR p_form - ARRAY['availability', 'categoryId', 'title', 'description', 'price', 'period', 'deposit',
      'location', 'terms', 'arrangement', 'leaseMinimum', 'leaseMaximum', 'leaseAdvance', 'viewing'] <> '{}'::jsonb
    OR EXISTS (SELECT FROM jsonb_each(p_form) v WHERE jsonb_typeof(v.value) <> 'string')
    OR coalesce(p_form->>'categoryId', '') !~ '^([0-9]{1,5})?$'
    OR length(p_form->>'title') > 120 OR length(p_form->>'description') > 5000
    OR length(p_form->>'location') > 160 OR length(p_form->>'terms') > 3000 THEN
    RAISE EXCEPTION 'Invalid listing draft.' USING ERRCODE = '22023';
  END IF;
  category := nullif(p_form->>'categoryId', '')::integer;
  clean_details := erental_events.owner_draft_details(category, p_details);
  IF p_revision = 0 THEN
    INSERT INTO public.owner_listing_drafts(id, owner_id, form, details)
    VALUES (p_id, actor, p_form, clean_details) ON CONFLICT (id) DO NOTHING;
  END IF;
  SELECT * INTO draft FROM public.owner_listing_drafts WHERE id = p_id AND owner_id = actor FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Draft unavailable.' USING ERRCODE = '42501'; END IF;
  IF (draft.form, draft.details) = (p_form, clean_details) AND (
    draft.revision = p_revision OR draft.revision - 1 = p_revision
  ) THEN RETURN to_jsonb(draft); END IF;
  IF draft.revision <> p_revision OR draft.published_id IS NOT NULL THEN
    RAISE EXCEPTION 'The draft changed. Reopen it before saving.' USING ERRCODE = '40001';
  END IF;
  UPDATE public.owner_listing_drafts SET form = p_form, details = clean_details,
    revision = revision + 1, updated_at = clock_timestamp()
    WHERE id = draft.id RETURNING * INTO draft;
  RETURN to_jsonb(draft);
END;
$$;

CREATE FUNCTION public.copy_owner_listing_to_draft(p_id uuid, p_source uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  source public.listings;
  draft public.owner_listing_drafts;
BEGIN
  IF actor IS NULL OR p_id IS NULL OR p_source IS NULL THEN
    RAISE EXCEPTION 'Listing unavailable.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO draft FROM public.owner_listing_drafts WHERE id = p_id AND owner_id = actor;
  IF FOUND AND draft.source_listing_id = p_source THEN RETURN to_jsonb(draft); END IF;

  SELECT * INTO source FROM public.listings l WHERE l.id = p_source AND l.owner_id = actor
    AND l.status <> 'removed' AND NOT l.removed_by_admin;
  IF NOT FOUND THEN RAISE EXCEPTION 'Listing unavailable.' USING ERRCODE = '42501'; END IF;

  INSERT INTO public.owner_listing_drafts (id, owner_id, source_listing_id, form, details)
    VALUES (p_id, actor, source.id, jsonb_build_object(
      'availability', 'unavailable', 'categoryId', source.category_id::text,
      'title', source.title, 'description', source.description, 'price', source.price::text,
      'period', source.price_period, 'deposit', coalesce(source.deposit::text, ''),
      'location', source.location_text, 'terms', coalesce(source.terms, ''),
      'arrangement', source.rental_arrangement, 'leaseMinimum', source.lease_min_months::text,
      'leaseMaximum', source.lease_max_months::text, 'leaseAdvance', source.lease_advance_months::text,
      'viewing', source.viewing_preference
    ), erental_events.owner_draft_details(source.category_id, source.details))
  ON CONFLICT (id) DO NOTHING;
  SELECT * INTO draft FROM public.owner_listing_drafts WHERE id = p_id AND owner_id = actor AND source_listing_id = p_source;
  IF NOT FOUND THEN RAISE EXCEPTION 'Draft unavailable.' USING ERRCODE = '42501'; END IF;
  RETURN to_jsonb(draft);
END;
$$;

CREATE FUNCTION public.publish_owner_listing_draft(p_id uuid, p_revision integer)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  draft public.owner_listing_drafts;
  f jsonb;
  category smallint;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'Draft unavailable.' USING ERRCODE = '42501'; END IF;
  SELECT * INTO draft FROM public.owner_listing_drafts WHERE id = p_id AND owner_id = actor FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Draft unavailable.' USING ERRCODE = '42501'; END IF;
  IF p_revision IS DISTINCT FROM draft.revision THEN
    RAISE EXCEPTION 'The draft changed. Reopen it before publishing.' USING ERRCODE = '40001';
  END IF;
  IF draft.published_id IS NOT NULL THEN RETURN draft.published_id; END IF;

  f := draft.form;
  category := (f->>'categoryId')::smallint;
  IF (f->>'availability' IS NULL OR f->>'availability' NOT IN ('available', 'unavailable'))
    OR (f->>'arrangement' IS NULL OR f->>'arrangement' NOT IN ('standard', 'fixed_term'))
    OR coalesce(f->>'price', '') !~ '^([0-9]{1,10}(\.[0-9]{1,2})?|\.[0-9]{1,2})$'
    OR coalesce(f->>'deposit', '') !~ '^([0-9]{1,10}(\.[0-9]{1,2})?|\.[0-9]{1,2})?$'
    OR NOT EXISTS (SELECT FROM public.categories c WHERE c.id = category AND c.active) THEN
    RAISE EXCEPTION 'Complete the listing before publishing.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.listings (id, owner_id, category_id, title, description, price, price_period, deposit,
    location_text, terms, details, status, rental_arrangement, lease_min_months, lease_max_months, lease_advance_months,
    viewing_preference)
  VALUES (p_id, actor, category, btrim(f->>'title'), btrim(f->>'description'), (f->>'price')::numeric,
    CASE WHEN f->>'arrangement' = 'fixed_term' THEN 'month' ELSE f->>'period' END,
    nullif(f->>'deposit', '')::numeric, btrim(f->>'location'), nullif(btrim(f->>'terms'), ''),
    draft.details, f->>'availability', f->>'arrangement',
    CASE WHEN f->>'arrangement' = 'fixed_term' THEN (f->>'leaseMinimum')::smallint ELSE 1 END,
    CASE WHEN f->>'arrangement' = 'fixed_term' THEN (f->>'leaseMaximum')::smallint ELSE 12 END,
    CASE WHEN f->>'arrangement' = 'fixed_term' THEN (f->>'leaseAdvance')::smallint ELSE 1 END,
    f->>'viewing');
  UPDATE public.owner_listing_drafts SET published_id = p_id, updated_at = clock_timestamp() WHERE id = p_id;
  RETURN p_id;
END;
$$;

REVOKE ALL ON FUNCTION public.save_owner_listing_draft(uuid, integer, jsonb, jsonb),
  public.copy_owner_listing_to_draft(uuid, uuid), public.publish_owner_listing_draft(uuid, integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.save_owner_listing_draft(uuid, integer, jsonb, jsonb),
  public.copy_owner_listing_to_draft(uuid, uuid), public.publish_owner_listing_draft(uuid, integer)
  TO authenticated;

COMMIT;
