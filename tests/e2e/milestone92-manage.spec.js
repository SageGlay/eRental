import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { apiError, calls, json, LISTING_ID, listing, mockMarketplace, OWNER_ID, sessionFor, test, USER_ID } from './fixtures.js'

const manage = '/listings/' + LISTING_ID + '/manage'
const apartment = 'Tibanga Garden Apartment'
const bookingId = '41000000-0000-4000-8000-000000000001'
const obligationId = '41000000-0000-4000-8000-000000000002'
const applicantId = '41000000-0000-4000-8000-000000000003'
const returnId = '41000000-0000-4000-8000-000000000004'
const renewalId = '41000000-0000-4000-8000-000000000005'
const fixtureNow = '2026-12-18T05:00:00Z'
const financePath = '/rest/v1/rpc/secure_finance_records'

const reservation = {
  id: bookingId, listing_id: LISTING_ID, owner_id: USER_ID, renter_id: OWNER_ID,
  start_date: '2026-12-01', end_date: '2027-03-31', status: 'accepted', secure_payment_required: true,
  lease_snapshot: { pricing_version: 'calendar_month_v1', monthly_centavos: 500000 },
  renter: { display_name: 'Isabel Reyes' },
  rental_agreements: [{ version: 1, owner_accepted_at: '2026-11-28T05:00:00Z', renter_accepted_at: '2026-11-29T05:00:00Z' }],
  secure_handover_evidence: { review_status: 'approved' }, secure_returns: null, rental_handovers: [],
}

const application = {
  ...reservation, id: applicantId, start_date: '2027-04-01', end_date: '2027-06-30', status: 'pending',
  renter: { display_name: 'Rafael Cruz' }, rental_agreements: [], secure_handover_evidence: null,
}

const returnPending = {
  ...reservation, id: returnId, start_date: '2026-10-01', end_date: '2026-11-30',
  renter: { display_name: 'Magdalena Santos' },
}

const renewal = {
  ...application, id: renewalId, renewal_of: bookingId, renter: reservation.renter,
}

async function seed(page, { denied = false, financeListing = LISTING_ID, lateReturn = false, interruptStatusSave = false } = {}) {
  let listingStatus = 'available'
  await page.clock.setFixedTime(new Date(fixtureNow))
  await page.addInitScript(session => {
    if (localStorage.getItem('fixture-seeded')) return
    localStorage.setItem('fixture-seeded', 'true')
    localStorage.setItem('sb-test-project-auth-token', JSON.stringify(session))
  }, { ...sessionFor(), expires_at: Math.floor(Date.parse(fixtureNow) / 1000) + 3600 })

  return mockMarketplace(page, async (route, { url, method, body }) => {
    if (method === 'OPTIONS') return false
    if (url.pathname === '/rest/v1/listings' && method === 'GET') {
      const row = { ...listing, id: LISTING_ID, owner_id: denied ? OWNER_ID : USER_ID,
        title: apartment, price: 5000, price_period: 'month', deposit: 5000, status: listingStatus,
        rental_arrangement: 'fixed_term', lease_min_months: 1, lease_max_months: 12,
        lease_advance_months: 1, viewing_preference: 'optional', categories: { name: 'Residential properties' } }
      await json(route, [row])
      return true
    }
    if (url.pathname === '/rest/v1/listings' && method === 'PATCH') {
      listingStatus = body.status
      if (interruptStatusSave) await apiError(route)
      else await json(route, [{ id: LISTING_ID, status: listingStatus }])
      return true
    }
    if (url.pathname === '/rest/v1/bookings' && method === 'GET') {
      const status = url.searchParams.get('status')
      const start = url.searchParams.get('start_date')
      const current = lateReturn ? [reservation, returnPending] : [reservation]
      const records = url.searchParams.get('renewal_of') === 'not.is.null' ? [renewal]
        : status === 'eq.pending' ? [application, renewal]
        : start?.startsWith('gt.') || status?.startsWith('in.') ? []
          : status === 'eq.accepted' ? current : [...current, application, renewal]
      await route.fulfill({ json: records, headers: { 'content-range': records.length ? `0-${records.length - 1}/${records.length}` : '*/0', 'access-control-expose-headers': 'content-range' } })
      return true
    }
    if (url.pathname === '/rest/v1/listing_availability_blocks') {
      await json(route, [])
      return true
    }
    if (url.pathname === '/rest/v1/rpc/secure_owner_analytics') {
      const row = {
        lo: body.p_start, hi: body.p_end, applications: 2, accepted_now: 1, completed: 0, cancelled: 0,
        inquiries: 1, views: 5, capacity_days: 18, reserved_days: 9,
        collected: 500000, deposit_funded: 500000, released: 0, refunded: 0, deducted: 0,
      }
      await json(route, { start: body.p_start, end: body.p_end, as_of: '2026-12-18', legacy_bookings: 0, balanced: true,
        months: [row], total: row, listings: [{ ...row, listing_id: LISTING_ID, title: apartment }] })
      return true
    }
    if (url.pathname === financePath) {
      const event = body.p_view === 'events'
      await json(route, { role: 'owner', listing_id: financeListing, view: body.p_view, from: body.p_from, through: body.p_to,
        as_of: '2026-12-18', legacy: 0, overflow: false, balanced: true, rows: [{
          reference: event ? `ER-SIM-FUNDING-${obligationId.toUpperCase()}` : obligationId,
          booking_id: bookingId, title: apartment, kind: 'rental', installment_no: 1,
          period_start: '2026-12-01', period_end: '2026-12-31',
          event_type: event ? 'funding' : 'obligation', amount_centavos: 500000,
          day: '2026-12-01', recorded_at: event ? '2026-12-01T02:00:00Z' : null, state: event ? 'recorded' : 'held', restricted: false,
        }] })
      return true
    }
    return false
  })
}

