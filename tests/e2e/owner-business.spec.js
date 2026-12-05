import { expect } from '@playwright/test'
import { apiError, calls, fillListing, json, listing, LISTING_ID, mockMarketplace, test, USER_ID } from './fixtures.js'

const draftRoute = '/rest/v1/owner_listing_drafts'
const rpc = name => '/rest/v1/rpc/' + name

function draftResponse(id, form, details = {}) {
  return { id, form, details, revision: 1, published_id: null, updated_at: '2026-12-05T04:00:00Z' }
}

test('an unfinished listing can be saved privately, recovered from inventory and published explicitly', async ({ page }) => {
  let draft
  const model = await mockMarketplace(page, async (route, { url, body, method }) => {
    if (url.pathname === rpc('save_owner_listing_draft') && method === 'POST') {
      expect(body.p_revision).toBe(draft?.revision || 0)
      draft = draftResponse(body.p_id, body.p_form, body.p_details)
      return json(route, draft).then(() => true)
    }
    if (url.pathname === rpc('publish_owner_listing_draft') && method === 'POST') {
      expect(body).toEqual({ p_id: draft.id, p_revision: draft.revision })
      return json(route, draft.id).then(() => true)
    }
    if (url.pathname === draftRoute && method === 'GET') {
      expect(url.searchParams.get('owner_id')).toBe('eq.' + USER_ID)
      return json(route, [draft]).then(() => true)
    }
    return false
  })
  await page.goto('/list')
  await page.getByLabel('Title', { exact: true }).fill('Unfinished private listing')
  await page.getByRole('button', { name: 'Save private draft' }).click()
  await expect(page.getByText('Draft saved. Find it under Private drafts in My listings.')).toBeVisible()
  expect(calls(model, '/rest/v1/listings', 'POST')).toHaveLength(0)
  expect(calls(model, rpc('publish_owner_listing_draft'), 'POST')).toHaveLength(0)
  await page.getByRole('main').getByRole('link', { name: 'My listings', exact: true }).click()
  await page.getByRole('link', { name: 'Private drafts' }).click()
  await page.getByRole('link', { name: 'Resume draft' }).click()
  await expect(page.getByRole('heading', { name: 'Edit listing draft' })).toBeVisible()
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Unfinished private listing')
  await fillListing(page)
  await page.getByRole('button', { name: 'Publish listing' }).click()
  await expect(page).toHaveURL(new RegExp('/listings/' + draft.id + '$'))
  expect(calls(model, '/rest/v1/listings', 'POST')).toHaveLength(0)
  expect(calls(model, rpc('publish_owner_listing_draft'), 'POST')).toHaveLength(1)
})

