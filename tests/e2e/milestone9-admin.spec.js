import { expect } from '@playwright/test'
import { apiError, calls, json, mockMarketplace, OWNER_ID, test, USER_ID } from './fixtures.js'

const BOOKING = 'b0000000-0000-4000-8000-000000000001'
const EVIDENCE = 'a0000000-0000-4000-8000-000000000001'
const handover = {
  id: EVIDENCE, booking_id: BOOKING, title: 'Weekend camera kit', condition: 'good',
  start_date: '2026-12-06', end_date: '2026-12-09', notes: 'Spare battery included.',
  renter_ack_at: '2026-12-06T01:20:00Z', owner_confirmed_at: '2026-12-06T01:24:00Z',
  review_status: 'pending', due_releases: [{ id: 'installment-1', installment_no: 1, amount_centavos: 25000 }],
}

const overview = {
  as_of: '2026-12-02', accounts: 38, suspended: 2, verified: 14, visible_listings: 26,
  listing_reports: 3, user_reports: 1, verification_pending: 5, applications_pending: 8,
  secure_bookings: 9, disputes: 2, handover_pending: 3, return_pending: 1,
  balanced: false, funded: null, released: null, held: null, refunded: null, deducted: null,
  months: Array.from({ length: 6 }, (_, index) => ({
    month: '2026-0' + (index + 1) + '-01',
    registrations: 4, applications: 2, listings: 1, inquiries: 1, views: 10,
    rent_funded: null, rent_released: null,
  })),
}

function adminFixture(page, handlers, sessionTime = Date.now()) {
  return mockMarketplace(page, async (route, { url, method }) => {
    if (method === 'OPTIONS') return false
    if (url.pathname === '/rest/v1/rpc/is_admin') {
      await json(route, true)
      return true
    }
    const handler = handlers[url.pathname]
    if (!handler) return false
    await handler(route, route.request().postDataJSON())
    return true
  }, { sessionTime })
}

