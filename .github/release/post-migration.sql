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
    ]) AS functions(signature)) AS operator_rpcs_ok,
  EXISTS (
    SELECT FROM pg_class c WHERE c.oid = 'public.owner_listing_drafts'::regclass AND c.relrowsecurity
  ) AND has_table_privilege('authenticated', 'public.owner_listing_drafts', 'SELECT')
    AND NOT has_table_privilege('authenticated', 'public.owner_listing_drafts', 'INSERT,UPDATE,DELETE')
    AND NOT has_table_privilege('anon', 'public.owner_listing_drafts', 'SELECT,INSERT,UPDATE,DELETE')
    AS owner_drafts_private_ok,
  (SELECT count(*) = 1 AND bool_and(policyname = 'owner_listing_drafts_read' AND cmd = 'SELECT'
      AND roles = ARRAY['authenticated']::name[] AND qual ILIKE '%owner_id%' AND qual ILIKE '%auth.uid%')
    FROM pg_policies WHERE schemaname = 'public' AND tablename = 'owner_listing_drafts')
    AS owner_drafts_policy_ok,
  (SELECT bool_and(has_function_privilege('authenticated', signature, 'EXECUTE') AND
      NOT has_function_privilege('anon', signature, 'EXECUTE'))
    FROM unnest(ARRAY[
      'public.save_owner_listing_draft(uuid,integer,jsonb,jsonb)',
      'public.copy_owner_listing_to_draft(uuid,uuid)',
      'public.publish_owner_listing_draft(uuid,integer)'
    ]) AS functions(signature)) AS owner_draft_rpcs_ok,
  (SELECT bool_and(c.relrowsecurity AND
      NOT has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE') AND
      NOT has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE'))
    FROM pg_class c WHERE c.oid IN (
      'public.support_tickets'::regclass, 'public.support_ticket_messages'::regclass
    )) AND has_table_privilege('authenticated', 'public.support_tickets', 'SELECT')
    AND has_column_privilege('authenticated', 'public.support_ticket_messages', 'id', 'SELECT')
    AND NOT has_column_privilege('authenticated', 'public.support_ticket_messages', 'author_id', 'SELECT')
    AND NOT has_column_privilege('anon', 'public.support_ticket_messages', 'id', 'SELECT')
    AS support_tables_private_ok,
  (SELECT count(*) = 1 AND bool_and(policyname = 'support_ticket_read' AND cmd = 'SELECT'
      AND roles = ARRAY['authenticated']::name[] AND qual ILIKE '%requester_id%'
      AND qual ILIKE '%auth.uid%' AND qual ILIKE '%is_admin%')
    FROM pg_policies WHERE schemaname = 'public' AND tablename = 'support_tickets')
    AND (SELECT count(*) = 1 AND bool_and(policyname = 'support_message_read' AND cmd = 'SELECT'
      AND roles = ARRAY['authenticated']::name[] AND qual ILIKE '%support_tickets%')
    FROM pg_policies WHERE schemaname = 'public' AND tablename = 'support_ticket_messages')
    AS support_policy_ok,
  (SELECT bool_and(has_function_privilege('authenticated', signature, 'EXECUTE') AND
      NOT has_function_privilege('anon', signature, 'EXECUTE'))
    FROM unnest(ARRAY[
      'public.open_support_ticket(uuid,text,text,text)',
      'public.reply_to_support_ticket(uuid,uuid,text,text)'
    ]) AS functions(signature)) AS support_rpc_ok,
  has_function_privilege('authenticated', 'public.owner_portfolio_schedule(date,date,uuid,text,integer)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.owner_portfolio_schedule(date,date,uuid,text,integer)', 'EXECUTE')
    AS owner_portfolio_rpc_ok,
  has_function_privilege('authenticated', 'public.rental_record_timeline(uuid,timestamptz,text)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.rental_record_timeline(uuid,timestamptz,text)', 'EXECUTE')
    AS timeline_rpc_ok,
  has_function_privilege('authenticated', 'public.standard_rental_quote(uuid,date,date)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.standard_rental_quote(uuid,date,date)', 'EXECUTE')
    AS quote_rpc_ok;
