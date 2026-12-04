export const schedulerLabels = {
  not_configured: 'Not configured', paused: 'Paused', needs_review: 'Needs review',
  awaiting_run: 'Waiting for first run', stale: 'Run overdue', running: 'Running',
}

export const deliveryModeLabels = {
  disabled: 'Disabled', mock: 'Mock', provider_test: 'Provider test', real: 'Real delivery',
}

export const emailMetrics = {
  pending: 'Pending jobs', processing: 'Processing', failed: 'Failed in the last 7 days',
  suppressed: 'Suppressed in the last 7 days', unknown: 'Unknown outcome',
  mock_accepted: 'Mock acceptances in the last 7 days', provider_accepted: 'Provider acceptances in the last 7 days',
}

export const runLabels = { succeeded: 'Succeeded', failed: 'Failed', disabled: 'Disabled', busy: 'Another run is active' }

const count = value => Number.isSafeInteger(value) && value >= 0
const stamp = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT/.test(value) && Number.isFinite(Date.parse(value))
const optionalStamp = value => value === null || stamp(value)

export function automationOverviewData(data) {
  const { scheduler, email, queues } = data || {}
  if (!scheduler || !Object.hasOwn(schedulerLabels, scheduler.status) ||
      !optionalStamp(scheduler.last_success_at) || !optionalStamp(scheduler.last_failure_at) ||
      (scheduler.last_success_at === null ? scheduler.last_success_generated !== null : !count(scheduler.last_success_generated)) ||
      !Array.isArray(scheduler.recent_runs) || scheduler.recent_runs.length > 5 ||
      scheduler.recent_runs.some(run => !run || !stamp(run.completed_at) || !Object.hasOwn(runLabels, run.outcome) ||
        !count(run.notifications_generated) || (run.error_code !== null && !/^[A-Z0-9]{5}$/.test(run.error_code))) ||
      !email || !Object.hasOwn(deliveryModeLabels, email.mode) || !Object.keys(emailMetrics).every(key => count(email[key])) ||
      !count(queues?.conversation_reports) || !count(queues?.review_disputes)) {
    throw new Error('Automation status unavailable.')
  }
  return { scheduler, email, queues }
}
