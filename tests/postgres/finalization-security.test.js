import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { asUser, disposableDatabase, read, uuid } from './helpers/disposable-database.js'
import { applyLeaseChain } from './helpers/lease-chain.js'

const db = disposableDatabase('erental_finalization_security')
const inventory = read('supabase/diagnostics/private_storage_inventory.sql')

before(async () => {
  await db.start()
  await applyLeaseChain(db.query)
})
after(db.stop)

test('the complete migration chain keeps private RPCs and tables on their intended roles', async () => {
  const actual = await db.query(`
    WITH reviewed(signature, callable) AS (VALUES
      ('public.open_secure_dispute(uuid,uuid,text,text)', true),
      ('public.rental_amendment_quote(uuid,date,date)', true),
      ('public.acknowledge_lease_continuation(uuid,uuid)', true),
      ('public.rental_record_timeline(uuid,timestamptz,text)', true),
      ('public.owner_portfolio_schedule(date,date,uuid,text,integer)', true),
      ('public.save_owner_listing_draft(uuid,integer,jsonb,jsonb)', true),
      ('public.standard_rental_quote(uuid,date,date)', true),
      ('public.open_support_ticket(uuid,text,text,text)', true),
      ('public.reply_to_support_ticket(uuid,uuid,text,text)', true),
      ('erental_events.run_rental_reminders(timestamptz,boolean)', false)
    )
    SELECT bool_and(p.oid IS NOT NULL
      AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
      AND has_function_privilege('authenticated', p.oid, 'EXECUTE') = r.callable
      AND 'search_path=""' = ANY (p.proconfig))
    FROM reviewed r LEFT JOIN pg_proc p ON p.oid = to_regprocedure(r.signature)
  `)
  assert.equal(actual, 't')
  const publicSearch = await db.query(`
    SELECT count(*) = 4 AND bool_and(has_function_privilege('anon', p.oid, 'EXECUTE'))
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname IN (
      'search_rental_availability', 'marketplace_listing_suggestions',
      'marketplace_listing_comparison', 'marketplace_similar_listings')
  `)
  assert.equal(publicSearch, 't')
  for (const table of ['owner_listing_drafts', 'support_tickets', 'support_ticket_messages']) {
    const acl = await db.query(`
      SELECT relrowsecurity AND NOT has_any_column_privilege('anon', oid, 'SELECT')
        AND NOT has_table_privilege('authenticated', oid, 'INSERT, UPDATE, DELETE')
      FROM pg_class WHERE oid = 'public.${table}'::regclass
    `)
    assert.equal(acl, 't', table)
  }
  assert.equal(await db.query('SELECT enabled FROM erental_events.rental_reminder_settings'), 'f')
  assert.equal(await db.query('SELECT mode FROM erental_events.transactional_email_settings'), 'disabled')
  assert.equal(await db.query('SELECT count(*) FROM erental_events.transactional_email_outbox'), '0')
})

test('Storage dry run reports age groups only and cannot run with partial end-user visibility', async () => {
  const retained = uuid(1)
  const missing = uuid(2)
  await db.query(`
    INSERT INTO auth.users (id) VALUES ('${retained}'), ('${missing}');
    INSERT INTO public.verification_submissions (user_id, kind, document_type, document_path) VALUES
      ('${retained}', 'identity', 'government_id', '${retained}/retained-fixture.pdf'),
      ('${missing}', 'identity', 'government_id', '${missing}/missing-fixture.pdf');
    INSERT INTO storage.objects (bucket_id, name, created_at) VALUES
      ('secure-dispute-photos', 'fixture-only-older', now() - interval '8 days'),
      ('secure-dispute-photos', 'fixture-only-recent', now() - interval '1 day'),
      ('verification-documents', '${retained}/retained-fixture.pdf', now() - interval '8 days'),
      ('listing-photos', 'fixture-only-public', now() - interval '8 days')
  `)
  const result = await db.query(inventory)
  const rows = JSON.parse(result)
  assert.equal(rows.length, 5)
  assert.ok(rows.every(row => row.configuration === 'private'))
  assert.ok(!result.includes('fixture-only'))
  assert.ok(!result.includes(retained) && !result.includes(missing))
  const dispute = rows.find(row => row.bucket === 'secure-dispute-photos')
  assert.deepEqual(dispute, {
    bucket: 'secure-dispute-photos', configuration: 'private', linked_objects: 0,
    recent_unreferenced: 1, aged_unreferenced: 1, missing_objects: 0,
  })
  const verification = rows.find(row => row.bucket === 'verification-documents')
  assert.equal(verification.linked_objects, 1)
  assert.equal(verification.missing_objects, 1)
  assert.equal(verification.aged_unreferenced, 0)
  assert.equal(await db.query('SELECT count(*) FROM storage.objects'), '4')
  await assert.rejects(db.query(asUser(null, inventory, 'anon')), /permission denied|row-level security/i)
})

test('full migration chain preserves the reviewed access boundaries', async () => {
  const audit = read('supabase/diagnostics/access_boundary_audit.sql')
  assert.deepEqual(JSON.parse(await db.query(audit)), [])
  // Inject regressions in the disposable fixture, never in production.
  try {
    await db.query(`
      CREATE TABLE public.boundary_test_unprotected (id integer);
      CREATE FUNCTION public.boundary_test_guest() RETURNS integer
        LANGUAGE sql SECURITY DEFINER SET search_path TO '' AS 'SELECT 1';
      GRANT EXECUTE ON FUNCTION public.boundary_test_guest() TO anon;
      CREATE TABLE erental_events.boundary_test_private (id integer);
      GRANT SELECT (id) ON erental_events.boundary_test_private TO authenticated;
    `)
    const findings = JSON.parse(await db.query(audit))
    assert.ok(findings.some(row => row.kind === 'public_table_without_rls' && row.object === 'boundary_test_unprotected'))
    assert.ok(findings.some(row => row.kind === 'unexpected_guest_definer' && row.object === 'boundary_test_guest()'))
    assert.ok(findings.some(row => row.kind === 'private_table_client_grant' && row.object === 'boundary_test_private'))
  } finally {
    await db.query(`
      DROP TABLE IF EXISTS public.boundary_test_unprotected;
      DROP FUNCTION IF EXISTS public.boundary_test_guest();
      DROP TABLE IF EXISTS erental_events.boundary_test_private;
    `)
  }
  assert.deepEqual(JSON.parse(await db.query(audit)), [])
})
