-- Notification clients listen for inserts and read-status updates as invalidations.
-- Retain the publication's insert/update-only operations and existing recipient RLS.
DO $notification_realtime$
DECLARE
  realtime_publication pg_catalog.pg_publication%ROWTYPE;
BEGIN
  SELECT * INTO realtime_publication
  FROM pg_catalog.pg_publication
  WHERE pubname = 'supabase_realtime';

  IF NOT FOUND OR realtime_publication.puballtables OR NOT realtime_publication.pubinsert
      OR NOT realtime_publication.pubupdate OR realtime_publication.pubdelete
      OR realtime_publication.pubtruncate THEN
    RAISE EXCEPTION 'Review the Realtime publication before enabling notifications.';
  END IF;

  IF NOT EXISTS (
    SELECT FROM pg_catalog.pg_class WHERE oid = 'public.notifications'::regclass AND relrowsecurity
  ) OR NOT EXISTS (
    SELECT FROM pg_catalog.pg_policy
    WHERE polrelid = 'public.notifications'::regclass AND polname = 'notifications_read' AND polcmd = 'r'
  ) THEN
    RAISE EXCEPTION 'Notifications require their recipient-scoped SELECT policy.';
  END IF;

  IF NOT EXISTS (
    SELECT FROM pg_catalog.pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'notifications'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications (id, recipient_id, read_at);
  ELSIF NOT EXISTS (
    SELECT FROM pg_catalog.pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'notifications'
      AND attnames = ARRAY['id', 'recipient_id', 'read_at']::name[] AND rowfilter IS NULL
  ) THEN
    RAISE EXCEPTION 'Review the existing notifications Realtime publication membership.';
  END IF;
END;
$notification_realtime$;
