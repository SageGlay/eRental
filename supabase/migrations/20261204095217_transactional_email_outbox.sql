BEGIN;

ALTER TABLE public.notification_preferences
 ADD COLUMN email_delivery_enabled boolean NOT NULL DEFAULT false,
 ADD COLUMN email_locale text NOT NULL DEFAULT 'en' CHECK (email_locale IN ('en','fil'));

-- Preserve legacy preview edits while delivery is off. Opted-in accounts must
-- use the delivery-aware RPC for category changes.
CREATE OR REPLACE FUNCTION public.save_notification_preferences(p_email integer,p_revision integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); current_pref public.notification_preferences;
BEGIN
 IF actor IS NULL OR NOT EXISTS(SELECT FROM public.profiles WHERE id=actor)
 THEN RAISE EXCEPTION 'Sign in to save preferences.' USING ERRCODE='42501'; END IF;
 IF p_email IS NULL OR p_email NOT BETWEEN 0 AND 63
 OR p_revision IS NULL OR p_revision<0 THEN RAISE EXCEPTION 'Invalid notification preferences.' USING ERRCODE='22023'; END IF;
 INSERT INTO public.notification_preferences(user_id) VALUES(actor) ON CONFLICT(user_id) DO NOTHING;
 SELECT * INTO current_pref FROM public.notification_preferences WHERE user_id=actor FOR UPDATE;
 IF current_pref.email_mask=p_email THEN
  RETURN jsonb_build_object('email_mask',current_pref.email_mask,'revision',current_pref.revision);
 END IF;
 IF current_pref.email_delivery_enabled THEN
  RAISE EXCEPTION 'Use the current notification preferences to change delivery categories.' USING ERRCODE='40001';
 END IF;
 IF current_pref.revision<>p_revision THEN RAISE EXCEPTION 'Preferences changed; reload before saving.' USING ERRCODE='40001'; END IF;
 UPDATE public.notification_preferences SET email_mask=p_email,revision=revision+1,updated_at=clock_timestamp()
 WHERE user_id=actor RETURNING * INTO current_pref;
 DELETE FROM erental_events.notification_delivery_previews p USING public.notifications n
 WHERE p.notification_id=n.id AND n.recipient_id=actor;
 RETURN jsonb_build_object('email_mask',current_pref.email_mask,'revision',current_pref.revision);
END $$;

