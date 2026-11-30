-- REVIEW PROPOSAL ONLY. Requires the prior financial proposals in order.
BEGIN;
DO $$ BEGIN
 IF to_regclass('public.rental_payment_obligations') IS NULL
 OR to_regclass('public.rental_deposit_settlements') IS NULL
 OR to_regprocedure('erental_events.emit(uuid,text,text,uuid,uuid)') IS NULL
 THEN RAISE EXCEPTION 'Verify predecessor contracts first.'; END IF;
END $$;
ALTER TABLE public.notifications DROP CONSTRAINT notifications_event_type_check,
 ADD CONSTRAINT notifications_event_type_check CHECK(event_type IN(
 'booking_requested','booking_accepted','booking_rejected','booking_cancelled','rental_completed',
 'inquiry_received','message_received','simulated_payment_recorded','simulated_refund_recorded',
 'verification_approved','verification_rejected','viewing_requested','viewing_confirmed',
 'viewing_declined','viewing_reschedule_proposed','viewing_reschedule_accepted',
 'viewing_reschedule_declined','viewing_cancelled','viewing_completed','review_published',
 'review_response_published','review_dispute_resolved','review_visibility_updated','conversation_report_resolved',
 'rental_agreement_published','rental_agreement_accepted','rental_agreement_mutual','rental_check_in','rental_check_out',
 'payment_instructions_available','payment_proof_submitted','payment_proof_confirmed','payment_proof_rejected','deposit_settlement_proposed','deposit_settlement_disputed','deposit_settlement_finalized','payment_due_soon','payment_overdue'));
CREATE INDEX rental_payment_due_idx ON public.rental_payment_obligations(due_date,booking_id,id)
 WHERE paid_at IS NULL AND voided_at IS NULL;
