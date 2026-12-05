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
const depositObligationId = '41000000-0000-4000-8000-000000000006'
const nextObligationId = '41000000-0000-4000-8000-000000000007'
const fixtureNow = '2026-12-18T05:00:00Z'
const financePath = '/rest/v1/rpc/secure_finance_records'
const paymentSummaryPath = '/rest/v1/rpc/listing_payment_summary'
const actionCenterPath = '/rest/v1/rpc/rental_action_center'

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
  renter: { display_name: 'Magdalena Santos' }, secure_returns: { renter_response: null },
}

const renewal = {
  ...application, id: renewalId, renewal_of: bookingId, renter: reservation.renter,
}

async function seed(page, { denied = false, financeListing = LISTING_ID, lateReturn = false, interruptStatusSave = false,
  awaitingPublication = false, paymentSummaryIssue, actionRows = false } = {}) {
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
      const current = lateReturn ? [reservation, returnPending] : awaitingPublication
        ? [{ ...reservation, rental_agreements: [], secure_handover_evidence: null }] : [reservation]
      const records = url.searchParams.get('renewal_of') === 'not.is.null' ? [renewal]
        : status === 'eq.pending' ? awaitingPublication ? [] : [application, renewal]
        : start?.startsWith('gt.') || status?.startsWith('in.') ? []
          : status === 'eq.accepted' ? current : [...current, application, renewal]
      await route.fulfill({ json: records, headers: { 'content-range': records.length ? `0-${records.length - 1}/${records.length}` : '*/0', 'access-control-expose-headers': 'content-range' } })
      return true
    }
    if (url.pathname === '/rest/v1/listing_availability_blocks') {
      await json(route, [])
      return true
    }
    if (url.pathname === actionCenterPath && method === 'POST') {
      const surface = body.p_surface
      const renewalAction = {
        kind: 'renewal_review', entity_id: renewalId, source_id: renewalId, listing_id: LISTING_ID, title: apartment,
        due_date: null, appointment_at: null, amount_centavos: null, payment_kind: null, priority: 5, status: 'outstanding',
      }
      const upcomingAction = {
        kind: surface === 'payments' ? 'payment_expected' : 'lease_expiration', entity_id: bookingId,
        source_id: surface === 'payments' ? nextObligationId : bookingId, listing_id: LISTING_ID, title: apartment,
        due_date: '2027-01-01', appointment_at: null, amount_centavos: surface === 'payments' ? 500000 : null,
        payment_kind: surface === 'payments' ? 'rental' : null, priority: 4, status: 'scheduled',
      }
      await json(route, { role: 'owner', listing_id: LISTING_ID, as_of: '2026-12-18',
        attention: actionRows && ['overview', 'rentals'].includes(surface) ? [renewalAction] : [],
        upcoming: actionRows && ['payments', 'calendar'].includes(surface) ? [upcomingAction] : [],
        recent: [], attention_has_more: false, upcoming_has_more: false, recent_has_more: false })
      return true
    }
    if (url.pathname === '/rest/v1/rpc/secure_owner_analytics') {
      const row = {
        lo: body.p_start, hi: body.p_end, applications: 2, accepted_now: 1, completed: 0, cancelled: 0,
        inquiries: 1, views: 5, capacity_days: 18, reserved_days: 9,
        collected: 500000, deposit_funded: 500000, released: 500000, refunded: 0, deducted: 0,
      }
      await json(route, { start: body.p_start, end: body.p_end, as_of: '2026-12-18', legacy_bookings: 0, balanced: true,
        months: [row], total: row, listings: [{ ...row, listing_id: LISTING_ID, title: apartment }] })
      return true
    }
    if (url.pathname === paymentSummaryPath) {
      const balanced = paymentSummaryIssue !== 'reconciliation'
      await json(route, {
        listing_id: paymentSummaryIssue === 'scope' ? '41000000-0000-4000-8000-000000000009' : LISTING_ID,
        balanced,
        summary: balanced ? { contracted_centavos: 2000000, outstanding_centavos: 1500000, overdue_centavos: 0,
          held_centavos: 500000, released_centavos: 500000, refunded_centavos: 0, deposit_held_centavos: 500000,
          upcoming_centavos: 1500000 } : null,
        rentals: balanced ? (body.p_bookings || []).map(booking => ({ booking_id: booking, outstanding_centavos: 1500000,
          next_due_date: '2027-01-01', next_due_centavos: 500000 })) : [],
      })
      return true
    }
    if (url.pathname === financePath) {
      const event = body.p_view === 'events'
      const firstRent = {
        reference: event ? `ER-SIM-FUNDING-${obligationId.toUpperCase()}` : obligationId,
        booking_id: bookingId, title: apartment, kind: 'rental', installment_no: 1,
        period_start: '2026-12-01', period_end: '2026-12-31',
        event_type: event ? 'funding' : 'obligation', amount_centavos: 500000,
        day: '2026-12-01', recorded_at: event ? '2026-12-01T02:00:00Z' : null, state: event ? 'recorded' : 'released', restricted: false,
      }
      const deposit = { ...firstRent, reference: depositObligationId, kind: 'deposit', installment_no: 0,
        period_start: null, period_end: null, state: 'held' }
      const nextRent = { ...firstRent, reference: nextObligationId, installment_no: 2, period_start: '2027-01-01',
        period_end: '2027-01-31', day: '2027-01-01', state: 'upcoming' }
      await json(route, { role: 'owner', listing_id: financeListing, view: body.p_view, from: body.p_from, through: body.p_to,
        as_of: '2026-12-18', legacy: 0, overflow: false, balanced: true,
        rows: (event ? [firstRent] : [nextRent, firstRent, deposit]).filter(row => row.day >= body.p_from && row.day <= body.p_to) })
      return true
    }
    return false
  })
}

