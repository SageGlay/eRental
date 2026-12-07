import { expect } from '@playwright/test'
import { test, mockMarketplace, json, USER_ID } from './fixtures.js'
import { manilaToday } from '../../src/lib/secureDashboard.js'

async function capture(page, options) {
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
  await page.screenshot({ ...options, animations: 'disabled' })
  if (options.fullPage && page.viewportSize().width <= 430) {
    await page.screenshot({ path: options.path.replace('.png', '-viewport.png'), animations: 'disabled' })
  }
}

async function fits(page, region) {
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(region).toBeVisible()
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), { message: 'Page overflow at ' + width }).toBeLessThanOrEqual(1)
    await expect.poll(() => region.evaluate(el => el.scrollWidth - el.clientWidth), { message: 'Region overflow at ' + width }).toBeLessThanOrEqual(1)
  }
}

test('owner schedule separates dates, statuses and permitted actions across viewport sizes', async ({ page }) => {
  const today = manilaToday()
  const end = new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10)
  const rows = ['accepted', 'pending'].map((status, i) => ({
    id: '55555555-5555-4555-8555-55555555555' + i,
    status, start_date: today, end_date: end, price: 200, price_period: 'day',
    deposit: 0, listings: { id: '33333333-3333-4333-8333-333333333333', title: i ? 'Pending camera' : 'Confirmed equipment with a very long rental listing title' },
  }))
  await mockMarketplace(page, async (route, { url, method }) => {
    if (method === 'GET' && url.pathname === '/rest/v1/bookings' && url.searchParams.get('owner_id') === 'eq.' + USER_ID) {
      await json(route, rows)
      return true
    }
    return false
  })
  // The schedule is intentionally independent of the booking status filter.
  await page.goto('/bookings?tab=incoming&status=rejected')
  const schedule = page.getByRole('region', { name: 'Owner rental schedule' })
  const confirmed = schedule.getByRole('listitem').filter({ hasText: 'Confirmed equipment' })
  const pending = schedule.getByRole('listitem').filter({ hasText: 'Pending camera' })
  await expect(confirmed.getByText('Confirmed', { exact: true })).toBeVisible()
  await expect(confirmed.getByRole('link', { name: 'Rental record' })).toHaveAttribute('href', '/rentals/' + rows[0].id)
  await expect(pending.getByText('Pending request', { exact: true })).toBeVisible()
  await expect(pending.getByRole('link')).toHaveCount(0)
  await expect(schedule.getByRole('button', { name: 'Previous schedule month' })).toBeDisabled()
  await fits(page, schedule)
  await capture(page, { path: test.info().outputPath('bookings-desktop.png'), fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await capture(page, { path: test.info().outputPath('bookings-mobile.png'), fullPage: true })
})

test('admin investigation and independent review queues remain distinct and accessible', async ({ page }) => {
  await mockMarketplace(page, async (route, { url, method }) => {
    if (method !== 'POST') return false
    const rpc = url.pathname.split('/').at(-1)
    if (rpc === 'is_admin') { await json(route, true); return true }
    if (rpc === 'secure_dispute_queue' || rpc === 'secure_settlement_appeal_queue') { await json(route, []); return true }
    if (rpc === 'secure_recovery_queue') {
      await json(route, [{ booking_id: '55555555-5555-4555-8555-555555555555', title: 'Synthetic equipment', held: false, cancellation_requested: false, handover_unverified: true, return_unverified: false, overdue: 0, failed: 0, balanced: true, stale_attempts: [] }])
      return true
    }
    return false
  })
  await page.goto('/admin/transactions/disputes')
  const recovery = page.getByRole('region', { name: 'Recovery triage' })
  const reviews = page.getByRole('region', { name: 'Post-settlement review queue' })
  await expect(recovery.getByText('Handover unverified')).toBeVisible()
  await expect(recovery.getByText('Overdue obligations')).toBeVisible()
  await expect(recovery.getByRole('button', { name: 'Open investigation' })).toBeEnabled()
  await expect(reviews.getByText('No independently reviewable requests on this page.')).toBeVisible()
  await expect(reviews.getByRole('button', { name: 'Refresh review queue' })).toBeEnabled()
  await fits(page, recovery)
  await fits(page, reviews)
  await capture(page, { path: test.info().outputPath('disputes-desktop.png'), fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await capture(page, { path: test.info().outputPath('disputes-mobile.png'), fullPage: true })
  await recovery.getByRole('button', { name: 'Open investigation' }).click()
  await expect(page.getByRole('dialog', { name: 'Open administrative investigation' })).toBeVisible()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(recovery.getByRole('button', { name: 'Open investigation' })).toBeFocused()
})

test('mobile account navigation remains reachable at narrow widths in both themes', async ({ page }) => {
  await mockMarketplace(page)
  await page.addInitScript(() => {
    localStorage.setItem('erental-locale', 'en')
    localStorage.setItem('erental-theme', 'system')
  })
  await page.setViewportSize({ width: 320, height: 780 })
  await page.goto('/bookings')
  const toggle = page.locator('.navbar__toggle')
  const dock = page.locator('.mobile-shortcuts')
  await expect(toggle).toBeVisible()
  await expect(dock).toBeVisible()
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme })
    await expect(page.locator('html')).toHaveAttribute('data-theme', scheme)
    await toggle.click()
    const menu = page.locator('#mobile-menu')
    await expect(menu).toBeVisible()
    await expect(menu.locator('a[href="/dashboard"]')).toBeVisible()
    await expect(menu.locator('a[href="/payments"]')).toBeVisible()
    await expect(menu.locator('a[href="/my-listings"]')).toBeVisible()
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
    await expect.poll(() => menu.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    await expect.poll(() => dock.evaluate(el => el.getBoundingClientRect().height - parseFloat(getComputedStyle(document.body).paddingBottom))).toBeLessThanOrEqual(1)
    await capture(page, { path: test.info().outputPath('mobile-menu-' + scheme + '.png') })
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
    await expect(toggle).toBeFocused()
  }
})

test('financial center retains record amounts and actions across narrow and desktop layouts', async ({ page }) => {
  const today = manilaToday()
  const bookingId = '55555555-5555-4555-8555-555555555555'
  await mockMarketplace(page, async (route, { url, method, body }) => {
    if (method !== 'POST' || url.pathname !== '/rest/v1/rpc/secure_finance_records') return false
    const row = {
      booking_id: bookingId, title: 'Synthetic rental with a long listing name',
      reference: '66666666-6666-4666-8666-666666666666',
      kind: 'rental', installment_no: 1, amount_centavos: 123456789,
      day: today, restricted: false, event_type: 'obligation', state: 'due_today', recorded_at: null,
    }
    await json(route, {
      role: body.p_role, view: body.p_view, from: body.p_from, through: body.p_to,
      as_of: today, balanced: true, overflow: false, legacy: 0,
      rows: body.p_view === 'schedule' && body.p_from <= today && body.p_to >= today ? [row] : [],
    })
    return true
  })
  await page.goto('/payments')
  const records = page.locator('.finance-records')
  await expect(records.getByRole('heading', { name: 'Payment schedule' })).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(records.locator('.finance-record-list')).toBeVisible()
  await expect(records.locator('.finance-record-list .finance-amount')).toContainText('1,234,567.89')
  const totals = page.locator('.finance-metric dd').filter({ hasText: '1,234,567.89' })
  await expect(totals).toHaveCount(2)
  for (const width of [320, 360, 390, 430, 620, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await expect.poll(() => totals.evaluateAll(elements => elements.every(el => {
      const range = document.createRange()
      range.selectNodeContents(el)
      return range.getClientRects().length === 1 && el.scrollWidth <= el.clientWidth + 1
    })), { message: 'Keep each large financial total on one readable line at ' + width }).toBe(true)
  }
  await fits(page, records)
  await expect(records.locator('.finance-table')).toBeVisible()
  await expect(records.locator('.finance-table tbody .finance-amount')).toContainText('1,234,567.89')
  await capture(page, { path: test.info().outputPath('finance-desktop.png'), fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await capture(page, { path: test.info().outputPath('finance-mobile.png'), fullPage: true })
  await page.getByRole('tab', { name: 'Transaction history' }).click()
  await expect(records.getByRole('heading', { name: 'Transaction history' })).toBeVisible()
  await expect(records.getByText('No matching records.', { exact: true })).toBeVisible()
})

test('marketplace filters and listing cards remain usable across mobile and desktop widths', async ({ page }) => {
  const id = '33333333-3333-4333-8333-333333333333'
  await mockMarketplace(page, async (route, { url, method }) => {
    if (method !== 'POST' || url.pathname !== '/rest/v1/rpc/search_listings') return false
    await json(route, [{
      id, title: 'Synthetic camera equipment with a long rental title', price: 1234.56,
      price_period: 'day', deposit: 500, location_text: 'Tibanga, Iligan City',
      status: 'available', category_slug: 'electronics-gadgets', category_name: 'Electronics and Gadgets',
      total_count: 1,
    }])
    return true
  }, { signedIn: false })
  await page.setViewportSize({ width: 320, height: 800 })
  await page.goto('/listings')
  const filters = page.locator('.browse-filters')
  const card = page.locator('.browse-results .rental-card')
  await expect(card).toBeVisible()
  await expect(card).toHaveAttribute('href', '/listings/' + id)
  await expect(card.locator('.listing-card__price')).toContainText('1,234.56')
  const toggle = filters.locator('.browse-filters__toggle')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await toggle.click()
  await expect(filters.locator('#min')).toBeVisible()
  await filters.locator('#min').fill('100')
  await filters.locator('.browse-filters__apply').click()
  await expect.poll(() => new URL(page.url()).searchParams.get('min')).toBe('100')
  await fits(page, filters)
  await fits(page, card)
  await capture(page, { path: test.info().outputPath('marketplace-desktop.png'), fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(card).toBeVisible()
  await capture(page, { path: test.info().outputPath('marketplace-mobile.png'), fullPage: true })
})

test('inbox preserves long conversation names and mobile search controls', async ({ page }) => {
  await mockMarketplace(page, async (route, { url }) => {
    if (url.pathname === '/rest/v1/conversations') {
      await json(route, [{ id: 'synthetic-thread', renter_id: USER_ID,
        listings: { title: 'Synthetic photography equipment and accessories with a long title' },
        owner: { display_name: 'Synthetic marketplace participant' },
        last_message_at: '2026-11-01T10:00:00Z' }])
      return true
    }
    if (url.pathname === '/rest/v1/messages' && url.searchParams.get('select') === 'conversation_id') {
      await json(route, [{ conversation_id: 'synthetic-thread' }])
      return true
    }
    return false
  })
  await page.goto('/messages')
  const panel = page.locator('.inbox-panel')
  const conversation = panel.getByRole('link', { name: /Synthetic marketplace participant/ })
  await expect(conversation).toBeVisible()
  await expect(conversation).toHaveAttribute('href', '/messages/synthetic-thread')
  await fits(page, panel)
  await capture(page, { path: test.info().outputPath('inbox-desktop.png'), fullPage: true })
  await page.setViewportSize({ width: 320, height: 780 })
  const search = page.getByLabel('Search conversations')
  await search.fill('no matching synthetic result')
  await expect(page.getByRole('heading', { name: 'No matching conversations' })).toBeVisible()
  await page.getByRole('button', { name: 'Clear search', exact: true }).click()
  await expect(search).toBeFocused()
  await expect(conversation).toBeVisible()
  await capture(page, { path: test.info().outputPath('inbox-mobile.png'), fullPage: true })
})
