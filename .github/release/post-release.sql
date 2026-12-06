SELECT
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
    AS quote_rpc_ok,
  (SELECT count(*) = 3 AND bool_and(p.prosecdef = expected.definer
      AND p.proconfig @> ARRAY['search_path=""']
      AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE'))
    FROM (VALUES
      ('public.request_standard_rental(uuid,date,date,jsonb,text,jsonb,uuid)', true),
      ('public.secure_handover_eligibility(uuid)', true),
      ('public.owner_portfolio_listing_choices(text,text,uuid)', false)
    ) AS expected(signature, definer)
    JOIN pg_proc p ON p.oid = to_regprocedure(expected.signature)) AS qa_rpcs_ok;