-- An existing preview mask never confers delivery consent.
CREATE FUNCTION public.save_notification_delivery_preferences(
 p_email integer, p_revision integer, p_email_delivery_enabled boolean, p_email_locale text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 actor uuid := auth.uid();
 pref public.notification_preferences;
BEGIN
 IF actor IS NULL OR NOT EXISTS (SELECT FROM public.profiles WHERE id=actor) THEN
  RAISE EXCEPTION 'Sign in to save preferences.' USING ERRCODE='42501';
 END IF;
 IF p_email IS NULL OR p_email NOT BETWEEN 0 AND 63 OR p_revision IS NULL OR p_revision < 0
    OR p_email_delivery_enabled IS NULL OR p_email_locale IS NULL OR p_email_locale NOT IN ('en','fil') THEN
  RAISE EXCEPTION 'Invalid notification preferences.' USING ERRCODE='22023';
 END IF;
 INSERT INTO public.notification_preferences(user_id) VALUES (actor) ON CONFLICT DO NOTHING;
 SELECT * INTO pref FROM public.notification_preferences WHERE user_id=actor FOR UPDATE;
 IF (pref.email_mask,pref.email_delivery_enabled,pref.email_locale) IS DISTINCT FROM
    (p_email,p_email_delivery_enabled,p_email_locale) THEN
  IF pref.revision <> p_revision THEN
   RAISE EXCEPTION 'Preferences changed; reload before saving.' USING ERRCODE='40001';
  END IF;
  UPDATE public.notification_preferences
  SET email_mask=p_email, email_delivery_enabled=p_email_delivery_enabled, email_locale=p_email_locale,
      revision=revision+1, updated_at=clock_timestamp()
  WHERE user_id=actor RETURNING * INTO pref;
  DELETE FROM erental_events.notification_delivery_previews p USING public.notifications n
  WHERE p.notification_id=n.id AND n.recipient_id=actor;
 END IF;
 RETURN jsonb_build_object('email_mask',pref.email_mask,'revision',pref.revision,
   'email_delivery_enabled',pref.email_delivery_enabled,'email_locale',pref.email_locale);
END $$;
REVOKE ALL ON FUNCTION public.save_notification_delivery_preferences(integer,integer,boolean,text)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.save_notification_delivery_preferences(integer,integer,boolean,text) TO authenticated;

CREATE TABLE erental_events.transactional_email_settings (
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 mode text NOT NULL DEFAULT 'disabled' CHECK (mode IN ('disabled','mock','provider_test','real')),
 generation uuid NOT NULL DEFAULT gen_random_uuid(),
 changed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO erental_events.transactional_email_settings DEFAULT VALUES;
CREATE FUNCTION erental_events.advance_email_generation() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NEW.mode IS DISTINCT FROM OLD.mode THEN
  NEW.generation := gen_random_uuid();
  NEW.changed_at := clock_timestamp();
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER email_mode_changed BEFORE UPDATE OF mode ON erental_events.transactional_email_settings
 FOR EACH ROW EXECUTE FUNCTION erental_events.advance_email_generation();

CREATE TABLE erental_events.transactional_email_outbox (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 notification_id uuid NOT NULL REFERENCES public.notifications(id) ON DELETE CASCADE,
 channel text NOT NULL DEFAULT 'email' CHECK (channel='email'),
 template text NOT NULL,
 preference_revision integer NOT NULL CHECK (preference_revision>=0),
 recipient_fingerprint bytea NOT NULL,
 delivery_mode text NOT NULL CHECK (delivery_mode IN ('mock','provider_test','real')),
 generation uuid NOT NULL,
 state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','processing','accepted','retry_scheduled','failed','suppressed','unknown')),
 attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count BETWEEN 0 AND 3),
 next_attempt_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL,
 claim_token uuid,
 lease_expires_at timestamptz,
 request_started_at timestamptz,
 provider_message_id uuid,
 error_code text CHECK (error_code IN ('delivery_disabled','lease_expired','preference_changed','recipient_unavailable',
   'event_obsolete','queue_expired','invalid_template','request_unknown','idempotency_conflict','rate_limited',
   'provider_temporary','invalid_configuration','provider_rejected','retry_exhausted')),
 created_at timestamptz NOT NULL,
 updated_at timestamptz NOT NULL,
 UNIQUE (notification_id,channel),
 CHECK ((state='processing') = (claim_token IS NOT NULL AND lease_expires_at IS NOT NULL)),
 CHECK (request_started_at IS NULL OR state='processing'),
 CHECK ((state='accepted') = (provider_message_id IS NOT NULL))
);
CREATE INDEX transactional_email_due_idx ON erental_events.transactional_email_outbox (next_attempt_at,id)
 WHERE state IN ('queued','retry_scheduled');
CREATE INDEX transactional_email_expired_claim_idx ON erental_events.transactional_email_outbox (lease_expires_at,id)
 WHERE state='processing';
CREATE INDEX transactional_email_expiry_idx ON erental_events.transactional_email_outbox (expires_at,id)
 WHERE state IN ('queued','retry_scheduled');
ALTER TABLE erental_events.transactional_email_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE erental_events.transactional_email_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON erental_events.transactional_email_settings,erental_events.transactional_email_outbox
 FROM PUBLIC,anon,authenticated,service_role;

-- Email support is an explicit allowlist. The historical preview registry is independent.
CREATE FUNCTION erental_events.transactional_email_bit(p_type text, p_role text) RETURNS integer
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT CASE
  WHEN p_role NOT IN ('owner','renter') THEN 0
  WHEN p_type='inquiry_received' AND p_role='owner' THEN 1
  WHEN p_type='message_received' AND p_role='renter' THEN 4
  WHEN p_type IN ('booking_requested','lease_renewal_requested') AND p_role='owner' THEN 2
  WHEN p_type IN ('booking_accepted','booking_rejected','rental_completed','lease_renewal_accepted','lease_renewal_declined') AND p_role='renter' THEN 2
  WHEN p_type='booking_cancelled' THEN 2
  WHEN p_type='secure_payment_overdue' OR (p_role='renter' AND p_type IN
   ('secure_payment_due_soon','secure_payment_due_today','secure_payment_overdue_followup','secure_checkout_failed')) THEN 8
  WHEN p_type IN ('rental_agreement_published','rental_agreement_reminder','viewing_reminder','viewing_reschedule_accepted',
   'rental_handover_agreement_pending','rental_handover_payment_pending','rental_handover_evidence_required',
   'rental_handover_acknowledgment_required','rental_handover_review_pending',
   'rental_return_upcoming','rental_return_due_today','rental_return_overdue',
   'lease_expiration_30_days','lease_expiration_7_days','lease_expiration_1_day') THEN 16
  WHEN p_type IN ('secure_funding_confirmed','simulated_payment_recorded') THEN 32
  ELSE 0 END
$$;

CREATE FUNCTION erental_events.transactional_email_current(n public.notifications, p_now timestamptz)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE
 b public.bookings;
 source text := split_part(n.event_key,':',2);
BEGIN
 IF n.event_type IN ('inquiry_received','message_received') THEN
  RETURN EXISTS (SELECT FROM public.conversations c JOIN public.messages m ON m.conversation_id=c.id
    WHERE c.id=n.entity_id AND 'message:'||m.id::text=n.event_key AND m.read_at IS NULL
      AND CASE n.recipient_role WHEN 'owner' THEN c.owner_id=n.recipient_id AND c.renter_id=m.sender_id
       WHEN 'renter' THEN c.renter_id=n.recipient_id AND c.owner_id=m.sender_id ELSE false END
      AND NOT erental_events.contact_is_blocked(c.owner_id,c.renter_id));
 END IF;
 IF n.event_type IN ('viewing_reminder','viewing_reschedule_accepted') THEN
  IF n.event_type='viewing_reminder' THEN RETURN erental_events.rental_reminder_current(n,p_now); END IF;
  RETURN EXISTS (SELECT FROM public.viewing_appointments a
    JOIN public.viewing_appointment_events v ON v.appointment_id=a.id AND v.revision=a.revision
    WHERE a.id=n.entity_id AND a.status='confirmed' AND a.confirmed_start_at>p_now
      AND v.id::text=source AND v.event_type=n.event_type
      AND n.recipient_id=CASE n.recipient_role WHEN 'owner' THEN a.owner_id WHEN 'renter' THEN a.renter_id END);
 END IF;
 SELECT * INTO b FROM public.bookings WHERE id=n.entity_id;
 IF NOT FOUND OR n.recipient_id IS DISTINCT FROM (CASE n.recipient_role WHEN 'owner' THEN b.owner_id WHEN 'renter' THEN b.renter_id END) THEN
  RETURN false;
 END IF;
 CASE n.event_type
  WHEN 'booking_requested' THEN RETURN b.status='pending' AND b.renewal_of IS NULL;
  WHEN 'booking_accepted' THEN RETURN b.status='accepted' AND b.renewal_of IS NULL;
  WHEN 'booking_rejected' THEN RETURN b.status='rejected' AND b.renewal_of IS NULL;
  WHEN 'booking_cancelled' THEN RETURN b.status='cancelled';
  WHEN 'rental_completed' THEN RETURN b.status='completed';
  WHEN 'lease_renewal_requested' THEN RETURN b.status='pending' AND b.renewal_of IS NOT NULL;
  WHEN 'lease_renewal_accepted' THEN RETURN b.status='accepted' AND b.renewal_of IS NOT NULL;
  WHEN 'lease_renewal_declined' THEN RETURN b.status='rejected' AND b.renewal_of IS NOT NULL;
  WHEN 'rental_agreement_published' THEN
   RETURN b.status='accepted' AND n.recipient_role='renter' AND EXISTS (
    SELECT FROM public.rental_agreements a WHERE a.booking_id=b.id AND a.id::text=source
      AND a.renter_accepted_at IS NULL AND NOT EXISTS (
       SELECT FROM public.rental_agreements newer WHERE newer.booking_id=b.id AND newer.version>a.version));
  WHEN 'secure_funding_confirmed' THEN
   RETURN b.status IN ('accepted','completed') AND EXISTS (
    SELECT FROM public.secure_payment_obligations o JOIN public.secure_funding_events f ON f.obligation_id=o.id
     WHERE o.booking_id=b.id AND o.id::text=source);
  WHEN 'simulated_payment_recorded' THEN
   RETURN b.status IN ('accepted','completed') AND source=b.id::text AND EXISTS (
    SELECT FROM public.simulated_payments p
    WHERE p.booking_id=b.id AND p.kind='rental' AND p.status='simulated_paid');
  WHEN 'secure_checkout_failed' THEN
   RETURN b.status='accepted' AND erental_events.secure_recovery_balanced(b.id) AND EXISTS (
    SELECT FROM public.secure_checkout_attempts a JOIN public.secure_payment_obligations o ON o.id=a.obligation_id
     WHERE o.booking_id=b.id AND a.id::text=source AND a.status='failed'
       AND NOT EXISTS (SELECT FROM public.secure_funding_events f WHERE f.obligation_id=o.id)
       AND NOT EXISTS (SELECT FROM public.secure_checkout_attempts p WHERE p.obligation_id=o.id AND p.status='pending'));
  ELSE RETURN erental_events.rental_reminder_current(n,p_now);
 END CASE;
END $$;

-- Current Auth record only. The queue contains a generation-scoped address fingerprint,
-- never the address itself. Reconfirmation or an address change cannot retarget an old job.
CREATE FUNCTION erental_events.transactional_email_recipient(
 p_user uuid, p_mode text, p_generation uuid, p_now timestamptz
) RETURNS TABLE(address text, fingerprint bytea) LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT u.email, sha256(convert_to(p_generation::text||':'||extract(epoch from u.email_confirmed_at)||':'||u.email,'UTF8'))
 FROM auth.users u JOIN public.profiles p ON p.id=u.id
 WHERE u.id=p_user AND u.email_confirmed_at IS NOT NULL
   AND char_length(u.email) BETWEEN 5 AND 254 AND btrim(u.email)=u.email
   AND u.email ~ '^[^[:space:]<>@,;]+@[^[:space:]<>@,;]+\.[^[:space:]<>@,;]+$'
   AND NOT coalesce((to_jsonb(u)->>'is_anonymous')::boolean,false)
   AND to_jsonb(u)->>'deleted_at' IS NULL
   AND coalesce((to_jsonb(u)->>'banned_until')::timestamptz,'-infinity'::timestamptz)<=p_now
   AND nullif(to_jsonb(u)->>'email_change','') IS NULL
   AND NOT erental_events.marketplace_suspended(u.id)
   AND (p_mode='real' OR (p_mode IN ('mock','provider_test') AND lower(u.email) LIKE '%@example.test'))
$$;

CREATE FUNCTION erental_events.queue_transactional_email() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 bit integer := erental_events.transactional_email_bit(NEW.event_type,NEW.recipient_role);
 cfg erental_events.transactional_email_settings;
 pref public.notification_preferences;
 fingerprint bytea;
 checked_at timestamptz;
BEGIN
 IF bit=0 THEN RETURN NEW; END IF;
 SELECT * INTO cfg FROM erental_events.transactional_email_settings WHERE singleton AND mode<>'disabled' FOR SHARE;
 IF NOT FOUND OR NEW.created_at<cfg.changed_at THEN RETURN NEW; END IF;
 SELECT * INTO pref FROM public.notification_preferences WHERE user_id=NEW.recipient_id FOR SHARE;
 IF NOT FOUND OR NOT pref.email_delivery_enabled OR (pref.email_mask & bit)=0 THEN RETURN NEW; END IF;
 checked_at := clock_timestamp();
 SELECT r.fingerprint INTO fingerprint
 FROM erental_events.transactional_email_recipient(NEW.recipient_id,cfg.mode,cfg.generation,checked_at) r;
 IF fingerprint IS NULL OR NOT coalesce(erental_events.transactional_email_current(NEW,checked_at),false) THEN RETURN NEW; END IF;
 INSERT INTO erental_events.transactional_email_outbox(notification_id,template,preference_revision,recipient_fingerprint,
  delivery_mode,generation,next_attempt_at,expires_at,created_at,updated_at)
 VALUES (NEW.id,NEW.event_type,pref.revision,fingerprint,
  cfg.mode,cfg.generation,checked_at,checked_at+interval '12 hours',checked_at,checked_at)
 ON CONFLICT (notification_id,channel) DO NOTHING;
 RETURN NEW;
END $$;
CREATE TRIGGER notification_email_outbox AFTER INSERT ON public.notifications
 FOR EACH ROW EXECUTE FUNCTION erental_events.queue_transactional_email();
REVOKE ALL ON FUNCTION erental_events.advance_email_generation(),erental_events.transactional_email_bit(text,text),
 erental_events.transactional_email_current(public.notifications,timestamptz),
 erental_events.transactional_email_recipient(uuid,text,uuid,timestamptz),erental_events.queue_transactional_email()
 FROM PUBLIC,anon,authenticated,service_role;

-- Only the worker service role may lease jobs. The claim response carries no address or rental data.
CREATE FUNCTION public.claim_transactional_email_batch(p_mode text,p_limit integer DEFAULT 5)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 cfg erental_events.transactional_email_settings;
 checked_at timestamptz;
 jobs jsonb;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' THEN
  RAISE EXCEPTION 'Email worker access required.' USING ERRCODE='42501';
 END IF;
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 10 THEN
  RAISE EXCEPTION 'Invalid email batch size.' USING ERRCODE='22023';
 END IF;
 SELECT * INTO cfg FROM erental_events.transactional_email_settings WHERE singleton AND mode=p_mode AND mode<>'disabled' FOR SHARE;
 IF NOT FOUND THEN RETURN '[]'::jsonb; END IF;
 checked_at := clock_timestamp();

 -- A lost lease after dispatch may have reached the provider. Unstarted claims are safe to reclaim.
 WITH expired AS (
  SELECT e.id FROM erental_events.transactional_email_outbox e
  WHERE e.state='processing' AND e.lease_expires_at<=checked_at
  ORDER BY e.lease_expires_at,e.id LIMIT 30 FOR UPDATE SKIP LOCKED
 )
 UPDATE erental_events.transactional_email_outbox e SET
  state=CASE WHEN e.request_started_at IS NULL THEN 'queued' ELSE 'unknown' END,
  error_code=CASE WHEN e.request_started_at IS NULL THEN NULL ELSE 'lease_expired' END,
  claim_token=NULL,lease_expires_at=NULL,request_started_at=NULL,updated_at=checked_at
 FROM expired WHERE e.id=expired.id;

 WITH obsolete AS (
  SELECT e.id FROM erental_events.transactional_email_outbox e
  WHERE e.state IN ('queued','retry_scheduled') AND (e.expires_at<=checked_at OR e.generation<>cfg.generation)
  ORDER BY e.expires_at,e.id LIMIT 30 FOR UPDATE SKIP LOCKED
 )
 UPDATE erental_events.transactional_email_outbox e SET state='suppressed',
  error_code=CASE WHEN e.generation<>cfg.generation THEN 'delivery_disabled' ELSE 'queue_expired' END,updated_at=checked_at
 FROM obsolete WHERE e.id=obsolete.id;

 WITH due AS (
  SELECT e.id FROM erental_events.transactional_email_outbox e
  WHERE e.state IN ('queued','retry_scheduled') AND e.generation=cfg.generation
    AND e.next_attempt_at<=checked_at AND e.expires_at>checked_at
  ORDER BY e.next_attempt_at,e.id LIMIT p_limit FOR UPDATE SKIP LOCKED
 ), leased AS (
  UPDATE erental_events.transactional_email_outbox e SET state='processing',claim_token=gen_random_uuid(),
    lease_expires_at=checked_at+interval '90 seconds',updated_at=checked_at
  FROM due WHERE due.id=e.id RETURNING e.id,e.claim_token,e.next_attempt_at
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'claim_token',claim_token) ORDER BY next_attempt_at,id),'[]')
 INTO jobs FROM leased;
 RETURN jobs;
