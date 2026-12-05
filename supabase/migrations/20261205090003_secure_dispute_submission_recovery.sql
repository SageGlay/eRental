BEGIN;

-- A concurrent report must not return success for a statement that was never
-- stored. Keep exact retries idempotent and direct other reports to the open case.
CREATE OR REPLACE FUNCTION public.open_secure_dispute(
  p_booking uuid, p_case uuid, p_category text, p_note text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  booking public.bookings;
  existing public.secure_dispute_cases;
  actor uuid := auth.uid();
  statement_note text := btrim(p_note);
BEGIN
  SELECT * INTO booking FROM public.bookings
  WHERE id = p_booking AND actor IN (owner_id, renter_id)
  FOR UPDATE;
  IF NOT FOUND OR NOT booking.secure_payment_required OR p_case IS NULL
     OR p_category IS NULL OR p_category NOT IN (
       'owner_no_show', 'renter_no_show', 'missing_item', 'damage', 'nonreturn',
       'overdue_installment', 'failed_checkout', 'handover', 'refund', 'other'
     )
     OR statement_note IS NULL OR char_length(statement_note) NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'Dispute unavailable.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO existing FROM public.secure_dispute_cases WHERE id = p_case;
  IF FOUND THEN
    IF existing.booking_id = booking.id AND existing.opened_by = actor
       AND existing.category = p_category AND EXISTS (
         SELECT FROM public.secure_dispute_statements s
         WHERE s.case_id = existing.id AND s.author_id = actor
           AND s.kind = 'statement' AND s.note = statement_note
           AND s.id = (
             SELECT first_statement.id FROM public.secure_dispute_statements first_statement
             WHERE first_statement.case_id = existing.id
             ORDER BY first_statement.created_at, first_statement.id LIMIT 1
           )
       ) THEN
      RETURN existing.id;
    END IF;
    RAISE EXCEPTION 'Dispute reference conflict.' USING ERRCODE = '23505';
  END IF;

  IF booking.status <> 'accepted' THEN
    RAISE EXCEPTION 'Dispute unavailable.' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (
    SELECT FROM public.secure_dispute_cases WHERE booking_id = booking.id AND status <> 'resolved'
  ) THEN
    RAISE EXCEPTION 'A dispute is already open.' USING ERRCODE = 'P4091';
  END IF;

  INSERT INTO public.secure_dispute_cases(id, booking_id, opened_by, category)
  VALUES (p_case, booking.id, actor, p_category);
  INSERT INTO public.secure_dispute_statements(id, case_id, author_id, kind, note)
  VALUES (gen_random_uuid(), p_case, actor, 'statement', statement_note);
  INSERT INTO public.secure_release_holds(booking_id, requested_by, reason)
  VALUES (booking.id, actor, left(statement_note, 1000)) ON CONFLICT (booking_id) DO NOTHING;
  PERFORM erental_events.emit(
    CASE WHEN actor = booking.owner_id THEN booking.renter_id ELSE booking.owner_id END,
    CASE WHEN actor = booking.owner_id THEN 'renter' ELSE 'owner' END,
    'secure_dispute_opened', booking.id, p_case
  );
  RETURN p_case;
END
$$;

COMMIT;
