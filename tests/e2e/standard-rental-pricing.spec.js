import { expect } from '@playwright/test'
import { apiError, calls, fillListing, json, LISTING_ID, mockMarketplace, test, USER_ID } from './fixtures.js'

const requestPath = '/rest/v1/rpc/request_standard_rental'
const quotePath = '/rest/v1/rpc/standard_rental_quote'
const draftId = '44444444-4444-4444-8444-444444444444'
const bookingId = '55555555-5555-4555-8555-555555555555'
const priceError = 'Enter a positive rental price with up to two decimal places.'

async function chooseDates(form, start = '2099-01-10', end = '2099-01-11') {
  await form.getByLabel('From', { exact: true }).fill(start)
  await form.getByLabel('Until (inclusive)').fill(end)
}

test('ordinary requests wait for an authoritative quote and recover from a stale price', async ({ page }) => {
  let attempts = 0
  const model = await mockMarketplace(page, async (route, {url, method, model}) => {
    if (url.pathname !== requestPath || method !== 'POST') return false
    if (attempts++ === 0) {
      model.listing.price = 250
      await apiError(route, 'Rental charges changed. Check the current quote before applying.', 409, '40001')
    } else await json(route, bookingId)
    return true
  })
  await page.goto('/listings/' + LISTING_ID)
  const form = page.locator('.request-form')
  const submit = form.getByRole('button', {name: 'Send request'})
  await chooseDates(form)
  await expect(submit).toBeDisabled()
  await form.evaluate(node => node.requestSubmit())
  expect(calls(model, requestPath, 'POST')).toHaveLength(0)
  expect(calls(model, '/rest/v1/bookings', 'POST')).toHaveLength(0)

  await form.getByRole('button', {name: 'Check current quote'}).click()
  await expect(form.getByRole('region', {name: 'Current rental quote'})).toContainText('₱400')
  await submit.click()
  await expect(form.getByRole('alert')).toContainText('The rental quote changed.')
  await expect(submit).toBeDisabled()
  await expect(form.getByLabel('From', {exact: true})).toHaveValue('2099-01-10')
  await form.getByRole('button', {name: 'Check current quote'}).click()
  await expect(form.getByRole('region', {name: 'Current rental quote'})).toContainText('₱500')
  await submit.click()
  await expect(page.getByRole('status').filter({hasText: 'Request sent!'})).toBeVisible()
  const writes = calls(model, requestPath, 'POST')
  expect(writes).toHaveLength(2)
  expect(writes.map(({body}) => body.p_quote.total_centavos)).toEqual([40000, 50000])
  expect(writes[0].body.p_request).not.toBe(writes[1].body.p_request)
  expect(calls(model, '/rest/v1/bookings', 'POST')).toHaveLength(0)
})

test('an unconfirmed booking response retries the same intent and quote', async ({ page }) => {
  let sent = false
  const model = await mockMarketplace(page, async (route, { url, method }) => {
    if (url.pathname !== requestPath || method !== 'POST') return false
    if (sent) await json(route, bookingId)
    else {
      sent = true
      await apiError(route, 'Unconfirmed response', 503)
    }
    return true
  })
  await page.goto('/listings/' + LISTING_ID)
  const form = page.locator('.request-form')
  await chooseDates(form)
  await form.getByRole('button', {name: 'Check current quote'}).click()
  await form.getByRole('button', {name: 'Send request'}).click()
  await expect(form.getByRole('alert')).toContainText('We couldn’t confirm your request was sent.')
  await form.getByRole('button', {name: 'Send request'}).click()
  await expect(page.getByRole('status').filter({hasText: 'Request sent!'})).toBeVisible()
  const writes = calls(model, requestPath, 'POST')
  expect(writes).toHaveLength(2)
  expect(writes[0].body).toEqual(writes[1].body)
})

