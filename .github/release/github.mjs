import { git, jsonRequest, release, requireCondition, shaPattern, workflowFiles } from './common.mjs'

export function validateDispatch(stage, env) {
  requireCondition(Object.hasOwn(workflowFiles, stage), 'Unsupported production release stage.')
  const workflowRef = release.repository + '/.github/workflows/' + workflowFiles[stage] + '@refs/heads/main'
  requireCondition(env.GITHUB_REPOSITORY === release.repository && env.GITHUB_REF === 'refs/heads/main' &&
    env.GITHUB_WORKFLOW_REF === workflowRef && env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
    env.REF_IS_PROTECTED === 'true' && env.GITHUB_RUN_ATTEMPT === '1',
  'Dispatch a fresh run of the reviewed workflow from protected main.')
  requireCondition(shaPattern.test(env.GITHUB_SHA ?? '') && env.RELEASE_SHA === env.GITHUB_SHA,
    'The release SHA must exactly match the current main revision.')
}

export function githubClient(token) {
  requireCondition(token, 'The runner GitHub identity is unavailable.')
  const prefix = 'https://api.github.com/repos/' + release.repository
  return path => jsonRequest('GitHub release metadata', prefix + path, {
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

async function requireReleaseChecks(api, sha) {
  const { check_runs: checks } = await api('/commits/' + sha + '/check-runs?filter=latest&per_page=100')
  for (const name of ['browser', 'verification-database']) {
    const matches = checks.filter(check => check.app?.slug === 'github-actions' && check.name === name)
    requireCondition(matches.length > 0 && matches.every(check => check.conclusion === 'success'),
      'The current main revision must pass its existing ' + name + ' checks.')
  }
}

export async function validateGitHub(api, stage, env) {
  validateDispatch(stage, env)
  const [rules, environment, policies, ref] = await Promise.all([
    api('/rules/branches/main'),
    api('/environments/production'),
    api('/environments/production/deployment-branch-policies?per_page=100'),
    api('/git/ref/heads/main'),
  ])
  validateProtection(rules, environment, policies)
  requireCondition(ref.object?.sha === env.GITHUB_SHA, 'Main advanced. Dispatch from its current revision.')
  try {
    git('merge-base', '--is-ancestor', release.applicationCommit, env.GITHUB_SHA)
  } catch {
    throw new Error('Main no longer contains the reviewed application release baseline.')
  }
  await requireReleaseChecks(api, env.GITHUB_SHA)
  return environment
}

export async function validatePredecessor(api, stage, env) {
  const priorStage = { database: 'preflight', edge: 'database', smoke: 'edge' }[stage]
  if (!priorStage) return
  requireCondition(/^[1-9]\\d{0,19}$/.test(env.PREDECESSOR_RUN_ID ?? ''),
    'Enter a successful prerequisite run ID.')
  const id = env.PREDECESSOR_RUN_ID
  const workflow = await api('/actions/workflows/' + workflowFiles[priorStage])
  const run = await api('/actions/runs/' + id)
  requireCondition(run.workflow_id === workflow.id && run.event === 'workflow_dispatch' &&
    run.conclusion === 'success' && run.head_branch === 'main' && run.run_attempt === 1 &&
    run.head_repository?.full_name === release.repository && run.head_sha === env.GITHUB_SHA,
  'The prerequisite run is not a successful first attempt on this exact main revision.')
  const { jobs } = await api('/actions/runs/' + id + '/jobs?filter=latest&per_page=100')
  requireCondition(jobs.some(job => job.conclusion === 'success' &&
    job.steps?.some(step => step.name === 'Execute protected release stage' && step.conclusion === 'success')),
  'The prerequisite run did not execute its protected release step.')
}
