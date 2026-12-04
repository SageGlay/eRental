import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { apiError, calls, json, mockMarketplace, test } from './fixtures.js'

const monitorPath = '/rest/v1/rpc/admin_automation_overview'
const overview = {
  as_of: '2026-12-04', accounts: 12, suspended: 0, verified: 4, visible_listings: 8,
  listing_reports: 1, user_reports: 2, verification_pending: 1, applications_pending: 3,
  secure_bookings: 4, disputes: 1, handover_pending: 2, return_pending: 1,
  balanced: true, funded: 100000, held: 100000, released: 0, refunded: 0, deducted: 0,
  months: Array.from({ length: 6 }, (_, month) => ({
    month: `2026-0${month + 1}-01`, registrations: 0, applications: 0, listings: 0,
    inquiries: 0, views: 0, rent_funded: 0, rent_released: 0,
  })),
}
const automation = {
  scheduler: {
    status: 'not_configured', last_success_at: '2026-12-04T01:00:00Z', last_failure_at: null,
    last_success_generated: 3, recent_runs: [
      { completed_at: '2026-12-04T01:00:00Z', outcome: 'succeeded', notifications_generated: 3, error_code: null },
    ],
  },
  email: { mode: 'disabled', pending: 2, processing: 0, failed: 1, suppressed: 2, unknown: 0, mock_accepted: 3, provider_accepted: 0 },
  queues: { conversation_reports: 2, review_disputes: 1 },
}

async function admin(page, monitor) {
  return mockMarketplace(page, async (route, { url, method }) => {
    if (method !== 'POST') return false
    if (url.pathname === '/rest/v1/rpc/is_admin') await json(route, true)
    else if (url.pathname === '/rest/v1/rpc/admin_marketplace_overview') await json(route, overview)
    else if (url.pathname === monitorPath) await monitor(route)
    else return false
    return true
  })
}

test('administrators open bounded operational metrics with review links and keyboard access', async ({ page }) => {
  const model = await admin(page, route => json(route, automation))
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto('/admin/workspace')
  const disclosure = page.getByText('Automation monitoring', { exact: true })
  await expect(disclosure).toBeVisible()
  expect(calls(model, monitorPath, 'POST')).toHaveLength(0)
  await disclosure.focus()
  await disclosure.press('Enter')
  const scheduler = page.getByRole('region', { name: 'Rental reminders' })
  await expect(scheduler.getByText('Not configured', { exact: true })).toBeVisible()
  const email = page.getByRole('region', { name: 'Transactional email' })
  await expect(email.getByText('Disabled', { exact: true })).toBeVisible()
  await expect(email.getByText('Provider acceptances in the last 7 days')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Conversation safety reports 2' })).toHaveAttribute('href', '/admin/conversation-reports')
  await expect(page.getByRole('link', { name: 'Review disputes 1' })).toHaveAttribute('href', '/admin/review-disputes')
  expect(calls(model, monitorPath, 'POST')).toHaveLength(1)

  const capture = process.env.ERENTAL_M10_ADMIN_CAPTURES
  if (capture) {
    await mkdir(capture, { recursive: true })
    await page.screenshot({ path: join(capture, 'admin-review-and-automation-light.png'), fullPage: true })
  }
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.setViewportSize({ width: 360, height: 840 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
  if (capture) {
    await disclosure.evaluate(element => {
      element.blur()
      window.scrollBy({ top: element.getBoundingClientRect().top - 98, behavior: 'instant' })
    })
    await page.screenshot({ path: join(capture, 'admin-automation-mobile-dark.png') })
  }
})

test('monitor recovers separately when the optional backend read fails', async ({ page }) => {
  let request = 0
  await admin(page, route => ++request === 1 ? apiError(route) : json(route, automation))
  await page.goto('/admin/workspace')
  await page.getByText('Automation monitoring', { exact: true }).click()
  await expect(page.getByText('Automation status unavailable.', { exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Review queues', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Try again', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Transactional email', exact: true })).toBeVisible()
})

test('a member denied by the admin route never requests automation data', async ({ page }) => {
  const model = await mockMarketplace(page)
  await page.goto('/admin/workspace')
  await expect(page.getByRole('heading', { name: 'Admins only', exact: true })).toBeVisible()
  expect(calls(model, monitorPath, 'POST')).toHaveLength(0)
})
