BEGIN;

-- Search results are estimates. A fixed-term application must still confirm
-- the exact, current fixed_term_lease_quote through request_fixed_term_lease.
CREATE FUNCTION erental_events.marketplace_date_estimate(p_listing public.listings, p_start date, p_end date)
RETURNS bigint LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE
  days integer := p_end - p_start + 1;
  rent_centavos numeric;
  deposit_centavos bigint := (coalesce(p_listing.deposit, 0) * 100)::bigint;
BEGIN
  IF p_start IS NULL THEN RETURN NULL; END IF;
  IF p_listing.rental_arrangement = 'fixed_term' THEN
    RETURN (erental_events.calendar_lease_billing(
      p_start, p_end, (p_listing.price * 100)::bigint, deposit_centavos,
      p_listing.lease_min_months, p_listing.lease_max_months, p_listing.lease_advance_months
    )->>'total_centavos')::bigint;
  END IF;
  rent_centavos := p_listing.price * 100 * CASE p_listing.price_period
    WHEN 'hour' THEN days * 24
    WHEN 'day' THEN days
    WHEN 'week' THEN ceil(days / 7.0)
    WHEN 'month' THEN ceil(days / 30.0)
    WHEN 'year' THEN ceil(days / 365.0)
  END;
  IF rent_centavos > 999999999999 THEN RETURN NULL; END IF;
  RETURN rent_centavos::bigint + deposit_centavos;
EXCEPTION WHEN invalid_parameter_value THEN
  -- An unquotable individual listing must not fail the entire result page.
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION erental_events.marketplace_date_estimate(public.listings, date, date)
  FROM PUBLIC, anon, authenticated, service_role;