test('a saved private draft restores selected photos after leaving and reopening the editor', async ({ page }) => {
  let draft
  const model = await mockMarketplace(page, async (route, { url, body, method }) => {
    if (url.pathname === rpc('save_owner_listing_draft') && method === 'POST') {
      expect(body.p_revision).toBe(draft?.revision || 0)
      draft = draftResponse(body.p_id, body.p_form, body.p_details)
      await json(route, draft)
      return true
    }
    if (url.pathname === rpc('publish_owner_listing_draft') && method === 'POST') {
      expect(body).toEqual({ p_id: draft.id, p_revision: draft.revision })
      await json(route, draft.id)
      return true
    }
    if (url.pathname === draftRoute && method === 'GET') {
      await json(route, draft ? [draft] : [])
      return true
    }
    return false
  })

  await page.goto('/list')
  await fillListing(page)
  await page.getByLabel('Add photos').setInputFiles(png)
  await page.getByRole('button', { name: 'Save private draft' }).click()
  await expect(page.getByText('Draft saved. Find it under Private drafts in My listings.')).toBeVisible()
  expect(calls(model, '/rest/v1/listings', 'POST')).toHaveLength(0)
  expect(model.calls.some(call => call.path.startsWith('/storage/v1/object/listing-photos/'))).toBe(false)

  await page.getByRole('main').getByRole('link', { name: 'My listings', exact: true }).click()
  await page.getByRole('link', { name: 'Private drafts' }).click()
  await page.reload()
  await page.getByRole('link', { name: 'Resume draft' }).click()

  const photos = page.getByRole('list', { name: 'Listing photos in display order' })
  await expect(page.getByText('Restored 1 saved photo from this browser.')).toBeVisible()
  await expect(photos).toContainText('camera.png')
  await expect(photos.getByRole('img', { name: 'Selected photo 1' })).toBeVisible()

  await page.getByRole('button', { name: 'Publish listing' }).click()
  await expect(page).toHaveURL(new RegExp('/listings/' + draft.id + '
  let draft
  const model = await mockMarketplace(page, async (route, { url, body, method }) => {
    if (url.pathname === rpc('copy_owner_listing_to_draft') && method === 'POST') {
      expect(body.p_source).toBe(LISTING_ID)
      if (!draft) {
        draft = {
          ...draftResponse(body.p_id, { title: listing.title, availability: 'unavailable' }),
          source_listing_id: LISTING_ID,
        }
        await apiError(route)
      } else {
        expect(body.p_id).toBe(draft.id)
        await json(route, draft)
      }
      return true
    }
    if (url.pathname === draftRoute && method === 'GET') {
      await json(route, [draft])
      return true
    }
    return false
  })
  await page.goto('/my-listings')
  await page.getByText('More actions', { exact: true }).click()
  const duplicate = page.getByRole('button', { name: 'Duplicate as draft' })
  await duplicate.click()
  await expect(page.getByRole('alert')).toContainText('Retry to check the same copy')
  await duplicate.click()
  await expect(page.getByRole('heading', { name: 'Edit listing draft' })).toBeVisible()
  await expect(page.getByText('Add only photos you have permission to use.', { exact: false })).toBeVisible()
  expect(calls(model, '/rest/v1/listings', 'POST')).toHaveLength(0)
  expect(calls(model, '/rest/v1/listing_photos', 'POST')).toHaveLength(0)
})

test('owner calendar and history scope records through the date RPC on mobile in Filipino', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => localStorage.setItem('erental-locale', 'fil'))
  const scheduleCalls = []
  await mockMarketplace(page, async (route, { url, body, method }) => {
    if (url.pathname !== rpc('owner_portfolio_schedule') || method !== 'POST') return false
    scheduleCalls.push(body)
    await json(route, {
      has_more: false,
      rows: [{
        id: LISTING_ID, listing_id: LISTING_ID, title: 'Portfolio camera',
        kind: 'rental', start_date: body.p_start, end_date: body.p_end, status: 'pending',
        renter_name: body.p_view === 'history' ? 'Fixture renter' : null,
        fixed_term: false, conflict: body.p_view === 'calendar', can_manage: true,
      }],
    })
    return true
  })
  await page.goto('/my-listings?workspace=calendar')
  await expect(page.getByRole('heading', { name: 'Kalendaryo ng may-ari' })).toBeVisible()
  await expect(page.getByText('Kasabay ng reserbasyon o date block')).toBeVisible()
  await expect(page.getByText('Fixture renter')).toHaveCount(0)
  await page.getByLabel('Petsa ng simula').fill('2026-12-01')
  await page.getByLabel('Petsa ng pagtatapos').fill('2026-12-05')
  await page.getByRole('button', { name: 'Ilapat ang mga petsa' }).click()
  await expect.poll(() => scheduleCalls.at(-1)?.p_end).toBe('2026-12-05')
  expect(scheduleCalls.at(-1)).toEqual({
    p_start: '2026-12-01', p_end: '2026-12-05', p_listing: null, p_view: 'calendar', p_page: 0,
  })
  await page.getByRole('link', { name: 'Kasaysayan ng rental' }).click()
  await expect(page.getByText('Fixture renter', { exact: false })).toBeVisible()
  expect(scheduleCalls.at(-1).p_view).toBe('history')
  expect(await page.locator('body').evaluate(body => body.scrollWidth)).toBeLessThanOrEqual(390)
})
))
  expect(model.calls.filter(call => call.path.startsWith('/storage/v1/object/listing-photos/') && call.method === 'POST')).toHaveLength(1)
  expect(calls(model, '/rest/v1/listing_photos', 'POST')).toHaveLength(1)
})

