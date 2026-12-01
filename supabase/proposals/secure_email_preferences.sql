-- REVIEW PROPOSAL ONLY. Rehearse after secure_financial_center.sql.
BEGIN;
DO $$ BEGIN
 IF to_regclass('public.notifications') IS NULL
 OR to_regprocedure('public.enqueue_secure_payment_reminders()') IS NULL
 OR to_regprocedure('erental_events.emit(uuid,text,text,uuid,uuid)') IS NULL
 THEN RAISE EXCEPTION 'Verify predecessor notification and reminder contracts first.'; END IF;
END $$;

-- Bit 1: inquiries; bit 2: application status; bit 4: owner replies;
-- bit 8: due-soon and overdue reminders. Defaults opt OUT of external channels.
CREATE TABLE public.notification_preferences (
 user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
 email_mask smallint NOT NULL DEFAULT 0 CHECK(email_mask BETWEEN 0 AND 63),
 revision integer NOT NULL DEFAULT 0 CHECK(revision>=0),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.notification_preferences FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.notification_preferences TO authenticated;
CREATE POLICY notification_preferences_own_read ON public.notification_preferences FOR SELECT TO authenticated
 USING(user_id=(SELECT auth.uid()));

-- This is deliberately NOT a delivery queue. Preview rows cannot become real
-- sends. No email address, phone number, message content or provider payload.
CREATE TABLE erental_events.notification_delivery_previews (
 notification_id uuid NOT NULL REFERENCES public.notifications(id) ON DELETE CASCADE,
 channel text NOT NULL CHECK(channel='email'),
 preference_revision integer NOT NULL CHECK(preference_revision>=0),
 previewed_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(notification_id,channel)
);
ALTER TABLE erental_events.notification_delivery_previews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON erental_events.notification_delivery_previews FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.save_notification_preferences(p_email integer,p_revision integer)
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
 IF current_pref.revision<>p_revision THEN RAISE EXCEPTION 'Preferences changed; reload before saving.' USING ERRCODE='40001'; END IF;
 UPDATE public.notification_preferences SET email_mask=p_email,revision=revision+1,updated_at=clock_timestamp()
 WHERE user_id=actor RETURNING * INTO current_pref;
 -- Remove historical previews for this account when the preference changes.
 -- No backlog replay, including when a channel is enabled again.
 DELETE FROM erental_events.notification_delivery_previews p USING public.notifications n
 WHERE p.notification_id=n.id AND n.recipient_id=actor;
 RETURN jsonb_build_object('email_mask',current_pref.email_mask,'revision',current_pref.revision);
END $$;
REVOKE ALL ON FUNCTION public.save_notification_preferences(integer,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.save_notification_preferences(integer,integer) TO authenticated;

CREATE FUNCTION erental_events.external_alert_bit(p_type text,p_role text)
RETURNS integer LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT CASE
  WHEN p_type='inquiry_received' AND p_role='owner' THEN 1
  WHEN p_type='booking_requested' AND p_role='owner' THEN 2
  WHEN p_type IN('booking_accepted','booking_rejected','booking_cancelled','rental_completed') AND p_role IN('owner','renter') THEN 2
  WHEN p_type='message_received' AND p_role='renter' THEN 4
  WHEN p_type IN('secure_payment_due_soon','secure_payment_overdue','secure_checkout_failed') AND p_role IN('renter','owner') THEN 8
  WHEN (p_type LIKE 'rental_agreement_%' OR p_type LIKE 'secure_handover_%' OR p_type LIKE 'secure_return_%' OR p_type LIKE 'secure_dispute_%' OR p_type LIKE 'secure_settlement_appeal_%' OR p_type IN('secure_release_frozen','secure_cancellation_requested')) AND p_role IN('owner','renter') THEN 16
  WHEN p_type IN('secure_funding_confirmed','secure_rental_released','secure_transaction_settled') AND p_role IN('owner','renter') THEN 32
  ELSE 0 END
$$;
CREATE FUNCTION erental_events.preview_notification_delivery() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE bit integer; pref public.notification_preferences;
BEGIN
 bit:=erental_events.external_alert_bit(NEW.event_type,NEW.recipient_role);
 IF bit=0 THEN RETURN NEW; END IF;
 -- Serialize preference edits and preview creation for this account.
 SELECT * INTO pref FROM public.notification_preferences WHERE user_id=NEW.recipient_id FOR SHARE;
 IF NOT FOUND THEN RETURN NEW; END IF;
 IF (pref.email_mask & bit)<>0 THEN
  INSERT INTO erental_events.notification_delivery_previews(notification_id,channel,preference_revision)
  VALUES(NEW.id,'email',pref.revision) ON CONFLICT DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER notification_external_delivery_preview AFTER INSERT ON public.notifications
 FOR EACH ROW EXECUTE FUNCTION erental_events.preview_notification_delivery();
REVOKE ALL ON FUNCTION erental_events.external_alert_bit(text,text),erental_events.preview_notification_delivery() FROM PUBLIC,anon,authenticated,service_role;

-- No existing notifications are replayed. In-app delivery/read status is
-- unchanged. No scheduled job, provider connection or external send is added.
-- Service-only preview consumer. It does not return contact addresses.
-- Require a verified auth email and matching current opt-in; never replay.
CREATE FUNCTION public.secure_email_preview_batch(p_limit integer DEFAULT 50)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Invalid batch limit.'; END IF;
 WITH selected AS (
 SELECT p.notification_id,n.event_type,n.recipient_role,p.created_at
 FROM erental_events.notification_delivery_previews p
 JOIN public.notifications n ON n.id=p.notification_id
 JOIN public.notification_preferences pref ON pref.user_id=n.recipient_id AND pref.revision=p.preference_revision
 JOIN auth.users u ON u.id=n.recipient_id AND u.email_confirmed_at IS NOT NULL AND u.email IS NOT NULL
 WHERE p.previewed_at IS NULL AND (pref.email_mask & erental_events.external_alert_bit(n.event_type,n.recipient_role))<>0
 ORDER BY p.created_at,p.notification_id LIMIT p_limit FOR UPDATE OF p SKIP LOCKED FOR SHARE OF pref
 ), marked AS (
 UPDATE erental_events.notification_delivery_previews p SET previewed_at=clock_timestamp() FROM selected s WHERE p.notification_id=s.notification_id AND p.channel='email' AND p.previewed_at IS NULL
 RETURNING p.notification_id,p.previewed_at,s.event_type,s.recipient_role
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('notification_id',m.notification_id,'event_type',m.event_type,'recipient_role',m.recipient_role,'previewed_at',m.previewed_at,'subject','eRental account update (test preview)','body','A rental account update is available. Sign in to eRental to review your notifications. No email has been sent.','mode','preview_only') ORDER BY m.notification_id),'[]') INTO result FROM marked m;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.secure_email_preview_batch(integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.secure_email_preview_batch(integer) TO service_role;

COMMIT;
