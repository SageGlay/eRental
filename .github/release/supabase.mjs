import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { git, jsonRequest, release, requireCondition, safeJson, sameList } from './common.mjs'

const migrationDirectory = 'supabase/migrations/'
const functionDirectory = 'supabase/functions/erental-transactional-email/'
const catalogSql = readFileSync(new URL('./catalog.sql', import.meta.url), 'utf8')
const afterSql = readFileSync(new URL('./post-migration.sql', import.meta.url), 'utf8')
const securitySql = readFileSync(new URL('./post-release.sql', import.meta.url), 'utf8')
const cronSql = "SELECT count(*) AS active_jobs FROM cron.job WHERE active AND database = current_database() AND (jobname = 'erental-rental-reminders' OR command ~* '(enqueue_secure_payment_reminders|run_rental_reminders|erental-transactional-email)');"

export function validateMigrationChain(previous, approved, changed) {
  requireCondition(previous.length === release.baselineMigrationCount &&
    previous.every(file => /^\d{14}_[a-z0-9_]+\.sql$/.test(file)) &&
    release.migrations.every(file => /^\d{14}_[a-z0-9_]+\.sql$/.test(file)) &&
    sameList(approved, [...previous, ...release.migrations]) && sameList(changed, release.migrations),
  'The release source no longer matches the reviewed migration chain.')
}

export function validateMigrationContents(file, bytes) {
  const actual = createHash('sha256').update(bytes).digest('hex')
  requireCondition(actual === release.migrationHashes[file],
    'The SQL contents differ from the reviewed migration: ' + file)
}

export function stageRelease(runnerTemp, sourceSha) {
  requireCondition(runnerTemp?.startsWith('/') && /^[a-f0-9]{40}$/.test(sourceSha),
    'The hosted runner directory or reviewed source commit is invalid.')
  try {
    git('merge-base', '--is-ancestor', release.baseline, sourceSha)
  } catch {
    throw new Error('The source commit does not contain the reviewed application release.')
  }
  const names = revision => git('ls-tree', '-r', '--name-only', revision, '--', migrationDirectory)
    .split('\n').filter(Boolean).map(path => path.slice(migrationDirectory.length))
  const previous = names(release.baseline)
  const approved = names(sourceSha)
  const changed = git('diff', '--name-only', release.baseline, sourceSha, '--', migrationDirectory)
    .split('\n').filter(Boolean).map(path => path.slice(migrationDirectory.length))
  validateMigrationChain(previous, approved, changed)

  const readSource = path => execFileSync('git', ['show', sourceSha + ':' + path],
    { stdio: ['ignore', 'pipe', 'pipe'], timeout: 15_000 })
  const reviewedSql = new Map()
  for (const file of release.migrations) {
    const path = migrationDirectory + file
    const bytes = readSource(path)
    validateMigrationContents(file, bytes)
    reviewedSql.set(path, bytes)
  }
  const workdir = mkdtempSync(join(runnerTemp, 'erental-reviewed-'))
  try {
    for (const directory of [migrationDirectory, functionDirectory]) mkdirSync(join(workdir, directory), { recursive: true })
    for (const path of [...approved.map(name => migrationDirectory + name),
      ...release.workerFiles.map(name => functionDirectory + name)]) {
      const bytes = reviewedSql.get(path) ?? readSource(path)
      writeFileSync(join(workdir, path), bytes, { mode: 0o600 })
    }
    writeFileSync(join(workdir, 'supabase/config.toml'),
      'project_id = "erental-production-release"\n[functions.erental-transactional-email]\nverify_jwt = true\n',
      { mode: 0o600 })
    return {
      workdir,
      predecessorVersions: previous.map(name => name.slice(0, 14)),
      releaseVersions: release.migrations.map(name => name.slice(0, 14)),
    }
  } catch {
    rmSync(workdir, { recursive: true, force: true })
    throw new Error('Could not stage the verified SQL and worker files.')
  }
}

