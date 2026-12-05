BEGIN;

-- Date-based owner workspace covering current inventory and prior rentals.
-- Renter display names are available only on bookings belonging to the caller.
CREATE FUNCTION public.owner_portfolio_schedule(
  p_start date, p_end date, p_listing uuid DEFAULT NULL, p_view text DEFAULT 'calendar', p_page integer DEFAULT 0
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  selected daterange;
  result jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'Owner schedule unavailable.' USING ERRCODE = '42501'; END IF;
  IF p_start IS NULL OR p_end IS NULL OR NOT isfinite(p_start) OR NOT isfinite(p_end)
    OR p_end < p_start OR p_end - p_start > 365 OR p_page IS NULL OR p_page NOT BETWEEN 0 AND 499
    OR p_view IS NULL OR p_view NOT IN ('calendar', 'history') THEN
    RAISE EXCEPTION 'Choose an inclusive date range of up to 366 days.' USING ERRCODE = '22023';
  END IF;
  IF p_listing IS NOT NULL AND NOT EXISTS (SELECT FROM public.listings l WHERE l.id = p_listing AND l.owner_id = actor) THEN
    RAISE EXCEPTION 'Owner schedule unavailable.' USING ERRCODE = '42501';
  END IF;
  selected := daterange(p_start, p_end, '[]');

  WITH owned AS MATERIALIZED (
    SELECT l.id, l.title, l.status, l.removed_by_admin
    FROM public.listings l WHERE l.owner_id = actor AND (p_listing IS NULL OR l.id = p_listing)
  ), entries AS (
    SELECT b.id, l.id AS listing_id, l.title, 'rental'::text AS kind, b.start_date, b.end_date, b.status,
      NULL::text AS category,
      CASE WHEN p_view = 'history' THEN renter.display_name ELSE NULL END AS renter_name,
      (b.lease_snapshot IS NOT NULL) AS fixed_term,
      b.status = 'pending' AND p_view = 'calendar' AND (
        EXISTS (SELECT FROM public.bookings reserved
          WHERE reserved.listing_id = b.listing_id AND reserved.owner_id = actor
            AND reserved.status = 'accepted' AND reserved.stay && b.stay)
        OR EXISTS (SELECT FROM public.listing_availability_blocks unavailable
          WHERE unavailable.listing_id = b.listing_id AND unavailable.removed_at IS NULL
            AND daterange(unavailable.start_date, unavailable.end_date, '[]') && b.stay)
      ) AS conflict,
      l.status <> 'removed' AND NOT l.removed_by_admin AS can_manage
    FROM public.bookings b JOIN owned l ON l.id = b.listing_id
    LEFT JOIN public.profiles renter ON renter.id = b.renter_id AND p_view = 'history'
    WHERE b.owner_id = actor AND b.stay && selected
      AND (p_view = 'history' OR b.status IN ('accepted', 'pending'))
    UNION ALL
    SELECT b.id, l.id, l.title, 'block', b.start_date, b.end_date, NULL, b.category, NULL, false, false,
      l.status <> 'removed' AND NOT l.removed_by_admin
    FROM public.listing_availability_blocks b JOIN owned l ON l.id = b.listing_id
    WHERE p_view = 'calendar' AND b.removed_at IS NULL
      AND daterange(b.start_date, b.end_date, '[]') && selected
  ), page AS (
    SELECT e.*, row_number() OVER (ORDER BY
      CASE WHEN p_view = 'calendar' THEN e.start_date END ASC,
      CASE WHEN p_view = 'history' THEN e.start_date END DESC,
      e.kind, e.id) AS row_number
    FROM entries e
    ORDER BY row_number OFFSET (p_page * 50) LIMIT 51
  )
  SELECT jsonb_build_object(
    'rows', coalesce(jsonb_agg(to_jsonb(page) - 'row_number' ORDER BY row_number)
      FILTER (WHERE row_number <= (p_page + 1) * 50), '[]'::jsonb),
    'has_more', count(*) > 50 AND p_page < 499
  ) INTO result FROM page;
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.owner_portfolio_schedule(date, date, uuid, text, integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.owner_portfolio_schedule(date, date, uuid, text, integer) TO authenticated;

COMMIT;
