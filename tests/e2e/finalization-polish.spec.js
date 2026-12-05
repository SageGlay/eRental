import { expect } from '@playwright/test'
import { apiError, calls, json, mockMarketplace, test } from './fixtures.js'

function luminance(rgb) {
  const channels = rgb.match(/\d+(?:\.\d+)?/g).slice(0, 3).map(value => Number(value) / 255)
  const linear = channels.map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
}

function contrast(first, second) {
  const [lighter, darker] = [luminance(first), luminance(second)].sort((a, b) => b - a)
  return (lighter + 0.05) / (darker + 0.05)
}

test('an unknown page offers localized keyboard recovery across theme and language switches', async ({ page }, testInfo) => {
  await mockMarketplace(page, undefined, { signedIn: false })
  await page.addInitScript(() => localStorage.setItem('erental-locale', 'fil'))
  await page.setViewportSize({ width: 320, height: 740 })
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await page.goto('/listings/fixture/missing-page')

  const html = page.locator('html')
  const main = page.getByRole('main')
  const browse = main.getByRole('link', { name: 'Mag-browse ng mga paupahan' })
  await expect(html).toHaveAttribute('lang', 'fil')
  await expect(page).toHaveTitle('Hindi natagpuan ang pahina · eRental')
  await expect(main.getByRole('heading', { name: 'Hindi natagpuan ang pahina' })).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('link', { name: 'Lumaktaw sa pangunahing nilalaman' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(main).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(browse).toBeFocused()

  const results = {}
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
    await expect(html).toHaveAttribute('data-theme', scheme)
    await expect(browse).toHaveCSS('outline-style', 'solid')
    await expect(browse).toHaveCSS('transition-duration', '0s')
    expect((await browse.boundingBox()).height).toBeGreaterThanOrEqual(44)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    const { text, button, focus, surface } = await browse.evaluate(element => {
      const style = getComputedStyle(element)
      return { text: style.color, button: style.backgroundColor, focus: style.outlineColor, surface: getComputedStyle(document.body).backgroundColor }
    })
    results[scheme] = { text: contrast(text, button), focus: contrast(focus, surface) }
    expect(results[scheme].text).toBeGreaterThanOrEqual(4.5)
    expect(results[scheme].focus).toBeGreaterThanOrEqual(3)
  }
  await testInfo.attach('contrast', { body: JSON.stringify(results), contentType: 'application/json' })

  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/listings$/)
  await expect(main).toBeFocused()
  await expect(page).toHaveTitle('Mag-browse ng mga paupahan · eRental')
  await page.getByRole('contentinfo').getByRole('link', { name: 'Tulong at kaligtasan' }).click()
  await expect(page).toHaveTitle('Tulong at kaligtasan · eRental')
  await page.getByRole('contentinfo').getByRole('combobox', { name: 'Wika ng interface' }).selectOption('en')
  await expect(html).toHaveAttribute('lang', 'en')
  await expect(page).toHaveTitle('Help and safety · eRental')
})

test('Filipino administrator state is announced, retries by keyboard and preserves access denial', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('erental-locale', 'fil'))
  let releaseLookup
  const waiting = new Promise(resolve => { releaseLookup = resolve })
  let fail = true
  const fixture = await mockMarketplace(page, async (route, { url }) => {
    if (!url.pathname.endsWith('/is_admin')) return false
    if (fail) {
      await waiting
      await apiError(route, 'Permission lookup unavailable', 403)
    } else {
      await json(route, false)
    }
    return true
  })
  await page.goto('/admin')
  const main = page.getByRole('main')
  try {
    await expect(main.getByRole('status').filter({ hasText: 'Sinusuri ang access ng administrador…' })).toBeVisible()
  } finally {
    releaseLookup()
  }
  await expect(main.getByRole('alert')).toContainText('Hindi makumpirma ang iyong access bilang administrador.')
  fail = false
  const retry = main.getByRole('button', { name: 'Subukang muli' })
  await retry.focus()
  await page.keyboard.press('Enter')
  await expect(main.getByRole('heading', { name: 'Para lamang sa mga administrador' })).toBeVisible()
  await expect(main).toBeFocused()
  expect(calls(fixture, '/rest/v1/listing_reports', 'GET')).toHaveLength(0)
})
