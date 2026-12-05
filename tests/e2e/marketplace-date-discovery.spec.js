import { expect } from '@playwright/test'
import { categories, json, listing, LISTING_ID, mockMarketplace, test } from './fixtures.js'

const start = '2094-06-14'
const end = '2094-06-16'
const path = '/rest/v1/rpc/search_rental_availability'

function resultCard(id, title) {
  return {
    id, title, price: 200, price_period: 'day', status: 'available', created_at: listing.created_at,
    location_text: 'Tibanga', category_name: categories[0].name, category_slug: categories[0].slug,
    cover_path: null, deposit: 100, estimated_total_centavos: 70000,
  }
}

test('date filters use server pages, prefill the rental request dates, and survive browser Back', async ({ page }) => {
  const model = await mockMarketplace(page, async (route, { url, body }) => {
    if (url.pathname !== path) return false
    const first = Array.from({ length: 12 }, (_, index) => resultCard(
      index === 0 ? LISTING_ID : `33333333-3333-4333-8333-${String(index).padStart(12, '0')}`,
      index === 0 ? listing.title : `Camera model ${index}`,
    ))
    await json(route, {
      total_count: 13,
      items: body.p_offset === 0 ? first : [resultCard('33333333-3333-4333-8333-000000000012', 'Lens available')],
    })
    return true
  })
  await page.goto('/listings')
  await page.getByLabel('Rental start', { exact: true }).fill(start)
  await page.getByLabel('Rental end (inclusive)', { exact: true }).fill(end)
  await page.getByRole('button', { name: 'Apply filters' }).click()
  await expect(page).toHaveURL(new RegExp(`start=${start}&end=${end}`))
  await expect(page.getByText('13 listings found')).toBeVisible()
  const firstCard = page.getByRole('link', { name: /Camera for rent/ })
  await expect(firstCard).toContainText('Deposit ₱100')
  await expect(firstCard).toContainText('Estimated total ₱700')
  await expect(page.getByText(/^Estimates include the listed deposit/)).toContainText('Payments are simulated.')
  await page.getByRole('button', { name: 'Load more' }).click()
  await expect(page.getByRole('link', { name: /Lens available/ })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Load more' })).toHaveCount(0)
  expect(model.calls.filter(call => call.path === path && call.method === 'POST').map(call => call.body)).toEqual([
    expect.objectContaining({ p_start: start, p_end: end, p_offset: 0, p_limit: 12 }),
    expect.objectContaining({ p_start: start, p_end: end, p_offset: 12, p_limit: 12 }),
  ])
  await firstCard.click()
  await expect(page).toHaveURL(new RegExp(`/listings/${LISTING_ID}\\?start=${start}&end=${end}`))
  await expect(page.getByLabel('From', { exact: true })).toHaveValue(start)
  await expect(page.getByLabel('Until (inclusive)', { exact: true })).toHaveValue(end)
  await page.goBack()
  await expect(page.getByRole('list', { name: 'Active filters' })).toBeVisible()
  await expect(page.getByLabel('Rental start', { exact: true })).toHaveValue(start)
})

test('mobile Filipino results guide users through incomplete dates and category-specific zero results', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => localStorage.setItem('erental-locale', 'fil'))
  const model = await mockMarketplace(page, async (route, { url }) => {
    if (url.pathname === '/rest/v1/categories') {
      await json(route, [...categories, { id: 2, slug: 'residential-properties', name: 'Residential properties' }])
      return true
    }
    if (url.pathname !== path) return false
    await json(route, { total_count: 0, items: [] })
    return true
  }, { signedIn: false })
  await page.goto('/listings')
  await page.getByRole('button', { name: 'Mga filter at pag-sort' }).click()
  const from = page.getByLabel('Simula ng upa', { exact: true })
  const until = page.getByLabel('Katapusan ng upa (kasama ang petsa)', { exact: true })
  await from.fill(start)
  const apply = page.getByRole('button', { name: 'Ilapat ang mga filter' })
  await apply.click()
  await expect(page.getByRole('alert')).toContainText('Piliin ang dalawang petsa ng upa.')
  await expect(until).toBeFocused()
  expect(model.calls.filter(call => call.path === path)).toHaveLength(0)
  await until.fill(end)
  await page.locator('select#category').selectOption('residential-properties')
  await page.getByLabel('Uri ng property').selectOption('House')
  await apply.click()
  await expect(page).toHaveURL(/category=residential-properties.*spec=House/)
  await expect.poll(() => model.calls.find(call => call.path === path)?.body).toMatchObject({
    p_category: 2, p_start: start, p_end: end, p_attribute: 'House',
  })
  await expect(page.getByRole('list', { name: /filter/i }).getByText(/Uri ng property · Bahay/)).toBeVisible()
  await expect(page.getByText('0 listing ang nahanap')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})

test('checks the exact standard rental quote for selected dates and clears it when dates change', async ({ page }) => {
  const quoteCalls = []
  await mockMarketplace(page, async (route, { url, method, body }) => {
    if (url.pathname !== '/rest/v1/rpc/standard_rental_quote' || method !== 'POST') return false
    quoteCalls.push(body)
    await json(route, {
      listing_id: LISTING_ID, start_date: start, end_date: end, currency: 'PHP',
      rental_centavos: 60550, deposit_centavos: 1055, total_centavos: 61605,
    })
    return true
  })
  await page.goto('/listings/' + LISTING_ID + '?start=' + start + '&end=' + end)
  await page.getByRole('button', { name: 'Check current quote' }).click()
  const quote = page.getByRole('region', { name: 'Current rental quote' })
  await expect(quote).toContainText('₱605.5')
  await expect(quote).toContainText('₱10.55')
  await expect(quote).toContainText('₱616.05')
  expect(quoteCalls).toEqual([{ p_listing: LISTING_ID, p_start: start, p_end: end }])
  await page.getByLabel('Until (inclusive)', { exact: true }).fill('2094-06-17')
  await expect(quote).toHaveCount(0)
})
