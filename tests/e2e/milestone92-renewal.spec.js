import { expect } from '@playwright/test'
import { apiError, json, LISTING_ID, mockMarketplace, OWNER_ID, profile, sessionFor, test, USER_ID } from './fixtures.js'

const source = '51111111-1111-4111-8111-111111111111'
const successor = '62222222-2222-4222-8222-222222222222'
const agreementId = '73333333-3333-4333-8333-333333333333'
const evidence = '84444444-4444-4444-8444-444444444444'
const rented = '2026-12-01'
const expires = '2026-12-31'
const newStart = '2027-01-01'
const newEnd = '2027-01-31'
const now = '2026-12-03T10:00:00Z'
const title = 'Quiet studio with separate utilities'
const rules = 'Keep shared access clear.'

function estimate(start, end) {
  return {
    listing_id: LISTING_ID, listing_title: title, category_slug: 'residential-properties', listing_terms: rules, property_details: {},
    pricing_version: 'calendar_month_v1', start_date: start, end_date: end, advance_months: 1, min_months: 1, max_months: 12,
    monthly_centavos: 500000, rental_centavos: 500000, deposit_centavos: 500000, initial_centavos: 1000000, total_centavos: 1000000,
    schedule: [{ installment_no: 1, start_date: start, end_date: end, due_date: start, amount_centavos: 500000, prorated: false }],
  }
}