export function supabaseOperation(workdir, env) {
  const bin = fileURLToPath(new URL('./tools/node_modules/.bin/supabase', import.meta.url))
  const cliEnvironment = {
    PATH: env.PATH,
    HOME: env.HOME,
    SUPABASE_ACCESS_TOKEN: env.SUPABASE_ACCESS_TOKEN,
    SUPABASE_DB_PASSWORD: env.SUPABASE_DB_PASSWORD,
    SUPABASE_TELEMETRY_DISABLED: '1',
  }
  return (label, args) => {
    try {
      return execFileSync(bin, [...args, '--workdir', workdir], {
        cwd: workdir, env: cliEnvironment, encoding: 'utf8', timeout: 1_800_000,
        stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 2_000_000,
      })
    } catch (error) {
      const code = String(error.stderr ?? '').match(/"code"\s*:\s*"([A-Z][a-zA-Z0-9]{1,60}Error)"/)?.[1]
      throw new Error(label + ' failed' + (code ? ' (' + code + ').' : '.'))
    }
  }
}

export function managementClient(env) {
  requireCondition(env.SUPABASE_PROJECT_REF === release.projectRef, 'The GitHub project variable differs from the approved target.')
  requireCondition(env.SUPABASE_ACCESS_TOKEN?.trim() && env.SUPABASE_DB_PASSWORD?.trim(),
    'Provision the Supabase credentials in the protected production environment.')
  const endpoint = 'https://api.supabase.com/v1/projects/' + release.projectRef
  return (name, path = '') => jsonRequest(name, endpoint + path, {
    headers: { authorization: 'Bearer ' + env.SUPABASE_ACCESS_TOKEN },
  })
}

function timestamp(value) {
  if (typeof value !== 'string') return NaN
  return Date.parse(value)
}

export function availableRecovery(backupData, now = Date.now()) {
  const completed = (backupData.backups ?? []).filter(backup => backup.status === 'COMPLETED' &&
    /^[1-9]\d*$/.test(String(backup.id)) && timestamp(backup.inserted_at) <= now)
  const physical = backupData.physical_backup_data
  const earliest = physical?.earliest_physical_backup_date_unix * 1000
  const latest = physical?.latest_physical_backup_date_unix * 1000
  const pitr = backupData.pitr_enabled === true && Number.isFinite(earliest) && earliest > 0 &&
    Number.isFinite(latest) && earliest <= latest && latest <= now ? { earliest, latest } : null
  return { completed, pitr }
}

export function confirmRecovery(available, selection, attested) {
  requireCondition(attested === 'true', 'Confirm restore access and acceptable data loss for this recovery point.')
  const backup = available.completed.find(row => 'backup:' + row.id === selection)
  if (backup) return new Date(backup.inserted_at).toISOString()
  const match = /^pitr:(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ)$/.exec(selection)
  const requested = timestamp(match?.[1])
  requireCondition(available.pitr && requested >= available.pitr.earliest && requested <= available.pitr.latest &&
    new Date(requested).toISOString().replace('.000Z', 'Z') === match[1],
  'Select a completed backup ID or a UTC point inside the current PITR window.')
  return new Date(requested).toISOString()
}

function query(cli, sql) {
  const result = safeJson(cli('Read-only production catalog query', [
    'db', 'query', '--remote', '--read-only', '--output-format', 'json', sql,
  ]))
  requireCondition(Array.isArray(result.rows) && result.rows.length === 1, 'Expected one catalog result row.')
  return result.rows[0]
}

export function classifyMigrationState(actualVersions, baselineVersions, releaseVersions) {
  requireCondition(Array.isArray(actualVersions) && baselineVersions.length === release.baselineMigrationCount &&
    releaseVersions.length === release.migrations.length,
    'The hosted or reviewed migration version list is incomplete.')
  const fullChain = [...baselineVersions, ...releaseVersions]
  requireCondition(actualVersions.length >= baselineVersions.length &&
    actualVersions.length <= fullChain.length &&
    sameList(actualVersions, fullChain.slice(0, actualVersions.length)),
  'Hosted migration history is not an exact prefix of the reviewed release chain.')
  const applied = actualVersions.length - baselineVersions.length
  requireCondition(release.allowedAppliedCounts.includes(applied),
    'Hosted migration history is between approved release checkpoints. Stop for manual recovery review.')
  return { applied, pending: release.migrations.slice(applied) }
}

