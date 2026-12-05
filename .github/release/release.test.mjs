import assert from 'node:assert/strict'
import { test } from 'node:test'
import { release, safeJson } from './common.mjs'
import { validateApproval, validateDispatch, validatePredecessor, validateProtection } from './github.mjs'
import { availableRecovery, classifyMigrationState, confirmRecovery, validateDryRun, validateMigrationChain, verifyLedger } from './supabase.mjs'
import { deploymentPreview, legacyAnonKey, siteAssets } from './smoke.mjs'

const dispatch = {
  GITHUB_REPOSITORY: release.repository, GITHUB_REF: 'refs/heads/main',
  GITHUB_WORKFLOW_REF: release.repository + '/.github/workflows/production-preflight.yml@refs/heads/main',
  GITHUB_EVENT_NAME: 'workflow_dispatch', REF_IS_PROTECTED: 'true', GITHUB_RUN_ATTEMPT: '1',
  GITHUB_SHA: release.applicationCommit, RELEASE_SHA: release.applicationCommit,
}

test('only the exact current protected-main commit and matching workflow can dispatch', () => {
  validateDispatch('preflight', dispatch)
  for (const overrides of [
    { GITHUB_REPOSITORY: 'someone/eRental' }, { GITHUB_REF: 'refs/heads/topic' },
    { REF_IS_PROTECTED: 'false' }, { GITHUB_EVENT_NAME: 'pull_request' },
    { RELEASE_SHA: '3629b4b71687fa1e54e22497796023b512196685' },
    { GITHUB_SHA: '3629b4b71687fa1e54e22497796023b512196685' },
    { GITHUB_RUN_ATTEMPT: '2' },
    { GITHUB_WORKFLOW_REF: dispatch.GITHUB_WORKFLOW_REF.replace('preflight', 'database') },
  ]) assert.throws(() => validateDispatch('preflight', { ...dispatch, ...overrides }))
})

test('production requires a PR review rule, a main-only environment and an approval for this run', () => {
  const rules = [{ type: 'pull_request', parameters: { required_approving_review_count: 1 } }]
  const environment = {
    id: 17, name: 'production',
    deployment_branch_policy: { custom_branch_policies: true, protected_branches: false },
    protection_rules: [{ type: 'required_reviewers', reviewers: [{ type: 'User' }] }],
  }
  const policies = { total_count: 1, branch_policies: [{ name: 'main', type: 'branch' }] }
  validateProtection(rules, environment, policies)
  assert.throws(() => validateProtection([], environment, policies), /reviewed pull request/)
  assert.throws(() => validateProtection(rules, { ...environment, protection_rules: [] }), /required reviewers/)
  assert.throws(() => validateProtection(rules, environment, { ...policies, total_count: 2 }), /only from/)
  validateApproval([{ state: 'approved', environments: [{ id: 17, name: 'production' }] }], environment)
  assert.throws(() => validateApproval([{ state: 'pending', environments: [{ id: 17 }] }], environment))
  assert.throws(() => validateApproval([{ state: 'approved', environments: [{ id: 23, name: 'production' }] }], environment))
})

test('database deployment requires a successful protected preflight on the same main commit', async () => {
  const env = { ...dispatch, PREDECESSOR_RUN_ID: '123' }
  const run = {
    workflow_id: 38, event: 'workflow_dispatch', conclusion: 'success', head_branch: 'main',
    head_sha: env.GITHUB_SHA, head_repository: { full_name: release.repository }, run_attempt: 1,
  }
  const steps = [{ name: 'Execute protected release stage', conclusion: 'success' }]
  const mock = (overrides, stageSteps) => async path => {
    if (path.endsWith('/workflows/production-preflight.yml')) return { id: 38 }
    if (path.endsWith('/runs/123')) return { ...run, ...overrides }
    if (path.includes('/jobs?')) return { jobs: [{ conclusion: 'success', steps: stageSteps }] }
    assert.fail('Unexpected GitHub endpoint.')
  }
  await validatePredecessor(mock({}, steps), 'database', env)
  await assert.rejects(validatePredecessor(mock({ head_branch: 'other' }, steps), 'database', env), /exact main revision/)
  await assert.rejects(validatePredecessor(mock({ workflow_id: 39 }, steps), 'database', env), /exact main revision/)
  await assert.rejects(validatePredecessor(mock({}, []), 'database', env), /protected release step/)
  await assert.rejects(validatePredecessor(mock({ head_sha: '3629b4b71687fa1e54e22497796023b512196685' }, steps), 'database', env),
    /exact main revision/)
})

test('approved recovery requires completed managed data and a verified restore point', () => {
  const now = Date.parse('2026-12-05T03:00:00Z')
  const available = availableRecovery({
    backups: [
      { id: 21, status: 'COMPLETED', inserted_at: '2026-12-05T01:00:00Z' },
      { id: 22, status: 'PENDING', inserted_at: '2026-12-05T02:00:00Z' },
      { id: 23, status: 'COMPLETED', inserted_at: '2026-12-06T00:00:00Z' },
    ],
    pitr_enabled: true,
    physical_backup_data: {
      earliest_physical_backup_date_unix: Date.parse('2026-12-04T22:00:00Z') / 1000,
      latest_physical_backup_date_unix: Date.parse('2026-12-05T02:50:00Z') / 1000,
    },
  }, now)
  assert.equal(confirmRecovery(available, 'backup:21', 'true'), '2026-12-05T01:00:00.000Z')
  assert.equal(confirmRecovery(available, 'pitr:2026-12-05T02:40:00Z', 'true'), '2026-12-05T02:40:00.000Z')
  for (const invalid of ['backup:22', 'backup:23', 'pitr:2026-12-05T02:55:00Z', 'pitr:2026-12-03T22:00:00Z']) {
    assert.throws(() => confirmRecovery(available, invalid, 'true'))
  }
  assert.throws(() => confirmRecovery(available, 'backup:21', 'false'), /restore access/)
})

