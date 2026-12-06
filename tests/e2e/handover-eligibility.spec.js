import { expect } from '@playwright/test'
import { apiError, json, test } from './fixtures.js'
import {
  checkoutBooking, checkoutPath, depositObligation, makeCheckoutModel, mockCheckout, rentalObligation,
} from './checkout-fixture.js'

const start = '2026-12-14'
const end = '2026-12-16'
const physicalEvidence = '90000000-0000-4000-8000-000000000041'
const fixtureJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9])

const eligibility = (status, today, action = null, evidence = null) => ({
  status, as_of: today, opens_on: start, closes_on: end, action, evidence_id: evidence,
})

async function fundedRental(page, role = 'owner') {
  const model = makeCheckoutModel({ pending: false })
  model.attempts = [
    { id: '90000000-0000-4000-8000-000000000030', request_id: '90000000-0000-4000-8000-000000000033',
      obligation_id: rentalObligation, amount_centavos: 150000, currency: 'PHP', status: 'succeeded' },
    { id: '90000000-0000-4000-8000-000000000031', request_id: '90000000-0000-4000-8000-000000000034',
      obligation_id: depositObligation, amount_centavos: 50000, currency: 'PHP', status: 'succeeded' },
  ]
  await mockCheckout(page, model, role)
}

function mockEligibility(page, getStatus) {
  return page.route('**/rest/v1/rpc/secure_handover_eligibility', async route => {
    if (route.request().method() !== 'POST') return route.fallback()
    expect(route.request().postDataJSON()).toEqual({ p_booking: checkoutBooking })
    const status = getStatus()
    return status ? json(route, status) : apiError(route)
  })
}

test('funded future rental shows its Manila start and refreshes at Manila midnight', async ({ page }) => {
  await fundedRental(page)
  await page.clock.install({ time: new Date('2026-12-13T15:59:10Z') })
  let status = eligibility('scheduled', '2026-12-13')
  let reads = 0
  await mockEligibility(page, () => { reads += 1; return status })
  await page.goto(checkoutPath)
  const panel = page.getByRole('region', { name: 'Handover verification' })
  await expect(panel.getByRole('status')).toContainText('Initial funding is confirmed. Handover opens on')
  await expect(panel.locator('time')).toHaveAttribute('datetime', start)
  await expect(page.getByRole('heading', { name: 'Handover scheduled' })).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Review evidence submission' })).toHaveCount(0)

  status = eligibility('open', start, 'submit')
  await page.clock.fastForward(60_000)
  await expect(panel.getByRole('button', { name: 'Review evidence submission' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Handover evidence required' })).toBeVisible()
  expect(reads).toBeGreaterThanOrEqual(2)
})

test('a stale confirmation checks the server again before any upload or mutation', async ({ page }) => {
  await fundedRental(page)
  let current = eligibility('open', start, 'submit')
  await mockEligibility(page, () => current)
  const writes = []
  page.on('request', request => {
    if (request.method() === 'POST' && /submit_secure_handover|secure-handover-photos/.test(request.url())) writes.push(request.url())
  })
  await page.goto(checkoutPath)
  const panel = page.getByRole('region', { name: 'Handover verification' })
  await panel.getByLabel('Item photograph (JPEG)').setInputFiles({ name: 'condition.jpg', mimeType: 'image/jpeg', buffer: fixtureJpeg })
  await panel.getByLabel('Condition and accessories').fill('Synthetic condition notes.')
  await panel.getByRole('button', { name: 'Review evidence submission' }).click()
  const dialog = page.getByRole('dialog', { name: 'Confirm handover action' })
  await expect(dialog).toBeVisible()

  current = eligibility('paused', start)
  await dialog.getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect(panel.getByRole('alert')).toContainText('Handover eligibility changed.')
  await expect(dialog).toHaveCount(0)
  await expect(panel.getByRole('heading', { name: 'Handover verification' })).toBeFocused()
  await expect(panel.getByRole('button', { name: 'Review evidence submission' })).toHaveCount(0)
  expect(writes).toEqual([])
})

test('eligibility errors can be retried and do not hide existing evidence in Filipino', async ({ page }) => {
  await fundedRental(page, 'renter')
  await page.addInitScript(() => localStorage.setItem('erental-locale', 'fil'))
  let status = null
  await mockEligibility(page, () => status)
  await page.route('**/rest/v1/secure_handover_evidence?*', route => {
    const query = new URL(route.request().url()).searchParams
    if (!query.has('method')) return route.fallback()
    return json(route, [{
      id: physicalEvidence, booking_id: checkoutBooking,
      photo_path: checkoutBooking + '/' + physicalEvidence + '.jpg',
      condition: 'good', notes: 'Ang orihinal na tala ng item.',
      review_status: 'pending', submitted_at: '2026-12-14T03:00:00Z',
      renter_ack_at: null, owner_confirmed_at: null, secure_handover_decisions: null,
    }])
  })
  await page.goto(checkoutPath)
  const panel = page.getByRole('region', { name: 'Pagtiyak sa pag-abot' })
  await expect(panel.getByText('Hindi nakumpirma kung maaari na ang pag-abot.', { exact: false })).toBeVisible()
  await expect(panel.getByText('Ang orihinal na tala ng item.')).toBeVisible()
  const issue = panel.getByRole('button', { name: 'Kilalanin ang pagtanggap at kunin ang code' })
  await expect(issue).toHaveCount(0)
  status = eligibility('open', start, 'issue', physicalEvidence)
  await panel.getByRole('button', { name: /I-refresh/ }).click()
  await expect(issue).toBeVisible()
  status = eligibility('ended', '2026-12-17')
  await panel.getByRole('button', { name: /I-refresh/ }).click()
  await expect(panel.getByText('Tapos na ang napagkasunduang mga araw ng pag-abot.', { exact: false })).toBeVisible()
  await expect(panel.getByText('Ang orihinal na tala ng item.')).toBeVisible()
  await expect(issue).toHaveCount(0)
})
