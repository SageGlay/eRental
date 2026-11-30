-- REVIEW PROPOSAL ONLY. Rehearse after rental_financial_records.sql.
BEGIN;
DO $$ BEGIN
 IF to_regclass('public.notifications') IS NULL
 OR to_regprocedure('erental_events.enqueue_payment_reminders()') IS NULL
 OR to_regprocedure('erental_events.emit(uuid,text,text,uuid,uuid)') IS NULL
 THEN RAISE EXCEPTION 'Verify predecessor notification and reminder contracts first.'; END IF;
END $$;

-- Bit 1: inquiries; bit 2: application status; bit 4: owner replies;
-- bit 8: due-soon and overdue reminders. Defaults opt OUT of external channels.
CREATE TABLE public.notification_preferences (
 user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
 email_mask smallint NOT NULL DEFAULT 0 CHECK(email_mask BETWEEN 0 AND 15),
 sms_mask smallint NOT NULL DEFAULT 0 CHECK(sms_mask BETWEEN 0 AND 15),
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
 channel text NOT NULL CHECK(channel IN('email','sms')),
 preference_revision integer NOT NULL CHECK(preference_revision>=0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(notification_id,channel)
);
ALTER TABLE erental_events.notification_delivery_previews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON erental_events.notification_delivery_previews FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.save_notification_preferences(p_email integer,p_sms integer,p_revision integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); current_pref public.notification_preferences;
BEGIN
 IF actor IS NULL OR NOT EXISTS(SELECT FROM public.profiles WHERE id=actor)
 THEN RAISE EXCEPTION 'Sign in to save preferences.' USING ERRCODE='42501'; END IF;
 IF p_email IS NULL OR p_email NOT BETWEEN 0 AND 15 OR p_sms IS NULL OR p_sms NOT BETWEEN 0 AND 15
 OR p_revision IS NULL OR p_revision<0 THEN RAISE EXCEPTION 'Invalid notification preferences.' USING ERRCODE='22023'; END IF;
 INSERT INTO public.notification_preferences(user_id) VALUES(actor) ON CONFLICT(user_id) DO NOTHING;
 SELECT * INTO current_pref FROM public.notification_preferences WHERE user_id=actor FOR UPDATE;
 IF current_pref.email_mask=p_email AND current_pref.sms_mask=p_sms THEN
  RETURN jsonb_build_object('email_mask',current_pref.email_mask,'sms_mask',current_pref.sms_mask,'revision',current_pref.revision);
 END IF;
 IF current_pref.revision<>p_revision THEN RAISE EXCEPTION 'Preferences changed; reload before saving.' USING ERRCODE='40001'; END IF;
 UPDATE public.notification_preferences SET email_mask=p_email,sms_mask=p_sms,revision=revision+1,updated_at=clock_timestamp()
 WHERE user_id=actor RETURNING * INTO current_pref;
 -- Remove historical previews for this account when the preference changes.
 -- No backlog replay, including when a channel is enabled again.
 DELETE FROM erental_events.notification_delivery_previews p USING public.notifications n
 WHERE p.notification_id=n.id AND n.recipient_id=actor;
 RETURN jsonb_build_object('email_mask',current_pref.email_mask,'sms_mask',current_pref.sms_mask,'revision',current_pref.revision);
END $$;
REVOKE ALL ON FUNCTION public.save_notification_preferences(integer,integer,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.save_notification_preferences(integer,integer,integer) TO authenticated;

CREATE FUNCTION erental_events.external_alert_bit(p_type text,p_role text)
RETURNS integer LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT CASE
  WHEN p_type='inquiry_received' AND p_role='owner' THEN 1
  WHEN p_type='booking_requested' AND p_role='owner' THEN 2
  WHEN p_type IN('booking_accepted','booking_rejected','booking_cancelled','rental_completed') AND p_role IN('owner','renter') THEN 2
  WHEN p_type='message_received' AND p_role='renter' THEN 4
  WHEN p_type IN('payment_due_soon','payment_overdue') AND p_role='renter' THEN 8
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
 IF (pref.sms_mask & bit)<>0 THEN
  INSERT INTO erental_events.notification_delivery_previews(notification_id,channel,preference_revision)
  VALUES(NEW.id,'sms',pref.revision) ON CONFLICT DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER notification_external_delivery_preview AFTER INSERT ON public.notifications
 FOR EACH ROW EXECUTE FUNCTION erental_events.preview_notification_delivery();
REVOKE ALL ON FUNCTION erental_events.external_alert_bit(text,text),erental_events.preview_notification_delivery() FROM PUBLIC,anon,authenticated,service_role;

-- No existing notifications are replayed. In-app delivery/read status is
-- unchanged. No scheduled job, provider connection or external send is added.
COMMIT;
