import { randomBytes } from 'node:crypto'
import { appendFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { githubClient, validateApproval, validateGitHub, validatePredecessor } from './github.mjs'
import { availableRecovery, confirmRecovery, inspectDatabase, managementClient, stageRelease,
  supabaseOperation, verifyLedger } from './supabase.mjs'
import { checkLiveSite, legacyAnonKey, smokeProduction, verifyDeploymentOrder, verifyPublicApi, verifyWorker } from './smoke.mjs'
import { release, requireCondition } from './common.mjs'

function summary(message) {
  console.log(message)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, message + '\n\n')
}

async function deployWorker(cli, management, anon, workdir) {
  const workerToken = randomBytes(32).toString('hex')
  const secretFile = join(workdir, 'worker.env')
  writeFileSync(secretFile, 'ERENTAL_EMAIL_DELIVERY_MODE=disabled\nERENTAL_EMAIL_WORKER_TOKEN=' + workerToken + '\n',
    { flag: 'wx', mode: 0o600 })
  try {
    cli('Set the disabled mode and independent worker secret', [
      'secrets', 'set', '--remote', '--env-file', secretFile, '--yes',
    ])
  } finally {
    rmSync(secretFile, { force: true })
  }
  cli('Deploy only the transactional email function with JWT verification', [
    'functions', 'deploy', 'erental-transactional-email', '--remote', '--use-api', '--yes',
  ])
  await verifyWorker(management, anon, workerToken)
  summary('The transactional email worker is active behind gateway JWT verification and reported disabled with zero claims.')
}

async function main() {
  const [mode] = process.argv.slice(2)
  const env = process.env
  const stage = env.RELEASE_STAGE
  requireCondition(mode === 'guard' || mode === 'execute', 'Invalid release runner mode.')
  const api = githubClient(env.GITHUB_TOKEN)
  const environment = await validateGitHub(api, stage, env)
  await validatePredecessor(api, stage, env)
  if (mode === 'guard') return

  requireCondition(/^[1-9]\d{0,19}$/.test(env.GITHUB_RUN_ID ?? ''), 'The release run ID is missing.')
  validateApproval(await api('/actions/runs/' + env.GITHUB_RUN_ID + '/approvals'), environment)
  const live = await checkLiveSite(api, env.GITHUB_SHA, { allowBaseline: stage !== 'smoke' })
  const management = managementClient(env)
  const project = await management('Confirm the hosted Supabase project')
  requireCondition(project.ref === release.projectRef && project.status === 'ACTIVE_HEALTHY',
    'Supabase did not confirm the exact hosted project in healthy status.')
  const anon = await legacyAnonKey(management, env.SUPABASE_ANON_KEY || undefined)
  await verifyPublicApi(anon)
  const staged = stageRelease(env.RUNNER_TEMP, env.GITHUB_SHA)
  try {
    const cli = supabaseOperation(staged.workdir, env)
    requireCondition(cli('Check the locked Supabase CLI', ['--version']).trim() === '3.5.0',
      'Supabase CLI must be exactly 3.5.0.')
    cli('Link isolated release to the verified Supabase project', ['link', '--project-ref', release.projectRef])
    const requireComplete = stage === 'edge' || stage === 'smoke'
    const before = inspectDatabase(cli, staged.predecessorVersions, requireComplete)
    verifyDeploymentOrder(live.revision, before.migrationState.pending)

    if (stage === 'preflight' || stage === 'database' || stage === 'edge') {
      const recovery = availableRecovery(await management('Read current managed backup and PITR metadata', '/database/backups'))
      requireCondition(recovery.completed.length > 0 || recovery.pitr,
        'No current managed recovery evidence is available.')
      if (stage === 'preflight') {
        for (const backup of recovery.completed.slice(0, 10)) {
          summary('Completed recovery candidate backup:' + backup.id + ' at ' +
            new Date(backup.inserted_at).toISOString())
        }
        if (recovery.pitr) summary('Reported PITR window ' + new Date(recovery.pitr.earliest).toISOString() +
          ' through ' + new Date(recovery.pitr.latest).toISOString())
        summary('Hosted schema checkpoint: ' + before.migrationState.applied + ' of ' +
          release.migrations.length + ' release migrations applied.')
        summary('Pending migrations in exact order: ' +
          (before.migrationState.pending.length ? before.migrationState.pending.join(', ') : 'none'))
        summary('DDL table sizes in bytes ' + Object.entries(before.ddl_target_bytes ?? {})
          .map(([table, bytes]) => table + '=' + bytes).join(', '))
        return
      }
      const point = confirmRecovery(recovery, env.RECOVERY_POINT ?? '', env.RESTORE_VERIFIED)
      summary('The approved recovery point at ' + point + ' is still available.')
    }

    if (stage === 'database') {
      await validateGitHub(api, stage, env)
      if (before.migrationState.pending.length) {
        const currentLive = await checkLiveSite(api, env.GITHUB_SHA, { allowBaseline: true })
        verifyDeploymentOrder(currentLive.revision, before.migrationState.pending)
        cli('Apply only the exact pending reviewed migrations without Vault updates', [
          'db', 'push', '--remote', '--skip-vault', '--yes',
        ])
      } else {
        summary('The complete migration chain is already present; no database write was needed.')
      }
      const after = inspectDatabase(cli, staged.predecessorVersions, true)
      verifyLedger(before.ledger, after.ledger)
      const total = release.baselineMigrationCount + release.migrations.length
      summary('Verified all ' + total + ' migrations, no pending versions, preserved immutable funding and release counts, and disabled automation.')
      return
    }

    if (stage === 'edge') {
      await validateGitHub(api, stage, env)
      await deployWorker(cli, management, anon, staged.workdir)
      return
    }

    requireCondition(stage === 'smoke', 'Unsupported production release stage.')
    await verifyWorker(management, anon)
    await smokeProduction(env, anon, true, live.assets)
    summary('The verified production frontend, participant boundaries, fixed-term rental, Action Center, and reconciled ledger passed smoke checks.')
  } finally {
    rmSync(staged.workdir, { recursive: true, force: true })
  }
}

try {
  await main()
} catch (error) {
  if (error instanceof Error && error.constructor === Error) console.error(error.message)
  else console.error('Production verification stopped on an unexpected response.')
  process.exitCode = 1
}
