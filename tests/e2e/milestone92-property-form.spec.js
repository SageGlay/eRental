import { expect } from '@playwright/test'
import { join } from 'node:path'
import { LISTING_ID, USER_ID, apiError, calls, categories, fillListing, json, mockMarketplace, test } from './fixtures.js'

const residential = { id: 10, slug: 'residential-properties', name: 'Residential Properties', active: true }
const commercial = { id: 11, slug: 'commercial-properties', name: 'Commercial Properties', active: true }
const land = { id: 12, slug: 'land-lots', name: 'Land and Lots', active: true }
const categoryPath = '/rest/v1/categories'
const listingsPath = '/rest/v1/listings'
const quotePath = '/rest/v1/rpc/fixed_term_lease_quote'
const applyPath = '/rest/v1/rpc/request_fixed_term_lease'

async function categoryResponse(route, url) {
  if (url.pathname !== categoryPath) return false
  await json(route, [...categories, residential, commercial, land])
  return true
}

async function capture(page, title, section) {
  const directory = process.env.M92_PROPERTY_CAPTURES
  if (!directory) return
  if (section) await section.scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(directory, `${title}.png`) })
}

test('a residential listing uses typed settings after explicit opt in and validates dates and money fields before saving', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 })
  const model = await mockMarketplace(page, (route, { url }) => categoryResponse(route, url))
  await page.goto('/list')
  await fillListing(page)
  await page.getByLabel('Category', { exact: true }).selectOption(String(residential.id))
  await page.getByLabel('Title', { exact: true }).fill('Sunny apartment near the university')
  await page.getByLabel('Property type (optional)').selectOption('Apartment')
  await page.getByLabel('Floor area (sq m) (optional)').fill('49.5')
  await page.getByLabel('Internet available (optional)').selectOption('Yes')
  await page.getByLabel('Pet policy (optional)').fill('One small pet allowed')
  await page.getByRole('combobox', { name: 'Rental arrangement', exact: true }).selectOption('fixed_term')
  const maximum = page.getByLabel('Maximum months')
  await maximum.fill('13')
  await page.getByRole('button', { name: 'Publish listing' }).click()
  await expect(maximum).toBeFocused()
  await expect(maximum).toHaveAccessibleDescription('Choose 1 to 12 months.')
  expect(calls(model, listingsPath, 'POST')).toHaveLength(0)
  await maximum.fill('12')
  await page.getByLabel('Monthly rent (₱)', { exact: true }).fill('5000')
  const deposit = page.getByLabel('Security deposit (₱, optional)')
  await deposit.fill('10000.01')
  await page.getByRole('button', { name: 'Publish listing' }).click()
  await expect(deposit).toBeFocused()
  await expect(deposit).toHaveAccessibleDescription('For residential leases, enter a deposit of up to two months’ rent.')
  await deposit.fill('5000')
  await page.getByLabel('Viewing preference').selectOption('encouraged')
  await capture(page, 'residential-creation-desktop-light', page.getByRole('region', { name: 'Property information' }))
  await page.getByRole('button', { name: 'Publish listing' }).click()
  await expect(page).toHaveURL(/\/listings\//)
  const writes = calls(model, listingsPath, 'POST')
  expect(writes).toHaveLength(1)
  expect(writes[0].body).toMatchObject({
    category_id: residential.id, price: 5000, price_period: 'month', deposit: 5000,
    rental_arrangement: 'fixed_term', lease_min_months: 1, lease_max_months: 12, lease_advance_months: 1,
    viewing_preference: 'encouraged',
    details: { propertyType: 'Apartment', floorArea: '49.5', internet: 'Yes', pets: 'One small pet allowed' },
  })
})