test('listing publication rejects zero and sub-cent rates and preserves a zero deposit', async ({ page }) => {
  const model = await mockMarketplace(page)
  await page.goto('/list')
  await fillListing(page)
  const price = page.getByLabel('Rental price (₱)')
  for (const rate of ['0', '0.001', '10000000000']) {
    await price.fill(rate)
    await page.getByRole('button', {name: 'Publish listing'}).click()
    await expect(page.getByRole('alert')).toContainText(priceError)
    await expect(price).toBeFocused()
    expect(calls(model, '/rest/v1/listings', 'POST')).toHaveLength(0)
  }
  await price.fill('0.01')
  await page.getByLabel(/Deposit \(₱,/).fill('0')
  await page.getByRole('button', {name: 'Publish listing'}).click()
  await expect(page).toHaveURL(/\/listings\/[a-z0-9-]+$/)
  const writes = calls(model, '/rest/v1/listings', 'POST')
  expect(writes).toHaveLength(1)
  expect(writes[0].body).toMatchObject({ price: 0.01, deposit: 0 })
})

test('an old zero-price listing stays visible on its public link with a pricing explanation', async ({ page }) => {
  const model = await mockMarketplace(page)
  model.listing.price = 0
  await page.goto('/listings/' + LISTING_ID)
  await expect(page.getByText('The owner must set a valid rental price before you can request this listing.')).toBeVisible()
  await expect(page.getByRole('button', {name: 'Send request'})).toHaveCount(0)
  expect(calls(model, quotePath, 'POST')).toHaveLength(0)
  expect(calls(model, requestPath, 'POST')).toHaveLength(0)
})

test('recovered drafts at a zero price remain private until corrected', async ({ page }) => {
  const model = await mockMarketplace(page, async (route, { url, method }) => {
    if (url.pathname !== '/rest/v1/owner_listing_drafts' || method !== 'GET') return false
    await json(route, [{
      id: draftId, owner_id: USER_ID, revision: 1, published_id: null, details: {},
      form: { categoryId: '1', title: 'Private camera draft', description: 'A recorder with batteries and a charger.', price: '0', location: 'Iligan City' },
    }])
    return true
  })
  await page.goto('/list?draft=' + draftId)
  const price = page.getByLabel('Rental price (₱)')
  await expect(price).toHaveValue('0')
  await page.getByRole('button', {name: 'Publish listing'}).click()
  await expect(page.getByRole('alert')).toContainText(priceError)
  await expect(price).toBeFocused()
  expect(calls(model, '/rest/v1/rpc/publish_owner_listing_draft', 'POST')).toHaveLength(0)
  expect(calls(model, '/rest/v1/listings', 'POST')).toHaveLength(0)
})

for (const timezoneId of ['Asia/Manila', 'UTC', 'America/Los_Angeles', 'Pacific/Auckland']) {
  test.describe(timezoneId, () => {
    test.use({timezoneId})

    test('running form invalidates a selected start and quote at Manila midnight', async ({ page }) => {
      await page.clock.install({ time: new Date('2024-12-31T15:59:35Z') })
      const model = await mockMarketplace(page)
      await page.goto('/listings/' + LISTING_ID)
      const form = page.locator('.request-form')
      const start = form.getByLabel('From', { exact: true })
      const submit = form.getByRole('button', { name: 'Send request' })
      await expect(start).toHaveAttribute('min', '2024-12-31')
      await chooseDates(form, '2024-12-31', '2025-01-02')
      await form.getByRole('button', { name: 'Check current quote' }).click()
      await expect(submit).toBeEnabled()
      await page.clock.fastForward(26_000)
      await expect(start).toHaveAttribute('min', '2025-01-01')
      await expect(submit).toBeDisabled()
      await expect(form.getByRole('region', { name: 'Current rental quote' })).toHaveCount(0)
      await expect(form.getByRole('status')).toContainText('The start date has passed in the Philippines.')
      await form.evaluate(node => node.requestSubmit())
      expect(calls(model, requestPath, 'POST')).toHaveLength(0)

      await chooseDates(form, '2025-01-01', '2025-01-01')
      await form.getByRole('button', { name: 'Check current quote' }).click()
      await expect(submit).toBeEnabled()
      await submit.click()
      await expect(page.getByRole('status').filter({hasText: 'Request sent!'})).toBeVisible()
      expect(calls(model, requestPath, 'POST').at(0).body).toMatchObject({
        p_start: '2025-01-01', p_end: '2025-01-01', p_quote: {rental_centavos: 20000},
      })
    })
  })
}
