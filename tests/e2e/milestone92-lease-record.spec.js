import { expect } from '@playwright/test'
import { calls, json, LISTING_ID, mockMarketplace, OWNER_ID, test, USER_ID } from './fixtures.js'

const bookingId = '90000000-0000-4000-8000-000000000101'
const agreementId = '90000000-0000-4000-8000-000000000102'
const path = '/rentals/' + bookingId
const property = 'Garden apartment fixture'
const schedule = [31, 28, 31, 30, 31, 30].map((days, index) => {
  const month = '2027-0' + (index + 1)
  return { installment_no: index + 1, start_date: month + '-01', end_date: month + '-' + days, due_date: month + '-01', amount_centavos: 500000, prorated: false }
})
const lease = {
  pricing_version: 'calendar_month_v1', listing_id: LISTING_ID, listing_title: property, category_slug: 'residential-properties',
  start_date: '2027-01-01', end_date: '2027-06-30', monthly_centavos: 500000,
  rental_centavos: 3000000, deposit_centavos: 500000, total_centavos: 3500000, initial_centavos: 1000000,
  advance_months: 1, min_months: 1, max_months: 12, schedule,
  listing_terms: 'Water is included. Keep the shared entrance clear.', property_details: { bedrooms: 2, utilities: 'Water included' },
}

function leaseFixture(page, { owner = false, published = true, list = false } = {}) {
  const ownerId = owner ? USER_ID : OWNER_ID
  const renterId = owner ? OWNER_ID : USER_ID
  const booking = {
    id: bookingId, owner_id: ownerId, renter_id: renterId, listing_id: LISTING_ID, status: list ? 'pending' : 'accepted', secure_payment_required: true,
    start_date: lease.start_date, end_date: lease.end_date, price: 5000, price_period: 'month', deposit: 5000,
    lease_snapshot: lease, listings: { id: LISTING_ID, title: property },
    owner: { display_name: 'Fixture owner' }, tenant: { display_name: 'Fixture tenant' }, renter: { display_name: 'Fixture tenant' },
  }
  let agreement = published ? {
    id: agreementId, booking_id: bookingId, version: 1, terms: 'Use the premises as an agreed residence.',
    owner_accepted_at: '2026-12-01T12:00:00Z', renter_accepted_at: '2026-12-02T12:00:00Z',
    secure_contract: { schema_version: 1, currency: 'PHP', mode: 'sandbox_only', start_date: lease.start_date, end_date: lease.end_date,
      rental_centavos: 3000000, deposit_centavos: 500000, installment_count: 6, listing_title: property,
      pricing_version: lease.pricing_version, lease_billing: lease, payment_policy: 'Advance rent and deposit are required before handover.' },
  } : null

  return mockMarketplace(page, async (route, { url, method, body }) => {
    if (method === 'OPTIONS') return false
    const path = url.pathname
    if (path === '/rest/v1/bookings') await json(route, list ? [booking] : booking)
    else if (path === '/rest/v1/rental_agreements') await json(route, url.searchParams.has('order') ? (agreement ? [agreement] : []) : agreement)
    else if (path === '/rest/v1/secure_payment_obligations') {
      const row = (kind, number, due) => ({ id: `90000000-0000-4000-8000-0000000001${String(number + 10).padStart(2, '0')}`,
        booking_id: bookingId, agreement_id: agreement.id, kind, installment_no: number, amount_centavos: 500000, due_date: due,
        secure_funding_events: [], secure_checkout_attempts: [], secure_rental_releases: [], secure_terminal_allocations: [] })
      await json(route, agreement ? [...schedule.map(period => row('rental', period.installment_no, period.due_date)), row('deposit', 0, lease.start_date)] : [])
    } else if (path === '/rest/v1/rpc/publish_secure_contract') {
      agreement = { id: body.p_contract, version: 1, terms: body.p_terms, booking_id: bookingId,
        secure_contract: { schema_version: 1, currency: 'PHP', mode: 'sandbox_only', listing_title: property, rental_centavos: 3000000,
          deposit_centavos: 500000, installment_count: 6, start_date: lease.start_date, end_date: lease.end_date,
          pricing_version: lease.pricing_version, lease_billing: lease } }
      await json(route, agreement.id)
    } else if (path === '/rest/v1/rpc/secure_transaction_reconciliation') await json(route, { balanced: true, funded_centavos: 0, held_centavos: 0, released_centavos: 0, refunded_centavos: 0, deducted_centavos: 0 })
    else if (path === '/rest/v1/rpc/lease_renewal_details') await json(route, { listing_id: LISTING_ID, start_date: '2027-07-01', can_request: false, successors: [] })
    else if (path === '/rest/v1/secure_handover_evidence') await json(route, url.searchParams.has('review_status') ? null : [])
    else if (['/rest/v1/secure_dispute_cases', '/rest/v1/rental_handovers', '/rest/v1/secure_transaction_audit'].includes(path)) await json(route, path.endsWith('secure_dispute_cases') && url.searchParams.has('status') ? null : [])
    else if (['/rest/v1/secure_returns', '/rest/v1/secure_transaction_settlements', '/rest/v1/secure_cancellation_requests', '/rest/v1/secure_release_holds'].includes(path)) await json(route, null)
    else if (path === '/rest/v1/conversations' && url.searchParams.has('renter_id')) await json(route, { id: 'fixture-lease-conversation' })
    else return false
    return true
  })
}

