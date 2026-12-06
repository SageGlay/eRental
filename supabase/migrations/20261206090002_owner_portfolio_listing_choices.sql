BEGIN;

-- Small owner-only listing pages for the independent calendar and history
-- filter. Existing RLS remains in force for every source table.
CREATE FUNCTION public.owner_portfolio_listing_choices(
  p_query text DEFAULT '',
  p_after_title text DEFAULT NULL,
  p_after_id uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  search_title text := lower(btrim(coalesce(p_query, '')));
  result jsonb;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'Owner listing options unavailable.' USING ERRCODE = '42501';
  END IF;
  IF char_length(search_title) > 120 OR char_length(p_after_title) > 120
    OR (p_after_title IS NULL) <> (p_after_id IS NULL) THEN
    RAISE EXCEPTION 'Invalid listing filter.' USING ERRCODE = '22023';
  END IF;

  WITH page AS (
    SELECT l.id, btrim(l.title) AS title, lower(btrim(l.title)) AS sort_title,
      l.status <> 'removed' AND NOT l.removed_by_admin AS can_manage
    FROM public.listings l
    WHERE l.owner_id = actor
      AND strpos(lower(btrim(l.title)), search_title) > 0
      AND (p_after_id IS NULL OR (lower(btrim(l.title)), l.id) > (lower(p_after_title), p_after_id))
      AND (
        (l.status <> 'removed' AND NOT l.removed_by_admin)
        OR EXISTS (SELECT FROM public.bookings b WHERE b.listing_id = l.id AND b.owner_id = actor)
        OR EXISTS (SELECT FROM public.listing_availability_blocks b
          WHERE b.listing_id = l.id AND b.removed_at IS NULL)
      )
    ORDER BY sort_title, l.id
    LIMIT 49
  ), numbered AS (
    SELECT page.*, row_number() OVER (ORDER BY sort_title, id) AS position FROM page
  )
  SELECT jsonb_build_object(
    'rows', coalesce(jsonb_agg(
      jsonb_build_object('id', id, 'title', title, 'can_manage', can_manage) ORDER BY position
    ) FILTER (WHERE position <= 48), '[]'::jsonb),
    'has_more', count(*) > 48
  ) INTO result FROM numbered;
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.owner_portfolio_listing_choices(text, text, uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.owner_portfolio_listing_choices(text, text, uuid) TO authenticated;

COMMIT;