async function capture(page, name, section) {
  const output = process.env.ERENTAL_MANAGE_CAPTURES
  if (!output) return
  await mkdir(output, { recursive: true })
  if (section) await section.scrollIntoViewIfNeeded()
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
  const summary = page.getByRole('region', { name: 'Listing payment totals' })
  await expect(summary).toContainText('₱20,000')
  await expect(summary).toContainText('₱15,000')
  await expect(page.getByRole('link', { name: 'Review applications' })).toBeVisible()
  await page.setViewportSize({ width: 1440, height: 1440 })
  await capture(page, 'overview-desktop-light')
  await page.setViewportSize({ width: 1440, height: 975 })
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
  expect(calls(model, paymentSummaryPath, 'POST')).toHaveLength(0)
  expect(calls(model, actionCenterPath, 'POST')).toHaveLength(0)
})

test('listing tabs request only their owner actions and use the existing rental workflows', async ({ page }) => {
  const model = await seed(page, { actionRows: true })
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(manage)
  const actions = page.getByRole('region', { name: 'Action Center' })
  await expect(actions.getByText('Review renewal request', { exact: true })).toBeVisible()
  await expect(actions.getByRole('link', { name: /Open application/ })).toHaveAttribute('href', `/bookings?tab=incoming#booking-${renewalId}`)
  await capture(page, 'milestone10-listing-attention', actions)

  await page.getByRole('link', { name: 'Rentals', exact: true }).click()
  await expect(actions.getByText('Review renewal request', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Payments', exact: true }).click()
  await expect(actions.getByText('Review scheduled tenant payment')).toBeVisible()
  await expect(actions.getByRole('link', { name: /View payment schedule/ })).toHaveAttribute('href', `/rentals/${bookingId}#secure-payment-schedule`)
  await page.getByRole('link', { name: 'Calendar', exact: true }).click()
  await expect(actions.getByText('Review upcoming lease expiration')).toBeVisible()
  await page.getByRole('link', { name: 'Settings', exact: true }).click()
  await expect(actions).toHaveCount(0)
  expect(calls(model, actionCenterPath, 'POST').map(call => call.body)).toEqual(
    ['overview', 'rentals', 'payments', 'calendar'].map(p_surface => ({ p_role: 'owner', p_listing_id: LISTING_ID, p_surface })),
  )
})

test('payments use the reconciled ledger for this listing and open the existing receipt', async ({ page }) => {
  const model = await seed(page)
  await page.setViewportSize({ width: 1440, height: 975 })
  await page.goto(manage + '?section=payments')
  const table = page.getByRole('table', { name: 'Financial records' })
  await expect(table).toContainText('Held')
  await expect(table).toContainText('Dec 31, 2026')
  const summary = page.getByRole('region', { name: 'Listing payment totals' })
  await expect(summary).toContainText('₱20,000')
  await expect(summary).toContainText('Deposits held')
  await expect.poll(() => calls(model, financePath, 'POST').at(-1)?.body.p_listing).toBe(LISTING_ID)
  await capture(page, 'payments-desktop-light')
  await capture(page, 'payment-schedule-desktop-light', table)
  await page.getByRole('tab', { name: 'Transaction history' }).click()
  await table.getByRole('button', { name: 'View receipt' }).click()
  await expect(page.getByRole('dialog', { name: 'Transaction receipt' })).toContainText(`ER-SIM-FUNDING-${obligationId.toUpperCase()}`)
  await expect(summary).toContainText('₱20,000')
  expect(calls(model, paymentSummaryPath, 'POST').map(call => call.body.p_listing)).toEqual([LISTING_ID])
})

test('a current tenant card shows next payment and outstanding balance for this lease', async ({ page }) => {
  const model = await seed(page)
  await page.goto(manage + '?section=rentals')
  const tenant = page.getByRole('listitem').filter({ hasText: 'Isabel Reyes' })
  await expect(tenant).toContainText('Next payment')
  await expect(tenant.getByText('Jan 1, 2027', { exact: true })).toHaveAttribute('datetime', '2027-01-01')
  await expect(tenant).toContainText('₱5,000')
  await expect(tenant).toContainText('Outstanding payments ₱15,000')
  expect(calls(model, paymentSummaryPath, 'POST').map(call => call.body)).toEqual([{ p_listing: LISTING_ID, p_bookings: [bookingId] }])
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.setViewportSize({ width: 360, height: 835 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
  await capture(page, 'tenant-payments-mobile-dark', tenant)
  await page.addInitScript(() => localStorage.setItem('erental-locale', 'fil'))
  await page.reload()
  await expect(tenant).toContainText('Susunod na bayad')
  await expect(tenant).toContainText('Mga natitirang bayarin ₱15,000')
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
})

test('overview links to agreement publication when an accepted rental still needs terms', async ({ page }) => {
  await seed(page, { awaitingPublication: true })
  await page.goto(manage)
  await expect(page.getByRole('link', { name: 'Publish agreement' })).toHaveAttribute('href', `/rentals/${bookingId}`)
})

test('listing summary withholds unreconciled figures while keeping the rest of the overview available', async ({ page }) => {
  await seed(page, { paymentSummaryIssue: 'reconciliation' })
  await page.goto(manage)
  const summary = page.getByRole('region', { name: 'Listing payment totals' })
  await expect(summary.getByRole('alert')).toContainText('Payment totals are withheld pending reconciliation.')
  await expect(summary.getByText('Agreed rent', { exact: true })).toHaveCount(0)
  await expect(page.getByText('Isabel Reyes', { exact: true }).first()).toBeVisible()
})

test('payments withhold a financial response for a different listing', async ({ page }) => {
  await seed(page, { financeListing: '41000000-0000-4000-8000-000000000009', paymentSummaryIssue: 'scope' })
  await page.goto(manage + '?section=payments')
  await expect(page.getByRole('alert').filter({ hasText: 'Financial records unavailable.' })).toBeVisible()
  await expect(page.getByRole('alert').filter({ hasText: 'Could not load listing payment totals.' })).toBeVisible()
  await expect(page.getByRole('table', { name: 'Financial records' })).toHaveCount(0)
})

test('calendar keeps an overdue return pending when only the owner has recorded evidence', async ({ page }) => {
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
