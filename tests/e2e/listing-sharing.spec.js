import { expect } from '@playwright/test'
import { json, listing, LISTING_ID, mockMarketplace, test } from './fixtures.js'

test('a guest can copy only the canonical public listing URL', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async value => { window.__copiedListing = value },
    } })
  })
  await mockMarketplace(page, undefined, { signedIn: false })
  await page.goto('/listings/' + LISTING_ID + '?campaign=fixture#rental-overview')
  const share = page.getByRole('button', { name: 'Share listing', exact: true })
  await share.click()
  const dialog = page.getByRole('dialog', { name: 'Share listing' })
  const expected = new URL('/listings/' + LISTING_ID, page.url()).href
  await expect(dialog.getByRole('textbox', { name: 'Listing link' })).toHaveValue(expected)
  await dialog.getByRole('button', { name: 'Copy link' }).click()
  await expect(dialog.getByRole('status')).toHaveText('Link copied.')
  expect(await page.evaluate(() => window.__copiedListing)).toBe(expected)
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(share).toBeFocused()
})

test('clipboard failure leaves the public URL selected for manual copying', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async () => { throw new Error('denied') },
    } })
  })
  await mockMarketplace(page)
  await page.goto('/listings/' + LISTING_ID)
  await page.getByRole('button', { name: 'Share listing', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Share listing' })
  await dialog.getByRole('button', { name: 'Copy link' }).click()
  const field = dialog.getByRole('textbox', { name: 'Listing link' })
  await expect(field).toBeFocused()
  await expect(dialog.getByRole('status')).toHaveText('Copy the selected link manually.')
  expect(await field.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd))).toBe(await field.inputValue())
  await page.keyboard.press('Escape')
  await expect(dialog).not.toBeVisible()
})

test('a removed listing is never offered a share link', async ({ page }) => {
  await mockMarketplace(page, async (route, { url, method }) => {
    if (url.pathname !== '/rest/v1/listings' || method !== 'GET') return false
    await json(route, { ...listing, status: 'removed', removed_by_admin: true })
    return true
  })
  await page.goto('/listings/' + LISTING_ID)
  await expect(page.getByRole('heading', { name: listing.title })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Share listing', exact: true })).toHaveCount(0)
})
