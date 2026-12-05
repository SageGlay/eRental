BEGIN;

CREATE FUNCTION public.admin_automation_overview() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  reminders_enabled boolean;
  cron_configured boolean := false;
  cron_active boolean := false;
  last_success timestamptz;
  last_failure timestamptz;
  last_generated integer;
  configured_mode text;
  email_counts jsonb;
BEGIN
  IF auth.uid() IS NULL OR public.is_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Automation status unavailable.' USING ERRCODE = '42501';
  END IF;

  SELECT enabled INTO reminders_enabled FROM erental_events.rental_reminder_settings WHERE singleton;
  IF to_regclass('cron.job') IS NOT NULL THEN
    EXECUTE $query$
      SELECT count(*) > 0, coalesce(bool_or(active), false) FROM cron.job
      WHERE jobname = 'erental-rental-reminders'
        AND database = current_database()
        AND trim(trailing ';' from btrim(command)) = 'SELECT public.run_rental_reminders()'
    $query$ INTO cron_configured, cron_active;
  END IF;

  SELECT completed_at, notifications_generated INTO last_success, last_generated
    FROM erental_events.rental_reminder_runs WHERE job_type = 'rental_reminders' AND outcome = 'succeeded'
    ORDER BY started_at DESC, id DESC LIMIT 1;
  SELECT completed_at INTO last_failure
    FROM erental_events.rental_reminder_runs WHERE job_type = 'rental_reminders' AND outcome = 'failed'
    ORDER BY started_at DESC, id DESC LIMIT 1;

  SELECT mode INTO configured_mode FROM erental_events.transactional_email_settings WHERE singleton;
  SELECT jsonb_build_object(
    'mode', configured_mode,
    'pending', count(*) FILTER (WHERE state IN ('queued', 'retry_scheduled')),
    'processing', count(*) FILTER (WHERE state = 'processing'),
    'failed', count(*) FILTER (WHERE state = 'failed'),
    'suppressed', count(*) FILTER (WHERE state = 'suppressed'),
    'unknown', count(*) FILTER (WHERE state = 'unknown'),
    'mock_accepted', count(*) FILTER (WHERE state = 'accepted' AND o.delivery_mode = 'mock'),
    'provider_accepted', count(*) FILTER (WHERE state = 'accepted' AND o.delivery_mode IN ('provider_test', 'real'))
  ) INTO email_counts FROM erental_events.transactional_email_outbox o
    WHERE state IN ('queued', 'retry_scheduled', 'processing', 'unknown') OR updated_at >= now() - interval '7 days';

  RETURN jsonb_build_object(
    'scheduler', jsonb_build_object(
      'status', CASE WHEN NOT cron_configured THEN 'not_configured'
        WHEN reminders_enabled IS NOT TRUE OR NOT cron_active THEN 'paused'
        WHEN last_failure IS NOT NULL AND (last_success IS NULL OR last_failure >= last_success) THEN 'needs_review'
        WHEN last_success IS NULL THEN 'awaiting_run'
        WHEN last_success < now() - interval '45 minutes' THEN 'stale'
        ELSE 'running' END,
      'last_success_at', last_success, 'last_failure_at', last_failure, 'last_success_generated', last_generated,
      'recent_runs', coalesce((SELECT jsonb_agg(jsonb_build_object(
          'completed_at', r.completed_at, 'outcome', r.outcome, 'notifications_generated', r.notifications_generated,
          'error_code', CASE WHEN r.error_code ~ '^[A-Z0-9]{5}$' THEN r.error_code END
        ) ORDER BY r.completed_at DESC, r.id DESC)
        FROM (SELECT id, completed_at, outcome, notifications_generated, error_code
          FROM erental_events.rental_reminder_runs WHERE job_type = 'rental_reminders'
          ORDER BY completed_at DESC, id DESC LIMIT 5) r), '[]'::jsonb)
    ),
    'email', email_counts,
    'queues', jsonb_build_object(
      'conversation_reports', (SELECT count(*) FROM public.conversation_reports
        WHERE status = 'pending' AND auth.uid() NOT IN (reporter_id, reported_user_id)),
      'review_disputes', (SELECT count(*) FROM public.review_disputes
        WHERE status = 'pending' AND auth.uid() <> submitted_by)
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_automation_overview() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_automation_overview() TO authenticated;

COMMIT;
