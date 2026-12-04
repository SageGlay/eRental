import assert from 'node:assert/strict'
import test from 'node:test'
import { automationOverviewData } from '../../src/lib/adminAutomation.js'

function fixture() {
  return {
    scheduler: { status: 'not_configured', last_success_at: null, last_failure_at: null, last_success_generated: null, recent_runs: [] },
    email: { mode: 'disabled', pending: 0, processing: 0, failed: 0, suppressed: 0, unknown: 0, mock_accepted: 0, provider_accepted: 0 },
    queues: { conversation_reports: 0, review_disputes: 0 },
  }
}

test('automation summaries preserve unconfigured and disabled states', () => {
  assert.deepEqual(automationOverviewData(fixture()), fixture())
  assert.throws(() => automationOverviewData({ ...fixture(), email: { ...fixture().email, pending: -1 } }))
  assert.throws(() => automationOverviewData({ ...fixture(), scheduler: { ...fixture().scheduler, status: 'healthy' } }))
})

test('monitor accepts aggregate outcomes and only sanitized run errors', () => {
  const data = fixture()
  data.scheduler.recent_runs = [{ completed_at: '2026-12-04T02:00:00Z', outcome: 'failed', notifications_generated: 0, error_code: '40001' }]
  assert.deepEqual(automationOverviewData(data), data)
  data.scheduler.recent_runs[0].error_code = 'recipient@example.invalid'
  assert.throws(() => automationOverviewData(data))
})
