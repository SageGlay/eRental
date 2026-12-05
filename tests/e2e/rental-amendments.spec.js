import { expect } from '@playwright/test'
import { json, LISTING_ID, mockMarketplace, OWNER_ID, profile, sessionFor, test, USER_ID } from './fixtures.js'

const booking = '52000000-0000-4000-8000-000000000008'
const amendment = '52000000-0000-4000-8000-000000000009'
const dates = { start: '2027-02-02', end: '2027-02-04', revised: '2027-02-06' }

function quote(end) {
  const rent = end === dates.revised ? 25015 : 15009
  return {
    pricing_version: 'booking_rate_v1', start_date: dates.start, end_date: end,
    rate_centavos: 5003, rate_period: 'day', rental_centavos: rent, deposit_centavos: 10075,
    total_centavos: rent + 10075, base_revision: 1796496000,
  }
}

async function stub(page, { viewer = USER_ID, proposal = false, loseResponse = false, locale = 'en' } = {}) {
  const model = {
    writes: [],
    row: proposal ? {
      id: amendment, proposed_by: USER_ID, status: 'pending',
      original_quote: quote(dates.end), proposed_quote: quote(dates.revised),
      proposed_at: '2027-01-31T08:00:00Z', expires_at: '2027-02-01T16:00:00Z',
    } : null,
    end_date: dates.end,
  }
  await page.addInitScript(({ session, locale }) => {
    localStorage.setItem('sb-test-project-auth-token', JSON.stringify(session))
    localStorage.setItem('erental-locale', locale)
  }, { session: sessionFor(viewer), locale })
  await mockMarketplace(page, async (route, { url, method, body }) => {
    if (method === 'OPTIONS') return false
    if (url.pathname === '/rest/v1/profiles') {
      await json(route, { ...profile, id: viewer })
      return true
    }
    if (url.pathname === '/rest/v1/bookings') {
      await json(route, {
        id: booking, listing_id: LISTING_ID, owner_id: OWNER_ID, renter_id: USER_ID,
        status: 'accepted', secure_payment_required: false,
        start_date: dates.start, end_date: model.end_date, price: 50.03, price_period: 'day', deposit: 100.75,
        listings: { title: 'Synthetic rental', listing_photos: [] },
        owner: { display_name: 'Test owner' }, tenant: { display_name: 'Test renter' },
      })
      return true
    }
    if (['/rest/v1/rental_handovers', '/rest/v1/rental_agreements'].includes(url.pathname)) {
      await json(route, [])
      return true
    }
    if (url.pathname === '/rest/v1/rpc/rental_amendments') {
      await json(route, {
        booking_id: booking, start_date: dates.start, end_date: model.end_date,
        can_propose: !model.row || model.row.status !== 'pending', has_more: false,
        proposals: model.row ? [model.row] : [],
      })
      return true
    }
    if (url.pathname === '/rest/v1/rpc/rental_amendment_quote') {
      await json(route, quote(body.p_end))
      return true
    }
    if (url.pathname === '/rest/v1/rpc/propose_rental_amendment') {
      model.writes.push(body)
      model.row = {
        id: body.p_proposal, proposed_by: viewer, status: 'pending',
        original_quote: quote(dates.end), proposed_quote: body.p_quote,
        proposed_at: '2027-01-31T08:00:00Z', expires_at: '2027-02-01T16:00:00Z',
      }
      if (loseResponse) await route.abort('failed')
      else await json(route, model.row.id)
      return true
    }
    if (url.pathname === '/rest/v1/rpc/decide_rental_amendment') {
      model.writes.push(body)
      model.row = { ...model.row, status: body.p_decision, decided_at: '2027-01-31T08:12:00Z', decided_by: viewer }
      if (body.p_decision === 'accepted') model.end_date = model.row.proposed_quote.end_date
      await json(route, body.p_decision)
      return true
    }
    return false
  }, { signedIn: false })
  return model
}

test('renter reviews exact charges and recovers an interrupted proposal without duplicating it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'dark' })
  const model = await stub(page, { loseResponse: true })
  await page.goto('/rentals/' + booking)
  const panel = page.getByRole('region', { name: 'Rental amendments' })
  await panel.getByLabel('Proposed end date (inclusive)').fill(dates.revised)
  await panel.getByRole('button', { name: 'Review revised quote' }).click()
  await expect(panel.getByRole('heading', { name: 'Exact revised quote' })).toBeVisible()
  await expect(panel.getByText('₱350.90')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await panel.getByRole('button', { name: 'Propose and consent to these dates' }).click()
  await expect(panel.getByRole('alert')).toContainText('could not be confirmed')
  await expect(panel.getByRole('button', { name: 'Propose and consent to these dates' })).toBeDisabled()
  await panel.getByRole('button', { name: 'Check amendment status' }).click()
  await expect(panel.getByText('The amendment update was recorded.')).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Withdraw proposal' })).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Accept revised dates and charges' })).toHaveCount(0)
  expect(model.writes).toHaveLength(1)
  expect(model.writes[0].p_quote).toEqual(quote(dates.revised))
})

test('owner can accept the other participant’s exact quote from the Filipino rental record', async ({ page }) => {
  const model = await stub(page, { viewer: OWNER_ID, proposal: true, locale: 'fil' })
  await page.goto('/rentals/' + booking)
  const panel = page.getByRole('region', { name: 'Mga pagbabago sa renta' })
  await expect(panel.getByRole('heading', { name: 'Orihinal na mga tuntunin' })).toBeVisible()
  await panel.getByRole('button', { name: 'Tanggapin ang bagong mga petsa at singil' }).click()
  await expect(panel.getByRole('heading', { name: /Naipatupad/ })).toBeVisible()
  expect(model.writes).toEqual([{ p_booking: booking, p_proposal: amendment, p_decision: 'accepted' }])
  expect(model.end_date).toBe(dates.revised)
})
