export const USER_ID = '11111111-1111-4111-8111-111111111111'
export const OWNER_ID = '22222222-2222-4222-8222-222222222222'
export const LISTING_ID = '33333333-3333-4333-8333-333333333333'
export const categories = [{ id: 1, slug: 'electronics-gadgets', name: 'Electronics and Gadgets', active: true }]
export const profile = { id: USER_ID, display_name: 'Test renter', account_type: 'individual', business_name: null }
export const listing = {
  id: LISTING_ID, owner_id: OWNER_ID, category_id: 1, title: 'Camera for rent', description: 'A camera with a lens and carrying case.',
  price: 200, price_period: 'day', deposit: 0, location_text: 'Tibanga, Iligan City', terms: '', details: {},
  status: 'available', removed_by_admin: false, application_requirement_mask: 0, created_at: '2026-01-01T00:00:00Z',
  categories: categories[0], profiles: { display_name: 'Test owner', account_type: 'individual', created_at: '2026-01-01T00:00:00Z' }, listing_photos: [],
}
export const png = { name: 'camera.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=', 'base64') }
export const json = (route, data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data), headers: { 'access-control-allow-origin': '*' } })
export const apiError = (route, message = 'Temporarily unavailable', status = 503, code = 'TEST_FAILURE') => json(route, { message, code }, status)
export function sessionFor(userId = USER_ID, now = Date.now()) {
  const exp = Math.floor(now / 1000) + 3600
  const user = { id: userId, email: 'renter@example.test', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} }
  const token = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' })) + '.' + btoa(JSON.stringify({ sub: userId, exp })) + '.fixture'
  return { access_token: token, refresh_token: 'fixture-refresh', expires_at: exp, expires_in: 3600, token_type: 'bearer', user }
}

