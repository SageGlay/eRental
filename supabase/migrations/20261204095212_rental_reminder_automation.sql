BEGIN;

ALTER TABLE public.notifications DROP CONSTRAINT notifications_event_type_check,
 ADD CONSTRAINT notifications_event_type_check CHECK (event_type IN (
 'booking_requested','booking_accepted','booking_rejected','booking_cancelled','rental_completed',
 'inquiry_received','message_received','simulated_payment_recorded','simulated_refund_recorded',
 'verification_approved','verification_rejected','viewing_requested','viewing_confirmed',
 'viewing_declined','viewing_reschedule_proposed','viewing_reschedule_accepted',
 'viewing_reschedule_declined','viewing_cancelled','viewing_completed','review_published',
 'review_response_published','review_dispute_resolved','review_visibility_updated','conversation_report_resolved',
 'rental_agreement_published','rental_agreement_accepted','rental_agreement_mutual','rental_check_in','rental_check_out',
 'secure_handover_submitted','secure_handover_ready','secure_handover_approved','secure_handover_rejected',
 'secure_rental_released','secure_release_frozen','secure_return_submitted','secure_return_responded',
 'secure_cancellation_requested','secure_transaction_settled','secure_dispute_opened','secure_dispute_proposed',
 'secure_dispute_appealed','secure_dispute_resolved','secure_payment_due_soon','secure_payment_overdue',
 'secure_funding_confirmed','secure_checkout_failed','secure_settlement_appeal_opened','secure_settlement_appeal_reviewed',
 'secure_payment_due_today','secure_payment_overdue_followup','viewing_reminder','rental_agreement_reminder',
 'rental_handover_agreement_pending','rental_handover_payment_pending','rental_handover_evidence_required',
 'rental_handover_acknowledgment_required','rental_handover_review_pending',
 'rental_return_upcoming','rental_return_due_today','rental_return_overdue',
 'lease_expiration_30_days','lease_expiration_7_days','lease_expiration_1_day',
 'lease_renewal_requested','lease_renewal_accepted','lease_renewal_declined'
 ));

CREATE TABLE erental_events.rental_reminder_settings (
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 enabled boolean NOT NULL DEFAULT false,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 payment_cursor_date date,
 payment_cursor_id uuid,
 CHECK ((payment_cursor_date IS NULL) = (payment_cursor_id IS NULL))
);
INSERT INTO erental_events.rental_reminder_settings DEFAULT VALUES;

CREATE TABLE erental_events.rental_reminder_runs (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 job_type text NOT NULL CHECK (job_type IN ('rental_reminders','payment_reminders')),
 started_at timestamptz NOT NULL,
 completed_at timestamptz NOT NULL CHECK (completed_at >= started_at),
 outcome text NOT NULL CHECK (outcome IN ('succeeded','failed','disabled','busy')),
 records_evaluated integer NOT NULL CHECK (records_evaluated >= 0),
 notifications_generated integer NOT NULL CHECK (notifications_generated >= 0),
 duplicates_skipped integer NOT NULL CHECK (duplicates_skipped >= 0),
 integrity_skipped integer NOT NULL CHECK (integrity_skipped >= 0),
 error_code text CHECK (error_code ~ '^[0-9A-Z]{5}$'),
 retry_eligible boolean NOT NULL
);
CREATE INDEX rental_reminder_run_activity ON erental_events.rental_reminder_runs(job_type, outcome, started_at DESC);
ALTER TABLE erental_events.rental_reminder_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE erental_events.rental_reminder_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON erental_events.rental_reminder_settings, erental_events.rental_reminder_runs
 FROM PUBLIC, anon, authenticated, service_role;

CREATE INDEX secure_obligations_reminder_due ON public.secure_payment_obligations(due_date,id);
CREATE INDEX viewing_reminder_schedule ON public.viewing_appointments(confirmed_start_at,id) WHERE status = 'confirmed';
CREATE INDEX bookings_reminder_start ON public.bookings(start_date,id) WHERE status = 'accepted';
CREATE INDEX bookings_reminder_end ON public.bookings(end_date,id) WHERE status = 'accepted';
CREATE INDEX rental_agreements_reminder_wait ON public.rental_agreements(created_at,booking_id)
 WHERE owner_accepted_at IS NULL OR renter_accepted_at IS NULL;