-- Retain search_listings for existing clients. This envelope reports the exact
-- eligible total even if an offset runs past the final row.
CREATE FUNCTION public.search_rental_availability(
  p_query text DEFAULT NULL,
  p_category smallint DEFAULT NULL,
  p_location text DEFAULT NULL,
  p_min_price numeric DEFAULT NULL,
  p_max_price numeric DEFAULT NULL,
  p_period text DEFAULT NULL,
  p_sort text DEFAULT 'relevance',
  p_limit integer DEFAULT 12,
  p_offset integer DEFAULT 0,
  p_start date DEFAULT NULL,
  p_end date DEFAULT NULL,
  p_attribute text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  search_terms text := nullif(btrim(p_query), '');
  search_area text := nullif(btrim(p_location), '');
  attribute_value text := nullif(btrim(p_attribute), '');
  keyword_query tsquery;
  requested daterange;
  category_slug text;
  attribute_key text;
  allowed_values text[];
BEGIN
  IF char_length(search_terms) > 120 OR char_length(search_area) > 160 OR char_length(attribute_value) > 40
    OR p_min_price NOT BETWEEN 0 AND 9999999999.99 OR p_max_price NOT BETWEEN 0 AND 9999999999.99
    OR p_min_price > p_max_price
    OR p_period NOT IN ('hour', 'day', 'week', 'month', 'year')
    OR p_sort NOT IN ('relevance', 'newest', 'price_asc', 'price_desc') THEN
    RAISE EXCEPTION 'Invalid rental search filters.' USING ERRCODE = '22023';
  END IF;
  IF (p_start IS NULL) <> (p_end IS NULL)
    OR (p_start IS NOT NULL AND (
      NOT isfinite(p_start) OR NOT isfinite(p_end)
      OR p_start < (now() AT TIME ZONE 'Asia/Manila')::date
      OR p_end < p_start OR p_end > date '9998-12-31'
    )) THEN
    RAISE EXCEPTION 'Choose a valid inclusive rental date range of up to twelve months.' USING ERRCODE = '22023';
  END IF;
  IF p_start IS NOT NULL THEN
    IF p_end > (p_start + interval '12 months')::date THEN
      RAISE EXCEPTION 'Choose a valid inclusive rental date range of up to twelve months.' USING ERRCODE = '22023';
    END IF;
    requested := daterange(p_start, p_end, '[]');
  END IF;
  IF attribute_value IS NOT NULL THEN
    SELECT c.slug INTO category_slug FROM public.categories c WHERE c.id = p_category;
    SELECT t.key, t.allowed INTO attribute_key, allowed_values
      FROM (VALUES
        ('vehicles-transportation', 'vehicleType', ARRAY['Motorcycle', 'Car', 'Van', 'Truck', 'Bicycle', 'Other']),
        ('residential-properties', 'propertyType', ARRAY['Room', 'Apartment', 'House', 'Boarding house or dorm', 'Other']),
        ('commercial-properties', 'spaceType', ARRAY['Office', 'Shop or stall', 'Warehouse', 'Event venue', 'Other']),
        ('land-lots', 'fencing', ARRAY['Yes', 'No']),
        ('tools-machinery-equipment', 'operatorIncluded', ARRAY['Yes', 'No']),
        ('events-parties-recreation', 'setupIncluded', ARRAY['Yes', 'No'])
      ) t(slug, key, allowed)
      WHERE t.slug = category_slug;
    IF attribute_key IS NULL OR attribute_value <> ALL (allowed_values) THEN
      RAISE EXCEPTION 'Choose a supported attribute for this category.' USING ERRCODE = '22023';
    END IF;
  END IF;

  -- Bound text processing and keep authored % and _ literal. Public listing
  -- area is distinct from appointment and handover addresses.
  SELECT to_tsquery('simple', string_agg(w || ':*', ' & ')) INTO keyword_query
    FROM regexp_split_to_table(lower(regexp_replace(coalesce(search_terms, ''), '[^[:alnum:] ]', ' ', 'g')), ' +') AS split(w)
    WHERE w <> '';

  RETURN (
    WITH matches AS MATERIALIZED (
      SELECT l.id, l.price, l.created_at,
        CASE WHEN p_sort = 'relevance' AND search_terms IS NOT NULL THEN
          ts_rank(l.search, coalesce(keyword_query, ''::tsquery)) +
          CASE WHEN strpos(lower(l.title), lower(search_terms)) > 0 THEN 1 ELSE 0 END
        END AS relevance
      FROM public.listings l
      WHERE l.status = 'available' AND public.marketplace_listing_visible(l.id)
        AND (p_category IS NULL OR l.category_id = p_category)
        AND (search_area IS NULL OR strpos(lower(l.location_text), lower(search_area)) > 0)
        AND (p_min_price IS NULL OR l.price >= p_min_price)
        AND (p_max_price IS NULL OR l.price <= p_max_price)
        AND (p_period IS NULL OR l.price_period = p_period)
        AND (search_terms IS NULL OR l.search @@ keyword_query OR strpos(lower(l.title), lower(search_terms)) > 0)
        AND (attribute_value IS NULL OR l.details->>attribute_key = attribute_value)
        AND (requested IS NULL OR (
          CASE
            WHEN l.rental_arrangement = 'fixed_term' THEN
              p_end + 1 BETWEEN (p_start + make_interval(months => l.lease_min_months))::date
                            AND (p_start + make_interval(months => l.lease_max_months))::date
            ELSE p_end - p_start <= 365
          END
          AND NOT EXISTS (
            SELECT FROM public.bookings b WHERE b.listing_id = l.id AND b.status = 'accepted' AND b.stay && requested
          )
          AND NOT EXISTS (
            SELECT FROM public.listing_availability_blocks b
              WHERE b.listing_id = l.id AND b.removed_at IS NULL
                AND b.start_date <= p_end AND b.end_date >= p_start
          )
        ))
    ),
    page AS (
      SELECT m.id, row_number() OVER (ORDER BY
        m.relevance DESC NULLS LAST,
        CASE WHEN p_sort = 'price_asc' THEN m.price END ASC,
        CASE WHEN p_sort = 'price_desc' THEN m.price END DESC,
        m.created_at DESC, m.id
      ) AS ordinal
      FROM matches m
      ORDER BY ordinal LIMIT least(greatest(coalesce(p_limit, 12), 1), 50) OFFSET greatest(coalesce(p_offset, 0), 0)
    )
    SELECT jsonb_build_object(
      'total_count', (SELECT count(*) FROM matches),
      'items', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'id', l.id, 'title', l.title, 'price', l.price, 'price_period', l.price_period,
          'location_text', l.location_text, 'status', l.status, 'created_at', l.created_at,
          'category_name', c.name, 'category_slug', c.slug, 'cover_path', photo.storage_path,
          'deposit', coalesce(l.deposit, 0),
          'estimated_total_centavos', erental_events.marketplace_date_estimate(l, p_start, p_end)
        ) ORDER BY p.ordinal)
        FROM page p JOIN public.listings l ON l.id = p.id JOIN public.categories c ON c.id = l.category_id
        LEFT JOIN LATERAL (
          SELECT ph.storage_path FROM public.listing_photos ph WHERE ph.listing_id = l.id
          ORDER BY ph.sort_order, ph.id LIMIT 1
        ) photo ON true
      ), '[]'::jsonb)
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.search_rental_availability(
  text, smallint, text, numeric, numeric, text, text, integer, integer, date, date, text
) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.search_rental_availability(
  text, smallint, text, numeric, numeric, text, text, integer, integer, date, date, text
) TO anon, authenticated;

COMMIT;
