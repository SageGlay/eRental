import { expect } from '@playwright/test'
import { json, listing, LISTING_ID, mockMarketplace, OWNER_ID, test, USER_ID } from './fixtures.js'

const widths = [360, 390, 768, 1024, 1280, 1440, 1920]
const longTitle = 'Camera rig for photography and videography in indoor and outdoor venues'
const bookingId = '90000000-0000-4000-8000-000000000001'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('erental-theme', 'system'))
  await page.setViewportSize({ width: widths[0], height: 900 })
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
})

async function assertResponsive(page, verify) {
  const root = page.locator('html')
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
    await expect(root).toHaveAttribute('data-theme', scheme)
    await expect(root).toHaveCSS('color-scheme', scheme)
    for (const width of widths) {
      await test.step(`${scheme} system appearance at ${width}px`, async () => {
        await page.setViewportSize({ width, height: 900 })
        await verify(width)
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
      })
    }
  }
}

async function assertTarget(control, width) {
  await expect(control).toBeVisible()
  const bounds = await control.boundingBox()
  expect(bounds.x).toBeGreaterThanOrEqual(0)
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(width)
  expect(Math.min(bounds.width, bounds.height)).toBeGreaterThanOrEqual(44)
  await expect(control).toHaveCSS('transition-duration', '0s')
}

test('marketplace search and listing cards fit the required viewport and theme matrix', async ({ page }) => {
  await mockMarketplace(page, async (route, { url }) => {
    if (url.pathname !== '/rest/v1/rpc/search_listings') return false
    await json(route, [{ ...listing, title: longTitle, category_name: listing.categories.name, total_count: 1 }])
    return true
  }, { signedIn: false })
  await page.goto('/listings')
  await expect(page.getByRole('heading', { name: 'Browse rentals', exact: true })).toBeVisible()
  const card = page.getByRole('heading', { name: longTitle }).locator('xpath=ancestor::li[1]')
  await assertResponsive(page, async width => {
    await expect(card.getByText('₱200', { exact: true })).toBeVisible()
    await assertTarget(card.locator('.bookmark-button'), width)
    await assertTarget(card.getByRole('button', { name: 'Compare ' + longTitle }), width)
    await expect(page.getByRole('combobox', { name: 'Search', exact: true })).toBeVisible()
  })
})

test('notification history and expanded preferences fit the required viewport and theme matrix', async ({ page }) => {
  await mockMarketplace(page, async (route, { method, url }) => {
    if (url.pathname === '/rest/v1/notification_preferences' && method === 'GET') {
      await json(route, { email_mask: 0, revision: 1 })
      return true
    }
    if (url.pathname !== '/rest/v1/notifications' || method !== 'GET') return false
    await route.fulfill({
      json: [{ id: bookingId, recipient_id: USER_ID, recipient_role: 'owner', event_type: 'inquiry_received', entity_id: LISTING_ID, created_at: '2026-12-02T03:00:00Z', read_at: null }],
      headers: { 'content-range': '0-0/1', 'access-control-expose-headers': 'content-range' },
    })
    return true
  })
  await page.goto('/notifications')
  const activity = page.getByRole('link', { name: 'New rental inquiry' })
  await expect(activity).toBeVisible()
  const preferences = page.locator('.notification-preferences > summary')
  await preferences.press('Enter')
  await expect(page.getByRole('checkbox').first()).toBeVisible()
  await assertResponsive(page, async width => {
    await assertTarget(preferences, width)
    await expect(activity).toBeVisible()
    await expect(page.getByRole('checkbox').first()).toBeVisible()
  })
})