export async function mockMarketplace(page, override = async () => false, { signedIn = true, realtime = false, sessionTime = Date.now() } = {}) {
  const model = { listing: structuredClone(listing), listings: new Map(), photos: [], calls: [] }
  if (signedIn) {
    await page.addInitScript(({ session }) => {
      if (localStorage.getItem('fixture-seeded')) return
      localStorage.setItem('fixture-seeded', 'true')
      localStorage.setItem('sb-test-project-auth-token', JSON.stringify(session))
    }, { session: sessionFor(USER_ID, sessionTime) })
  }
  if (!realtime) await page.routeWebSocket('wss://test-project.supabase.co/**', (socket) => socket.close({ code: 1008 }))
  await page.route('https://fonts.googleapis.com/**', (route) => route.fulfill({ body: '', contentType: 'text/css' }))
  await page.route('https://test-project.supabase.co/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    const body = request.headers()['content-type']?.includes('application/json') ? request.postDataJSON() : null
    const call = { path: url.pathname, method, body, search: url.search }
    model.calls.push(call)
    // Match hosted PostgREST after saved/recently-viewed junction tables
    // introduce additional listing-to-profile relationships. Never let a mock
    // silently accept an ambiguous owner embed (PGRST201).
    const select = url.searchParams.get('select') || ''
    if (method === 'GET' && (url.pathname === '/rest/v1/listings' || /\blistings\s*\(/.test(select)) &&
        /\bprofiles\s*\(/.test(select)) {
      return apiError(route, 'Ambiguous listings-to-profiles relationship', 300, 'PGRST201')
    }
    if (await override(route, { url, method, body, model })) return
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } })
    if (url.pathname === '/auth/v1/logout') return json(route, {})
    if (url.pathname === '/rest/v1/rpc/is_admin') return json(route, false)
    if (url.pathname === '/rest/v1/rpc/rental_amendments' && method === 'POST') {
      return json(route, { booking_id: body.p_booking, start_date: '2026-01-01', end_date: '2026-01-02', can_propose: false, has_more: false, proposals: [] })
    }
    if (url.pathname === '/rest/v1/rpc/secure_handover_eligibility' && method === 'POST') {
      return json(route, { status: 'requirements', as_of: '2026-12-14', opens_on: '2026-12-14', closes_on: '2026-12-16', action: null, evidence_id: null })
    }
    // Match the newer marketplace API contracts explicitly. Overrides above
    // can exercise denied/failed/invalid responses. Unknown endpoints still fail.
    if (url.pathname === '/rest/v1/rpc/my_marketplace_restriction' && method === 'POST') return json(route, false)
    if (url.pathname === '/rest/v1/rpc/promoted_listing_ids' && method === 'POST') return json(route, [])
    if (url.pathname === '/rest/v1/marketplace_catalog' && method === 'GET') return json(route, [])
    if (url.pathname === '/rest/v1/rpc/record_analytics_view' && method === 'POST') return json(route, null)
    if (url.pathname === '/rest/v1/renter_evaluations' && method === 'GET') return json(route, [])
    if (url.pathname === '/rest/v1/rpc/public_review_summary') return json(route, { count: 0, average: null })
    if (url.pathname === '/rest/v1/rpc/conversation_contact_status') return json(route, { contact_allowed: true, blocked_by_me: false, counterpart_id: OWNER_ID })
    if (['/rest/v1/user_blocks', '/rest/v1/conversation_reports'].includes(url.pathname) && method === 'GET') return json(route, [])

    if (url.pathname === '/rest/v1/saved_listings' && method === 'GET') return json(route, [])
    if (url.pathname === '/rest/v1/recently_viewed_listings' && ['GET', 'DELETE'].includes(method)) return json(route, [])
    if (url.pathname === '/rest/v1/rpc/record_listing_view' && method === 'POST') return json(route, null)
    if (url.pathname === '/rest/v1/notification_preferences' && method === 'GET') return json(route, [])
    if (url.pathname === '/rest/v1/notifications' && method === 'HEAD') {
      return route.fulfill({ status: 200, headers: { 'content-range': '*/0', 'access-control-expose-headers': 'content-range' } })
    }
    if (url.pathname === '/rest/v1/notifications' && method === 'GET') {
      return route.fulfill({
        json: [],
        headers: { 'content-range': '*/0', 'access-control-expose-headers': 'content-range' },
      })
    }
    if (url.pathname === '/rest/v1/rpc/listing_booked_ranges') return json(route, [])
    if (url.pathname === '/rest/v1/rpc/standard_rental_quote' && method === 'POST') {
      const days = (Date.parse(body.p_end) - Date.parse(body.p_start)) / 86_400_000 + 1
      const units = { hour: days * 24, day: days, week: Math.ceil(days / 7), month: Math.ceil(days / 30), year: Math.ceil(days / 365) }[model.listing.price_period]
      const priceCentavos = Math.round(model.listing.price * 100)
      const depositCentavos = Math.round((model.listing.deposit ?? 0) * 100)
      return json(route, {
        listing_id: body.p_listing, start_date: body.p_start, end_date: body.p_end,
        currency: 'PHP', unit_price_centavos: priceCentavos, price_period: model.listing.price_period,
        rental_centavos: priceCentavos * units, deposit_centavos: depositCentavos,
        total_centavos: priceCentavos * units + depositCentavos,
      })
    }
    if (url.pathname === '/rest/v1/rpc/request_standard_rental' && method === 'POST') {
      if (!body.p_request || body.p_quote?.listing_id !== body.p_listing || body.p_quote?.start_date !== body.p_start || body.p_quote?.end_date !== body.p_end)
        return apiError(route, 'Rental charges changed. Check the current quote before applying.', 409, '40001')
      return json(route, '55555555-5555-4555-8555-555555555555')
    }
    if (url.pathname === '/rest/v1/rpc/search_listings') return json(route, [])
    if (['marketplace_listing_suggestions', 'marketplace_listing_comparison', 'marketplace_similar_listings']
      .some(rpc => url.pathname === '/rest/v1/rpc/' + rpc) && method === 'POST') return json(route, [])
    if (url.pathname === '/rest/v1/profiles') return json(route, request.headers().accept?.includes('vnd.pgrst.object') ? profile : [profile])
    if (url.pathname === '/rest/v1/categories') return json(route, categories)
    if (url.pathname === '/rest/v1/messages') return json(route, [])
    if (url.pathname === '/rest/v1/reviews') return json(route, [])
    if (url.pathname === '/rest/v1/listings') {
      if (method === 'POST') {
        if (model.listings.has(body.id)) return apiError(route, 'Duplicate ID', 409, '23505')
        model.listings.set(body.id, { ...body })
        return json(route, { id: body.id }, 201)
      }
      if (method === 'PATCH') {
        const id = url.searchParams.get('id').slice(3)
        model.listings.set(id, { ...model.listings.get(id), ...body })
        return json(route, { id })
      }
      if (method === 'GET' && url.searchParams.get('select') === 'application_requirement_mask,terms') {
        const row = { application_requirement_mask: model.listing.application_requirement_mask, terms: model.listing.terms }
        return json(route, request.headers().accept?.includes('vnd.pgrst.object') ? row : [row])
      }
      return json(route, [{ ...model.listing, listing_photos: model.photos }])
    }
    if (url.pathname === '/rest/v1/listing_photos') {
      if (method === 'POST') {
        if (model.photos.some((p) => p.id === body.id)) return apiError(route, 'Duplicate ID', 409, '23505')
        model.photos.push(body)
        return json(route, null, 201)
      }
      if (method === 'DELETE') {
        const id = url.searchParams.get('id').slice(3)
        model.photos = model.photos.filter((p) => p.id !== id)
        return json(route, null)
      }
      return json(route, model.photos.filter((p) => !url.searchParams.has('id') || 'eq.' + p.id === url.searchParams.get('id')))
    }
    if (url.pathname.startsWith('/storage/v1/object')) {
      if (method === 'GET') return route.fulfill({ contentType: 'image/png', body: png.buffer })
      return json(route, { Key: url.pathname }, method === 'POST' ? 201 : 200)
    }
    if (url.pathname === '/rest/v1/bookings') return json(route, [], method === 'POST' ? 201 : 200)
    throw new Error(`Unhandled fixture request: ${method} ${url.pathname}`)
  })
  return model
}

export async function fillListing(page) {
  await page.getByLabel('Category', { exact: true }).selectOption('1')
  await page.getByLabel('Title', { exact: true }).fill('Camera for rent')
  await page.getByLabel('Description', { exact: true }).fill('A camera with a lens and carrying case.')
  await page.getByLabel('Rental price (₱)').fill('200')
  await page.getByLabel('Where is it?').fill('Tibanga, Iligan City')
}

export const calls = (model, path, method) => model.calls.filter((c) => c.path === path && c.method === method)

export function searchRows(prefix, count, total = count) {
  return Array.from({ length: count }, (_, i) => ({ id: `${prefix}-${i}`, title: `${prefix} result ${i}`, price: 200, price_period: 'day', location_text: 'Tibanga', status: 'available', category_slug: 'electronics-gadgets', category_name: 'Electronics and Gadgets', total_count: total }))
}
import { test as base, expect } from '@playwright/test'

export const test = base.extend({
  pageErrors: [async ({ page }, use) => {
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await use()
    expect(errors, 'uncaught browser exceptions').toEqual([])
  }, { auto: true }],
})