test('admin workspace fits seven viewport widths and withholds unreconciled financial totals', async ({ page }) => {
  await adminFixture(page, { '/rest/v1/rpc/admin_marketplace_overview': route => json(route, overview) })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/admin/workspace')
  await expect(page.getByRole('heading', { name: 'Platform administration' })).toBeVisible()
  await expect(page.getByRole('alert')).toHaveText('Ledger reconciliation required; all monetary totals withheld.')
  const financial = page.getByRole('region', { name: 'Rental funding and settlement' })
  await expect(financial.getByText('Withheld', { exact: true })).toHaveCount(5)
  const nav = page.getByRole('navigation', { name: 'Administration', exact: true })
  await expect(nav.getByRole('link', { name: 'Management workspace' })).toHaveAttribute('aria-current', 'page')
  await expect(nav.locator('.admin-section-nav__desktop [aria-current]')).toHaveCount(1)
  await page.getByRole('button', { name: 'Overview', exact: true }).click()
  await expect(financial.getByText('Withheld', { exact: true })).toHaveCount(5)
  for (const width of [360, 390, 768, 1024, 1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  }
})

test('mobile admin navigation supports keyboard selection and closes on route change', async ({ page }) => {
  await adminFixture(page, {
    '/rest/v1/rpc/admin_marketplace_overview': route => json(route, overview),
    '/rest/v1/rpc/secure_handover_queue': route => json(route, [handover]),
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await page.goto('/admin/workspace')
  const nav = page.getByRole('navigation', { name: 'Administration', exact: true })
  const summary = nav.locator('summary')
  const handovers = nav.getByRole('link', { name: 'Handover verification' })
  await expect(handovers).toBeHidden()
  await summary.focus()
  await summary.press('Enter')
  await expect(handovers).toBeVisible()
  await handovers.focus()
  await handovers.press('Enter')
  await expect(page.getByRole('heading', { name: 'Handover verification' })).toBeVisible()
  await expect(summary).toContainText('Handover verification')
  await expect(handovers).toBeHidden()
  await expect(page.getByRole('heading', { name: handover.title })).toBeVisible()
  await expect(page.getByRole('main')).toBeFocused()
  await summary.focus()
  await summary.press('Enter')
  await handovers.focus()
  await handovers.press('Enter')
  await expect(handovers).toBeHidden()
  await expect(summary).toBeFocused()
})

test('keyboard pagination focuses the queue heading when records change', async ({ page }) => {
  await adminFixture(page, {
    '/rest/v1/rpc/secure_handover_queue': (route, body) => json(route, body.p_page === 0
      ? Array.from({ length: 25 }, (_, index) => ({ ...handover, id: 'fixture-' + index })) : []),
  })
  await page.goto('/admin/handovers')
  const navigation = page.getByRole('navigation', { name: 'Record pages' })
  const next = navigation.getByRole('button', { name: 'Next' })
  await next.focus()
  await next.press('Enter')
  await expect(page.getByRole('heading', { name: 'Handover verification' })).toBeFocused()
  await expect(navigation.getByRole('status')).toHaveText('Page 2')
})

test('handover approval still requires confirmation and a reason', async ({ page }) => {
  let reviewed = false
  const approval = '/rest/v1/rpc/review_secure_handover'
  const model = await adminFixture(page, {
    '/rest/v1/rpc/secure_handover_queue': route => json(route, reviewed ? [] : [handover]),
    [approval]: route => { reviewed = true; return json(route, null) },
  })
  await page.goto('/admin/handovers')
  await page.getByRole('button', { name: 'Approve and record initial release' }).click()
  const dialog = page.getByRole('dialog', { name: 'Confirm administrative decision' })
  const record = dialog.getByRole('button', { name: 'Record decision' })
  await expect(dialog).toContainText('The deposit remains held.')
  await record.click()
  await expect(dialog.getByRole('alert')).toHaveText('Enter a reason of up to 1,000 characters.')
  expect(calls(model, approval, 'POST')).toHaveLength(0)
  await dialog.getByRole('textbox', { name: 'Decision reason (required)' }).fill('  Verified both confirmations.  ')
  await record.click()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('heading', { name: 'No submissions on this page' })).toBeVisible()
  expect(calls(model, approval, 'POST').map(call => call.body)).toEqual([{
    p_booking: BOOKING, p_evidence: EVIDENCE, p_decision: 'approved', p_reason: 'Verified both confirmations.',
  }])
})

test('account restriction sends a reason only after the administrator confirms', async ({ page }) => {
  let restricted = false
  const restriction = '/rest/v1/rpc/admin_account_action'
  const model = await adminFixture(page, {
    '/rest/v1/rpc/admin_marketplace_rows': route => json(route, [{
      id: OWNER_ID, display_name: 'Fixture account', account_type: 'individual',
      created_at: '2026-01-01', administrator: false, suspended: restricted,
    }]),
    [restriction]: route => { restricted = true; return json(route, null) },
  })
  await page.goto('/admin/workspace?section=accounts')
  await page.getByRole('button', { name: 'Restrict new marketplace activity' }).click()
  const dialog = page.getByRole('dialog', { name: 'Restrict new marketplace activity' })
  const record = dialog.getByRole('button', { name: 'Record decision' })
  await record.click()
  await expect(dialog.getByRole('alert')).toHaveText('Enter a reason of up to 1000 characters.')
  expect(calls(model, restriction, 'POST')).toHaveLength(0)
  await dialog.getByRole('textbox', { name: 'Reason (required)' }).fill('Confirmed repeated listing violations.')
  await record.click()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('button', { name: 'Reinstate marketplace activity' })).toBeVisible()
  expect(calls(model, restriction, 'POST').map(call => call.body)).toEqual([{
    p_user: OWNER_ID, p_action: 'suspend', p_reason: 'Confirmed repeated listing violations.',
  }])
})

test('failed security queue can be retried in Filipino', async ({ page }) => {
  let nextFails = true
  await page.addInitScript(() => localStorage.setItem('erental-locale', 'fil'))
  await adminFixture(page, {
    '/rest/v1/rpc/secure_handover_queue': route => {
      if (!nextFails) return json(route, [])
      nextFails = false
      return apiError(route)
    },
  })
  await page.goto('/admin/handovers')
  await expect(page.getByRole('alert')).toContainText('Hindi mabuksan ang listahan ng ebidensya.')
  await page.locator('.load-error button').click()
  await expect(page.getByRole('heading', { name: 'Walang naisumite sa pahinang ito' })).toBeVisible()
})

test('direct access to admin routes still requires the administrator role', async ({ page }) => {
  const model = await mockMarketplace(page)
  for (const route of ['/admin/workspace', '/admin/handovers', '/admin/settlements', '/admin/transactions/disputes']) {
    await page.goto(route)
    await expect(page.getByRole('heading', { name: 'Admins only' })).toBeVisible()
  }
  const administratorQueues = ['/admin_marketplace_overview', '/secure_handover_queue', '/secure_settlement_queue', '/secure_dispute_queue']
  expect(model.calls.filter(call => administratorQueues.some(queue => call.path.endsWith(queue)))).toEqual([])
})

test('settlement keeps a disputed deduction locked to zero', async ({ page }) => {
  const time = new Date('2026-12-09T01:00:00Z')
  await page.clock.install({ time })
  let recorded = false
  const settlement = '/rest/v1/rpc/finalize_secure_transaction'
  const model = await adminFixture(page, {
    '/rest/v1/rpc/secure_settlement_queue': route => json(route, recorded ? [] : [{
      booking_id: BOOKING, title: 'Weekend camera kit', end_date: '2026-12-09', funded: 50000, released: 25000,
      pending_attempts: 0,
      return_record: { condition: 'good', notes: 'Camera returned.', claim_centavos: 7000, renter_response: 'dispute' },
    }]),
    [settlement]: route => { recorded = true; return json(route, null) },
  }, time.getTime())
  await page.goto('/admin/settlements')
  await page.getByRole('button', { name: 'Review return settlement' }).click()
  const dialog = page.getByRole('dialog', { name: 'Confirm final sandbox settlement' })
  const deduction = dialog.getByRole('spinbutton', { name: 'Approved deduction (PHP, zero for full refund)' })
  await expect(deduction).toBeDisabled()
  await expect(deduction).toHaveValue('0')
  await dialog.getByRole('textbox', { name: 'Decision reason (required)' }).fill('Recorded the disputed claim and full deposit refund.')
  await dialog.getByRole('button', { name: 'Finalize simulated settlement' }).click()
  await expect(dialog).toBeHidden()
  expect(calls(model, settlement, 'POST').map(call => call.body)).toEqual([{
    p_booking: BOOKING, p_outcome: 'completed', p_deduction: 0,
    p_reason: 'Recorded the disputed claim and full deposit refund.',
  }])
})

test('dispute proposals require another administrator and the elapsed appeal window', async ({ page }) => {
  const model = await adminFixture(page, {
    '/rest/v1/rpc/secure_dispute_queue': route => json(route,
      [
        { title: 'Own proposal', reviewer: USER_ID, after: '2000-01-01T00:00:00Z' },
        { title: 'Independent proposal with open appeal', reviewer: OWNER_ID, after: '2099-01-01T00:00:00Z' },
        { title: 'Independent proposal ready for review', reviewer: OWNER_ID, after: '2000-01-01T00:00:00Z' },
      ].map(({ title, reviewer, after }, index) => ({
        id: 'case-' + index, booking_id: BOOKING, title, status: 'proposed', category: 'handover',
        pending_attempts: 0, pending_references: [], overdue: 0, balanced: true,
        proposal: { id: 'proposal-' + index, reviewer_id: reviewer, review_after: after, action: 'resume' },
      }))),
    '/rest/v1/secure_dispute_cases': route => json(route, []),
    '/rest/v1/secure_transaction_audit': route => json(route, []),
    '/rest/v1/rpc/secure_recovery_queue': route => json(route, []),
    '/rest/v1/rpc/secure_settlement_appeal_queue': route => json(route, []),
  })
  await page.goto('/admin/transactions/disputes')
  const record = title => page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: title, exact: true }) })
  const own = record('Own proposal')
  await expect(own.getByText('Another administrator must review this proposal.')).toBeVisible()
  await expect(own.getByRole('button', { name: 'Approve recovery' })).toHaveCount(0)
  await expect(record('Independent proposal with open appeal').getByRole('button', { name: 'Approve recovery' })).toBeDisabled()
  await record('Independent proposal ready for review').getByRole('button', { name: 'Approve recovery' }).click()
  const dialog = page.getByRole('dialog', { name: 'Record dispute decision' })
  await expect(dialog).toContainText('All operations remain simulated.')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  expect(calls(model, '/rest/v1/rpc/review_secure_dispute_resolution', 'POST')).toHaveLength(0)
})