async function capture(page, name) {
  const output = process.env.ERENTAL_MANAGE_CAPTURES
  if (!output) return
  await mkdir(output, { recursive: true })
  await page.screenshot({ path: join(output, name + '.png'), animations: 'disabled' })
}

test('owner management separates occupancy from publication and scopes every booking read to the owner and listing', async ({ page }) => {
  const model = await seed(page)
  await page.setViewportSize({ width: 1440, height: 975 })
  await page.goto(manage)
  await expect(page.getByRole('heading', { name: apartment })).toBeVisible()
  await expect(page.getByText('Accepting requests', { exact: true })).toBeVisible()
  await expect(page.getByText('Occupied', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('Isabel Reyes', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('50%', { exact: true })).toBeVisible()
  await capture(page, 'overview-desktop-light')
  expect(calls(model, '/rest/v1/listings', 'GET').some(call => {
    const params = new URLSearchParams(call.search)
    return params.get('owner_id') === `eq.${USER_ID}` && params.get('id') === `eq.${LISTING_ID}`
  })).toBeTruthy()
  const bookingReads = calls(model, '/rest/v1/bookings', 'GET')
  expect(bookingReads).not.toHaveLength(0)
  for (const call of bookingReads) {
    const params = new URLSearchParams(call.search)
    expect(params.get('owner_id')).toBe(`eq.${USER_ID}`)
    expect(params.get('listing_id')).toBe(`eq.${LISTING_ID}`)
  }
  await page.getByRole('link', { name: 'Rentals', exact: true }).click()
  await page.getByRole('button', { name: 'Pending applications' }).click()
  await expect(page.getByText('Rafael Cruz')).toBeVisible()
  const applicationRow = page.getByRole('listitem').filter({ hasText: 'Rafael Cruz' })
  await expect(applicationRow.getByRole('link', { name: 'Review application' })).toHaveAttribute('href', /tab=incoming.*#booking-41000000-0000-4000-8000-000000000003/)
  await capture(page, 'rentals-desktop-light')
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.setViewportSize({ width: 360, height: 835 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
  await capture(page, 'rentals-mobile-dark')
})

test('a different owner cannot open the workspace or start its private reads', async ({ page }) => {
  const model = await seed(page, { denied: true })
  await page.goto(manage + '?section=payments')
  await expect(page.getByRole('heading', { name: 'Listing management unavailable' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Back to my listings' })).toHaveAttribute('href', '/my-listings')
  expect(calls(model, '/rest/v1/bookings', 'GET')).toHaveLength(0)
  expect(calls(model, financePath, 'POST')).toHaveLength(0)
})

test('payments use the reconciled ledger for this listing and open the existing receipt', async ({ page }) => {
  const model = await seed(page)
  await page.setViewportSize({ width: 1440, height: 975 })
  await page.goto(manage + '?section=payments')
  const table = page.getByRole('table', { name: 'Financial records' })
  await expect(table).toContainText('Held')
  await expect(table).toContainText('Dec 31, 2026')
  await expect.poll(() => calls(model, financePath, 'POST').at(-1)?.body.p_listing).toBe(LISTING_ID)
  await capture(page, 'payments-desktop-light')
  await page.getByRole('tab', { name: 'Transaction history' }).click()
  await table.getByRole('button', { name: 'View receipt' }).click()
  await expect(page.getByRole('dialog', { name: 'Transaction receipt' })).toContainText(`ER-SIM-FUNDING-${obligationId.toUpperCase()}`)
})

test('payments withhold a financial response for a different listing', async ({ page }) => {
  await seed(page, { financeListing: '41000000-0000-4000-8000-000000000009' })
  await page.goto(manage + '?section=payments')
  await expect(page.getByRole('alert').filter({ hasText: 'Financial records unavailable.' })).toBeVisible()
  await expect(page.getByRole('table', { name: 'Financial records' })).toHaveCount(0)
})

test('calendar keeps an overdue checked-in rental visible as return pending', async ({ page }) => {
  await seed(page, { lateReturn: true })
  await page.setViewportSize({ width: 1440, height: 975 })
  await page.goto(manage + '?section=calendar')
  const calendar = page.getByRole('region', { name: 'Owner availability calendar' })
  await expect(calendar.locator('span[title$=": Return pending"]')).toHaveCount(1)
  await expect(calendar.getByRole('link', { name: 'Rental record' }).filter({ hasText: 'Rental record' }).first()).toBeVisible()
  await capture(page, 'calendar-desktop-light')
  for (const width of [360, 390, 768, 1024, 1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 })
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  }
})

test('renewal requests preserve their link to the prior rental and the existing review workflow', async ({ page }) => {
  const model = await seed(page)
  await page.goto(manage + '?section=rentals&group=renewals')
  await expect(page.getByRole('link', { name: 'Original lease' })).toHaveAttribute('href', '/rentals/' + bookingId)
  await expect(page.getByRole('link', { name: 'Review application' })).toHaveAttribute('href', `/bookings?tab=incoming&status=pending#booking-${renewalId}`)
  expect(calls(model, '/rest/v1/bookings', 'GET').some(call => new URLSearchParams(call.search).get('renewal_of') === 'not.is.null')).toBeTruthy()
})

test('an uncertain availability change requires a fresh owner read before another write', async ({ page }) => {
  const model = await seed(page, { interruptStatusSave: true })
  await page.goto(manage + '?section=settings')
  const pause = page.getByRole('button', { name: 'Pause new requests' })
  await pause.click()
  await expect(page.getByRole('alert')).toContainText('Availability could not be confirmed')
  await expect(pause).toBeDisabled()
  const writes = calls(model, '/rest/v1/listings', 'PATCH')
  expect(writes).toHaveLength(1)
  const params = new URLSearchParams(writes[0].search)
  expect(params.get('id')).toBe(`eq.${LISTING_ID}`)
  expect(params.get('owner_id')).toBe(`eq.${USER_ID}`)
  expect(params.get('status')).toBe('eq.available')
  await page.getByRole('button', { name: 'Refresh listing' }).click()
  await expect(page.getByRole('button', { name: 'Allow new requests' })).toBeEnabled()
  await expect(page.getByText('Occupied', { exact: true })).toBeVisible()
})