test('owner reviews the fixed schedule before publishing, with no discretionary installment count', async ({ page }) => {
  const model = await leaseFixture(page, { owner: true, published: false })
  await page.goto(path + '#secure-agreement-heading')
  await expect(page.getByRole('heading', { name: 'Digital lease agreement' })).toBeFocused()
  await expect(page.getByRole('heading', { name: 'Calendar-month payment schedule' })).toBeVisible()
  await expect(page.getByLabel('Payment plan', { exact: true })).toHaveCount(0)
  await expect(page.getByText('Water is included. Keep the shared entrance clear.', { exact: true })).toBeVisible()
  await page.getByLabel('Rental terms and responsibilities').fill('Use the premises as an agreed residence.')
  await page.getByRole('button', { name: 'Review agreement before publishing' }).click()
  await expect(page.getByRole('dialog')).toContainText('₱35,000')
  await page.getByRole('dialog').getByRole('button', { name: 'Publish agreement' }).click()
  await expect.poll(() => calls(model, '/rest/v1/rpc/publish_secure_contract', 'POST').map(call => call.body.p_count)).toEqual([6])
  await expect(page.getByRole('article', { name: 'Digital lease agreement' })).toBeVisible()
  await page.goto(path + '#lease-renewal')
  await expect(page.getByRole('heading', { name: 'Lease renewal' })).toBeFocused()
})

test('tenant sees the immutable agreement, exact monthly dates and existing maintenance conversation', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1050 })
  const model = await leaseFixture(page)
  await page.goto(path + '#lease-renewal')
  await expect(page.getByRole('heading', { name: 'Lease renewal' })).toBeFocused()
  const agreement = page.getByRole('article', { name: 'Digital lease agreement' })
  await expect(agreement).toContainText('₱30,000')
  await expect(agreement).toContainText('₱10,000')
  await expect(agreement).toContainText('Fixture tenant')
  const payments = page.getByRole('region', { name: 'Payment schedule' })
  await expect(payments.getByRole('listitem').filter({ hasText: 'Rental installment 2' })).toContainText('Feb 1, 2027')
  if (process.env.M92_LEASE_RECORD_SHOTS) await page.screenshot({ path: '/tmp/m92-agreement-desktop.png', fullPage: true, animations: 'disabled' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  if (process.env.M92_LEASE_RECORD_SHOTS) await page.screenshot({ path: '/tmp/m92-agreement-mobile.png', fullPage: true, animations: 'disabled' })
  await page.getByRole('button', { name: 'Contact owner about maintenance' }).click()
  await expect(page).toHaveURL(/\/messages\/fixture-lease-conversation$/)
  expect(calls(model, '/rest/v1/conversations', 'POST')).toHaveLength(0)
})

test('owner listing requests send both scopes and show stored lease amounts', async ({ page }) => {
  const model = await leaseFixture(page, { owner: true, published: false, list: true })
  await page.goto(`/bookings?tab=incoming&listing=${LISTING_ID}`)
  await expect(page.getByRole('heading', { name: property })).toBeVisible()
  await expect(page.getByText('₱30,000', { exact: true })).toBeVisible()
  await expect(page.getByText('₱35,000', { exact: true })).toBeVisible()
  const request = calls(model, '/rest/v1/bookings', 'GET')[0]
  expect(new URLSearchParams(request.search).get('owner_id')).toBe(`eq.${USER_ID}`)
  expect(new URLSearchParams(request.search).get('listing_id')).toBe(`eq.${LISTING_ID}`)
})
