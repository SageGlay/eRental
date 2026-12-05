import { expect } from '@playwright/test'
import { json, mockMarketplace, OWNER_ID, test, USER_ID } from './fixtures.js'
import { checkoutPath, makeCheckoutModel, mockCheckout, paidAt } from './checkout-fixture.js'

const booking = '90000000-0000-4000-8000-000000000051'
const agreement = '90000000-0000-4000-8000-000000000052'
const recordPath = '/rentals/' + booking
const storagePath = '/storage/v1/object/rental-agreements/' + booking + '/' + agreement + '.pdf'

async function agreementFixture(page, correctPath = true) {
  return mockMarketplace(page, async (route, { url, method, model }) => {
    if (method === 'OPTIONS') return false
    if (url.pathname === '/rest/v1/bookings') {
      await json(route, {
        id: booking, owner_id: USER_ID, renter_id: OWNER_ID, status: 'accepted',
        secure_payment_required: false, start_date: '2026-12-04', end_date: '2026-12-05',
        price: 500, price_period: 'day', deposit: 0, listings: { title: 'Synthetic van' },
      })
    } else if (url.pathname === '/rest/v1/rental_agreements') {
      await json(route, [{
        id: agreement, version: 1, terms: 'Synthetic agreement',
        document_path: correctPath ? booking + '/' + agreement + '.pdf' : 'unexpected/attachment.pdf',
      }])
    } else if (url.pathname === '/rest/v1/rental_handovers') {
      await json(route, [])
    } else if (url.pathname === storagePath) {
      const reads = model.calls.filter(call => call.path === storagePath)
      await route.fulfill({
        status: 200, contentType: 'application/pdf',
        body: reads.length === 1 ? 'Unexpected fixture contents' : '%PDF-1.4',
        headers: { 'access-control-allow-origin': '*' },
      })
    } else return false
    return true
  })
}

test('checks private agreement contents before showing a temporary preview and supports retry', async ({ page }) => {
  const model = await agreementFixture(page)
  await page.goto(recordPath)
  const open = page.getByRole('button', { name: 'Open private PDF' })
  await open.click()
  await expect(page.getByRole('alert').filter({ hasText: 'The private PDF could not be opened.' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'View downloaded PDF' })).toHaveCount(0)

  await open.click()
  await expect(page.getByRole('link', { name: 'View downloaded PDF' })).toHaveAttribute('href', /^blob:/)
  expect(model.calls.filter(call => call.path === storagePath)).toHaveLength(2)
  await page.getByRole('button', { name: 'Close PDF' }).click()
  await expect(page.getByRole('link', { name: 'View downloaded PDF' })).toHaveCount(0)
})

test('refuses to fetch a private attachment that does not match its rental version', async ({ page }) => {
  const model = await agreementFixture(page, false)
  await page.goto(recordPath)
  await page.getByRole('button', { name: 'Open private PDF' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'The private PDF could not be opened.' })).toBeVisible()
  expect(model.calls.some(call => call.path.startsWith('/storage/v1/'))).toBe(false)
})

test('private dispute photo uses an on-demand preview with keyboard return', async ({ page }) => {
  const caseId = '90000000-0000-4000-8000-000000000053'
  const statement = '90000000-0000-4000-8000-000000000054'
  const object = caseId + '/' + statement + '.jpg'
  const model = makeCheckoutModel()
  model.dispute = {
    id: caseId, category: 'damage', status: 'open',
    secure_dispute_statements: [{ id: statement, kind: 'statement', note: 'Synthetic evidence', created_at: paidAt, photo_path: object }],
  }
  await mockCheckout(page, model)
  const jpeg = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/2wBDAQMDAwQDBAgEBAgQCwkLEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBD/wAARCAABAAEDAREAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAABv/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAH/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8ACGMRP//Z', 'base64')
  let reads = 0
  await page.route('**/storage/v1/object/secure-dispute-photos/' + object, async route => {
    reads += 1
    await route.fulfill({
      body: jpeg, contentType: 'image/jpeg', headers: { 'access-control-allow-origin': '*' },
    })
  })
  await page.goto(checkoutPath)
  const open = page.getByRole('button', { name: 'View private photograph' })
  await expect(open).toBeVisible()
  expect(reads).toBe(0)
  await open.focus()
  await page.keyboard.press('Enter')
  const preview = page.getByRole('img', { name: 'Private dispute evidence' })
  await expect(preview).toHaveAttribute('src', /^blob:/)
  await expect.poll(() => preview.evaluate(image => image.naturalWidth)).toBe(1)
  const close = page.getByRole('button', { name: 'Close photograph' })
  await expect(close).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(preview).toHaveCount(0)
  await expect(open).toBeFocused()
  expect(reads).toBe(1)
})