export function validateCatalog(catalog, expectedVersions, hasNotificationProjection) {
  requireCondition(catalog.read_only === true && sameList(catalog.versions, expectedVersions),
    'Hosted migration history differs from the expected ordered versions.')
  requireCondition(catalog.publication_ok === true && catalog.notification_rls === true &&
    catalog.recipient_policy_ok === true && catalog.notification_grants_ok === true &&
    catalog.old_rpc_grants_ok === true && catalog.filtered_notifications === false,
  'The Realtime, RLS or public RPC catalog differs from the reviewed baseline.')
  const columnsMatch = sameList(catalog.notification_columns, ['id', 'recipient_id', 'read_at'])
  requireCondition(hasNotificationProjection ? columnsMatch : catalog.notification_columns === null,
    'The notification Realtime column projection is unexpected.')
}

export function validateDryRun(result, expectedMigrations) {
  requireCondition(result.dryRun === true && result.target?.kind === 'linked' &&
    result.target?.project_ref === release.projectRef && sameList(result.migrations, expectedMigrations) &&
    sameList(result.seeds, []) && sameList(result.roles, []),
  'The dry run did not match the approved project and migration order.')
}

export function validateAutomation(status) {
  requireCondition(status.reminders_enabled === false && status.delivery_mode === 'disabled' &&
    status.consent_default_off === true && status.private_tables_ok === true &&
    status.member_rpcs_ok === true && status.operator_rpcs_ok === true,
  'The upgraded database does not match disabled automation or expected access grants.')
}

export function validateReleaseSecurity(status, complete = true) {
  requireCondition(status.owner_drafts_private_ok === true && status.owner_drafts_policy_ok === true &&
    status.owner_draft_rpcs_ok === true && status.support_tables_private_ok === true &&
    status.support_policy_ok === true && status.support_rpc_ok === true &&
    status.owner_portfolio_rpc_ok === true && status.timeline_rpc_ok === true &&
    status.quote_rpc_ok === true && (!complete || status.qa_rpcs_ok === true),
  'The upgraded database does not match private owner/support data or expected RPC grants.')
}

export function inspectDatabase(cli, predecessorVersions, requireComplete = false) {
  cli('List migrations on the linked production project', ['migration', 'list', '--remote'])
  const catalog = query(cli, catalogSql)
  const state = classifyMigrationState(
    catalog.versions, predecessorVersions, release.migrations.map(file => file.slice(0, 14)),
  )
  const expectedVersions = [...predecessorVersions, ...release.migrations
    .slice(0, state.applied).map(file => file.slice(0, 14))]
  validateCatalog(catalog, expectedVersions, true)
  if (catalog.has_cron) {
    requireCondition(Number(query(cli, cronSql).active_jobs) === 0,
      'A related production Cron job is active and needs a separate operator review.')
  }
  validateDryRun(safeJson(cli('Preview migrations without Vault writes',
    ['db', 'push', '--remote', '--dry-run', '--skip-vault', '--output-format', 'json'])), state.pending)
  validateAutomation(query(cli, afterSql))
  validateReleaseSecurity(query(cli, securitySql), state.applied === release.migrations.length)
  if (requireComplete) {
    requireCondition(state.applied === release.migrations.length,
      'The complete reviewed migration chain has not been applied.')
  }
  return { ...catalog, migrationState: state }
}

export function verifyLedger(before, after) {
  requireCondition(Number.isSafeInteger(before?.funding) && Number.isSafeInteger(before?.releases) &&
    Number.isSafeInteger(after?.funding) && Number.isSafeInteger(after?.releases) &&
    after.funding >= before.funding && after.releases >= before.releases,
  'Existing immutable funding or release row counts decreased. Keep the frontend release on hold.')
}
