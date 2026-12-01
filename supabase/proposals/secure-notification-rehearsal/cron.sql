-- OPTIONAL DISPOSABLE-ENVIRONMENT REHEARSAL ONLY.
-- Requires pg_cron installed by the operator, the full reviewed proposal chain,
-- and a privileged database connection. NEVER apply to hosted/production data
-- as part of this development draft. Use synthetic accounts and transactions.
-- No live email provider, no actual payment activity.
-- Same named jobs update their schedule if already installed.
SELECT cron.schedule('erental-secure-payment-reminders-rehearsal','*/15 * * * *',
  'SELECT public.enqueue_secure_payment_reminders()');
SELECT cron.schedule('erental-secure-email-previews-rehearsal','*/15 * * * *',
  'SELECT jsonb_array_length(public.secure_email_preview_batch(50))');
-- Inspect cron.job and cron.job_run_details as privileged operator.
-- Disable/remove immediately at end of rehearsal:
-- SELECT cron.unschedule('erental-secure-payment-reminders-rehearsal');
-- SELECT cron.unschedule('erental-secure-email-previews-rehearsal');
