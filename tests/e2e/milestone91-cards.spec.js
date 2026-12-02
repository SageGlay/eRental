import { expect } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { json, listing, mockMarketplace, test } from './fixtures.js'

const photo = fileURLToPath(new URL('../../public/assets/rental-counter.webp', import.meta.url))
const photographed = {
  ...listing,
  profiles: { ...listing.profiles, verified_kind: 'identity', verified_at: '2026-01-01T00:00:00Z' },
  listing_photos: [{ storage_path: 'fixture/counter.webp', sort_order: 0 }],
}
const unavailablePhoto = {
  ...listing,
  id: '33333333-3333-4333-8333-333333333334',
  title: 'Projector for a gathering with a particularly long listing title',
  categories: { ...listing.categories, name: 'ProjectionEquipmentAndEventAccessoriesForHomeAndBusiness' },
  status: 'unavailable',
  listing_photos: [{ storage_path: 'fixture/unavailable.webp', sort_order: 0 }],
}
const missingPhoto = { ...listing, id: '33333333-3333-4333-8333-333333333335', title: 'Rental tripod' }
const inventory = [photographed, unavailablePhoto, missingPhoto]

async function cardFixture(page) {
  let saved = false
  return mockMarketplace(page, async (route, { url, method }) => {
    if (url.pathname === '/rest/v1/rpc/search_listings' && method === 'POST') {
      await json(route, inventory.map(row => ({
        ...row, category_name: row.categories.name, category_slug: row.categories.slug,
        cover_path: row.listing_photos[0]?.storage_path, total_count: inventory.length,
      })))
    } else if (url.pathname === '/rest/v1/listings' && method === 'GET') {
      await json(route, url.searchParams.has('id') ? [photographed] : inventory)
    } else if (url.pathname.endsWith('/fixture/counter.webp')) {
      await route.fulfill({ path: photo, contentType: 'image/webp' })
    } else if (url.pathname.endsWith('/fixture/unavailable.webp')) {
      await route.fulfill({ status: 404 })
    } else if (url.pathname === '/rest/v1/saved_listings' && method === 'GET') {
      await json(route, saved ? [{ listing_id: listing.id, listings: photographed }] : [])
    } else if (url.pathname === '/rest/v1/saved_listings' && method === 'POST') {
      saved = true
      await route.fulfill({ status: 201 })
    } else return false
    return true
  })
}

async function expectCardBoundary(card) {
  await expect(card).toHaveCSS('border-top-width', '1px')
  const styles = await card.evaluate(element => {
    const link = getComputedStyle(element)
    const body = getComputedStyle(element.querySelector('.listing-card__body'))
    const media = element.querySelector('.listing-card__media').getBoundingClientRect()
    const testToken = document.createElement('span')
    testToken.style.backgroundColor = 'var(--surface-elevated)'
    testToken.style.borderColor = 'var(--border)'
    element.append(testToken)
    const theme = getComputedStyle(testToken)
    const colors = { border: theme.borderTopColor, surface: theme.backgroundColor }
    testToken.remove()
    return {
      sides: [link.borderTopWidth, link.borderRightWidth, link.borderBottomWidth, link.borderLeftWidth],
      radius: link.borderTopLeftRadius,
      border: link.borderTopColor,
      surface: link.backgroundColor,
      padding: [body.paddingInlineStart, body.paddingInlineEnd],
      ratio: media.width / media.height,
      overflow: link.overflow,
      colors,
    }
  })
  expect(styles.sides).toEqual(['1px', '1px', '1px', '1px'])
  expect(styles.radius).toBe('12px')
  expect(styles.border).toBe(styles.colors.border)
  expect(styles.surface).toBe(styles.colors.surface)
  expect(styles.padding).toEqual(['12px', '12px'])
  expect(styles.ratio).toBeCloseTo(1.5)
  expect(styles.overflow).toBe('hidden')
}

for (const colorScheme of ['light', 'dark']) {
  test(`marketplace cards keep a 1px boundary, photo proportions and readable widths in ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await cardFixture(page)
    await page.goto('/listings')
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
    const cards = page.locator('.browse-results .rental-card')
    await expect(cards).toHaveCount(3)
    for (const width of [360, 390, 768, 1024, 1440, 1920]) {
      await page.setViewportSize({ width, height: 920 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${width}px viewport`).toBeLessThanOrEqual(width)
      await expectCardBoundary(cards.first())
      const longCard = cards.nth(1)
      const bounds = await longCard.locator('.listing-card__category').evaluate(el => ({ width: el.clientWidth, content: el.scrollWidth }))
      expect(bounds.content).toBeLessThanOrEqual(bounds.width)
      const titleLines = await longCard.getByRole('heading').evaluate(el => el.offsetHeight / parseFloat(getComputedStyle(el).lineHeight))
      expect(titleLines).toBeLessThan(2.1)
    }
    await expect(cards.nth(1)).toContainText('Currently unavailable')
    await expect(cards.nth(1)).toContainText('Photo unavailable')
    await expect(cards.last()).toContainText('No photo yet')
    await expect.poll(() => cards.first().locator('img').evaluate(img => img.naturalWidth)).toBeGreaterThan(0)

    await page.goto('/')
    const featured = page.getByRole('region', { name: 'Featured listings' }).locator('.rental-card').first()
    await expectCardBoundary(featured)
    await expect(featured).toContainText('Identity verified')
  })
}

test('card links and bookmarks retain independent focus, save behavior and navigation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const model = await cardFixture(page)
  await page.goto('/listings')
  const link = page.getByRole('link', { name: /Camera for rent/ })
  const bookmark = page.getByRole('button', { name: 'Save listing: Camera for rent' })
  await expect(bookmark).toBeEnabled()
  await link.focus()
  await page.keyboard.press('Tab')
  await expect(bookmark).toBeFocused()
  await expect(bookmark).toHaveCSS('outline-width', '3px')
  const target = await bookmark.boundingBox()
  expect(target.width).toBeGreaterThanOrEqual(44)
  expect(target.height).toBeGreaterThanOrEqual(44)
  await page.keyboard.press('Shift+Tab')
  await expect(link).toBeFocused()
  await expect(link).toHaveCSS('outline-style', 'solid')
  await expect(link).toHaveCSS('outline-offset', '3px')
  await expect(link.getByRole('button')).toHaveCount(0)
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/listings$/)
  await expect(bookmark).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Remove from saved: Camera for rent' })).toHaveAttribute('aria-pressed', 'true')
  expect(model.calls.filter(call => call.path === '/rest/v1/saved_listings' && call.method === 'POST')).toHaveLength(1)

  await page.goto('/saved')
  const savedCard = page.getByRole('list', { name: 'Saved rentals' }).getByRole('link', { name: /Camera for rent/ })
  await expectCardBoundary(savedCard)
  await savedCard.press('Enter')
  await expect(page).toHaveURL(new RegExp(`/listings/${listing.id}$`))
})