CREATE INDEX payment_followup_notice_history
 ON public.notifications(recipient_id, (split_part(event_key, ':', 2)), created_at DESC)
 WHERE event_type = 'secure_payment_overdue_followup';

CREATE FUNCTION erental_events.notification_delivery_key(p_type text, p_source_key text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
 SELECT CASE
  WHEN p_type IN ('inquiry_received','message_received') THEN 'message'
  WHEN p_type IN ('rental_handover_agreement_pending','rental_handover_payment_pending',
       'rental_handover_evidence_required','rental_handover_acknowledgment_required',
       'rental_handover_review_pending') THEN 'rental_handover'
  ELSE p_type END || ':' || p_source_key
$$;

-- Same recipient/key constraint and writer apply to event-driven and scheduled notifications.
CREATE FUNCTION erental_events.emit(
 p_recipient uuid, p_role text, p_type text, p_entity uuid, p_source_key text, p_created_at timestamptz
) RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
 INSERT INTO public.notifications(recipient_id, recipient_role, event_type, entity_id, event_key, created_at)
 VALUES (p_recipient, p_role, p_type, p_entity,
  erental_events.notification_delivery_key(p_type, p_source_key), p_created_at)
 ON CONFLICT DO NOTHING;
 RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION erental_events.emit(recipient uuid, recipient_role text, event_type text, entity uuid, source_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
 IF NOT erental_events.emit(recipient, recipient_role, event_type, entity, source_id::text, now())
    AND event_type = 'inquiry_received' THEN
  -- An additional confirmed conversation message still merits delivery.
  PERFORM erental_events.emit(recipient, recipient_role, 'message_received', entity, source_id::text, now());
 END IF;
END;
$$;

-- Keep the existing booking trigger and emit exactly one authoritative decision per transition.
CREATE OR REPLACE FUNCTION erental_events.booking_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
 actor uuid := auth.uid();
 kind text;
BEGIN
 IF actor IS NULL OR NEW.owner_id IS NULL OR NEW.renter_id IS NULL
    OR NEW.owner_id = NEW.renter_id OR actor NOT IN (NEW.owner_id, NEW.renter_id)
    OR NOT EXISTS (SELECT FROM public.listings WHERE id = NEW.listing_id AND owner_id = NEW.owner_id) THEN
  RETURN NEW;
 END IF;
 IF TG_OP = 'INSERT' THEN
  IF actor = NEW.renter_id AND NEW.status = 'pending' THEN
   kind := CASE WHEN NEW.renewal_of IS NULL THEN 'booking_requested' ELSE 'lease_renewal_requested' END;
  END IF;
 ELSIF OLD.owner_id = NEW.owner_id AND OLD.renter_id = NEW.renter_id AND OLD.listing_id = NEW.listing_id THEN
  IF OLD.status = 'pending' AND NEW.status = 'accepted' AND actor = NEW.owner_id THEN
   kind := CASE WHEN NEW.renewal_of IS NULL THEN 'booking_accepted' ELSE 'lease_renewal_accepted' END;
  ELSIF OLD.status = 'pending' AND NEW.status = 'rejected' AND actor = NEW.owner_id THEN
   kind := CASE WHEN NEW.renewal_of IS NULL THEN 'booking_rejected' ELSE 'lease_renewal_declined' END;
  ELSIF NEW.status = 'cancelled' AND (OLD.status = 'accepted' OR (OLD.status = 'pending' AND actor = NEW.renter_id)) THEN
   kind := 'booking_cancelled';
  ELSIF OLD.status = 'accepted' AND NEW.status = 'completed' AND actor = NEW.owner_id THEN
   kind := 'rental_completed';
  END IF;
 END IF;
 IF kind IS NOT NULL THEN
  IF actor = NEW.renter_id THEN
   PERFORM erental_events.emit(NEW.owner_id, 'owner', kind, NEW.id, NEW.id);
  ELSE
   PERFORM erental_events.emit(NEW.renter_id, 'renter', kind, NEW.id, NEW.id);
  END IF;
 END IF;
 RETURN NEW;
END;
$$;

CREATE FUNCTION erental_events.rental_available_for_reminder(p_booking public.bookings)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
 SELECT p_booking.status = 'accepted'
  AND NOT EXISTS (SELECT FROM public.secure_release_holds h WHERE h.booking_id = p_booking.id)
  AND NOT EXISTS (SELECT FROM public.secure_cancellation_requests c WHERE c.booking_id = p_booking.id)
  AND NOT EXISTS (SELECT FROM public.secure_dispute_cases c WHERE c.booking_id = p_booking.id AND c.status <> 'resolved')
  AND NOT EXISTS (SELECT FROM public.secure_transaction_settlements s WHERE s.booking_id = p_booking.id)
$$;

CREATE FUNCTION erental_events.rental_payment_reminder_plan(p_obligation uuid, p_day date)
RETURNS TABLE(recipient_id uuid, recipient_role text, event_type text, source_key text, send_now boolean)
LANGUAGE sql STABLE SET search_path = '' AS $$
 WITH eligible AS (
  SELECT o.id, o.due_date, b.renter_id, b.owner_id,
   (due_soon_notice.created_at AT TIME ZONE 'Asia/Manila')::date AS due_soon_day,
   (first_notice.created_at AT TIME ZONE 'Asia/Manila')::date AS first_day,
   (latest_followup.created_at AT TIME ZONE 'Asia/Manila')::date AS latest_followup_day
  FROM public.secure_payment_obligations o
  JOIN public.bookings b ON b.id = o.booking_id
  JOIN public.rental_agreements a ON a.id = o.agreement_id AND a.booking_id = b.id
  LEFT JOIN public.notifications due_soon_notice ON due_soon_notice.recipient_id = b.renter_id
   AND due_soon_notice.event_key = 'secure_payment_due_soon:' || o.id::text
  LEFT JOIN public.notifications first_notice ON first_notice.recipient_id = b.renter_id
   AND first_notice.event_key = 'secure_payment_overdue:' || o.id::text
  LEFT JOIN LATERAL (
   SELECT n.created_at FROM public.notifications n
   WHERE n.recipient_id = b.renter_id AND n.event_type = 'secure_payment_overdue_followup'
    AND split_part(n.event_key, ':', 2) = o.id::text
   ORDER BY n.created_at DESC LIMIT 1
  ) latest_followup ON true
  WHERE o.id = p_obligation AND o.due_date <= p_day + 3
   AND b.secure_payment_required AND erental_events.rental_available_for_reminder(b)
   AND a.secure_contract IS NOT NULL AND a.owner_accepted_at IS NOT NULL AND a.renter_accepted_at IS NOT NULL
   AND NOT EXISTS (SELECT FROM public.secure_funding_events f WHERE f.obligation_id = o.id)
   AND NOT EXISTS (SELECT FROM public.secure_checkout_attempts t WHERE t.obligation_id = o.id AND t.status = 'pending')
 )
 SELECT e.renter_id, 'renter',
  CASE WHEN e.due_date < p_day THEN 'secure_payment_overdue'
       WHEN e.due_date = p_day THEN 'secure_payment_due_today'
       ELSE 'secure_payment_due_soon' END, e.id::text,
  CASE WHEN e.due_date < p_day THEN e.first_day IS NULL
       WHEN e.due_date = p_day THEN e.due_soon_day IS DISTINCT FROM p_day
       ELSE true END
 FROM eligible e
 UNION ALL
 SELECT e.owner_id, 'owner', 'secure_payment_overdue', e.id::text, true
 FROM eligible e WHERE e.due_date < p_day
 UNION ALL
 SELECT e.renter_id, 'renter', 'secure_payment_overdue_followup',
  e.id::text || ':' || ((p_day - e.first_day) / 7)::text,
  coalesce(e.latest_followup_day, e.first_day) <= p_day - 7
 FROM eligible e WHERE e.due_date < p_day AND e.first_day <= p_day - 7
$$;

CREATE FUNCTION erental_events.rental_viewing_reminder_plan(p_viewing uuid, p_now timestamptz)
RETURNS TABLE(recipient_id uuid, recipient_role text, event_type text, source_key text)
LANGUAGE sql STABLE SET search_path = '' AS $$
 SELECT party.id, party.role, 'viewing_reminder',
  a.id::text || ':' || coalesce(schedule.revision::text, extract(epoch FROM a.confirmed_start_at)::text)
 FROM public.viewing_appointments a
 LEFT JOIN LATERAL (
  SELECT v.revision FROM public.viewing_appointment_events v
  WHERE v.appointment_id = a.id AND v.event_type IN ('viewing_confirmed','viewing_reschedule_accepted')
   AND v.scheduled_at = a.confirmed_start_at
  ORDER BY v.revision DESC LIMIT 1
 ) schedule ON true
 CROSS JOIN LATERAL (VALUES (a.owner_id,'owner'),(a.renter_id,'renter')) party(id,role)
 WHERE a.id = p_viewing AND a.status = 'confirmed'
  AND a.confirmed_start_at > p_now AND a.confirmed_start_at <= p_now + interval '24 hours'
$$;

CREATE FUNCTION erental_events.rental_booking_reminder_plan(p_booking uuid, p_now timestamptz)
RETURNS TABLE(recipient_id uuid, recipient_role text, event_type text, source_key text)
LANGUAGE sql STABLE SET search_path = '' AS $$
 WITH active AS (
  SELECT b.*, (p_now AT TIME ZONE 'Asia/Manila')::date AS today
  FROM public.bookings b WHERE b.id = p_booking AND erental_events.rental_available_for_reminder(b)
 ), state AS (
  SELECT b.*, a.id AS agreement_id, a.created_at AS published_at, a.secure_contract,
   a.owner_accepted_at, a.renter_accepted_at, h.id AS handover_id, h.renter_ack_at, h.owner_confirmed_at, h.review_status,
   r.id AS return_id, r.renter_response,
   EXISTS (SELECT FROM public.rental_handovers h WHERE h.booking_id = b.id AND h.stage = 'check_in') AS legacy_checked_in,
   EXISTS (SELECT FROM public.rental_handovers h WHERE h.booking_id = b.id AND h.stage = 'check_out') AS legacy_checked_out
  FROM active b
  LEFT JOIN LATERAL (
   SELECT a.* FROM public.rental_agreements a WHERE a.booking_id = b.id ORDER BY a.version DESC LIMIT 1
  ) a ON true
  LEFT JOIN public.secure_handover_evidence h ON h.booking_id = b.id AND h.agreement_id = a.id AND h.review_status <> 'rejected'
  LEFT JOIN public.secure_returns r ON r.booking_id = b.id
 ), parties AS (
  SELECT s.*, p.id AS recipient, p.role, p.accepted_at,
   s.agreement_id::text || CASE WHEN s.published_at <= p_now - interval '168 hours' THEN ':7d' ELSE ':24h' END AS agreement_phase
  FROM state s CROSS JOIN LATERAL (VALUES
   (s.owner_id,'owner',s.owner_accepted_at),(s.renter_id,'renter',s.renter_accepted_at)
  ) p(id,role,accepted_at)
 ), handovers AS (
  SELECT p.*,
   CASE
    WHEN p.agreement_id IS NULL AND p.role = 'owner' AND p.secure_payment_required
      THEN 'rental_handover_agreement_pending'
    WHEN p.agreement_id IS NOT NULL AND p.accepted_at IS NULL
      -- The agreement notice covers the same action if it will be delivered today.
      AND (p.published_at > p_now - interval '24 hours' OR EXISTS (
       SELECT FROM public.notifications n WHERE n.recipient_id = p.recipient
        AND n.event_key = erental_events.notification_delivery_key('rental_agreement_reminder', p.agreement_phase)
        AND (n.created_at AT TIME ZONE 'Asia/Manila')::date < p.today
      )) THEN 'rental_handover_agreement_pending'
    WHEN p.owner_accepted_at IS NULL OR p.renter_accepted_at IS NULL THEN NULL
    WHEN NOT p.secure_payment_required AND p.role = 'owner' THEN 'rental_handover_evidence_required'
    WHEN p.handover_id IS NULL AND p.role = 'owner' AND erental_events.secure_handover_funded(p.id)
      AND erental_events.secure_recovery_balanced(p.id)
      THEN 'rental_handover_evidence_required'
    WHEN p.handover_id IS NULL AND p.role = 'renter'
      AND erental_events.secure_recovery_balanced(p.id)
      AND (SELECT count(*) FROM public.profiles actor
        WHERE actor.id IN (p.owner_id, p.renter_id) AND actor.verified_at IS NOT NULL AND actor.verified_kind IS NOT NULL) = 2
      AND EXISTS (
       SELECT FROM public.secure_payment_obligations o
       WHERE o.booking_id = p.id AND o.agreement_id = p.agreement_id
        AND (o.kind = 'deposit' OR o.installment_no <=
          coalesce((p.secure_contract->'lease_billing'->>'advance_months')::integer, 1))
        AND NOT EXISTS (SELECT FROM public.secure_funding_events f WHERE f.obligation_id = o.id)
        AND NOT EXISTS (SELECT FROM public.secure_checkout_attempts t WHERE t.obligation_id = o.id AND t.status = 'pending')
      ) THEN 'rental_handover_payment_pending'
    WHEN p.handover_id IS NOT NULL AND p.renter_ack_at IS NULL AND p.role = 'renter'
      THEN 'rental_handover_acknowledgment_required'
    WHEN p.renter_ack_at IS NOT NULL AND p.owner_confirmed_at IS NULL AND p.role = 'owner'
      THEN 'rental_handover_acknowledgment_required'
    WHEN p.owner_confirmed_at IS NOT NULL THEN 'rental_handover_review_pending'
   END AS kind
  FROM parties p
  WHERE p.start_date BETWEEN p.today AND p.today + 1 AND NOT p.legacy_checked_in
    AND p.review_status IS DISTINCT FROM 'approved'
 )
 SELECT p.recipient, p.role, 'rental_agreement_reminder', p.agreement_phase
 FROM parties p WHERE p.accepted_at IS NULL AND p.published_at <= p_now - interval '24 hours'
  AND NOT p.legacy_checked_in
 UNION ALL
 SELECT h.recipient, h.role, h.kind, h.id::text ||
  CASE WHEN h.today = h.start_date THEN ':today' ELSE ':tomorrow' END
 FROM handovers h WHERE h.kind IS NOT NULL
 UNION ALL
 SELECT p.recipient, p.role,
  CASE WHEN p.end_date < p.today THEN 'rental_return_overdue'
       WHEN p.end_date = p.today THEN 'rental_return_due_today' ELSE 'rental_return_upcoming' END,
  p.id::text
 FROM parties p WHERE p.end_date <= p.today + 1 AND (
  (p.secure_payment_required AND p.review_status = 'approved'
    AND (p.return_id IS NULL OR (p.renter_response IS NULL AND p.role = 'renter')))
  OR (NOT p.secure_payment_required AND p.legacy_checked_in AND NOT p.legacy_checked_out)
 )
 UNION ALL
 SELECT p.recipient, p.role,
  CASE WHEN p.end_date <= p.today + 1 THEN 'lease_expiration_1_day'
       WHEN p.end_date <= p.today + 7 THEN 'lease_expiration_7_days'
       ELSE 'lease_expiration_30_days' END,
  p.agreement_id::text
 FROM parties p
 WHERE p.lease_snapshot->>'pricing_version' = 'calendar_month_v1'
  AND p.secure_contract->>'pricing_version' = 'calendar_month_v1'
  AND p.owner_accepted_at IS NOT NULL AND p.renter_accepted_at IS NOT NULL
  AND p.start_date <= p.today AND p.end_date BETWEEN p.today AND p.today + 30 AND p.return_id IS NULL
$$;

-- Delivery can check the exact live source and phase before contacting its provider.
CREATE FUNCTION erental_events.rental_reminder_current(p_notification public.notifications, p_now timestamptz)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
 d date := (p_now AT TIME ZONE 'Asia/Manila')::date;
 obligation uuid;
BEGIN
 IF p_notification.event_type IN ('secure_payment_due_soon','secure_payment_due_today',
    'secure_payment_overdue','secure_payment_overdue_followup') THEN
  obligation := split_part(p_notification.event_key, ':', 2)::uuid;
  RETURN EXISTS (
   SELECT FROM public.secure_payment_obligations o
   CROSS JOIN LATERAL erental_events.rental_payment_reminder_plan(o.id, d) p
   WHERE o.id = obligation AND o.booking_id = p_notification.entity_id
    AND p.recipient_id = p_notification.recipient_id AND p.recipient_role = p_notification.recipient_role
    AND p.event_type = p_notification.event_type
    AND erental_events.notification_delivery_key(p.event_type, p.source_key) = p_notification.event_key
    AND erental_events.secure_recovery_balanced(o.booking_id)
  );
 ELSIF p_notification.event_type = 'viewing_reminder' THEN
  RETURN EXISTS (
   SELECT FROM erental_events.rental_viewing_reminder_plan(p_notification.entity_id, p_now) p
   WHERE p.recipient_id = p_notification.recipient_id AND p.recipient_role = p_notification.recipient_role
    AND erental_events.notification_delivery_key(p.event_type, p.source_key) = p_notification.event_key
  );
 ELSIF p_notification.event_type IN ('rental_agreement_reminder',
    'rental_handover_agreement_pending','rental_handover_payment_pending','rental_handover_evidence_required',
    'rental_handover_acknowledgment_required','rental_handover_review_pending',
    'rental_return_upcoming','rental_return_due_today','rental_return_overdue',
    'lease_expiration_30_days','lease_expiration_7_days','lease_expiration_1_day') THEN
  RETURN EXISTS (
   SELECT FROM erental_events.rental_booking_reminder_plan(p_notification.entity_id, p_now) p
   WHERE p.recipient_id = p_notification.recipient_id AND p.recipient_role = p_notification.recipient_role
    AND p.event_type = p_notification.event_type
    AND erental_events.notification_delivery_key(p.event_type, p.source_key) = p_notification.event_key
  );
 END IF;
 RETURN true;
END;
$$;

-- Trusted CLI fixture and clock-bound wrappers share this single evaluator. At most
-- 50 records of each source family are locked. Business workflows lock the booking
-- before changing agreements, checkouts, evidence, restrictions or settlements.
CREATE FUNCTION erental_events.run_rental_reminders(p_now timestamptz, p_payment_only boolean)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
 run erental_events.rental_reminder_runs;
 settings erental_events.rental_reminder_settings;
 local_now timestamp := p_now AT TIME ZONE 'Asia/Manila';
 d date := local_now::date;
 calendar_window boolean := local_now::time >= time '08:00';
 source record;
 notice record;
 payment_rows integer := 0;
 payment_count integer := 0;
 payment_generated boolean;
 integrity_ok boolean;
 last_payment_date date;
 last_payment_id uuid;
BEGIN
 IF p_now IS NULL OR NOT isfinite(p_now) OR p_payment_only IS NULL THEN
  RAISE EXCEPTION 'Invalid reminder evaluation.' USING ERRCODE = '22023';
 END IF;
 run.job_type := CASE WHEN p_payment_only THEN 'payment_reminders' ELSE 'rental_reminders' END;
 run.started_at := clock_timestamp();
 run.records_evaluated := 0;
 run.notifications_generated := 0;
 run.duplicates_skipped := 0;
 run.integrity_skipped := 0;
 run.retry_eligible := false;

 IF NOT pg_try_advisory_xact_lock(10172026,100) THEN
  run.outcome := 'busy';
  run.retry_eligible := true;
 ELSE
  SELECT * INTO STRICT settings FROM erental_events.rental_reminder_settings WHERE singleton FOR UPDATE;
  run.outcome := CASE WHEN settings.enabled THEN 'succeeded' ELSE 'disabled' END;
  IF settings.enabled THEN
   BEGIN
    IF calendar_window THEN
     -- The cursor bounds checks even if old leases remain unpaid or fail reconciliation.
     -- Rewinding after the final page revisits rows skipped for live workflow locks.
     FOR source IN
      SELECT o.id, o.booking_id, o.due_date
      FROM public.secure_payment_obligations o
      JOIN public.bookings b ON b.id = o.booking_id
      JOIN public.rental_agreements a ON a.id = o.agreement_id AND a.booking_id = b.id
      WHERE o.due_date <= d + 3 AND b.secure_payment_required AND erental_events.rental_available_for_reminder(b)
       AND a.secure_contract IS NOT NULL AND a.owner_accepted_at IS NOT NULL AND a.renter_accepted_at IS NOT NULL
       AND (settings.payment_cursor_id IS NULL OR
         (o.due_date, o.id) > (settings.payment_cursor_date, settings.payment_cursor_id))
       AND NOT EXISTS (SELECT FROM public.secure_funding_events f WHERE f.obligation_id = o.id)
       AND NOT EXISTS (SELECT FROM public.secure_checkout_attempts t WHERE t.obligation_id = o.id AND t.status = 'pending')
      ORDER BY o.due_date, o.id LIMIT 50 FOR UPDATE OF b SKIP LOCKED
     LOOP
      run.records_evaluated := run.records_evaluated + 1;
      payment_rows := payment_rows + 1;
      last_payment_date := source.due_date;
      last_payment_id := source.id;
      payment_generated := false;
      integrity_ok := NULL;
      -- This separate statement observes writes committed before the booking lock.
      FOR notice IN SELECT * FROM erental_events.rental_payment_reminder_plan(source.id, d)
      LOOP
       IF NOT notice.send_now OR EXISTS (
        SELECT FROM public.notifications n WHERE n.recipient_id = notice.recipient_id
         AND n.event_key = erental_events.notification_delivery_key(notice.event_type, notice.source_key)
       ) THEN
        run.duplicates_skipped := run.duplicates_skipped + (notice.event_type <> 'secure_payment_overdue_followup' OR notice.send_now)::integer;
        CONTINUE;
       END IF;
       IF integrity_ok IS NULL THEN
        integrity_ok := erental_events.secure_recovery_balanced(source.booking_id);
        IF NOT integrity_ok THEN run.integrity_skipped := run.integrity_skipped + 1; END IF;
       END IF;
       IF integrity_ok THEN
        IF erental_events.emit(notice.recipient_id, notice.recipient_role, notice.event_type,
            source.booking_id, notice.source_key, p_now) THEN
         run.notifications_generated := run.notifications_generated + 1;
         payment_generated := true;
        ELSE
         run.duplicates_skipped := run.duplicates_skipped + 1;
        END IF;
       END IF;
      END LOOP;
      payment_count := payment_count + payment_generated::integer;
     END LOOP;
     UPDATE erental_events.rental_reminder_settings
     SET payment_cursor_date = CASE WHEN payment_rows = 50 THEN last_payment_date END,
         payment_cursor_id = CASE WHEN payment_rows = 50 THEN last_payment_id END
     WHERE singleton;
    END IF;

    IF NOT p_payment_only THEN
     FOR source IN
      SELECT b.id FROM public.bookings b
      WHERE b.status = 'accepted'
       AND ((calendar_window AND (b.start_date BETWEEN d AND d + 1 OR b.end_date BETWEEN d AND d + 30
         OR (b.end_date < d AND (
          EXISTS (SELECT FROM public.secure_handover_evidence h WHERE h.booking_id = b.id AND h.review_status = 'approved')
          OR EXISTS (SELECT FROM public.rental_handovers h WHERE h.booking_id = b.id AND h.stage = 'check_in')
         ))))
        OR EXISTS (
         SELECT FROM public.rental_agreements a WHERE a.booking_id = b.id
          AND a.created_at <= p_now - interval '24 hours'
          AND (a.owner_accepted_at IS NULL OR a.renter_accepted_at IS NULL)
        ))
       AND EXISTS (
        SELECT FROM erental_events.rental_booking_reminder_plan(b.id, p_now) p
        WHERE (calendar_window OR p.event_type = 'rental_agreement_reminder')
         AND NOT EXISTS (
          SELECT FROM public.notifications n WHERE n.recipient_id = p.recipient_id
           AND n.event_key = erental_events.notification_delivery_key(p.event_type, p.source_key)
         )
       )
      ORDER BY b.end_date, b.id LIMIT 50 FOR UPDATE OF b SKIP LOCKED
     LOOP
      run.records_evaluated := run.records_evaluated + 1;
      FOR notice IN
       SELECT * FROM erental_events.rental_booking_reminder_plan(source.id, p_now)
       WHERE calendar_window OR event_type = 'rental_agreement_reminder'
      LOOP
       IF erental_events.emit(notice.recipient_id, notice.recipient_role, notice.event_type,
           source.id, notice.source_key, p_now) THEN
        run.notifications_generated := run.notifications_generated + 1;
       ELSE
        run.duplicates_skipped := run.duplicates_skipped + 1;
       END IF;
      END LOOP;
     END LOOP;

     FOR source IN
      SELECT a.id FROM public.viewing_appointments a
      WHERE a.status = 'confirmed' AND a.confirmed_start_at > p_now
       AND a.confirmed_start_at <= p_now + interval '24 hours'
       AND EXISTS (
        SELECT FROM erental_events.rental_viewing_reminder_plan(a.id, p_now) p
        WHERE NOT EXISTS (
         SELECT FROM public.notifications n WHERE n.recipient_id = p.recipient_id
          AND n.event_key = erental_events.notification_delivery_key(p.event_type, p.source_key)
        )
       )
      ORDER BY a.confirmed_start_at, a.id LIMIT 50 FOR UPDATE OF a SKIP LOCKED
     LOOP
      run.records_evaluated := run.records_evaluated + 1;
      FOR notice IN SELECT * FROM erental_events.rental_viewing_reminder_plan(source.id, p_now)
      LOOP
       IF erental_events.emit(notice.recipient_id, notice.recipient_role, notice.event_type,
           source.id, notice.source_key, p_now) THEN
        run.notifications_generated := run.notifications_generated + 1;
       ELSE
        run.duplicates_skipped := run.duplicates_skipped + 1;
       END IF;
      END LOOP;
     END LOOP;
    END IF;
   EXCEPTION WHEN OTHERS THEN
    -- Notification writes and the cursor rolled back. Keep the SQLSTATE only.
    run.outcome := 'failed';
    run.error_code := SQLSTATE;
    run.retry_eligible := SQLSTATE IN ('40001','40P01','55P03');
    run.notifications_generated := 0;
    payment_count := 0;
   END;
  END IF;
 END IF;

 run.completed_at := greatest(clock_timestamp(), run.started_at);
 INSERT INTO erental_events.rental_reminder_runs(
  job_type, started_at, completed_at, outcome, records_evaluated, notifications_generated,
  duplicates_skipped, integrity_skipped, error_code, retry_eligible
 ) VALUES (
  run.job_type, run.started_at, run.completed_at, run.outcome, run.records_evaluated, run.notifications_generated,
  run.duplicates_skipped, run.integrity_skipped, run.error_code, run.retry_eligible
 ) RETURNING id INTO run.id;
 RETURN to_jsonb(run) || jsonb_build_object('payment_obligations_reminded', payment_count);
END;
$$;

CREATE FUNCTION public.set_rental_reminders_enabled(p_enabled boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF p_enabled IS NULL THEN
  RAISE EXCEPTION 'Specify the reminder setting.' USING ERRCODE = '22023';
 END IF;
 UPDATE erental_events.rental_reminder_settings
 SET enabled = p_enabled, updated_at = clock_timestamp(),
  payment_cursor_date = NULL, payment_cursor_id = NULL
 WHERE singleton AND enabled IS DISTINCT FROM p_enabled;
 RETURN p_enabled;
END;
$$;

CREATE FUNCTION public.run_rental_reminders() RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
 SELECT erental_events.run_rental_reminders(clock_timestamp(), false)
$$;

-- Existing service clients keep their payment-only entry point and integer result.
CREATE OR REPLACE FUNCTION public.enqueue_secure_payment_reminders() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
 result := erental_events.run_rental_reminders(clock_timestamp(), true);
 RETURN (result->>'payment_obligations_reminded')::integer;
END;
$$;

REVOKE ALL ON FUNCTION
 erental_events.notification_delivery_key(text,text),
 erental_events.emit(uuid,text,text,uuid,text,timestamptz),
 erental_events.rental_available_for_reminder(public.bookings),
 erental_events.rental_payment_reminder_plan(uuid,date),
 erental_events.rental_viewing_reminder_plan(uuid,timestamptz),
 erental_events.rental_booking_reminder_plan(uuid,timestamptz),
 erental_events.rental_reminder_current(public.notifications,timestamptz),
 erental_events.run_rental_reminders(timestamptz,boolean),
 public.set_rental_reminders_enabled(boolean), public.run_rental_reminders(),
 public.enqueue_secure_payment_reminders()
 FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.set_rental_reminders_enabled(boolean), public.run_rental_reminders(),
 public.enqueue_secure_payment_reminders() TO service_role;

COMMIT;
