SELECT
  (SELECT enabled FROM erental_events.rental_reminder_settings WHERE singleton) AS reminders_enabled,
  (SELECT mode FROM erental_events.transactional_email_settings WHERE singleton) AS delivery_mode,
  EXISTS (
    SELECT FROM pg_attribute a JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE a.attrelid = 'public.notification_preferences'::regclass AND a.attname = 'email_delivery_enabled'
      AND a.attnotnull AND pg_get_expr(d.adbin, d.adrelid) = 'false'
  ) AS consent_default_off,
  (SELECT bool_and(c.relrowsecurity AND
      NOT has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE') AND
      NOT has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE'))
    FROM pg_class c WHERE c.oid IN (
      'erental_events.rental_reminder_settings'::regclass, 'erental_events.rental_reminder_runs'::regclass,
      'erental_events.transactional_email_settings'::regclass, 'erental_events.transactional_email_outbox'::regclass
    )) AS private_tables_ok,
  (SELECT bool_and(has_function_privilege('authenticated', signature, 'EXECUTE') AND
      NOT has_function_privilege('anon', signature, 'EXECUTE'))
    FROM unnest(ARRAY[
      'public.rental_action_center(text,uuid,text)', 'public.admin_automation_overview()',
      'public.save_notification_delivery_preferences(integer,integer,boolean,text)'
    ]) AS functions(signature)) AS member_rpcs_ok,
  (SELECT bool_and(has_function_privilege('service_role', signature, 'EXECUTE') AND
      NOT has_function_privilege('authenticated', signature, 'EXECUTE') AND
      NOT has_function_privilege('anon', signature, 'EXECUTE'))
    FROM unnest(ARRAY[
      'public.run_rental_reminders()', 'public.set_rental_reminders_enabled(boolean)',
      'public.claim_transactional_email_batch(text,integer)', 'public.prepare_transactional_email(uuid,uuid,text)',
      'public.finish_transactional_email(uuid,uuid,text,text,uuid,integer)'
    ]) AS functions(signature)) AS operator_rpcs_ok;