async function stubLease(page, { owner = false, pending = false, continuing = false, locale = 'en' } = {}) {
  const authId = owner ? OWNER_ID : USER_ID
  const state = { writes: [], quotes: [], requestId: pending ? '95555555-5555-4555-8555-555555555555' : null, missedReadback: false }
  const bookingId = continuing ? successor : source
  const start = continuing ? newStart : rented
  const end = continuing ? newEnd : expires
  const prior = estimate(start, end)
  state.continuationWrites = []
  state.continuationEvidence = continuing && !owner
    ? { id: evidence, submitted_at: now, renter_ack_at: null, review_status: 'pending' } : null
  await page.addInitScript(({ session, language }) => {
    localStorage.setItem('sb-test-project-auth-token', JSON.stringify(session))
    localStorage.setItem('erental-locale', language)
  }, { session: sessionFor(authId), language: locale })
  await mockMarketplace(page, async (route, { url, method, body }) => {
    if (method === 'OPTIONS') return false
    switch (url.pathname) {
      case '/rest/v1/profiles':
        await json(route, { ...profile, id: authId, verified_kind: 'identity', verified_at: now })
        return true
      case '/rest/v1/bookings':
        await json(route, {
          id: bookingId, listing_id: LISTING_ID, status: 'accepted', secure_payment_required: true, renter_id: USER_ID, owner_id: OWNER_ID,
          start_date: start, end_date: end, price: 5000, price_period: 'month', deposit: 5000, lease_snapshot: prior, renewal_of: continuing ? source : null,
          listings: { title, listing_photos: [] }, owner: { display_name: 'Test owner' }, tenant: { display_name: 'Test renter' },
        })
        return true
      case '/rest/v1/rental_agreements': {
        const value = {
          id: agreementId, booking_id: bookingId, version: 1, terms: rules, owner_accepted_at: now, renter_accepted_at: now,
          secure_contract: {
            schema_version: 1, mode: 'sandbox_only', currency: 'PHP', booking_id: bookingId, listing_title: title, listing_id: LISTING_ID,
            owner_id: OWNER_ID, renter_id: USER_ID, pricing_version: 'calendar_month_v1', lease_billing: prior, start_date: start, end_date: end,
            rental_centavos: 500000, deposit_centavos: 500000, installment_count: 1, payment_policy: 'Advance and deposit due.', dispute_policy: 'Request review if needed.',
          },
        }
        await json(route, url.searchParams.has('order') ? [value] : value)
        return true
      }
      case '/rest/v1/secure_payment_obligations':
        await json(route, [0, 1].map(slot => {
          const id = `1111111${slot}-1111-4111-8111-111111111111`
          const attempt = `2222222${slot}-2222-4222-8222-222222222222`
          return {
            id, booking_id: bookingId, agreement_id: agreementId, installment_no: slot, kind: slot === 0 ? 'deposit' : 'rental', amount_centavos: 500000, due_date: start,
            secure_funding_events: [{ obligation_id: id, amount_centavos: 500000, funded_at: now, sandbox_reference: attempt }],
            secure_checkout_attempts: [{ id: attempt, status: 'succeeded', amount_centavos: 500000, currency: 'PHP' }],
            secure_rental_releases: slot && !continuing ? [{ obligation_id: id, amount_centavos: 500000, released_at: now }] : [], secure_terminal_allocations: [],
          }
        }))
        return true
      case '/rest/v1/rpc/secure_transaction_reconciliation':
        await json(route, { balanced: true, funded_centavos: 1000000, held_centavos: continuing ? 1000000 : 500000, released_centavos: continuing ? 0 : 500000, refunded_centavos: 0, deducted_centavos: 0 })
        return true
      case '/rest/v1/secure_handover_evidence': {
        const value = { id: evidence, review_status: 'approved', condition: 'good', notes: 'Synthetic inspection', owner_confirmed_at: now, renter_ack_at: now }
        const evidenceRow = continuing ? state.continuationEvidence : value
        await json(route, url.searchParams.has('review_status')
          ? evidenceRow?.review_status === 'approved' ? evidenceRow : null
          : evidenceRow ? [evidenceRow] : [])
        return true
      }
      case '/rest/v1/rental_handovers':
      case '/rest/v1/secure_transaction_audit':
        await json(route, [])
        return true
      case '/rest/v1/secure_dispute_cases':
        await json(route, url.searchParams.has('status') ? null : [])
        return true
      case '/rest/v1/secure_release_holds':
      case '/rest/v1/secure_cancellation_requests':
      case '/rest/v1/secure_returns':
      case '/rest/v1/secure_transaction_settlements':
        await json(route, null)
        return true
      case '/rest/v1/listings':
        await json(route, { application_requirement_mask: 4, terms: rules })
        return true
      case '/rest/v1/rpc/fixed_term_lease_quote':
        state.quotes.push(body)
        await json(route, estimate(body.p_start, body.p_end))
        return true
      case '/rest/v1/rpc/request_lease_renewal':
        state.writes.push(body)
        state.requestId = body.p_request
        state.missedReadback = true
        await route.abort('failed')
        return true
      case '/rest/v1/rpc/lease_continuation_status':
        await json(route, { method: 'continued_occupancy', eligible: true, hold: false,
          deposit_centavos: 500000, evidence: state.continuationEvidence })
        return true
      case '/rest/v1/rpc/acknowledge_lease_continuation':
        state.continuationWrites.push(body)
        state.continuationEvidence = {
          id: body.p_evidence, submitted_at: now, renter_ack_at: owner ? null : now, review_status: 'pending',
        }
        if (owner) await route.abort('failed')
        else await json(route, body.p_evidence)
        return true
      case '/rest/v1/rpc/lease_renewal_details':
        if (state.missedReadback) {
          state.missedReadback = false
          await apiError(route)
        } else await json(route, {
          listing_id: LISTING_ID, start_date: newStart, can_request: !owner && !state.requestId,
          successors: state.requestId ? [{ id: successor, status: 'pending', start_date: newStart, end_date: newEnd, request_id: owner ? null : state.requestId }] : [],
        })
        return true
      default: return false
    }
  }, { signedIn: false })
  return state
}

