import { expect } from '@playwright/test'
import { test, mockMarketplace, apiError, calls, json, LISTING_ID } from './fixtures.js'

const bookingPath = '/rest/v1/rpc/request_standard_rental'
const screeningQuery = url => url.pathname === '/rest/v1/listings' && url.searchParams.get('select') === 'application_requirement_mask,terms'

test('screening failures block submission and retry retains entered rental dates', async ({ page }) => {
  let invalid = true
  const model = await mockMarketplace(page, async (route, { url }) => {
    if (screeningQuery(url) && invalid) {
      await json(route, { application_requirement_mask: 99, terms: '' })
      return true
    }
    return false
  })
  await page.goto('/listings/' + LISTING_ID)
  const form = page.locator('.request-form')
  await expect(form.getByRole('alert')).toContainText('Rental application requirements could not be checked')
  await form.getByLabel('From', { exact: true }).fill('2099-01-10')
  await form.getByLabel('Until (inclusive)').fill('2099-01-11')
  await expect(form.getByRole('button', { name: 'Send request' })).toBeDisabled()
  await form.evaluate(node => node.requestSubmit())
  expect(calls(model, bookingPath, 'POST')).toHaveLength(0)
  invalid = false
  await form.getByRole('button', { name: 'Try again' }).click()
  await form.getByRole('button', { name: 'Check current quote' }).click()
  await expect(form.getByRole('button', { name: 'Send request' })).toBeEnabled()
  await expect(form.getByLabel('From', { exact: true })).toHaveValue('2099-01-10')
  await expect(form.getByLabel('Until (inclusive)')).toHaveValue('2099-01-11')
})

test('language switch preserves application fields, canonical answers and the owner’s terms', async ({ page }) => {
  const model = await mockMarketplace(page)
  model.listing.application_requirement_mask = 7
  model.listing.terms = 'Return the camera in its original case.'
  await page.goto('/listings/' + LISTING_ID)
  const form = page.locator('.request-form')
  await form.getByLabel('From', { exact: true }).fill('2099-01-10')
  await form.getByLabel('Until (inclusive)').fill('2099-01-11')
  await form.getByRole('button', { name: 'Check current quote' }).click()
  await expect(form.getByRole('button', { name: 'Submit application' })).toBeEnabled()
  await form.getByLabel('Rental purpose', { exact: true }).selectOption('personal')
  await form.getByLabel('Number of users or occupants').fill('2')
  await form.getByLabel('I acknowledge the rental rules shown above.').check()
  await form.getByLabel('Message to the owner (optional)').fill('Please keep my original message.')
  await page.getByLabel('Display language').selectOption('fil')
  await expect(form.getByLabel('Mula', { exact: true })).toHaveValue('2099-01-10')
  await expect(form.getByLabel('Layunin ng rental')).toHaveValue('personal')
  await expect(form.getByLabel('Bilang ng gagamit o titira')).toHaveValue('2')
  await expect(form.getByRole('checkbox')).toBeChecked()
  await expect(form.getByText(model.listing.terms, { exact: true })).toBeVisible()
  await form.getByRole('button', { name: 'Isumite ang application' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Naipadala na ang request!' })).toBeVisible()
  const submitted = calls(model, bookingPath, 'POST')
  expect(submitted).toHaveLength(1)
  expect(submitted[0].body).toMatchObject({
    p_listing: LISTING_ID, p_start: '2099-01-10', p_end: '2099-01-11',
    p_message: 'Please keep my original message.',
    p_answers: { purpose: 'personal', people_count: 2, rules_acknowledged: true, rules_text: model.listing.terms },
    p_quote: { listing_id: LISTING_ID, total_centavos: 40000 },
  })
  await page.reload()
  await expect(page.getByLabel('Wika ng interface')).toHaveValue('fil')
})

test('restricted account retains access to the application form but a rejected request is not reported as successful', async ({ page }) => {
  const model = await mockMarketplace(page, async (route, { url, method }) => {
    if (url.pathname.endsWith('/my_marketplace_restriction')) {
      await json(route, true)
      return true
    }
    if (url.pathname === bookingPath && method === 'POST') {
      await apiError(route, 'Marketplace activity is restricted.', 403, '42501')
      return true
    }
    return false
  })
  await page.goto('/listings/' + LISTING_ID)
  await expect(page.getByRole('status').filter({ hasText: 'New marketplace activity is restricted' })).toBeVisible()
  const form = page.locator('.request-form')
  await form.getByLabel('From', { exact: true }).fill('2099-01-10')
  await form.getByLabel('Until (inclusive)').fill('2099-01-11')
  await form.getByRole('button', { name: 'Check current quote' }).click()
  await expect(form.getByRole('button', { name: 'Send request' })).toBeEnabled()
  await form.getByRole('button', { name: 'Send request' }).click()
  await expect(form.getByRole('alert')).toContainText('Marketplace activity is restricted.')
  await expect(page.getByText('Request sent!', { exact: false })).toHaveCount(0)
  expect(calls(model, bookingPath, 'POST')).toHaveLength(1)
})