test('settlement waits for Manila midnight while keeping return evidence available', async ({ page }) => {
  const time = new Date('2026-12-08T15:59:10Z')
  await page.clock.install({ time })
  const mutation = '/rest/v1/rpc/finalize_secure_transaction'
  const model = await adminFixture(page, {
    '/rest/v1/rpc/secure_settlement_queue': route => json(route, [{
      booking_id: BOOKING, title: 'Weekend camera kit', end_date: '2026-12-09',
      funded: 50000, released: 25000, pending_attempts: 0,
      return_record: { condition: 'good', notes: 'Camera returned.', claim_centavos: 0, renter_response: 'accept' },
    }]),
    [mutation]: route => json(route, null),
  }, time.getTime())
  await page.goto('/admin/settlements')
  const review = page.getByRole('button', { name: 'Review return settlement' })
  await expect(page.getByText('Awaiting rental end date', { exact: true })).toBeVisible()
  await expect(review).toBeDisabled()
  await page.getByText('Return evidence', { exact: true }).click()
  await expect(page.getByText('Camera returned.')).toBeVisible()
  await page.clock.fastForward(60_000)
  await expect(review).toBeEnabled()
  await review.click()
  await expect(page.getByRole('dialog', { name: 'Confirm final sandbox settlement' })).toBeVisible()
  expect(calls(model, mutation, 'POST')).toHaveLength(0)
})

test('a future rental with mutual no-transfer cancellation remains reviewable', async ({ page }) => {
  const time = new Date('2026-12-07T01:00:00Z')
  await page.clock.install({ time })
  await adminFixture(page, {
    '/rest/v1/rpc/secure_settlement_queue': route => json(route, [{
      booking_id: BOOKING, title: 'Weekend camera kit', end_date: '2026-12-09',
      funded: 50000, released: 0, pending_attempts: 0,
      cancellation: { confirmed_at: '2026-12-07T00:00:00Z', reason: 'Both participants agreed.' },
    }]),
  }, time.getTime())
  await page.goto('/admin/settlements')
  await expect(page.getByRole('button', { name: 'Review full refund and cancellation' })).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Review return settlement' })).toHaveCount(0)
})