test('migration gates enforce immutable history, exact target, approved checkpoints and ordered pending migrations', () => {
  const previous = Array.from({ length: 36 }, (_, i) => String(i).padStart(14, '0') + '_previous.sql')
  const versions = release.migrations.map(file => file.slice(0, 14))
  validateMigrationChain(previous, [...previous, ...release.migrations], release.migrations)
  assert.throws(() => validateMigrationChain(previous, [...previous, ...release.migrations],
    [...previous.slice(0, 1), ...release.migrations]))

  const old = classifyMigrationState(previous.map(file => file.slice(0, 14)), previous.map(file => file.slice(0, 14)), versions)
  const firstMilestone = classifyMigrationState([...previous.map(file => file.slice(0, 14)), ...versions.slice(0, 5)],
    previous.map(file => file.slice(0, 14)), versions)
  const complete = classifyMigrationState([...previous.map(file => file.slice(0, 14)), ...versions],
    previous.map(file => file.slice(0, 14)), versions)
  assert.equal(old.applied, 0)
  assert.equal(old.pending.length, 15)
  assert.equal(firstMilestone.applied, 5)
  assert.deepEqual(firstMilestone.pending, release.migrations.slice(5))
  assert.equal(complete.applied, 15)
  assert.deepEqual(complete.pending, [])
  for (const count of [1, 4, 6, 14]) {
    assert.throws(() => classifyMigrationState(
      [...previous.map(file => file.slice(0, 14)), ...versions.slice(0, count)],
      previous.map(file => file.slice(0, 14)), versions,
    ), /release checkpoints/)
  }
  assert.throws(() => classifyMigrationState(
    [...previous.map(file => file.slice(0, 14)), '99999999999999_unexpected'],
    previous.map(file => file.slice(0, 14)), versions,
  ), /exact prefix/)

  const valid = { dryRun: true, target: { kind: 'linked', project_ref: release.projectRef },
    migrations: release.migrations, seeds: [], roles: [] }
  validateDryRun(safeJson('Target: linked\n' + JSON.stringify(valid)), release.migrations)
  validateDryRun({ ...valid, migrations: [] }, [])
  for (const overrides of [{ target: { kind: 'linked', project_ref: 'wrong' } },
    { migrations: valid.migrations.slice(1) }, { dryRun: false }, { seeds: ['seed.sql'] }, { roles: ['roles.sql'] }]) {
    assert.throws(() => validateDryRun({ ...valid, ...overrides }, release.migrations))
  }
  verifyLedger({ funding: 5, releases: 2 }, { funding: 6, releases: 2 })
  assert.throws(() => verifyLedger({ funding: 5, releases: 2 }, { funding: 4, releases: 2 }))
})

test('production site evidence trusts the eRental Cloudflare check and relative assets', () => {
  const success = {
    app: { slug: 'cloudflare-workers-and-pages' }, name: 'Cloudflare Pages', conclusion: 'success',
    output: { summary: "[Preview](https://aabbccdd.erental.pages.dev) <a href='https://aabbccdd.erental.pages.dev'>" },
  }
  assert.equal(deploymentPreview([success]), 'https://aabbccdd.erental.pages.dev')
  assert.throws(() => deploymentPreview([{ ...success, app: { slug: 'unknown' } }]))
  assert.equal(deploymentPreview([], true), null)
  assert.throws(() => deploymentPreview([{ ...success, conclusion: 'failure' }], true))
  assert.throws(() => deploymentPreview([{ ...success, output: { summary: 'https://aabbccdd.erental.pages.dev.example.com' } }]))
  assert.deepEqual(siteAssets('<script type="module" crossorigin src="/assets/index-A.js"></script><link rel="stylesheet" href="/assets/index-B.css">'),
    ['/assets/index-A.js', '/assets/index-B.css'])
  assert.throws(() => siteAssets('<script src="https://another.example/assets/x.js"></script>'))
})

test('smoke and gateway checks accept only the approved project public legacy JWT', async () => {
  const token = 'header.' + Buffer.from(JSON.stringify({ ref: release.projectRef, role: 'anon' })).toString('base64url') + '.signature'
  assert.equal(await legacyAnonKey(async () => [{ name: 'anon', type: 'legacy', api_key: token }]), token)
  await assert.rejects(legacyAnonKey(async () => [{ name: 'service_role', type: 'legacy', api_key: token }]))
  const wrong = 'header.' + Buffer.from(JSON.stringify({ ref: release.projectRef, role: 'service_role' })).toString('base64url') + '.signature'
  await assert.rejects(legacyAnonKey(async () => [], wrong))
})