CREATE FUNCTION public.rental_payment_schedule(p_role text,p_filter text DEFAULT 'open',p_page integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); local_day date:=(now() AT TIME ZONE 'Asia/Manila')::date; result jsonb;
BEGIN
 IF actor IS NULL THEN RAISE EXCEPTION 'Sign in to view payments.' USING ERRCODE='42501'; END IF;
 IF p_role IS NULL OR p_role NOT IN('owner','renter') OR p_filter IS NULL OR p_filter NOT IN('all','open','history','unscheduled')
 OR p_page IS NULL OR p_page NOT BETWEEN 0 AND 10000 THEN RAISE EXCEPTION 'Invalid payment schedule request.' USING ERRCODE='22023'; END IF;
 WITH owned AS (
  SELECT b.id,b.status,b.created_at,l.title
  FROM public.bookings b LEFT JOIN public.listings l ON l.id=b.listing_id
  WHERE ((p_role='owner' AND b.owner_id=actor) OR (p_role='renter' AND b.renter_id=actor))
  AND b.status IN('accepted','completed','cancelled')
 ), entries AS (
  SELECT 'obligation:'||o.id::text AS entry_id,b.id AS booking_id,b.title,b.status AS booking_status,
  o.kind,o.installment_no,o.amount_centavos,o.due_date,
  CASE WHEN (b.status='cancelled' AND o.refunded_at IS NULL AND o.voided_at IS NULL)
   OR (b.status<>'cancelled' AND (o.refunded_at IS NOT NULL OR o.voided_at IS NOT NULL)) THEN 'reconcile'
   WHEN o.refunded_at IS NOT NULL THEN 'refunded' WHEN o.voided_at IS NOT NULL THEN 'cancelled'
   WHEN o.paid_at IS NOT NULL THEN 'paid' WHEN b.status<>'accepted' THEN 'reconcile'
   WHEN o.due_date<local_day THEN 'overdue' WHEN o.due_date=local_day THEN 'due_today' ELSE 'upcoming' END AS status,
  (b.status='accepted' AND o.paid_at IS NULL AND o.voided_at IS NULL AND EXISTS(
   SELECT FROM public.rental_payment_proofs p WHERE p.obligation_id=o.id AND p.status='pending')) AS under_review,
  coalesce(o.refunded_at,o.voided_at,o.paid_at,o.created_at) AS recorded_at
  FROM owned b JOIN public.rental_payment_obligations o ON o.booking_id=b.id
  WHERE NOT EXISTS(SELECT FROM public.simulated_payments p WHERE p.booking_id=b.id)
  UNION ALL
  SELECT 'legacy:'||p.id::text,b.id,b.title,b.status,p.kind,NULL::integer,(p.amount*100)::bigint,NULL::date,
  CASE WHEN p.status='simulated_refunded' AND b.status='cancelled' THEN 'refunded' WHEN p.status='simulated_refunded' OR b.status='cancelled' THEN 'reconcile' ELSE 'paid' END,
  false,coalesce(p.refunded_at,p.created_at)
  FROM owned b JOIN public.simulated_payments p ON p.booking_id=b.id
  WHERE NOT EXISTS(SELECT FROM public.rental_payment_obligations o WHERE o.booking_id=b.id)
  UNION ALL
  SELECT 'unscheduled:'||b.id::text,b.id,b.title,b.status,'full_payment',NULL::integer,NULL::bigint,NULL::date,
  'unscheduled',EXISTS(SELECT FROM public.rental_payment_proofs p WHERE p.booking_id=b.id AND p.status='pending'),b.created_at
  FROM owned b WHERE b.status='accepted'
  AND NOT EXISTS(SELECT FROM public.rental_payment_obligations o WHERE o.booking_id=b.id)
  AND NOT EXISTS(SELECT FROM public.simulated_payments p WHERE p.booking_id=b.id)
  UNION ALL
  SELECT 'reconcile:'||b.id::text,b.id,b.title,b.status,'full_payment',NULL::integer,NULL::bigint,NULL::date,'reconcile',false,b.created_at
  FROM owned b WHERE EXISTS(SELECT FROM public.rental_payment_obligations o WHERE o.booking_id=b.id)
  AND EXISTS(SELECT FROM public.simulated_payments p WHERE p.booking_id=b.id)
 ), ranked AS (
  SELECT e.*,CASE WHEN e.status='reconcile' THEN 0 WHEN e.status='overdue' THEN 1 WHEN e.status='due_today' THEN 2
   WHEN e.status='upcoming' THEN 3 WHEN e.status='unscheduled' THEN 4 ELSE 5 END AS sort_rank
  FROM entries e WHERE p_filter='all' OR e.status='reconcile'
   OR (p_filter='open' AND e.status IN('upcoming','due_today','overdue'))
   OR (p_filter='history' AND e.status IN('paid','refunded','cancelled'))
   OR (p_filter='unscheduled' AND e.status='unscheduled')
 ), fetched AS (
  SELECT * FROM ranked ORDER BY sort_rank,due_date NULLS LAST,recorded_at DESC,entry_id
  LIMIT 26 OFFSET p_page*25
 ), page AS (
  SELECT * FROM fetched ORDER BY sort_rank,due_date NULLS LAST,recorded_at DESC,entry_id LIMIT 25
 )
 SELECT jsonb_build_object('as_of',local_day,'entries',coalesce((SELECT jsonb_agg(to_jsonb(page)-'sort_rank'
  ORDER BY sort_rank,due_date NULLS LAST,recorded_at DESC,entry_id) FROM page),'[]'::jsonb),
  'has_more',(SELECT count(*)>25 FROM fetched)) INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.rental_payment_schedule(text,text,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.rental_payment_schedule(text,text,integer) TO authenticated;

-- Internal in-app reminder worker. NOT scheduled or exposed to ordinary clients.
-- Run under an explicitly reviewed maintenance role in staging first.
-- At most 50 booking locks per run. Only immutable managed due dates qualify.
CREATE FUNCTION erental_events.enqueue_payment_reminders()
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE booking_row record; obligation_row record; local_day date:=(now() AT TIME ZONE 'Asia/Manila')::date; kind text; emitted integer:=0;
BEGIN
 FOR booking_row IN
  SELECT b.id,b.renter_id FROM public.bookings b WHERE b.status='accepted'
   AND NOT EXISTS(SELECT FROM public.simulated_payments p WHERE p.booking_id=b.id)
   AND EXISTS(SELECT FROM public.rental_payment_obligations o WHERE o.booking_id=b.id
    AND o.paid_at IS NULL AND o.voided_at IS NULL AND o.due_date<=local_day+3
    AND NOT EXISTS(SELECT FROM public.rental_payment_proofs p WHERE p.obligation_id=o.id AND p.status='pending')
    AND NOT EXISTS(SELECT FROM public.notifications n WHERE n.recipient_id=b.renter_id
      AND n.event_key=(CASE WHEN o.due_date<local_day THEN 'payment_overdue' ELSE 'payment_due_soon' END)||':'||o.id::text))
  ORDER BY b.id LIMIT 50 FOR UPDATE OF b SKIP LOCKED
 LOOP
  -- Lock the booking before re-reading its obligations, consistent with payment review.
  IF NOT EXISTS(SELECT FROM public.bookings x WHERE x.id=booking_row.id AND x.status='accepted')
   OR EXISTS(SELECT FROM public.simulated_payments p WHERE p.booking_id=booking_row.id) THEN CONTINUE; END IF;
  FOR obligation_row IN SELECT o.id,o.due_date FROM public.rental_payment_obligations o WHERE o.booking_id=booking_row.id
   AND o.paid_at IS NULL AND o.voided_at IS NULL AND o.due_date<=local_day+3
   AND NOT EXISTS(SELECT FROM public.rental_payment_proofs p WHERE p.obligation_id=o.id AND p.status='pending')
   ORDER BY o.due_date,o.id
  LOOP
   kind:=CASE WHEN obligation_row.due_date<local_day THEN 'payment_overdue' ELSE 'payment_due_soon' END;
   IF NOT EXISTS(SELECT FROM public.notifications n WHERE n.recipient_id=booking_row.renter_id AND n.event_key=kind||':'||obligation_row.id::text) THEN
    PERFORM erental_events.emit(booking_row.renter_id,'renter',kind,booking_row.id,obligation_row.id);
    emitted:=emitted+1;
   END IF;
  END LOOP;
 END LOOP;
 RETURN emitted;
END $$;
REVOKE ALL ON FUNCTION erental_events.enqueue_payment_reminders() FROM PUBLIC,anon,authenticated,service_role;
-- No cron job, extension, or real external delivery is enabled by this proposal.
COMMIT;
