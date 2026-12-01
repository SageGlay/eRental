// Disposable Supabase rehearsal only. Never use against hosted data.
import { spawnSync } from 'node:child_process'
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const root = fileURLToPath(new URL('../', import.meta.url))
const project = 'erental-rehearsal'
const container = 'supabase_db_' + project
const versions = ['20261102083451','20261103045746','20261103103035','20261103203100','20261103204421','20261105115354','20261105121542','20261112171452','20261119184647','20261125190326','20261127090000','20261127090001','20261127095438','20261127095520']
const names = [
  'rental_application_screening', 'rental_agreements_handover', 'renter_evaluations',
  'rental_availability_history', 'secure_online_contracts', 'secure_sandbox_checkout',
  'secure_handover_evidence', 'secure_handover_payout', 'secure_return_settlement',
  'secure_dispute_recovery', 'secure_transaction_audit', 'secure_dashboards_analytics',
  'platform_admin_controls', 'platform_admin_workspace', 'secure_financial_center',
  'secure_email_preferences',
]
const plan = names.map(name => {
  const path = 'supabase/proposals/' + name + '.sql'
  const bytes = readFileSync(join(root, path))
  return { path, bytes, sha256: createHash('sha256').update(bytes).digest('hex') }
})
const mode = process.argv[2]
if (process.argv.length !== 3 || !['--plan', '--apply', '--verify'].includes(mode)) {
  console.error('Usage: node scripts/rehearse-local-db.mjs --plan | --apply | --verify')
  process.exit(1)
}
for (const [index, file] of plan.entries()) console.log(index + 1, file.path, file.sha256)
if (mode === '--plan') process.exit(0)

function run(args, input) {
  const result = spawnSync('docker', args, { cwd: root, input, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
  if (result.error) throw new Error('Docker command failed: ' + result.error.message)
  if (result.status !== 0) throw new Error('Docker/psql exited ' + result.status + ': ' + (result.stderr || result.stdout || '').trim())
  return (result.stdout || '').trim()
}
function sql(input) {
  return run(['exec', '-i', container, 'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'postgres'], input)
}
try {
  const config = readFileSync(join(root, 'supabase/config.toml'), 'utf8')
  if (!/^project_id\s*=\s*"erental-rehearsal"\s*$/m.test(config)) throw new Error('Use a dedicated clone with project_id = "erental-rehearsal".')
  if (existsSync(join(root, 'supabase/.temp/project-ref'))) throw new Error('Refusing to use a linked checkout. Use an unlinked disposable clone.')
  if (process.env.DOCKER_HOST || process.env.DOCKER_CONTEXT) throw new Error('Unset Docker host/context overrides and use a local Docker Desktop context.')
  const endpoint = run(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'])
  if (!/^(unix|npipe):\/\//.test(endpoint)) throw new Error('Refusing non-local Docker context.')
  const actualName = run(['inspect', '--format', '{{.Name}}', container])
  if (actualName !== '/' + container) throw new Error('Expected the dedicated local Supabase database container.')
  const history = sql("SELECT version FROM supabase_migrations.schema_migrations ORDER BY version;").split(/\r?\n/)
  const files = readdirSync(join(root, 'supabase/migrations')).filter(f => /^\d{14}_.+\.sql$/.test(f)).sort()
  const base = files.filter(f => versions.includes(f.slice(0, 14)))
  const newer = files.filter(f => !versions.includes(f.slice(0, 14)))
  if (base.map(f => f.slice(0,14)).join(',') !== versions.join(',')) throw new Error('Tracked predecessor migration files differ from the reviewed chain.')
  if (newer.length && (newer.length !== names.length || newer.some((f,i) =>
      f.slice(0,14) <= versions[versions.length-1] ||
      (i>0 && f.slice(0,14) <= newer[i-1].slice(0,14)) ||
      f.slice(15) !== names[i]+'.sql' ||
      !readFileSync(join(root,'supabase/migrations',f)).equals(plan[i].bytes)))) {
    throw new Error('Versioned release files must match all 16 proposal names, order and exact bytes.')
  }
  const full = [...versions, ...newer.map(f=>f.slice(0,14))]
  const baselineOnly = history.join(',') === versions.join(',')
  const replayed = newer.length === names.length && history.join(',') === full.join(',')
  if (mode === '--apply' && newer.length) throw new Error('Versioned files exist. Use a clean local CLI replay, not --apply.')
  if ((mode === '--apply' && !baselineOnly) || (mode === '--verify' && !baselineOnly && !replayed)) throw new Error('Unexpected local migration history. Do not repair history to bypass this check.')
  if (mode === '--verify') console.log(replayed ? 'Verified all 30 versioned migration records and proposal file bytes.' : 'Verifying unversioned proposal rehearsal; not a clean versioned replay.')
  if (mode === '--verify') {
    const output = sql(readFileSync(join(root, 'supabase/review/local_role_funding_smoke.sql')))
    console.log(output)
    if (!output.includes('LOCAL ROLE AND FUNDING SMOKE PASSED (SQL roles; rolled back)')) throw new Error('Smoke test did not report completion.')
    process.exit(0)
  }
  const absent = sql("SELECT (to_regclass('public.rental_agreements') IS NULL AND to_regclass('public.secure_payment_obligations') IS NULL AND to_regclass('public.marketplace_catalog') IS NULL AND to_regclass('public.notification_preferences') IS NULL)::text;")
  if (absent !== 'true') throw new Error('Proposal objects already exist. Use a fresh disposable local reset after saving any local test evidence.')
  for (const [index, file] of plan.entries()) {
    console.log('Applying local proposal ' + (index + 1) + '/' + plan.length + ': ' + file.path)
    // psql stops on first SQL error. Every proposal contains its own transaction.
    // A previously committed proposal remains applied if a later one fails.
    const output = sql(file.bytes)
    if (output) console.log(output)
  }
  const checks = sql(`
    SELECT (to_regclass('public.rental_agreements') IS NOT NULL
      AND to_regclass('public.secure_payment_obligations') IS NOT NULL
      AND to_regclass('public.notification_preferences') IS NOT NULL
      AND to_regclass('public.marketplace_catalog') IS NOT NULL
      AND to_regclass('public.viewing_appointments') IS NOT NULL
      AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='listings' AND column_name='application_requirement_mask')
      AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='categories' AND column_name='active'))::text;
  `)
  if (checks !== 'true') throw new Error('Required schema objects are missing after rehearsal.')
  console.log('LOCAL SCHEMA REHEARSAL PASSED (DDL and catalog presence only).')
  console.log('Next: real Auth/Storage/RLS and simulated transaction tests. Proposals are not versioned migrations yet.')
} catch (error) {
  console.error('LOCAL REHEARSAL STOPPED: ' + error.message)
  console.error('Do not run against a hosted project. Preserve the first error and reset only the disposable stack before retrying.')
  process.exitCode = 1
}
