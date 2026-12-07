import { expect } from '@playwright/test'
import { test, mockMarketplace, json, listing, USER_ID } from './fixtures.js'
import { manilaToday } from '../../src/lib/secureDashboard.js'

const today = manilaToday()
const day = offset => new Date(Date.parse(today) + offset * 86400000).toISOString().slice(0, 10)
const currentBooking = { id: '44444444-4444-4444-8444-444444444444', start_date: day(-5), end_date: day(5) }
const fixture = [
  { title: 'Apartment near campus', location_text: 'Tibanga', slug: 'residential-properties', name: 'Residential properties', rental_arrangement: 'fixed_term', status: 'unavailable', nearest_rental: [currentBooking] },
  { title: 'Camera and lens kit', location_text: 'Pala-o', slug: 'electronics-gadgets', name: 'Equipment', rental_arrangement: 'standard', status: 'available', nearest_rental: [] },
  { title: 'Corner retail studio', location_text: 'Poblacion', slug: 'commercial-properties', name: 'Commercial properties', rental_arrangement: 'fixed_term', status: 'available', nearest_rental: [{ ...currentBooking, start_date: day(8), end_date: day(50) }] },
].map(({ slug, name, ...values }, index) => ({
  ...listing, ...values, id: `33333333-3333-4333-8333-33333333333${index}`, owner_id: USER_ID,
  categories: { slug, name }, open_rentals: values.nearest_rental.map(booking => ({ id: booking.id })),
}))

function exactCount(route, count) {
  return route.fulfill({ status: 200, headers: { 'content-range': `*/${count}`, 'access-control-expose-headers': 'content-range' } })
}

async function inventoryFixture(page, { onUpdate, missingCount = false, allRows = fixture, total = fixture.length } = {}) {
  return mockMarketplace(page, async (route, { url, method, body }) => {
    const { pathname, searchParams: params } = url
    if (!['/rest/v1/listings', '/rest/v1/bookings'].includes(pathname) || method === 'OPTIONS') return false
    expect(params.get('owner_id')).toBe(`eq.${USER_ID}`)
    if (method === 'HEAD') {
      expect(route.request().headers().prefer).toContain('count=exact')
      if (pathname.endsWith('listings')) {
        expect(params.get('status')).toBe('eq.available')
        await exactCount(route, 109)
      } else if (params.get('status') === 'eq.pending') {
        if (missingCount) await route.fulfill({ status: 200 })
        else await exactCount(route, 7)
      } else {
        expect(params.get('status')).toBe('eq.accepted')
        expect(params.get('start_date')).toBe(`lte.${today}`)
        expect(params.getAll('end_date')).toContain(`gte.${today}`)
        if (params.has('lease_snapshot')) {
          expect(params.get('lease_snapshot')).toBe('not.is.null')
          expect(params.getAll('end_date')).toContain(`lte.${day(30)}`)
          await exactCount(route, 2)
        } else {
          await exactCount(route, 4)
        }
      }
      return true
    }
    if (method === 'GET' && pathname.endsWith('listings')) {
      expect(params.get('status')).toBe('neq.removed')
      expect(params.get('open_rentals.owner_id')).toBe(`eq.${USER_ID}`)
      expect(params.get('nearest_rental.owner_id')).toBe(`eq.${USER_ID}`)
      expect(params.get('open_rentals.status')).toBe('eq.accepted')
      expect(params.get('nearest_rental.status')).toBe('eq.accepted')
      expect(params.get('nearest_rental.end_date')).toBe(`gte.${today}`)
      expect(params.get('nearest_rental.limit')).toBe('1')
      expect(params.get('open_rentals.limit')).toBe('1')
      const offset = Number(params.get('offset') || 0)
      const data = allRows.slice(offset, offset + 48)
      await route.fulfill({ json: data, headers: { 'content-range': data.length ? `${offset}-${offset + data.length - 1}/${total}` : `*/${total}`, 'access-control-expose-headers': 'content-range' } })
      return true
    }
    if (method === 'PATCH' && onUpdate) {
      await onUpdate(route, params, body)
      return true
    }
    return false
  })
}