test('an interrupted copy retries the same private draft and does not copy photos or publish', async ({ page }) => {
  let draft
  const model = await mockMarketplace(page, async (route, { url, body, method }) => {
    if (url.pathname === rpc('copy_owner_listing_to_draft') && method === 'POST') {
      expect(body.p_source).toBe(LISTING_ID)
      if (!draft) {
        draft = {
          ...draftResponse(body.p_id, { title: listing.title, availability: 'unavailable' }),
          source_listing_id: LISTING_ID,
        }
        await apiError(route)
      } else {
        expect(body.p_id).toBe(draft.id)
        await json(route, draft)
      }
      return true
    }
    if (url.pathname === draftRoute && method === 'GET') {
      await json(route, [draft])
      return true
    }
    return false
  })
  await page.goto('/my-listings')
  await page.getByText('More actions', { exact: true }).click()
  const duplicate = page.getByRole('button', { name: 'Duplicate as draft' })
  await duplicate.click()
  await expect(page.getByRole('alert')).toContainText('Retry to check the same copy')
  await duplicate.click()
  await expect(page.getByRole('heading', { name: 'Edit listing draft' })).toBeVisible()
  await expect(page.getByText('Add only photos you have permission to use.', { exact: false })).toBeVisible()
  expect(calls(model, '/rest/v1/listings', 'POST')).toHaveLength(0)
  expect(calls(model, '/rest/v1/listing_photos', 'POST')).toHaveLength(0)
})

test('owner calendar and history scope records through the date RPC on mobile in Filipino', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => localStorage.setItem('erental-locale', 'fil'))
  const scheduleCalls = []
  await mockMarketplace(page, async (route, { url, body, method }) => {
    if (url.pathname !== rpc('owner_portfolio_schedule') || method !== 'POST') return false
    scheduleCalls.push(body)
    await json(route, {
      has_more: false,
      rows: [{
        id: LISTING_ID, listing_id: LISTING_ID, title: 'Portfolio camera',
        kind: 'rental', start_date: body.p_start, end_date: body.p_end, status: 'pending',
        renter_name: body.p_view === 'history' ? 'Fixture renter' : null,
        fixed_term: false, conflict: body.p_view === 'calendar', can_manage: true,
      }],
    })
    return true
  })
  await page.goto('/my-listings?workspace=calendar')
  await expect(page.getByRole('heading', { name: 'Kalendaryo ng may-ari' })).toBeVisible()
  await expect(page.getByText('Kasabay ng reserbasyon o date block')).toBeVisible()
  await expect(page.getByText('Fixture renter')).toHaveCount(0)
  await page.getByLabel('Petsa ng simula').fill('2026-12-01')
  await page.getByLabel('Petsa ng pagtatapos').fill('2026-12-05')
  await page.getByRole('button', { name: 'Ilapat ang mga petsa' }).click()
  await expect.poll(() => scheduleCalls.at(-1)?.p_end).toBe('2026-12-05')
  expect(scheduleCalls.at(-1)).toEqual({
    p_start: '2026-12-01', p_end: '2026-12-05', p_listing: null, p_view: 'calendar', p_page: 0,
  })
  await page.getByRole('link', { name: 'Kasaysayan ng rental' }).click()
  await expect(page.getByText('Fixture renter', { exact: false })).toBeVisible()
  expect(scheduleCalls.at(-1).p_view).toBe('history')
  expect(await page.locator('body').evaluate(body => body.scrollWidth)).toBeLessThanOrEqual(390)
})
