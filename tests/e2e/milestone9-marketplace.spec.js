import { expect } from '@playwright/test'
import { json, listing, mockMarketplace, test } from './fixtures.js'

test('Filipino browse filters remain usable on a phone and preserve a committed search across widths', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('erental-locale', 'fil'))
  await page.setViewportSize({ width: 320, height: 880 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await mockMarketplace(page, async (route, { url }) => {
    if (url.pathname !== '/rest/v1/rpc/search_listings') return false
    await json(route, [{ ...listing, category_name: listing.categories.name, total_count: 1 }])
    return true
  }, { signedIn: false })

  await page.goto('/listings')
  const form = page.getByRole('search')
  const disclosure = form.getByRole('button', { name: /Mga filter at pag-sort/ })
  const apply = form.getByRole('button', { name: 'Ilapat ang mga filter' })
  await expect(disclosure).toHaveAttribute('aria-expanded', 'false')
  await expect(apply).toBeHidden()
  await form.getByRole('combobox', { name: 'Maghanap', exact: true }).fill('camera')
  await disclosure.press('Enter')
  await expect(disclosure).toHaveAttribute('aria-expanded', 'true')
  await form.getByLabel('Lokasyon', { exact: true }).fill('Tibanga')
  await apply.press('Enter')

  await expect(page).toHaveURL(/q=camera&location=Tibanga/)
  await expect(page.getByRole('heading', { name: 'Mga resulta ng paghahanap' })).toBeFocused()
  const card = page.getByRole('heading', { name: listing.title }).locator('xpath=ancestor::li[1]')
  await expect(card.getByText('₱200', { exact: true })).toBeVisible()
  const save = card.locator('.bookmark-button')

  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 880 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    const target = await save.boundingBox()
    expect(target.width).toBeGreaterThanOrEqual(44)
    expect(target.height).toBeGreaterThanOrEqual(44)
  }
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(save).toBeVisible()
})

test('mobile listing gallery keeps the active photo visible without moving the document', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 880 })
  const model = await mockMarketplace(page, undefined, { signedIn: false })
  model.photos = Array.from({ length: 7 }, (_, index) => ({ storage_path: `gallery/${index}.png`, sort_order: index }))

  await page.goto(`/listings/${listing.id}`)
  const gallery = page.getByRole('region', { name: 'Listing photos' })
  const previous = gallery.getByRole('button', { name: 'Previous photo' })
  const next = gallery.getByRole('button', { name: 'Next photo' })
  await expect(previous).toBeDisabled()
  await expect(gallery.getByRole('button', { name: 'Show photo 1' })).toHaveAttribute('aria-current', 'true')
  await next.focus()
  const position = await page.evaluate(() => window.scrollY)
  for (let photo = 2; photo <= 7; photo += 1) {
    await next.press('Enter')
    await expect(gallery.getByRole('img', { name: `${listing.title}, photo ${photo} of 7` })).toBeVisible()
  }
  await expect(next).toBeDisabled()
  await expect(gallery.getByRole('status')).toContainText(/photo 7.*of 7/i)
  await expect(gallery.getByRole('button', { name: 'Show photo 7' })).toHaveAttribute('aria-current', 'true')
  const strip = gallery.getByRole('list')
  expect(await strip.evaluate(element => element.scrollLeft)).toBeGreaterThan(0)
  expect(await page.evaluate(() => window.scrollY)).toBe(position)
})
