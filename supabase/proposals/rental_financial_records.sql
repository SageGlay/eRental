-- REVIEW PROPOSAL ONLY. Rehearse after rental_payment_schedule.sql.
BEGIN;
DO $$ BEGIN
 IF to_regclass('public.rental_payment_obligations') IS NULL OR to_regclass('public.rental_deposit_settlements') IS NULL
 OR to_regprocedure('public.rental_payment_schedule(text,text,integer)') IS NULL
 THEN RAISE EXCEPTION 'Verify predecessor contracts first.'; END IF;
END $$;
-- Stable receipt references are derived from immutable source UUIDs, not client
-- counters. Original payment receipts remain available after refunds.
CREATE FUNCTION public.rental_financial_records(p_booking uuid DEFAULT NULL,p_from date DEFAULT NULL,p_to date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); result jsonb;
BEGIN
 IF actor IS NULL THEN RAISE EXCEPTION 'Sign in to view financial records.' USING ERRCODE='42501'; END IF;
 IF p_booking IS NOT NULL THEN
  IF p_from IS NOT NULL OR p_to IS NOT NULL OR NOT EXISTS(SELECT FROM public.bookings b WHERE b.id=p_booking AND actor IN(b.owner_id,b.renter_id))
  THEN RAISE EXCEPTION 'Rental unavailable.' USING ERRCODE='42501'; END IF;
 ELSE
  IF p_from IS NULL OR p_to IS NULL OR p_to<p_from OR p_to-p_from>365
  THEN RAISE EXCEPTION 'Choose a report period of at most 366 days.' USING ERRCODE='22023'; END IF;
 END IF;
 WITH scoped AS (
  SELECT b.id,b.status,b.start_date,b.end_date,b.price,b.price_period,b.deposit,b.created_at,l.title
  FROM public.bookings b LEFT JOIN public.listings l ON l.id=b.listing_id
  WHERE (p_booking IS NOT NULL AND b.id=p_booking AND actor IN(b.owner_id,b.renter_id))
   OR (p_booking IS NULL AND b.owner_id=actor)
 ), modes AS (
  SELECT b.*,EXISTS(SELECT FROM public.rental_payment_obligations o WHERE o.booking_id=b.id) AS managed,
  EXISTS(SELECT FROM public.simulated_payments p WHERE p.booking_id=b.id) AS legacy
  FROM scoped b
 ), events AS (
  SELECT 'ER-P-L-'||p.id::text AS reference,b.id AS booking_id,b.title,'payment'::text AS event_type,
   p.kind,NULL::integer AS installment_no,(p.amount*100)::bigint AS amount_centavos,p.created_at AS recorded_at
  FROM modes b JOIN public.simulated_payments p ON p.booking_id=b.id WHERE NOT b.managed
  UNION ALL
  SELECT 'ER-R-L-'||p.id::text,b.id,b.title,'refund',p.kind,NULL::integer,(p.amount*100)::bigint,p.refunded_at
  FROM modes b JOIN public.simulated_payments p ON p.booking_id=b.id WHERE NOT b.managed AND p.status='simulated_refunded'
  UNION ALL
  SELECT 'ER-P-I-'||o.id::text,b.id,b.title,'payment',o.kind,o.installment_no,o.amount_centavos,o.paid_at
  FROM modes b JOIN public.rental_payment_obligations o ON o.booking_id=b.id WHERE NOT b.legacy AND o.paid_at IS NOT NULL
  UNION ALL
  SELECT 'ER-R-I-'||o.id::text,b.id,b.title,'refund',o.kind,o.installment_no,o.amount_centavos,o.refunded_at
  FROM modes b JOIN public.rental_payment_obligations o ON o.booking_id=b.id WHERE NOT b.legacy AND o.refunded_at IS NOT NULL
  UNION ALL
  SELECT 'ER-R-D-'||s.booking_id::text,b.id,b.title,'refund','deposit',NULL::integer,s.deposit_centavos-s.final_deduction_centavos,s.settled_at
  FROM modes b JOIN public.rental_deposit_settlements s ON s.booking_id=b.id
  WHERE s.status='settled' AND s.deposit_centavos>s.final_deduction_centavos AND b.status='completed' AND NOT(b.managed AND b.legacy)
  UNION ALL
  SELECT 'ER-D-D-'||s.booking_id::text,b.id,b.title,'deduction','deposit',NULL::integer,s.final_deduction_centavos,s.settled_at
  FROM modes b JOIN public.rental_deposit_settlements s ON s.booking_id=b.id
  WHERE s.status='settled' AND s.final_deduction_centavos>0 AND b.status='completed' AND NOT(b.managed AND b.legacy)
 ), relevant_events AS (
  SELECT * FROM events WHERE p_booking IS NOT NULL OR (recorded_at AT TIME ZONE 'Asia/Manila')::date BETWEEN p_from AND p_to
 ), rentals AS (
  SELECT b.id AS booking_id,b.title,b.status,b.start_date,b.end_date,b.price,b.price_period,b.deposit,b.created_at
  FROM modes b WHERE p_booking IS NOT NULL OR (b.created_at AT TIME ZONE 'Asia/Manila')::date BETWEEN p_from AND p_to
  OR EXISTS(SELECT FROM relevant_events e WHERE e.booking_id=b.id)
  ORDER BY b.created_at,b.id LIMIT 1001
 ), records AS (
  SELECT * FROM relevant_events ORDER BY recorded_at,reference LIMIT 1001
 ), bad AS (
  SELECT 1 FROM modes b WHERE b.managed AND b.legacy
  UNION ALL
  SELECT 1 FROM modes b JOIN public.simulated_payments p ON p.booking_id=b.id
   WHERE p.amount<0 OR p.status NOT IN('simulated_paid','simulated_refunded') OR (p.status='simulated_refunded')<>(p.refunded_at IS NOT NULL)
   OR (b.status='cancelled')<>(p.status='simulated_refunded') OR b.status NOT IN('accepted','completed','cancelled')
  UNION ALL
  SELECT 1 FROM modes b JOIN public.rental_payment_obligations o ON o.booking_id=b.id
   WHERE (b.status='cancelled' AND o.paid_at IS NOT NULL AND o.refunded_at IS NULL)
   OR (b.status<>'cancelled' AND o.refunded_at IS NOT NULL)
  UNION ALL
  SELECT 1 FROM modes b JOIN public.rental_deposit_settlements s ON s.booking_id=b.id
   WHERE b.status<>'completed' OR (s.status='settled' AND NOT EXISTS(
    SELECT FROM events e WHERE e.booking_id=b.id AND e.kind='deposit' AND e.event_type='payment' AND e.amount_centavos=s.deposit_centavos))
 )
 SELECT jsonb_build_object('rentals',coalesce((SELECT jsonb_agg(to_jsonb(rentals) ORDER BY created_at,booking_id) FROM rentals),'[]'::jsonb),
 'records',coalesce((SELECT jsonb_agg(to_jsonb(records) ORDER BY recorded_at,reference) FROM records),'[]'::jsonb),
 'too_large',(SELECT count(*)>1000 FROM rentals) OR (SELECT count(*)>1000 FROM records),
 'reconcile',EXISTS(SELECT FROM bad),'generated_at',statement_timestamp()) INTO result;
 IF (result->>'reconcile')::boolean THEN RAISE EXCEPTION 'Financial records require reconciliation.' USING ERRCODE='22023'; END IF;
 IF (result->>'too_large')::boolean THEN RAISE EXCEPTION 'Choose a shorter report period.' USING ERRCODE='22023'; END IF;
 RETURN result-'reconcile'-'too_large';
END $$;
REVOKE ALL ON FUNCTION public.rental_financial_records(uuid,date,date) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.rental_financial_records(uuid,date,date) TO authenticated;
COMMIT;
