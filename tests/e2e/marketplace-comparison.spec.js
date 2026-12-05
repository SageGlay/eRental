import { expect } from '@playwright/test'
import { apiError, calls, json, listing, mockMarketplace, test } from './fixtures.js'

const related = {
  id: '44444444-4444-4444-8444-444444444444',
  title: 'Tripod and camera kit',
  price: 600,
  price_period: 'week',
  deposit: null,
  status: 'available',
  rental_arrangement: 'standard',
  category_name: listing.categories.name,
  category_slug: listing.categories.slug,
}
const comparison = {
  ...listing,
  category_name: listing.categories.name,
  category_slug: listing.categories.slug,
  rental_arrangement: 'standard',
}
const third = { ...related, id: '55555555-5555-4555-8555-555555555555', title: 'Camera bag' }
const fourth = { ...related, id: '66666666-6666-4666-8666-666666666666', title: 'Camera lens' }
const listings = [comparison, related, third, fourth]
const suggestionPath = '/rest/v1/rpc/marketplace_listing_suggestions'
const comparisonPath = '/rest/v1/rpc/marketplace_listing_comparison'
const similarPath = '/rest/v1/rpc/marketplace_similar_listings'

test('a guest can accept a title suggestion with the keyboard or continue typing after Escape', async ({ page }) => {
  const model = await mockMarketplace(page, async (route, { url, body }) => {
    if (url.pathname !== suggestionPath) return false
    await json(route, body.p_prefix === 'cam' ? [{ title: 'Camera case' }, { title: listing.title }] : [])
    return true
  }, { signedIn: false })
  await page.goto('/listings?category=electronics-gadgets')

  const input = page.getByRole('combobox', { name: 'Search', exact: true })
  await input.fill('cam')
  const list = page.getByRole('listbox', { name: 'Listing suggestions' })
  await expect(list.getByRole('option')).toHaveCount(2)
  expect(calls(model, suggestionPath, 'POST').at(-1).body).toEqual({ p_prefix: 'cam', p_category: 1 })
  await input.press('ArrowDown')
  await expect(list.getByRole('option', { name: 'Camera case' })).toHaveAttribute('aria-selected', 'true')
  await input.press('Escape')
  await expect(list).toHaveCount(0)
  await expect(input).toHaveValue('cam')
  await expect(input).toBeFocused()

  await input.fill('ca')
  await input.fill('cam')
  await expect(list).toBeVisible()
  await input.press('ArrowUp')
  await expect(list.getByRole('option', { name: listing.title })).toHaveAttribute('aria-selected', 'true')
  await input.press('Enter')
  await expect(input).toHaveValue(listing.title)
  await expect(page).toHaveURL(/category=electronics-gadgets$/)
  await input.press('Enter')
  await expect(page).toHaveURL(/q=Camera\+for\+rent/)
})

test('comparison uses fresh public rows, preserves original units, and recovers from request errors', async ({ page }) => {
  let fail = true
  const model = await mockMarketplace(page, async (route, { url, body }) => {
    if (url.pathname === '/rest/v1/rpc/search_listings') {
      await json(route, listings.map(row => ({ ...row, total_count: listings.length })))
      return true
    }
    if (url.pathname === comparisonPath) {
      if (fail) await apiError(route)
      else await json(route, body.p_listing_ids.flatMap(id => listings.filter(row => row.id === id && row.id !== third.id)))
      fail = false
      return true
    }
    return false
  }, { signedIn: false })
  await page.goto('/listings')

  await page.getByRole('button', { name: 'Compare ' + listing.title, exact: true }).click()
  await page.getByRole('button', { name: 'Compare ' + related.title, exact: true }).click()
  await page.getByRole('button', { name: 'Compare ' + third.title, exact: true }).click()
  const full = page.getByRole('button', { name: 'Compare ' + fourth.title + '. Compare up to three listings.' })
  await expect(full).toHaveAttribute('aria-disabled', 'true')

  const opener = page.getByRole('button', { name: 'Compare listings (3/3)' })
  await opener.click()
  const dialog = page.getByRole('dialog', { name: 'Compare listings' })
  await expect(dialog.getByRole('alert')).toContainText('We couldn’t load the comparison.')
  await dialog.getByRole('button', { name: 'Try again' }).click()
  await expect(dialog.getByRole('row', { name: /Rental rate/ })).toContainText('₱200 / day')
  await expect(dialog.getByRole('row', { name: /Rental rate/ })).toContainText('₱600 / week')
  await expect(dialog.getByRole('row', { name: /Deposit/ })).toContainText('₱0')
  await expect(dialog.getByRole('row', { name: /Deposit/ })).toContainText('Not specified')
  await expect(dialog.getByRole('columnheader', { name: new RegExp(third.title) })).toHaveCount(0)
  expect(calls(model, comparisonPath, 'POST').at(-1).body.p_listing_ids).toEqual([listing.id, related.id, third.id])
  await dialog.getByRole('button', { name: 'Remove unavailable selections' }).click()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Compare listings (2/3)' })).toBeFocused()
})

test('similar listings and comparison are usable in Filipino on narrow dark screens', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.addInitScript(() => {
    localStorage.setItem('erental-locale', 'fil')
    localStorage.setItem('erental-theme', 'system')
  })
  await mockMarketplace(page, async (route, { url }) => {
    if (url.pathname === similarPath) {
      await json(route, [related, { ...fourth, status: 'unavailable' }])
      return true
    }
    if (url.pathname === comparisonPath) {
      await json(route, [comparison, related])
      return true
    }
    return false
  }, { signedIn: false })
  await page.goto('/listings/' + listing.id)

  const similar = page.getByRole('region', { name: 'Mga katulad na listing' })
  await expect(similar.getByRole('link', { name: /Tripod and camera kit/ })).toBeVisible()
  await expect(similar.getByText(fourth.title)).toHaveCount(0)
  await page.getByRole('button', { name: 'Ihambing ' + listing.title }).click()
  await similar.getByRole('button', { name: 'Ihambing ' + related.title }).click()
  const control = page.getByRole('button', { name: 'Ihambing ang mga listing (2/3)' })
  await control.click()

  const dialog = page.getByRole('dialog', { name: 'Ihambing ang mga listing' })
  await expect(dialog.getByRole('row', { name: /Deposito/ })).toContainText('Hindi nakasaad')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  const comparisonTable = dialog.getByRole('region', { name: 'Ihambing ang mga listing' })
  await comparisonTable.focus()
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => comparisonTable.evaluate(element => element.scrollLeft)).toBeGreaterThan(0)
  await dialog.getByRole('button', { name: 'Isara' }).click()
  await expect(control).toBeFocused()
})
