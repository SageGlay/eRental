BEGIN;

-- Use the same period rounding and centavo arithmetic as the ordinary rental
-- contract. A quote is only a read. The booking still snapshots the current rate.
CREATE FUNCTION public.standard_rental_quote(p_listing uuid, p_start date, p_end date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  listing public.listings;
  deposit_cents bigint;
  total_cents bigint;
BEGIN
  IF p_start IS NULL OR p_end IS NULL OR NOT isfinite(p_start) OR NOT isfinite(p_end)
     OR p_start < (now() AT TIME ZONE 'Asia/Manila')::date OR p_end < p_start
     OR p_end - p_start > 365 THEN
    RAISE EXCEPTION 'Invalid rental dates.' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO listing FROM public.listings l
  WHERE l.id = p_listing AND l.status = 'available' AND l.rental_arrangement = 'standard'
    AND public.marketplace_listing_visible(l.id);
  IF NOT FOUND THEN RAISE EXCEPTION 'Rental quote unavailable.' USING ERRCODE = '42501'; END IF;
  IF EXISTS (
    SELECT FROM public.listing_booked_ranges(p_listing) r
    WHERE r.start_date <= p_end AND r.end_date >= p_start
  ) THEN RAISE EXCEPTION 'Dates unavailable.' USING ERRCODE = '23P01'; END IF;
  deposit_cents := (coalesce(listing.deposit, 0) * 100)::bigint;
  total_cents := erental_events.marketplace_date_estimate(listing, p_start, p_end);
  IF listing.price <= 0 OR total_cents IS NULL THEN
    RAISE EXCEPTION 'Unsupported rental charge.' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object(
    'listing_id', listing.id, 'start_date', p_start, 'end_date', p_end, 'currency', 'PHP',
    'rental_centavos', total_cents - deposit_cents, 'deposit_centavos', deposit_cents,
    'total_centavos', total_cents
  );
END
$$;

REVOKE ALL ON FUNCTION public.standard_rental_quote(uuid, date, date) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.standard_rental_quote(uuid, date, date) TO authenticated;

COMMIT;
