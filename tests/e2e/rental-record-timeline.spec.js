import { expect } from '@playwright/test'
import { apiError, calls, json, mockMarketplace, OWNER_ID, test, USER_ID } from './fixtures.js'

const bookingId = '90000000-0000-4000-8000-000000000081'
const handover = {
  id: '90000000-0000-4000-8000-000000000082', stage: 'check_in', condition: 'good',
  recorded_at: '2026-12-04T04:00:00Z', recorded_by: USER_ID, notes: 'Synthetic condition note',
}
const happened_at = '2026-12-04T04:00:00.213456Z'
const timelinePath = '/rest/v1/rpc/rental_record_timeline'
const row = (key, data = {}) => ({
  event_key: 'application:' + key, kind: 'booking_status', state: 'accepted',
  actor_role: null, reference: bookingId, happened_at, ...data,
})

async function fixture(page, { older = [], first = [], unavailable = false } = {}) {
  return mockMarketplace(page, async (route, { url, method, body }) => {
    if (method === 'OPTIONS') return false
    if (url.pathname === '/rest/v1/bookings') {
      await json(route, {
        id: bookingId, owner_id: USER_ID, renter_id: OWNER_ID, status: 'accepted',
        secure_payment_required: false, start_date: '2026-12-04', end_date: '2026-12-05', price: 500,
        price_period: 'day', deposit: 0, listings: { title: 'Synthetic van', categories: { slug: 'vehicles-transportation' } },
      })
    } else if (url.pathname === '/rest/v1/rental_agreements') {
      await json(route, [{
        id: 'agreement-fixture', version: 1, terms: 'Synthetic agreement',
        owner_accepted_at: '2026-12-03T00:00:00Z', renter_accepted_at: '2026-12-03T01:00:00Z',
      }])
    } else if (url.pathname === '/rest/v1/rental_handovers') {
      await json(route, [handover])
    } else if (url.pathname === timelinePath) {
      if (unavailable) {
        unavailable = false
        await apiError(route)
      } else await json(route, body.p_before_key ? older : first)
    } else return false
    return true
  })
}

test('shows a category inspection checklist and the recorded actor and time on mobile', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('erental-locale', 'fil'))
  await page.setViewportSize({ width: 320, height: 800 })
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await fixture(page)
  await page.goto('/rentals/' + bookingId)
  await expect(page.getByText('Checklist sa pagsasauli')).toBeVisible()
  await expect(page.getByText('Itala ang odometer at antas ng gasolina o charge.')).toBeVisible()
  const provenance = page.locator('.rental-evidence-provenance')
  await expect(provenance).toContainText('May-ari')
  await expect(provenance.locator('time')).toHaveAttribute('datetime', handover.recorded_at)
  await expect(page.getByText('Timeline ng rental', { exact: true })).toBeVisible()
  await expect.poll(() => page.evaluate(() => {
    const viewport = document.documentElement
    return viewport.scrollWidth - viewport.clientWidth
  })).toBeLessThanOrEqual(0)
})

test('loads the timeline on request, retries a failed read and uses the exact older-event cursor', async ({ page }) => {
  const first = Array.from({ length: 26 }, (_, i) => row(i + 10))
  first[0] = row(10, { kind: 'application_submitted', state: 'pending', actor_role: 'renter' })
  const model = await fixture(page, {
    first, older: [row(35, { kind: 'handover_review', state: 'approved', actor_role: 'reviewer' })], unavailable: true,
  })
  await page.goto('/rentals/' + bookingId)
  const control = page.locator('summary').filter({ hasText: 'Rental timeline' })
  await expect(control).toBeVisible()
  expect(calls(model, timelinePath, 'POST')).toHaveLength(0)
  await control.focus()
  await page.keyboard.press('Enter')
  const timeline = page.getByRole('region', { name: 'Rental timeline' })
  await expect(timeline.getByRole('alert')).toHaveText('The rental timeline could not be loaded.')
  await timeline.getByRole('button', { name: 'Retry timeline' }).click()
  await expect(timeline.getByText('Pending at this event')).toBeVisible()
  await expect(timeline.getByRole('listitem')).toHaveCount(25)
  await timeline.getByRole('button', { name: 'Older events' }).click()
  await expect(timeline.getByText('Handover evidence reviewed')).toBeVisible()
  await expect(timeline.getByText('Independent reviewer', { exact: false })).toBeVisible()
  expect(calls(model, timelinePath, 'POST').at(-1).body).toEqual({
    p_booking: bookingId, p_before_at: happened_at, p_before_key: first[24].event_key,
  })
  await timeline.getByRole('button', { name: 'Newer events' }).click()
  await expect(timeline.getByRole('listitem')).toHaveCount(25)
})
