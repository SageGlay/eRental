BEGIN;

-- Owner-only totals cover the listing's secure ledger independently of date
-- filters, report pages, and the small selection of displayed rental cards.
CREATE FUNCTION public.listing_payment_summary(p_listing uuid, p_bookings uuid[] DEFAULT '{}'::uuid[])
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  today date := (now() AT TIME ZONE 'Asia/Manila')::date;
  result jsonb;
BEGIN
  IF actor IS NULL OR NOT EXISTS (
    SELECT FROM public.listings WHERE id = p_listing AND owner_id = actor
  ) THEN
    RAISE EXCEPTION 'Listing payment summary unavailable.' USING ERRCODE = '42501';
  END IF;

  IF p_bookings IS NULL OR cardinality(p_bookings) > 12 OR coalesce(array_ndims(p_bookings), 1) <> 1 THEN
    RAISE EXCEPTION 'Invalid booking selection.' USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(*) FROM public.bookings
      WHERE id = ANY(p_bookings) AND listing_id = p_listing AND owner_id = actor) <> cardinality(p_bookings) THEN
    RAISE EXCEPTION 'Listing payment summary unavailable.' USING ERRCODE = '42501';
  END IF;

  WITH scoped AS MATERIALIZED (
    SELECT id, status FROM public.bookings
    WHERE listing_id = p_listing AND owner_id = actor AND secure_payment_required
  ), reconciled AS MATERIALIZED (
    SELECT public.secure_transaction_reconciliation(id) AS report FROM scoped
  ), ledger AS (
    SELECT coalesce(bool_and((report->>'balanced')::boolean IS TRUE), true) AS balanced,
      coalesce(sum((report->>'held_centavos')::numeric), 0) AS held,
      coalesce(sum((report->>'released_centavos')::numeric), 0) AS released,
      coalesce(sum((report->>'refunded_centavos')::numeric), 0) AS refunded
    FROM reconciled
  ), obligations AS MATERIALIZED (
    SELECT o.booking_id, o.kind, o.amount_centavos, o.due_date,
      booking.status = 'accepted' AND funding.obligation_id IS NULL AS outstanding,
      EXISTS (
        SELECT FROM public.secure_checkout_attempts attempt
        WHERE attempt.obligation_id = o.id AND attempt.status = 'pending'
      ) AS awaiting_confirmation,
      funding.obligation_id IS NOT NULL AND terminal.obligation_id IS NULL AS funded_unsettled
    FROM scoped booking
    JOIN public.secure_payment_obligations o ON o.booking_id = booking.id
    JOIN public.rental_agreements agreement ON agreement.id = o.agreement_id AND agreement.booking_id = o.booking_id
      AND agreement.secure_contract IS NOT NULL AND agreement.owner_accepted_at IS NOT NULL AND agreement.renter_accepted_at IS NOT NULL
    LEFT JOIN public.secure_funding_events funding ON funding.obligation_id = o.id
    LEFT JOIN public.secure_terminal_allocations terminal ON terminal.obligation_id = o.id
  ), totals AS (
    SELECT coalesce(sum(amount_centavos) FILTER (WHERE kind = 'rental'), 0) AS contracted,
      coalesce(sum(amount_centavos) FILTER (WHERE outstanding), 0) AS outstanding,
      coalesce(sum(amount_centavos) FILTER (WHERE outstanding AND NOT awaiting_confirmation AND due_date < today), 0) AS overdue,
      coalesce(sum(amount_centavos) FILTER (WHERE outstanding AND NOT awaiting_confirmation AND due_date > today), 0) AS upcoming,
      coalesce(sum(amount_centavos) FILTER (WHERE kind = 'deposit' AND funded_unsettled), 0) AS deposit_held
    FROM obligations
  ), due AS (
    SELECT booking_id, due_date, sum(amount_centavos) AS amount
    FROM obligations WHERE outstanding AND booking_id = ANY(p_bookings)
    GROUP BY booking_id, due_date
  ), next_due AS (
    SELECT DISTINCT ON (booking_id) booking_id, due_date, amount,
      sum(amount) OVER (PARTITION BY booking_id) AS outstanding
    FROM due ORDER BY booking_id, due_date
  )
  SELECT jsonb_build_object(
    'listing_id', p_listing, 'balanced', ledger.balanced AND totals.deposit_held <= ledger.held,
    'summary', CASE WHEN ledger.balanced AND totals.deposit_held <= ledger.held THEN jsonb_build_object(
      'contracted_centavos', totals.contracted, 'outstanding_centavos', totals.outstanding,
      'overdue_centavos', totals.overdue, 'upcoming_centavos', totals.upcoming,
      'held_centavos', ledger.held, 'released_centavos', ledger.released, 'refunded_centavos', ledger.refunded,
      'deposit_held_centavos', totals.deposit_held
    ) END,
    'rentals', CASE WHEN ledger.balanced AND totals.deposit_held <= ledger.held THEN coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'booking_id', requested.id, 'outstanding_centavos', coalesce(next_due.outstanding, 0),
        'next_due_date', next_due.due_date, 'next_due_centavos', coalesce(next_due.amount, 0)
      ) ORDER BY requested.id)
      FROM unnest(p_bookings) requested(id) LEFT JOIN next_due ON next_due.booking_id = requested.id
    ), '[]'::jsonb) ELSE '[]'::jsonb END
  ) INTO result FROM ledger CROSS JOIN totals;
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.listing_payment_summary(uuid, uuid[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.listing_payment_summary(uuid, uuid[]) TO authenticated;

COMMIT;