test('the tenant reviews an adjoining quote and checks an interrupted request before sending anything else', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'dark' })
  const state = await stubLease(page)
  await page.goto(`/rentals/${source}`)
  const renewal = page.getByRole('region', { name: 'Lease renewal' })
  await renewal.getByLabel('Proposed end date (inclusive)').fill(newEnd)
  await renewal.getByRole('button', { name: 'View renewal quote' }).click()
  await expect(renewal.getByRole('heading', { name: 'Renewal estimate' })).toBeVisible()
  await expect(renewal.getByText('Required before handover', { exact: true }).locator('..')).toContainText('₱10,000')
  await expect(renewal.getByRole('region', { name: 'Calendar-month payment schedule' })).toContainText('Billing periods 1')
  expect(state.quotes).toEqual([{ p_listing: LISTING_ID, p_start: newStart, p_end: newEnd }])
  await renewal.getByRole('checkbox').check()
  await renewal.getByLabel('Message to owner (optional)').fill('Please review an adjoining lease term.')
  const capture = process.env.M92_RENEWAL_CAPTURE_DIR
  if (capture) await renewal.screenshot({ path: `${capture}/tenant-renewal-dark-mobile.png` })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await renewal.getByRole('button', { name: 'Request lease renewal' }).click()
  await expect(renewal.getByRole('alert')).toContainText('could not be confirmed')
  await expect(renewal.getByText('Renewal request recorded.')).not.toBeVisible()
  await expect(renewal.getByRole('button', { name: 'Send the same request again' })).not.toBeVisible()
  await renewal.getByRole('button', { name: 'Check renewal status' }).click()
  await expect(renewal.getByText('Renewal request recorded.', { exact: false })).toBeVisible()
  await expect(renewal.getByRole('link', { name: 'View renewal record' })).toHaveAttribute('href', `/rentals/${successor}`)
  expect(state.writes).toEqual([{
    p_booking: source, p_request: expect.any(String), p_end: newEnd, p_quote: estimate(newStart, newEnd),
    p_message: 'Please review an adjoining lease term.', p_answers: { rules_acknowledged: true, rules_text: rules },
  }])
})

test('the owner reviews the pending linked request from the existing booking workflow', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 850 })
  await stubLease(page, { owner: true, pending: true })
  await page.goto(`/rentals/${source}`)
  const renewal = page.getByRole('region', { name: 'Lease renewal' })
  await expect(renewal.getByRole('link', { name: 'Review renewal application' })).toHaveAttribute('href', `/bookings?tab=incoming#booking-${successor}`)
  await expect(renewal.getByRole('button', { name: 'Request lease renewal' })).not.toBeVisible()
  const capture = process.env.M92_RENEWAL_CAPTURE_DIR
  if (capture) await renewal.screenshot({ path: `${capture}/owner-renewal-light-desktop.png` })
})

test('the owner verifies an interrupted continued occupancy acknowledgment on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'dark' })
  const state = await stubLease(page, { owner: true, continuing: true })
  await page.goto('/rentals/' + successor + '#rental-handover-heading')
  const continuation = page.getByRole('region', { name: 'Continued occupancy', exact: true })
  const submit = continuation.getByRole('button', { name: 'Record owner confirmation' })
  await expect(submit).toBeDisabled()
  await expect(continuation.getByText('Original simulated deposit for full refund after review')).toContainText('₱5,000')
  await continuation.getByRole('checkbox').check()
  await submit.click()
  await expect(continuation.getByText('Waiting for the renter to confirm continued occupancy.')).toBeVisible()
  await expect(continuation.getByRole('alert')).toHaveCount(0)
  await expect(continuation.locator('input[type=file]')).toHaveCount(0)
  expect(state.continuationWrites).toEqual([{ p_booking: successor, p_evidence: expect.any(String) }])
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test('the renter confirms the exact continuation proposal in Filipino', async ({ page }) => {
  const state = await stubLease(page, { continuing: true, locale: 'fil' })
  await page.goto('/rentals/' + successor)
  const continuation = page.getByRole('region', { name: 'Patuloy na paninirahan', exact: true })
  await continuation.getByRole('checkbox').check()
  await continuation.getByRole('button', { name: 'Itala ang kumpirmasyon ng umuupa' }).click()
  await expect(continuation.getByText('Naitala ang parehong kumpirmasyon.', { exact: false })).toBeVisible()
  expect(state.continuationWrites).toEqual([{ p_booking: successor, p_evidence: evidence }])
})
