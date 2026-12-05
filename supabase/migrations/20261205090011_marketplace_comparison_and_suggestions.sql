BEGIN;

CREATE INDEX marketplace_suggestion_title_prefix_idx
  ON public.listings (lower(title) text_pattern_ops)
  WHERE status = 'available' AND NOT removed_by_admin;

-- Suggestions contain public titles only. Restrict both the incoming prefix
-- and the number of candidates consumed, independently of the browser.
CREATE FUNCTION public.marketplace_listing_suggestions(
  p_prefix text,
  p_category smallint DEFAULT NULL
)
RETURNS TABLE (title text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $suggestions$
  SELECT DISTINCT candidate.title
  FROM (
    SELECT l.title
    FROM public.listings l
    JOIN public.categories c ON c.id = l.category_id AND c.active
    WHERE char_length(p_prefix) BETWEEN 2 AND 60
      AND p_prefix ~ $pattern$^[[:alnum:]][[:alnum:] .'-]*[[:alnum:]]$$pattern$
      AND lower(l.title) LIKE lower(p_prefix) || '%'
      AND (p_category IS NULL OR l.category_id = p_category)
      AND l.status = 'available'
      AND NOT l.removed_by_admin
      AND public.marketplace_listing_visible(l.id)
    ORDER BY lower(l.title), l.id
    LIMIT 12
  ) candidate
  ORDER BY candidate.title
  LIMIT 6
$suggestions$;

CREATE FUNCTION public.marketplace_listing_comparison(p_listing_ids uuid[])
RETURNS TABLE (
  id uuid,
  title text,
  category_name text,
  price numeric,
  price_period text,
  deposit numeric,
  status text,
  rental_arrangement text,
  lease_min_months smallint,
  lease_max_months smallint
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT l.id, l.title, c.name, l.price, l.price_period, l.deposit, l.status, l.rental_arrangement,
         CASE WHEN l.rental_arrangement = 'fixed_term' THEN l.lease_min_months END,
         CASE WHEN l.rental_arrangement = 'fixed_term' THEN l.lease_max_months END
  FROM public.listings l
  JOIN public.categories c ON c.id = l.category_id
  WHERE cardinality(p_listing_ids) BETWEEN 1 AND 3
    AND l.id = ANY (p_listing_ids)
    AND public.marketplace_listing_visible(l.id)
  ORDER BY array_position(p_listing_ids, l.id)
$$;

CREATE FUNCTION public.marketplace_similar_listings(p_listing_id uuid)
RETURNS TABLE (
  id uuid,
  title text,
  category_name text,
  category_slug text,
  price numeric,
  price_period text,
  status text,
  cover_path text
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT l.id, l.title, c.name, c.slug, l.price, l.price_period, l.status, ph.storage_path
  FROM public.listings source
  JOIN public.categories c ON c.id = source.category_id AND c.active
  JOIN public.listings l ON l.category_id = source.category_id
  LEFT JOIN LATERAL (
    SELECT p.storage_path
    FROM public.listing_photos p
    WHERE p.listing_id = l.id
    ORDER BY p.sort_order, p.id
    LIMIT 1
  ) ph ON true
  WHERE source.id = p_listing_id
    AND public.marketplace_listing_visible(source.id)
    AND l.id <> source.id
    AND l.status = 'available'
    AND NOT l.removed_by_admin
    AND public.marketplace_listing_visible(l.id)
  ORDER BY (l.rental_arrangement = source.rental_arrangement) DESC,
           (l.price_period = source.price_period) DESC,
           l.created_at DESC,
           l.id
  LIMIT 3
$$;

REVOKE ALL ON FUNCTION
  public.marketplace_listing_suggestions(text, smallint),
  public.marketplace_listing_comparison(uuid[]),
  public.marketplace_similar_listings(uuid)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
  public.marketplace_listing_suggestions(text, smallint),
  public.marketplace_listing_comparison(uuid[]),
  public.marketplace_similar_listings(uuid)
TO anon, authenticated;

COMMIT;
