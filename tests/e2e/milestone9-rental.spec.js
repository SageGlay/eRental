import { mockMarketplace, json, test } from './fixtures.js'
import { expect } from '@playwright/test'

const bookingId = '90000000-0000-4000-8000-000000000001'
const agreementId = '90000000-0000-4000-8000-000000000002'
const obligationId = '90000000-0000-4000-8000-000000000003'
const depositId = '90000000-0000-4000-8000-000000000004'
const attemptId = '90000000-0000-4000-8000-000000000005'
const requestId = '90000000-0000-4000-8000-000000000007'
const depositAttemptId = '90000000-0000-4000-8000-000000000008'

export async function mockRental(page, { failed = false, mutual = true, held = false, legacy = false, owner = false, disputed = false, invalidPrice = false } = {}) {
  const checkoutWrites = []
  let paymentStatus = held ? 'succeeded' : 'pending'
  const dispute = { id: '90000000-0000-4000-8000-000000000006', status: 'open', category: 'other' }
  const agreement = {
    id: agreementId, booking_id: bookingId, version: 1,
    terms: 'Return the kit with its charger and padded case.',
    owner_accepted_at: '2026-11-30T09:00:00Z',
    renter_accepted_at: mutual ? '2026-11-30T10:00:00Z' : null,
    secure_contract: {
      schema_version: 1, currency: 'PHP', mode: 'sandbox_only', listing_title: 'Fujifilm camera kit',
      start_date: '2026-12-14', end_date: '2026-12-16', rental_centavos: 150000,
      deposit_centavos: 50000, installment_count: 1,
      payment_policy: 'First payment and security deposit due before pickup.',
      dispute_policy: 'Both participants can request a review through the rental record.',
    },
  }
  const obligationFor = (id, kind, installment, amount, funded) => ({
    id, booking_id: bookingId, agreement_id: agreementId, kind, installment_no: installment,
    amount_centavos: amount, due_date: '2026-12-14',
    secure_funding_events: funded ? [{ obligation_id: id, amount_centavos: amount, funded_at: '2026-11-30T11:00:00Z', sandbox_reference: kind === 'rental' ? attemptId : depositAttemptId }] : [],
    secure_checkout_attempts: kind === 'rental' && mutual ? [{ id: attemptId, request_id: requestId, status: paymentStatus, amount_centavos: amount, currency: 'PHP' }] : [],
    secure_rental_releases: [], secure_terminal_allocations: [],
  })
  await mockMarketplace(page, async (route, { url, method, body }) => {
    const path = url.pathname
    if (method === 'OPTIONS') return false
    if (path === '/rest/v1/bookings') await json(route, { id: bookingId, secure_payment_required: !legacy, status: 'accepted', renter_id: owner ? '22222222-2222-4222-8222-222222222222' : '11111111-1111-4111-8111-111111111111', owner_id: owner ? '11111111-1111-4111-8111-111111111111' : '22222222-2222-4222-8222-222222222222', start_date: '2026-12-14', end_date: '2026-12-16', listings: { title: 'Fujifilm camera kit' }, price: invalidPrice ? 0 : 500, price_period: 'day', deposit: 500 })
    else if (path === '/rest/v1/rental_agreements') await json(route, url.searchParams.has('order') ? (invalidPrice ? [] : [agreement]) : (invalidPrice ? null : agreement))
    else if (path === '/rest/v1/rental_handovers') await json(route, [])
    else if (path === '/rest/v1/secure_payment_obligations') {
      await json(route, invalidPrice ? [] : [obligationFor(depositId, 'deposit', 0, 50000, held), obligationFor(obligationId, 'rental', 1, 150000, paymentStatus === 'succeeded')])
    } else if (path === '/rest/v1/rpc/secure_transaction_reconciliation') {
      const funded = (paymentStatus === 'succeeded' ? 150000 : 0) + (held ? 50000 : 0)
      await json(route, { balanced: !failed, funded_centavos: funded, held_centavos: funded, released_centavos: 0, refunded_centavos: 0, deducted_centavos: 0 })
    } else if (path === '/rest/v1/secure_handover_evidence') await json(route, url.searchParams.has('review_status') ? null : [])
    else if (path === '/rest/v1/secure_dispute_cases') await json(route, url.searchParams.has('status') ? disputed ? { id: dispute.id } : null : disputed ? [dispute] : [])
    else if (path === '/rest/v1/secure_transaction_audit') await json(route, [])
    else if (['/rest/v1/secure_returns', '/rest/v1/secure_transaction_settlements', '/rest/v1/secure_cancellation_requests', '/rest/v1/secure_release_holds'].includes(path)) await json(route, null)
    else if (path === '/functions/v1/sandbox-self-service') {
      checkoutWrites.push(body)
      paymentStatus = body.outcome
      await json(route, { status: paymentStatus })
    } else return false
    return true
  })
  return { checkoutWrites }
}

export const rentalPath = '/rentals/' + bookingId