END $$;

CREATE FUNCTION public.prepare_transactional_email(p_id uuid,p_claim_token uuid,p_mode text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 cfg erental_events.transactional_email_settings;
 job erental_events.transactional_email_outbox;
 notice public.notifications;
 pref public.notification_preferences;
 checked_at timestamptz;
 recipient record;
 reason text;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' THEN
  RAISE EXCEPTION 'Email worker access required.' USING ERRCODE='42501';
 END IF;
 SELECT * INTO cfg FROM erental_events.transactional_email_settings WHERE singleton FOR SHARE;
 SELECT * INTO job FROM erental_events.transactional_email_outbox
 WHERE id=p_id AND claim_token=p_claim_token AND state='processing' AND delivery_mode=p_mode
   AND request_started_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO notice FROM public.notifications WHERE id=job.notification_id;
 SELECT * INTO pref FROM public.notification_preferences WHERE user_id=notice.recipient_id FOR SHARE;
 checked_at := clock_timestamp();
 IF job.lease_expires_at<=checked_at THEN RETURN NULL; END IF;
 IF cfg.mode IS DISTINCT FROM p_mode OR cfg.generation IS DISTINCT FROM job.generation THEN
  reason := 'delivery_disabled';
 ELSIF job.expires_at<=checked_at THEN
  reason := 'queue_expired';
 ELSIF pref.revision IS DISTINCT FROM job.preference_revision OR NOT pref.email_delivery_enabled
       OR (pref.email_mask & erental_events.transactional_email_bit(notice.event_type,notice.recipient_role))=0 THEN
  reason := 'preference_changed';
 ELSE
  -- Account restrictions lock the profile first. Rental workflows lock their
  -- booking or appointment before changing state. Defer without an attempt
  -- when another transaction already holds one of those rows.
  BEGIN
   PERFORM FROM public.profiles WHERE id=notice.recipient_id FOR SHARE NOWAIT;
   PERFORM FROM auth.users WHERE id=notice.recipient_id FOR SHARE NOWAIT;
   IF notice.event_type IN ('inquiry_received','message_received') THEN
    PERFORM FROM public.messages WHERE id=split_part(notice.event_key,':',2)::uuid FOR SHARE NOWAIT;
    PERFORM FROM erental_events.contact_pairs p JOIN public.conversations c
     ON p.first_id=least(c.owner_id,c.renter_id) AND p.second_id=greatest(c.owner_id,c.renter_id)
     WHERE c.id=notice.entity_id FOR SHARE OF p NOWAIT;
   ELSIF notice.event_type IN ('viewing_reminder','viewing_reschedule_accepted') THEN
    PERFORM FROM public.viewing_appointments WHERE id=notice.entity_id FOR SHARE NOWAIT;
   ELSE
    PERFORM FROM public.bookings WHERE id=notice.entity_id FOR SHARE NOWAIT;
   END IF;
  EXCEPTION WHEN lock_not_available THEN
   UPDATE erental_events.transactional_email_outbox SET state='retry_scheduled',
    next_attempt_at=checked_at+interval '30 seconds',claim_token=NULL,lease_expires_at=NULL,updated_at=checked_at
   WHERE id=job.id;
   RETURN jsonb_build_object('deferred',true);
  END;
  SELECT * INTO recipient
  FROM erental_events.transactional_email_recipient(notice.recipient_id,p_mode,cfg.generation,checked_at);
  IF recipient.fingerprint IS DISTINCT FROM job.recipient_fingerprint THEN
   reason := 'recipient_unavailable';
  ELSIF notice.event_type IS DISTINCT FROM job.template OR NOT coalesce(erental_events.transactional_email_current(notice,checked_at),false) THEN
   reason := 'event_obsolete';
  END IF;
 END IF;
 IF reason IS NOT NULL THEN
  UPDATE erental_events.transactional_email_outbox SET state='suppressed',error_code=reason,
   claim_token=NULL,lease_expires_at=NULL,updated_at=checked_at WHERE id=job.id;
  RETURN jsonb_build_object('suppressed',true);
 END IF;
 UPDATE erental_events.transactional_email_outbox SET attempt_count=attempt_count+1,
   -- Start a fresh short lease after the last eligibility check.
   request_started_at=clock_timestamp(),lease_expires_at=clock_timestamp()+interval '90 seconds',updated_at=clock_timestamp()
 WHERE id=job.id;
 RETURN jsonb_build_object('template',job.template,'entity_id',notice.entity_id,
   'recipient_role',notice.recipient_role,'locale',pref.email_locale,
   'recipient',CASE WHEN p_mode='real' THEN recipient.address END);
END $$;

CREATE FUNCTION public.finish_transactional_email(
 p_id uuid,p_claim_token uuid,p_outcome text,p_error_code text DEFAULT NULL,
 p_provider_id uuid DEFAULT NULL,p_retry_after_seconds integer DEFAULT NULL
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 job erental_events.transactional_email_outbox;
 checked_at timestamptz;
 final_state text := p_outcome;
 code text := p_error_code;
 retry_at timestamptz;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' THEN
  RAISE EXCEPTION 'Email worker access required.' USING ERRCODE='42501';
 END IF;
 IF NOT coalesce((
  (p_outcome='accepted' AND p_provider_id IS NOT NULL AND p_error_code IS NULL)
  OR (p_provider_id IS NULL AND ((p_outcome='retry' AND p_error_code IN ('rate_limited','provider_temporary'))
   OR (p_outcome='unknown' AND p_error_code IN ('request_unknown','idempotency_conflict'))
   OR (p_outcome='failed' AND p_error_code IN ('provider_rejected','invalid_configuration','invalid_template'))))
 ),false) OR (p_retry_after_seconds IS NOT NULL AND (p_outcome<>'retry' OR p_retry_after_seconds NOT BETWEEN 0 AND 86400)) THEN
  RAISE EXCEPTION 'Invalid email outcome.' USING ERRCODE='22023';
 END IF;
 SELECT * INTO job FROM erental_events.transactional_email_outbox WHERE id=p_id AND claim_token=p_claim_token
   AND request_started_at IS NOT NULL AND state='processing' FOR UPDATE;
 checked_at := clock_timestamp();
 IF NOT FOUND OR job.lease_expires_at<=checked_at THEN RETURN 'unavailable'; END IF;
 IF p_outcome='retry' THEN
  retry_at := checked_at + make_interval(secs=>greatest(p_retry_after_seconds,60*job.attempt_count*job.attempt_count));
  IF job.attempt_count>=3 OR retry_at>=job.expires_at THEN
   final_state := 'failed';
   code := 'retry_exhausted';
  ELSE
   final_state := 'retry_scheduled';
  END IF;
 END IF;
 UPDATE erental_events.transactional_email_outbox
 SET state=final_state,error_code=code,provider_message_id=p_provider_id,updated_at=checked_at,
   next_attempt_at=CASE WHEN final_state='retry_scheduled' THEN retry_at ELSE next_attempt_at END,
   claim_token=NULL,lease_expires_at=NULL,request_started_at=NULL
 WHERE id=job.id;
 RETURN final_state;
END $$;

REVOKE ALL ON FUNCTION public.claim_transactional_email_batch(text,integer),public.prepare_transactional_email(uuid,uuid,text),
 public.finish_transactional_email(uuid,uuid,text,text,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.claim_transactional_email_batch(text,integer),public.prepare_transactional_email(uuid,uuid,text),
 public.finish_transactional_email(uuid,uuid,text,text,uuid,integer) TO service_role;

COMMIT;