test('editing commercial and land details retains unrelated information and existing lease rules', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 880 })
  await page.emulateMedia({ colorScheme: 'dark' })
  const model = await mockMarketplace(page, (route, { url }) => categoryResponse(route, url))
  Object.assign(model.listing, {
    owner_id: USER_ID, category_id: commercial.id, categories: commercial, title: 'Market Road office',
    rental_arrangement: 'fixed_term', price: 5000, price_period: 'month',
    lease_min_months: 2, lease_max_months: 12, lease_advance_months: 2, viewing_preference: 'optional',
    details: { spaceType: 'Office', floorArea: '73.25', catalogBarangay: 'Tibanga', laterAttribute: { source: 'Owner' } },
  })
  await page.goto(`/listings/${LISTING_ID}/edit`)
  await expect(page.getByRole('combobox', { name: 'Rental arrangement', exact: true })).toHaveValue('fixed_term')
  await page.getByLabel('Category', { exact: true }).selectOption(String(land.id))
  await page.getByLabel('Road access (optional)').fill('Paved access road')
  await page.getByLabel('Category', { exact: true }).selectOption(String(commercial.id))
  await expect(page.getByLabel('Floor area (sq m) (optional)')).toHaveValue('73.25')
  await page.getByLabel('Intended business use (optional)').fill('Quiet professional office')
  await expect(page.getByLabel('Advance rental periods')).toHaveValue('2')
  await page.getByLabel('Viewing preference').selectOption('off')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await capture(page, 'commercial-edit-mobile-dark', page.getByRole('region', { name: 'Rental arrangement' }))
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page).toHaveURL(new RegExp(`/listings/${LISTING_ID}$`))
  const [write] = calls(model, listingsPath, 'PATCH')
  expect(write.body).toMatchObject({
    rental_arrangement: 'fixed_term', lease_advance_months: 2, viewing_preference: 'off',
    details: { spaceType: 'Office', floorArea: '73.25', catalogBarangay: 'Tibanga', laterAttribute: { source: 'Owner' }, roadAccess: 'Paved access road', intendedUse: 'Quiet professional office' },
  })
})

test('commercial creation offers premises-specific fields while standard monthly listings stay standard', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 })
  const model = await mockMarketplace(page, (route, { url }) => categoryResponse(route, url))
  await page.goto('/list')
  await fillListing(page)
  await page.getByLabel('Category', { exact: true }).selectOption(String(commercial.id))
  await page.getByLabel('Title', { exact: true }).fill('Flexible market stall')
  await page.getByLabel('Space type (optional)').selectOption('Shop or stall')
  await page.getByLabel('Floor area (sq m) (optional)').fill('28')
  await page.getByLabel('Loading or delivery access (optional)').fill('Rear delivery bay')
  await page.getByLabel('Per', { exact: true }).selectOption('month')
  await capture(page, 'commercial-creation-desktop-light', page.getByRole('region', { name: 'Property information' }))
  await page.getByRole('button', { name: 'Publish listing' }).click()
  await expect(page).toHaveURL(/\/listings\//)
  const [write] = calls(model, listingsPath, 'POST')
  expect(write.body).not.toHaveProperty('rental_arrangement')
  expect(write.body).toMatchObject({ price_period: 'month', details: { spaceType: 'Shop or stall', floorArea: '28', loadingAccess: 'Rear delivery bay' } })
})