test('finance records and the open receipt fit the required viewport and theme matrix', async ({ page }) => {
  await mockMarketplace(page, async (route, { body, method, url }) => {
    if (url.pathname !== '/rest/v1/rpc/secure_finance_records' || method !== 'POST') return false
    const isHistory = body.p_view === 'events'
    await json(route, {
      role: body.p_role, view: body.p_view, from: body.p_from, through: body.p_to, as_of: body.p_to,
      legacy: 0, overflow: false, balanced: true,
      rows: isHistory ? [{ reference: 'ER-SIM-FUNDING-' + LISTING_ID, booking_id: bookingId, title: longTitle,
        kind: 'rental', installment_no: 1, event_type: 'funding', amount_centavos: 85000, day: body.p_from,
        recorded_at: body.p_from + 'T02:30:00Z', state: 'recorded', restricted: false }] : [],
    })
    return true
  })
  await page.goto('/payments')
  await page.getByRole('tab', { name: 'Transaction history' }).click()
  const receipt = page.getByRole('button', { name: 'View receipt' })
  await assertResponsive(page, async width => {
    const records = page.getByRole(width < 960 ? 'list' : 'table', { name: 'Financial records' })
    await expect(records).toContainText(longTitle)
    await expect(records).toContainText('₱850')
    await assertTarget(receipt, width)
    await receipt.click()
    const dialog = page.getByRole('dialog', { name: 'Transaction receipt' })
    await expect(dialog).toContainText(/Simulation only/)
    await assertTarget(dialog.getByRole('button', { name: 'Download receipt' }), width)
    await page.keyboard.press('Escape')
    await expect(receipt).toBeFocused()
  })
})

test('an existing rental record fits the required viewport and theme matrix', async ({ page }) => {
  await mockMarketplace(page, async (route, { method, url }) => {
    if (method !== 'GET') return false
    if (url.pathname === '/rest/v1/bookings' && url.searchParams.get('id') === 'eq.' + bookingId) {
      await json(route, { id: bookingId, secure_payment_required: false, renter_id: USER_ID, owner_id: OWNER_ID,
        status: 'accepted', start_date: '2026-12-14', end_date: '2026-12-16', price: 850, price_period: 'day', deposit: 300,
        listings: { title: longTitle } })
      return true
    }
    if (['/rest/v1/rental_agreements', '/rest/v1/rental_handovers'].includes(url.pathname)) {
      await json(route, [])
      return true
    }
    return false
  })
  await page.goto('/rentals/' + bookingId)
  await expect(page.getByRole('heading', { name: longTitle, exact: true })).toBeVisible()
  await assertResponsive(page, async width => {
    await expect(page.getByRole('link', { name: 'Back to bookings' })).toBeVisible()
    await assertTarget(page.getByRole('button', { name: 'Report rental participant' }), width)
  })
})

test('profile and opening the account menu fit the required viewport and theme matrix', async ({ page }) => {
  await mockMarketplace(page)
  await page.goto('/profile')
  await expect(page.getByRole('heading', { name: 'My profile', exact: true })).toBeVisible()
  await assertResponsive(page, async width => {
    const toggle = width >= 1200
      ? page.getByLabel('My account', { exact: true })
      : page.getByRole('button', { name: 'Open menu' })
    await assertTarget(toggle, width)
    await toggle.press('Enter')
    await expect(page.getByRole('group', { name: 'Preferences' }).getByLabel('Account color theme')).toHaveValue('system')
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
    await page.keyboard.press('Escape')
    await expect(toggle).toBeFocused()
  })
})

test('administrative navigation and queue fit the required viewport and theme matrix', async ({ page }) => {
  await mockMarketplace(page, async (route, { method, url }) => {
    if (method !== 'POST') return false
    if (url.pathname === '/rest/v1/rpc/is_admin') {
      await json(route, true)
      return true
    }
    if (url.pathname !== '/rest/v1/rpc/admin_marketplace_rows') return false
    await json(route, [{ id: OWNER_ID, display_name: 'Test Owner and Rental Equipment Services', account_type: 'individual', suspended: false, administrator: false, created_at: '2026-12-02' }])
    return true
  })
  await page.goto('/admin/workspace?section=accounts')
  await expect(page.getByRole('heading', { name: 'Platform administration' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Test Owner and Rental Equipment Services' })).toBeVisible()
  await assertResponsive(page, async width => {
    await expect(page.getByRole('navigation', { name: 'Administration', exact: true })).toBeVisible()
    await expect(page.getByRole('searchbox', { name: 'Search Accounts' })).toBeVisible()
    await assertTarget(page.getByRole('button', { name: 'Restrict new marketplace activity' }), width)
  })
})
