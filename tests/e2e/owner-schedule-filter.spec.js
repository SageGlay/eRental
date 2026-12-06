import { expect } from '@playwright/test'
import { apiError, calls, json, listing, mockMarketplace, test, USER_ID } from './fixtures.js'

const optionsPath = '/rest/v1/rpc/owner_portfolio_listing_choices'
const schedulePath = '/rest/v1/rpc/owner_portfolio_schedule'
const inventoryPath = '/rest/v1/listings'

function optionRows(count) {
  return Array.from({ length: count }, (_, index) => {
    const number = String(index + 1).padStart(3, '0')
    return {
      id: 'ad000000-0000-4000-8000-' + number.padStart(12, '0'),
      title: 'Camera ' + number,
      can_manage: true,
    }
  })
}

async function mockPortfolio(page, options, { failFirstOptionsRead = false } = {}) {
  let optionCalls = 0
  return mockMarketplace(page, async (route, { url, method, body }) => {
    if (method === 'GET' && url.pathname === inventoryPath) {
      // Reproduce the real 48-row inventory page that powered the old selector.
      const inventory = options.slice(0, 48).map(item => ({
        ...listing, ...item, owner_id: USER_ID, open_rentals: [], nearest_rental: [],
      }))
      await json(route, inventory)
      return true
    }
    if (method === 'POST' && url.pathname === optionsPath) {
      optionCalls += 1
      if (failFirstOptionsRead && optionCalls === 1) {
        await apiError(route)
        return true
      }
      const filtered = options.filter(item => item.title.toLowerCase().includes(body.p_query.toLowerCase()))
      const offset = body.p_after_id === null ? 0 : filtered.findIndex(item => item.id === body.p_after_id) + 1
      if (offset) expect(body.p_after_title).toBe(filtered[offset - 1].title)
      await json(route, { rows: filtered.slice(offset, offset + 48), has_more: filtered.length > offset + 48 })
      return true
    }
    if (method === 'POST' && url.pathname === schedulePath) {
      const chosen = body.p_listing ? options.find(item => item.id === body.p_listing) : options.at(-1)
      await json(route, {
        has_more: Boolean(chosen) && body.p_page < 1,
        rows: chosen ? [{
          id: chosen.id, listing_id: chosen.id, title: chosen.title, can_manage: chosen.can_manage,
          kind: 'rental', start_date: body.p_start, end_date: body.p_end, status: 'accepted',
          renter_name: body.p_view === 'history' ? 'Fixture renter' : null,
          fixed_term: false, conflict: false,
        }] : [],
      })
      return true
    }
    return false
  })
}

test('direct calendar navigation selects listing 49 and preserves it across result and date changes', async ({ page }) => {
  const options = optionRows(49)
  const last = options.at(-1)
  const model = await mockPortfolio(page, options)
  await page.goto('/my-listings?workspace=calendar')
  const selector = page.getByLabel('Listing', { exact: true })
  await expect(page.getByText(last.title, { exact: true })).toBeVisible()
  await expect(selector.locator('option')).toHaveCount(49)
  await expect(selector.locator('option', { hasText: last.title })).toHaveCount(0)
  await page.getByRole('button', { name: 'Next listing options' }).click()
  await selector.selectOption(last.id)
  await expect(selector).toHaveValue(last.id)
  await page.getByLabel('Search listings by title').fill('Camera 001')
  await page.getByRole('button', { name: 'Search listings', exact: true }).click()
  await expect(selector.locator('option', { hasText: 'Camera 001' })).toHaveCount(1)
  await expect(selector).toHaveValue(last.id)
  await page.getByRole('button', { name: 'Apply dates' }).click()
  await expect.poll(() => calls(model, schedulePath, 'POST').at(-1)?.body.p_listing).toBe(last.id)
  await page.getByRole('button', { name: 'Next', exact: true }).click()
  await expect.poll(() => calls(model, schedulePath, 'POST').at(-1)?.body).toMatchObject({
    p_listing: last.id, p_page: 1, p_view: 'calendar',
  })
  await page.getByLabel('Start date').fill('2026-12-01')
  await page.getByLabel('End date').fill('2026-12-07')
  await page.getByRole('button', { name: 'Apply dates' }).click()
  await expect.poll(() => calls(model, schedulePath, 'POST').at(-1)?.body).toMatchObject({
    p_listing: last.id, p_page: 0, p_start: '2026-12-01', p_end: '2026-12-07',
  })
  expect(calls(model, inventoryPath, 'GET')).toHaveLength(0)
})

test('history finds duplicate titles across option pages and distinguishes a removed listing', async ({ page }) => {
  const options = optionRows(98)
  const last = options.at(-1)
  last.title = 'Duplicate camera'
  last.can_manage = false
  options.at(-2).title = last.title
  const model = await mockPortfolio(page, options)
  await page.goto('/my-listings?workspace=history')
  const selector = page.getByLabel('Listing', { exact: true })
  await page.getByRole('button', { name: 'Next listing options' }).click()
  await expect(selector.locator('option', { hasText: 'Camera 049' })).toHaveCount(1)
  await page.getByRole('button', { name: 'Next listing options' }).click()
  await expect(selector.locator('option', { hasText: 'Duplicate camera' })).toHaveCount(2)
  await expect(selector.locator('option', { hasText: 'Former listing' })).toHaveCount(1)
  expect(new Set(await selector.locator('option', { hasText: last.title }).allTextContents()).size).toBe(2)
  await selector.selectOption(last.id)
  await page.getByRole('button', { name: 'Previous listing options' }).click()
  await expect(selector.locator('option', { hasText: 'Camera 049' })).toHaveCount(1)
  await expect(selector).toHaveValue(last.id)
  await page.getByRole('button', { name: 'Apply dates' }).click()
  await expect.poll(() => calls(model, schedulePath, 'POST').at(-1)?.body).toMatchObject({
    p_listing: last.id, p_view: 'history',
  })
  await expect(page.getByRole('link', { name: 'Rental record' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Manage dates' })).toHaveCount(0)
})

for (const count of [0, 1, 48]) {
  test('the options control handles a portfolio with ' + count + ' listings', async ({ page }) => {
    await mockPortfolio(page, optionRows(count), { failFirstOptionsRead: count === 1 })
    await page.goto('/my-listings?workspace=calendar')
    const selector = page.getByLabel('Listing', { exact: true })
    await expect(selector.locator('option').first()).toHaveText('All listings')
    if (count === 1) {
      await expect(page.getByText('Couldn’t load listing options.')).toBeVisible()
      await page.getByRole('button', { name: 'Try again' }).click()
    }
    if (count === 0) await expect(page.getByText('No eligible listings.')).toBeVisible()
    else await expect(selector.locator('option', { hasText: 'Camera 001' })).toHaveCount(1)
    await expect(selector.locator('option')).toHaveCount(count + 1)
    await expect(page.getByRole('button', { name: 'Next listing options' })).toHaveCount(0)
  })
}
