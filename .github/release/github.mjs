import { git, jsonRequest, release, requireCondition, shaPattern, workflowFiles } from './common.mjs'

const releaseDirectory = '.github/release/'
const workflowPaths = new Set([
  ...Object.values(workflowFiles).map(name => '.github/workflows/' + name),
  '.github/workflows/production-runner.yml',
  '.github/workflows/production-validation.yml',
  'PRODUCTION_RELEASE.md',
])

export function validateDispatch(stage, env) {
  requireCondition(Object.hasOwn(workflowFiles, stage), 'Unsupported production release stage.')
  const workflowRef = release.repository + '/.github/workflows/' + workflowFiles[stage] + '@refs/heads/main'
  requireCondition(env.GITHUB_REPOSITORY === release.repository && env.GITHUB_REF === 'refs/heads/main' &&
    env.GITHUB_WORKFLOW_REF === workflowRef && env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
    env.REF_IS_PROTECTED === 'true' && env.GITHUB_RUN_ATTEMPT === '1',
  'Dispatch a fresh run of the reviewed workflow from protected main.')
  requireCondition(env.RELEASE_SHA === release.reviewedHead && shaPattern.test(env.GITHUB_SHA),
    'The requested release SHA does not match the reviewed manifest.')
}

export function githubClient(token) {
  requireCondition(token, 'The runner GitHub identity is unavailable.')
  const prefix = 'https://api.github.com/repos/' + release.repository
  return (path) => jsonRequest('GitHub release metadata', prefix + path, {
    headers: {
      authorization: 'Bearer ' + token,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
    },
  })
}

export function validateProtection(rules, environment, policies) {
  requireCondition(rules.some(rule => rule.type === 'pull_request' &&
    rule.parameters?.required_approving_review_count >= 1),
  'Main needs an active ruleset that requires a reviewed pull request.')
  requireCondition(environment.name === 'production' && environment.deployment_branch_policy?.custom_branch_policies &&
    !environment.deployment_branch_policy.protected_branches &&
    environment.protection_rules?.some(rule => rule.type === 'required_reviewers' && rule.reviewers?.length > 0),
  'Production needs required reviewers and selected deployment branches.')
  requireCondition(policies.total_count === 1 && policies.branch_policies?.length === 1 &&
    policies.branch_policies[0].name === 'main' && policies.branch_policies[0].type === 'branch',
  'Production must allow deployments only from the main branch.')
}

export function validateApproval(reviews, environment) {
  requireCondition(reviews.some(review => review.state === 'approved' &&
    review.environments?.some(item => item.id === environment.id && item.name === 'production')),
  'This run needs a recorded production environment approval.')
}

async function requireReleaseChecks(api) {
  const { check_runs: checks } = await api('/commits/' + release.reviewedHead + '/check-runs?filter=latest&per_page=100')
  for (const name of ['browser', 'verification-database']) {
    const matches = checks.filter(check => check.app?.slug === 'github-actions' && check.name === name)
    requireCondition(matches.length > 0 && matches.every(check => check.conclusion === 'success'),
      'The reviewed release must pass its existing ' + name + ' checks.')
  }
}

export async function validateGitHub(api, stage, env) {
  validateDispatch(stage, env)
  const [rules, environment, policies, ref, pull] = await Promise.all([
    api('/rules/branches/main'),
    api('/environments/production'),
    api('/environments/production/deployment-branch-policies?per_page=100'),
    api('/git/ref/heads/main'),
    api('/pulls/' + release.pullRequest),
  ])
  validateProtection(rules, environment, policies)
  requireCondition(ref.object?.sha === env.GITHUB_SHA, 'Main advanced. Dispatch from its current revision.')
  requireCondition(pull.head?.sha === release.reviewedHead && pull.base?.ref === 'main' &&
    pull.base?.repo?.full_name === release.repository, 'PR #22 no longer matches the reviewed release.')
  if (stage === 'postmerge-smoke') {
    requireCondition(pull.merged === true && pull.merge_commit_sha === env.GITHUB_SHA,
      'Post-merge smoke requires the reviewed PR merge commit at the tip of main.')
  } else {
    requireCondition(pull.state === 'open' && !pull.merged && pull.mergeable === true,
      'PR #22 must remain open and mergeable for the database-first stages.')
    const changed = git('diff', '--name-only', release.baseline, env.GITHUB_SHA).split('\n').filter(Boolean)
    requireCondition(changed.every(path => path.startsWith(releaseDirectory) || workflowPaths.has(path)),
      'The Milestone 9.2 frontend baseline changed and needs a fresh release review.')
  }
  await requireReleaseChecks(api)
  return environment
}

export async function validatePredecessor(api, stage, env) {
  const priorStage = {
    database: 'preflight', edge: 'database', 'premerge-smoke': 'edge', 'postmerge-smoke': 'premerge-smoke',
  }[stage]
  if (!priorStage) return
  requireCondition(/^[1-9]\d{0,19}$/.test(env.PREDECESSOR_RUN_ID ?? ''), 'Enter a successful prerequisite run ID.')
  const id = env.PREDECESSOR_RUN_ID
  const workflow = await api('/actions/workflows/' + workflowFiles[priorStage])
  const run = await api('/actions/runs/' + id)
  requireCondition(run.workflow_id === workflow.id && run.event === 'workflow_dispatch' && run.conclusion === 'success' &&
    run.head_branch === 'main' && run.run_attempt === 1 && run.head_repository?.full_name === release.repository &&
    shaPattern.test(run.head_sha), 'The prerequisite run is not a successful first attempt on trusted main.')
  const { jobs } = await api('/actions/runs/' + id + '/jobs?filter=latest&per_page=100')
  requireCondition(jobs.some(job => job.conclusion === 'success' &&
    job.steps?.some(step => step.name === 'Execute protected release stage' && step.conclusion === 'success')),
  'The prerequisite run did not execute its protected release step.')
  if (stage === 'postmerge-smoke') {
    requireCondition(run.display_title === 'Production smoke (premerge-smoke)' &&
      git('merge-base', run.head_sha, env.GITHUB_SHA) === run.head_sha &&
      git('diff', '--name-only', run.head_sha, env.GITHUB_SHA, '--', releaseDirectory,
        ...workflowPaths).length === 0, 'The pre-merge smoke or its reviewed release code could not be verified.')
  } else {
    requireCondition(run.head_sha === env.GITHUB_SHA, 'The prerequisite run belongs to a different main revision.')
  }
}
