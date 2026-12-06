-- Read-only catalog audit: emits object names and rule names, never user records.
BEGIN READ ONLY;
SET LOCAL statement_timeout = '30s';
WITH relations AS (
  SELECT c.oid, n.nspname AS schema_name, c.relname AS name,
    c.relkind, c.relrowsecurity, c.reloptions
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname IN ('public', 'erental_events')
), functions AS (
  SELECT p.oid, p.proname || '(' || oidvectortypes(p.proargtypes) || ')' AS signature, p.proconfig
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.prosecdef
), clients(role_name) AS (VALUES ('anon'), ('authenticated')),
expected_guest(signature) AS (VALUES
  ('fixed_term_lease_quote(uuid, date, date)'),
  ('listing_booked_ranges(uuid)'),
  ('marketplace_listing_visible(uuid)'),
  ('promoted_listing_ids()'),
  ('search_rental_availability(text, smallint, text, numeric, numeric, text, text, integer, integer, date, date, text)')
), actual_guest AS (
  SELECT signature FROM functions WHERE has_function_privilege('anon', oid, 'EXECUTE')
), findings AS (
  SELECT 'public_table_without_rls' AS kind, name AS object_name FROM relations
    WHERE schema_name = 'public' AND relkind IN ('r', 'p') AND NOT relrowsecurity
  UNION ALL
  SELECT 'private_table_client_grant', name FROM relations
    WHERE schema_name = 'erental_events' AND relkind IN ('r', 'p')
      AND EXISTS (SELECT FROM clients WHERE
        has_table_privilege(role_name, oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        OR has_any_column_privilege(role_name, oid, 'SELECT,INSERT,UPDATE,REFERENCES'))
  UNION ALL
  SELECT 'client_truncate_grant', name FROM relations
    WHERE schema_name = 'public' AND relkind IN ('r', 'p')
      AND EXISTS (SELECT FROM clients WHERE has_table_privilege(role_name, oid, 'TRUNCATE'))
  UNION ALL
  SELECT 'exposed_non_invoker_view', name FROM relations
    WHERE schema_name = 'public' AND relkind IN ('v', 'm')
      AND NOT ('security_invoker=true' = ANY(coalesce(reloptions, ARRAY[]::text[])))
      AND EXISTS (SELECT FROM clients WHERE has_any_column_privilege(role_name, oid, 'SELECT'))
  UNION ALL
  SELECT 'nonempty_definer_search_path', signature FROM functions
    WHERE NOT ('search_path=""' = ANY(coalesce(proconfig, ARRAY[]::text[])))
  UNION ALL
  SELECT 'unexpected_guest_definer', signature FROM actual_guest
    WHERE signature NOT IN (SELECT signature FROM expected_guest)
  UNION ALL
  SELECT 'missing_expected_guest_definer', signature FROM expected_guest
    WHERE signature NOT IN (SELECT signature FROM actual_guest)
  UNION ALL
  SELECT 'private_bucket_missing_or_public', expected.id
  FROM (VALUES ('verification-documents'), ('rental-agreements'), ('secure-handover-photos'),
    ('secure-return-photos'), ('secure-dispute-photos')) expected(id)
  LEFT JOIN storage.buckets b ON b.id = expected.id
  WHERE b.id IS NULL OR b.public IS DISTINCT FROM false
)
SELECT coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'object', object_name)
  ORDER BY kind, object_name), '[]'::jsonb) AS boundary_findings
FROM findings;
COMMIT;
