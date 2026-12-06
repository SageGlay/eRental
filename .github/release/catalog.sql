SELECT
  current_setting('transaction_read_only') = 'on' AS read_only,
  ARRAY(SELECT version::text FROM supabase_migrations.schema_migrations ORDER BY version) AS versions,
  (SELECT pubinsert AND pubupdate AND NOT (puballtables OR pubdelete OR pubtruncate)
    FROM pg_publication WHERE pubname = 'supabase_realtime') AS publication_ok,
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.notifications'::regclass) AS notification_rls,
  EXISTS (
    SELECT FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'notifications' AND policyname = 'notifications_read'
      AND cmd = 'SELECT' AND roles = ARRAY['authenticated']::name[]
      AND regexp_replace(qual, '[[:space:]]', '', 'g') = '(recipient_id=(SELECTauth.uid()ASuid))'
  ) AND 1 = (
    SELECT count(*) FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'notifications' AND cmd IN ('SELECT', 'ALL')
  ) AS recipient_policy_ok,
  (SELECT attnames FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'notifications'
      AND rowfilter IS NULL) AS notification_columns,
  EXISTS (SELECT FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'notifications'
      AND rowfilter IS NOT NULL) AS filtered_notifications,
  has_column_privilege('authenticated', 'public.notifications', 'id', 'SELECT')
    AND NOT has_column_privilege('authenticated', 'public.notifications', 'event_key', 'SELECT')
    AND NOT has_column_privilege('anon', 'public.notifications', 'id', 'SELECT') AS notification_grants_ok,
  has_function_privilege('authenticated', 'public.save_notification_preferences(integer,integer)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.save_notification_preferences(integer,integer)', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.secure_transaction_reconciliation(uuid)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.secure_transaction_reconciliation(uuid)', 'EXECUTE') AS old_rpc_grants_ok,
  to_regclass('cron.job') IS NOT NULL AS has_cron,
  jsonb_build_object(
    'funding', (SELECT count(*) FROM public.secure_funding_events),
    'releases', (SELECT count(*) FROM public.secure_rental_releases)
  ) AS ledger,
  (SELECT jsonb_object_agg(relname, pg_total_relation_size(relid)) FROM pg_stat_user_tables
    WHERE schemaname = 'public' AND relname IN ('listings', 'owner_listing_drafts', 'bookings', 'notifications',
      'notification_preferences', 'rental_agreements', 'secure_payment_obligations', 'secure_handover_evidence',
      'support_tickets', 'support_ticket_messages', 'viewing_appointments')) AS ddl_target_bytes;
