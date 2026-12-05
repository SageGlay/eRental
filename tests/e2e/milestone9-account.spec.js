import { expect } from '@playwright/test'
import { calls, json, LISTING_ID, mockMarketplace, test, USER_ID } from './fixtures.js'
import { moneyKeys } from '../../src/lib/secureDashboard.js'

const booking = {
  id: LISTING_ID, title: 'Camera kit and lights', status: 'accepted',
  start_date: '2026-12-05', end_date: '2026-12-09', secure_payment_required: true,
  contract_accepted: true, handover_status: 'approved',
}
const dashboard = {
  role: 'renter', as_of: '2026-12-02', balanced: true, has_more: false,
  pending: 2, active: 1, upcoming: 3, legacy: 0, unscheduled: 0,
  handover_pending: 0, return_pending: 0, disputes: 0,
  eligible: 0, available: 0, unavailable: 0, reserved: 0, recent: [booking],
  due: [{ id: LISTING_ID, booking_id: booking.id, title: booking.title, due_date: '2026-12-05', kind: 'rental', amount_centavos: 50000 }],
  funded_centavos: 100000, released_centavos: 0, refunded_centavos: 0, deducted_centavos: 0,
  held_centavos: 100000, outstanding_centavos: 50000, overdue_centavos: 0,
  due_soon_centavos: 50000, deposit_held_centavos: 50000, rental_held_centavos: 50000,
}

test('the account disclosure supports keyboard use and keeps preferences on the browser', async ({ page }) => {
  const model = await mockMarketplace(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/profile')
  const account = page.getByLabel('My account', { exact: true })
  await account.focus()
  await account.press('Enter')
  const menu = page.locator('.account-menu__panel')
  await expect(menu.getByRole('group', { name: 'Account', exact: true })).toBeVisible()
  await expect(menu.getByRole('group', { name: 'Rental activity' }).getByRole('link', { name: 'Bookings' })).toHaveAttribute('href', '/bookings')
  await expect(menu.getByRole('group', { name: 'Session' }).getByRole('button', { name: 'Log out' })).toBeVisible()
  const preferences = menu.getByRole('group', { name: 'Preferences' })
  await preferences.getByLabel('Account color theme').selectOption('dark')
  await preferences.getByLabel('Interface language').selectOption('fil')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(page.getByRole('main').locator('.profile-page')).toHaveAttribute('lang', 'fil')
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await expect(page.getByLabel('Account ko', { exact: true })).toBeFocused()

  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(page.getByRole('main').locator('.profile-page')).toHaveAttribute('lang', 'fil')
  for (const width of [320, 390, 768, 1024, 1200]) {
    await page.setViewportSize({ width, height: 850 })
    const toggle = width < 1200
      ? page.getByRole('button', { name: 'Buksan ang menu' })
      : page.getByLabel('Account ko', { exact: true })
    await toggle.click()
    await expect(page.getByRole('group', { name: 'Mga kagustuhan' }).getByLabel('Wika ng app')).toHaveValue('fil')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await page.keyboard.press('Escape')
    await expect(toggle).toBeFocused()
  }
  expect(calls(model, '/rest/v1/profiles', 'PATCH')).toHaveLength(0)
  await expect(page.getByRole('navigation').getByRole('link', { name: /admin/i })).toHaveCount(0)
})

test('the dashboard keeps role, filters and payments scoped and loads real recent events', async ({ page }) => {
  const model = await mockMarketplace(page, async (route, { url, body, method }) => {
    if (url.pathname === '/rest/v1/rpc/rental_action_center' && method === 'POST') {
      await json(route, {
        role: body.p_role, listing_id: null, as_of: dashboard.as_of,
        attention: [], upcoming: [], recent: [],
        attention_has_more: false, upcoming_has_more: false, recent_has_more: false,
      })
      return true
    }
    if (url.pathname === '/rest/v1/rpc/secure_user_dashboard') {
      const owner = body.p_role === 'owner'
      const data = { ...dashboard, role: body.p_role, has_more: body.p_filter === 'active' && body.p_page === 0 }
      if (owner) {
        data.balanced = false
        data.recent = []
        data.due = []
        for (const key of moneyKeys) data[key + '_centavos'] = null
      }
      await json(route, data)
      return true
    }
    if (url.pathname === '/rest/v1/notifications' && method === 'GET' && url.searchParams.get('limit') === '3') {
      expect(url.searchParams.get('recipient_id')).toBe('eq.' + USER_ID)
      await json(route, [{
        id: LISTING_ID, event_type: 'viewing_confirmed', recipient_role: 'renter',
        entity_id: LISTING_ID, created_at: '2026-12-02T03:00:00Z', read_at: null,
      }])
      return true
    }
    return false
  })
  await page.goto('/dashboard')
  const overview = page.getByRole('region', { name: 'At a glance' })
  await expect(overview).toContainText('₱500')
  await page.getByText('Payments to handle', { exact: true }).click()
  await expect(page.getByRole('link', { name: 'View payment record' })).toHaveAttribute('href', '/rentals/' + LISTING_ID)
  await expect(page.getByRole('region', { name: 'Recent notifications' })).toContainText('Viewing confirmed')
  await expect(page.getByRole('link', { name: 'All notifications' })).toHaveAttribute('href', '/notifications')
  const filter = page.getByLabel('Activity filter')
  await filter.selectOption('active')
  const next = page.getByRole('button', { name: 'Next', exact: true })
  await expect(next).toBeEnabled()
  await next.press('Enter')
  await expect(page.getByText('Page 2', { exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Rental activity' })).toBeFocused()
  expect(calls(model, '/rest/v1/rpc/secure_user_dashboard', 'POST').at(-1).body).toEqual({ p_role: 'renter', p_filter: 'active', p_page: 1 })

  await page.getByRole('button', { name: 'As owner' }).click()
  await expect(page.getByRole('button', { name: 'As owner' })).toHaveAttribute('aria-pressed', 'true')
  await expect(filter).toHaveValue('recent')
  await expect(page.getByRole('link', { name: 'Review applications' })).toHaveAttribute('href', '/bookings?tab=incoming')
  await expect(page.getByRole('alert')).toHaveText('Financial records require reconciliation; financial totals and schedule are withheld.')
  await expect(overview).toContainText('Needs reconciliation')
  await expect(page.getByRole('link', { name: 'View payment record' })).toHaveCount(0)
  await expect(page.getByText(booking.title, { exact: true })).toHaveCount(0)
  expect(calls(model, '/rest/v1/rpc/secure_user_dashboard', 'POST').at(-1).body).toEqual({ p_role: 'owner', p_filter: 'recent', p_page: 0 })

  const details = page.getByText('Activity and balance details', { exact: true })
  await details.focus()
  await details.press('Enter')
  await expect(page.getByText('Rent released', { exact: true })).toBeVisible()
  await expect(page.getByText('Security deposits held', { exact: true })).toBeVisible()
  await expect(page.getByRole('complementary', { name: 'Payment information' })).toContainText('No real money is collected')
})
