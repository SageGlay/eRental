import { expect } from '@playwright/test'
import { mockMarketplace, test } from './fixtures.js'

test.use({ viewport: { width: 360, height: 760 }, deviceScaleFactor: 1 })

test('loads a smaller hero asset at phone widths and retains the desktop composition', async ({ page }) => {
  await mockMarketplace(page, undefined, { signedIn: false })
  await page.goto('/')
  const hero = page.locator('.home-hero__photo img')
  await expect.poll(() => hero.evaluate(image => image.complete && image.currentSrc)).toMatch(/rental-counter-320\.webp$/)
  await expect(hero).toHaveAttribute('width', '1200')
  await expect(hero).toHaveAttribute('height', '800')

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.reload()
  await expect.poll(() => hero.evaluate(image => image.complete && image.currentSrc)).toMatch(/rental-counter-720\.webp$/)
})