test('the inventory uses exact owner totals and keeps reservation, availability and arrangement distinct', async ({ page }) => {
  await inventoryFixture(page, { total: 117 })
  await page.goto('/my-listings')
  const summary = page.locator('dl').filter({ has: page.getByText('Total listings', { exact: true }) })
  for (const [label, count] of [['Total listings', '117'], ['Accepting requests', '109'], ['Active reservations', '4'], ['Pending applications', '7'], ['Upcoming lease expirations', '2']]) {
    await expect(summary.locator('div').filter({ has: page.getByText(label, { exact: true }) }).locator('dd')).toContainText(count)
  }
  const cards = page.getByRole('list', { name: 'Your listings' })
  await expect(cards.getByRole('listitem')).toHaveCount(3)
  await expect(page.getByText('Search and filters apply to the listings loaded so far.')).toBeVisible()
  const apartment = cards.getByRole('listitem').filter({ hasText: 'Apartment near campus' })
  await expect(apartment).toContainText('No photo yet')
  await expect(apartment).toContainText('Unavailable')
  await expect(apartment).toContainText('Reserved today')
  await expect(apartment.getByRole('link', { name: 'Manage listing' })).toHaveAttribute('href', `/listings/${fixture[0].id}/manage`)

  const table = page.getByRole('table', { name: 'Your listings' })
  await page.getByRole('button', { name: 'Table view' }).press('Space')
  await expect(table.getByRole('row')).toHaveCount(4)
  await expect(page.getByRole('button', { name: 'Table view' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByLabel('Rental arrangement', { exact: true }).selectOption('fixed_term')
  await page.getByLabel('Reservation', { exact: true }).selectOption('current')
  await expect(table.getByRole('row')).toHaveCount(2)
  await expect(table).toContainText('Apartment near campus')
  // The same rows can match the reservation filter alone; assert both URL
  // values independently before reload so a lost arrangement cannot hide.
  await expect.poll(() => new URL(page.url()).searchParams.get('arrangement')).toBe('fixed_term')
  await expect.poll(() => new URL(page.url()).searchParams.get('reservation')).toBe('current')
  await page.reload()
  await expect(table.getByRole('row')).toHaveCount(2)
  await expect(page.getByLabel('Rental arrangement', { exact: true })).toHaveValue('fixed_term')
  await expect(page.getByLabel('Reservation', { exact: true })).toHaveValue('current')
  await page.getByRole('button', { name: 'Card view' }).click()
  await expect(cards.getByRole('listitem')).toHaveCount(1)
})

test('an open rental blocks removal and the ordinary removal path preserves the status guard', async ({ page }) => {
  let updated = 0
  await inventoryFixture(page, { onUpdate: async (route, params, body) => {
    expect(params.get('id')).toBe(`eq.${fixture[1].id}`)
    expect(params.get('status')).toBe('eq.available')
    expect(body).toEqual({ status: 'removed' })
    updated++
    await json(route, [{ id: fixture[1].id }])
  } })
  await page.goto('/my-listings')
  const cards = page.getByRole('list', { name: 'Your listings' })
  const occupied = cards.getByRole('listitem').filter({ hasText: 'Apartment near campus' })
  await occupied.locator('summary').press('Enter')
  await expect(occupied.getByRole('button', { name: 'Remove', exact: true })).toBeDisabled()
  await expect(occupied).toContainText('Finish open rentals before removing this listing.')
  await expect(occupied.getByRole('link', { name: 'Manage availability' })).toHaveAttribute('href', `/listings/${fixture[0].id}/manage?section=calendar`)
  await expect(occupied.getByRole('link', { name: 'Review rental requests' })).toHaveAttribute('href', `/listings/${fixture[0].id}/manage?section=rentals&group=pending`)
  expect(updated).toBe(0)

  const ready = cards.getByRole('listitem').filter({ hasText: 'Camera and lens kit' })
  await ready.locator('summary').click()
  await ready.getByRole('button', { name: 'Remove', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Remove this listing?' })
  await expect(dialog).toBeVisible()
  expect(updated).toBe(0)
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(ready.getByRole('button', { name: 'Remove', exact: true })).toBeFocused()
  await ready.getByRole('button', { name: 'Remove', exact: true }).click()
  await dialog.getByRole('button', { name: 'Yes, remove', exact: true }).click()
  await expect(ready).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: 'was removed.' })).toBeFocused()
  expect(updated).toBe(1)
})

test('partial inventory and unavailable metrics use distinct results and load the next owned page', async ({ page }) => {
  const rows = Array.from({ length: 49 }, (_, i) => ({ ...fixture[1], id: `fixture-inventory-${i}`, title: `Equipment ${i}` }))
  await inventoryFixture(page, { missingCount: true, allRows: rows, total: rows.length })
  await page.goto('/my-listings')
  const cards = page.getByRole('list', { name: 'Your listings' })
  await expect(cards.getByRole('listitem')).toHaveCount(48)
  await expect(page.getByText('Count unavailable', { exact: true })).toHaveCount(1)
  await page.getByRole('button', { name: 'Load more listings' }).click()
  await expect(cards.getByRole('listitem')).toHaveCount(49)
  await expect(page.getByRole('button', { name: 'Load more listings' })).toHaveCount(0)
})

for (const [locale, colorScheme, cardView, tableView] of [['en', 'light', 'Card view', 'Table view'], ['fil', 'dark', 'Mga card', 'Talahanayan']]) {
  test(`owner inventory controls fit the viewport in ${locale} and ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme })
    await page.addInitScript(value => {
      localStorage.setItem('erental-locale', value)
      localStorage.setItem('erental-theme', 'system')
    }, locale)
    await inventoryFixture(page)
    await page.goto('/my-listings')
    await expect(page.getByRole('heading', { name: locale === 'fil' ? 'Mga listing ko' : 'My listings', level: 1 })).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
    for (const width of [360, 390, 768, 1024, 1440, 1920]) {
      await page.setViewportSize({ width, height: 920 })
      for (const view of [cardView, tableView]) {
        await page.getByRole('button', { name: view, exact: true }).click()
        const sizes = await page.evaluate(() => ({ width: window.innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth }))
        expect(sizes.document, `${view} at ${width}px`).toBeLessThanOrEqual(sizes.width + 1)
        expect(sizes.body, `${view} at ${width}px`).toBeLessThanOrEqual(sizes.width + 1)
      }
    }
    const selected = page.getByRole('button', { name: tableView, exact: true })
    await selected.hover()
    await expect.poll(() => selected.evaluate(button => {
      const sample = document.createElement('span')
      sample.style.backgroundColor = 'var(--primary)'
      button.append(sample)
      const expected = getComputedStyle(sample).backgroundColor
      sample.remove()
      return getComputedStyle(button).backgroundColor === expected
    })).toBe(true)
  })
}

test('inventory filters and listing actions fit narrow phone widths', async ({ page }) => {
  await inventoryFixture(page)
  await page.setViewportSize({ width: 320, height: 800 })
  await page.goto('/my-listings')
  const cards = page.getByRole('list', { name: 'Your listings' })
  await expect(cards.getByRole('listitem')).toHaveCount(3)
  const toolbar = page.locator('.owner-inventory__toolbar')
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
    await expect.poll(() => toolbar.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  }
  await page.setViewportSize({ width: 320, height: 800 })
  await page.getByLabel('Rental arrangement', { exact: true }).selectOption('fixed_term')
  await expect(cards.getByRole('listitem')).toHaveCount(2)
  await expect(cards.getByRole('link', { name: 'Manage listing' }).first()).toBeVisible()
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
  await page.screenshot({ path: test.info().outputPath('inventory-mobile.png'), fullPage: true, animations: 'disabled' })
})