test('an accepted historical zero-price rental offers cancellation review and cannot publish an agreement', async ({ page }) => {
  await mockRental(page, { owner: true, invalidPrice: true })
  await page.goto(rentalPath)
  await expect(page.getByText('Review the recorded rental price', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Review agreement before publishing' })).toHaveCount(0)
  await page.getByRole('link', { name: 'Review pre-handover cancellation' }).click()
  await expect(page).toHaveURL(/#rental-return-heading$/)
  await expect(page.getByRole('heading', { name: 'Return and settlement' })).toBeFocused()
  await page.getByText('Request pre-handover cancellation', { exact: true }).click()
  await expect(page.getByRole('button', { name: 'Request cancellation review' })).toBeVisible()
})

test('rental layout keeps terms visible while the history stays available', async ({ page }) => {
  await mockRental(page)
  await page.goto(rentalPath)
  await expect(page.getByRole('heading', { name: 'Fujifilm camera kit', exact: true })).toBeVisible()
  await expect(page.getByText('Return the kit with its charger and padded case.')).toBeVisible()
  await expect(page.getByText('Payment schedule', { exact: true })).toBeVisible()
  const audit = page.locator('summary').filter({ hasText: 'Transaction history' })
  await expect(audit).toBeVisible()
  await expect(page.getByRole('button', { name: 'Refresh audit' })).toBeHidden()
  await audit.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Refresh audit' })).toBeVisible()
})

test('pending checkout keeps the explicit charge disclosure and sends the same attempt', async ({ page }) => {
  const { checkoutWrites } = await mockRental(page)
  await page.goto(rentalPath)
  await expect(page.getByRole('heading', { name: 'Payment schedule' })).toBeVisible()
  const complete = page.getByRole('button', { name: 'Continue checkout', exact: true })
  // The repository default disables self-service presentation. Keep this
  // assertion paired with the dedicated flag-enabled browser run.
  if (process.env.VITE_ERENTAL_SELF_SERVICE_SANDBOX === 'true') {
    await complete.click()
    const confirmation = page.getByRole('dialog', { name: 'Checkout', exact: true })
    await confirmation.getByRole('button', { name: 'Choose payment method' }).click()
    await confirmation.getByRole('radio', { name: /^GCash/ }).check()
    await confirmation.getByRole('button', { name: 'Continue to payment' }).click()
    await expect(confirmation).toContainText('This is a demonstration payment. No real money will be charged.')
    await expect(confirmation).toContainText('₱1,500')
    await confirmation.getByRole('button', { name: 'Pay ₱1,500', exact: true }).click()
    await expect.poll(() => checkoutWrites).toEqual([{ attempt_id: attemptId, outcome: 'succeeded' }])
    await expect(confirmation.getByRole('heading', { name: 'Payment successful', exact: true })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(confirmation).toHaveCount(0)
    await expect(page.getByText('Held', { exact: true })).toBeVisible()
    await expect(complete).toHaveCount(0)
    await page.getByText('Transaction records and receipts', { exact: true }).click()
    await page.getByRole('button', { name: 'View receipt' }).click()
    const receipt = page.getByRole('dialog', { name: 'Transaction receipt' })
    await expect(receipt).toContainText('Simulation only — not an official receipt, tax invoice or proof of real money transfer.')
    const download = page.waitForEvent('download')
    await receipt.getByRole('button', { name: 'Download receipt' }).click()
    expect((await download).suggestedFilename()).toBe(`ER-SIM-FUNDING-${obligationId.toUpperCase()}.txt`)
  } else {
    await expect(page.getByText('Awaiting confirmation', { exact: true })).toBeVisible()
    await expect(complete).toHaveCount(0)
    expect(checkoutWrites).toEqual([])
  }
})

test('reconciliation failure keeps actions inaccessible', async ({ page }) => {
  await mockRental(page, { failed: true })
  await page.goto(rentalPath)
  await expect(page.getByRole('alert').filter({ hasText: 'require reconciliation' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Payment schedule' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /checkout|retry payment/i })).toHaveCount(0)
  await expect(page.getByText('Progress not confirmed', { exact: true })).toBeVisible()
})

test('owners see that the renter must complete initial payments', async ({ page }) => {
  await mockRental(page, { owner: true })
  await page.goto(rentalPath)
  const schedule = page.getByRole('region', { name: 'Payment schedule' })
  await expect(schedule.getByText('Waiting for the renter to complete the required initial payments.')).toBeVisible()
  await expect(schedule.getByRole('button', { name: /checkout|retry payment/i })).toHaveCount(0)
})

test('a pending dispute remains visible and removes checkout instructions and actions', async ({ page }) => {
  await mockRental(page, { disputed: true })
  await page.goto(rentalPath)
  await expect(page.getByRole('region', { name: 'Transaction disputes' }).getByText('Dispute under review', { exact: true })).toBeVisible()
  const schedule = page.getByRole('region', { name: 'Payment schedule' })
  await expect(schedule.getByText('Awaiting confirmation', { exact: true })).toBeVisible()
  await expect(schedule.getByText(/available checkout actions/)).toHaveCount(0)
  await expect(schedule.getByRole('button', { name: /checkout|retry payment/i })).toHaveCount(0)
})

test('legacy agreement uses recorded condition progress without offering secure payment', async ({ page }) => {
  await mockRental(page, { legacy: true })
  await page.goto(rentalPath)
  const progress = page.getByRole('region', { name: 'Ready for check-in' })
  await expect(progress).toContainText('The owner records check-in when they hand over the item.')
  await expect(page.getByRole('heading', { name: 'Rental agreement', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Payment schedule' })).toHaveCount(0)
})

test('mobile stage details and Filipino labels remain usable at narrow widths', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('erental-locale', 'fil'))
  await mockRental(page, { mutual: false })
  await page.goto(rentalPath)
  await expect(page.getByRole('heading', { name: 'Digital na kasunduan', exact: true })).toBeVisible()
  const stages = page.locator('.rental-progress__details > summary')
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await stages.focus()
  await page.keyboard.press('Space')
  await expect(page.locator('[aria-current="step"]')).toContainText('Kasunduan')
})