test('public listing and edit remain available when the lease migration is missing', async ({ page }) => {
  const model = await mockMarketplace(page, async (route, { url, method }) => {
    if (method === 'GET' && url.pathname === listingsPath && url.searchParams.get('select')?.includes('rental_arrangement')) {
      await apiError(route, 'column listings.rental_arrangement does not exist', 400, '42703')
      return true
    }
    return false
  })
  model.listing.owner_id = USER_ID
  await page.goto(`/listings/${LISTING_ID}`)
  await expect(page.getByRole('heading', { name: 'Camera for rent', exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Edit this listing' }).click()
  await expect(page.getByRole('heading', { name: 'Edit listing', exact: true })).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Rental arrangement', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page).toHaveURL(new RegExp(`/listings/${LISTING_ID}$`))
  expect(calls(model, listingsPath, 'PATCH')[0].body).not.toHaveProperty('lease_min_months')
})

test('the public lease shows the exact server estimate, discards a stale quote and submits through the lease RPC', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 })
  const start = '2032-01-31', end = '2032-02-28'
  const quote = {
    pricing_version: 'calendar_month_v1', listing_id: LISTING_ID, listing_title: 'Sunny apartment near the university',
    listing_terms: 'One small pet allowed', property_details: { floorArea: 49.5, parking: 'Yes' }, min_months: 1, max_months: 12,
    monthly_centavos: 500000, rental_centavos: 500000, deposit_centavos: 500000, total_centavos: 1000000,
    initial_centavos: 1000000, advance_months: 1, start_date: start, end_date: end,
    schedule: [{ installment_no: 1, start_date: start, end_date: end, due_date: start, amount_centavos: 500000, prorated: false }],
  }
  const model = await mockMarketplace(page, async (route, { url, body }) => {
    if (url.pathname === quotePath) {
      expect(body).toEqual({ p_listing: LISTING_ID, p_start: start, p_end: end })
      await json(route, quote)
      return true
    }
    if (url.pathname === applyPath) {
      expect(body).toMatchObject({ p_listing: LISTING_ID, p_start: start, p_end: end, p_quote: quote, p_message: 'For graduate study.' })
      await json(route, '44444444-4444-4444-8444-444444444444')
      return true
    }
    return false
  })
  Object.assign(model.listing, {
    title: quote.listing_title, category_id: residential.id, categories: residential,
    rental_arrangement: 'fixed_term', price: 5000, price_period: 'month', deposit: 5000,
    lease_min_months: 1, lease_max_months: 12, lease_advance_months: 1, viewing_preference: 'off',
    details: quote.property_details, description: 'A bright private apartment with a small kitchen and covered parking.',
  })
  await page.goto(`/listings/${LISTING_ID}`)
  await expect(page.getByRole('heading', { name: 'Apply for lease', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Request a viewing' })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Owner-provided specifications' })).toBeVisible()
  await capture(page, 'public-property-desktop-light')
  await page.getByLabel('Lease start').fill(start)
  const endDate = page.getByLabel('Last day of the lease')
  await expect(endDate).toHaveAttribute('min', end)
  await expect(endDate).toHaveAttribute('max', '2033-01-30')
  await endDate.fill(end)
  const submit = page.getByRole('button', { name: 'Submit application' })
  await expect(submit).toBeDisabled()
  const estimate = page.getByRole('region', { name: 'Lease payment estimate' })
  await page.getByRole('button', { name: 'Calculate estimate' }).click()
  await expect(estimate).toContainText('₱10,000')
  await expect(estimate).toContainText('₱5,000')
  await endDate.fill('2032-02-29')
  await expect(estimate).toHaveCount(0)
  await expect(submit).toBeDisabled()
  await endDate.fill(end)
  await page.getByRole('button', { name: 'Calculate estimate' }).click()
  await expect(estimate).toContainText('₱10,000')
  await estimate.getByText('Monthly payment schedule', { exact: true }).click()
  await expect(estimate).toContainText('Jan 31, 2032')
  await page.locator('#message').fill('For graduate study.')
  await capture(page, 'lease-application-desktop-light', estimate)
  await submit.click()
  await expect(page.locator('.form-success')).toContainText('Request sent')
  expect(calls(model, applyPath, 'POST')).toHaveLength(1)
  expect(calls(model, '/rest/v1/bookings', 'POST')).toHaveLength(0)
  expect(calls(model, '/rest/v1/rpc/request_standard_rental', 'POST')).toHaveLength(0)
})

test('the public property flow fits seven widths and names the optional viewing in Filipino', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('erental-locale', 'fil'))
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  const model = await mockMarketplace(page)
  Object.assign(model.listing, {
    title: 'Angled windows studio', categories: residential, rental_arrangement: 'fixed_term',
    price: 6500, price_period: 'month', deposit: 6500, lease_min_months: 2, lease_max_months: 12,
    lease_advance_months: 1, viewing_preference: 'encouraged', details: { floorArea: 49.5, internet: 'Yes' },
  })
  await page.goto(`/listings/${LISTING_ID}`)
  await expect(page.getByRole('heading', { name: 'Mag-apply para sa upa' })).toBeVisible()
  const viewing = page.getByRole('button', { name: 'Humiling ng pagbisita' })
  await expect(viewing).toBeVisible()
  for (const width of [360, 390, 768, 1024, 1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 860 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  }
  await page.setViewportSize({ width: 390, height: 860 })
  await viewing.focus()
  await expect(viewing).toBeFocused()
  await capture(page, 'public-property-mobile-dark-fil', viewing)
})
