import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { calls, json, LISTING_ID, listing, mockMarketplace, OWNER_ID, sessionFor, test, USER_ID } from './fixtures.js'

const appointment = '41300000-0000-4000-8000-000000000001'
const applicant = '41300000-0000-4000-8000-000000000002'
const existingBlock = '41300000-0000-4000-8000-000000000003'
const manage = `/listings/${LISTING_ID}/manage?section=calendar`
const actionCenterPath = '/rest/v1/rpc/rental_action_center'
const createPath = '/rest/v1/rpc/create_listing_availability_block'
const removePath = '/rest/v1/rpc/remove_listing_availability_block'
const blocksPath = '/rest/v1/listing_availability_blocks'
const fixtureNow = '2026-12-07T05:00:00Z'
const listingTitle = 'Del Pilar Garden Studio'

async function seed(page, { loseFirstWrite = false, conflict = false } = {}) {
  await page.clock.setFixedTime(new Date(fixtureNow))
  await page.addInitScript(session => {
    localStorage.setItem('fixture-seeded', 'true')
    localStorage.setItem('sb-test-project-auth-token', JSON.stringify(session))
  }, { ...sessionFor(), expires_at: Date.parse(fixtureNow) / 1000 + 3600 })
  const blocks = new Map([[existingBlock, {
    id: existingBlock, start_date: '2026-12-11', end_date: '2026-12-12', category: 'maintenance', note: 'Replace the common-room light fixture.',
  }]])
  const reservations = [
    { id: appointment, status: 'accepted', start_date: '2026-12-07', end_date: '2026-12-09', secure_payment_required: true,
      secure_handover_evidence: { review_status: 'approved' }, rental_handovers: [], secure_returns: null, lease_snapshot: { pricing_version: 'calendar_month_v1' } },
    { id: applicant, status: 'pending', start_date: '2026-12-14', end_date: '2026-12-16', secure_payment_required: true },
  ].map(row => ({ ...row, listing_id: LISTING_ID, owner_id: USER_ID, renter_id: OWNER_ID }))
  return mockMarketplace(page, async (route, { url, method, body }) => {
    if (method === 'OPTIONS') return false
    if (url.pathname === '/rest/v1/listings' && method === 'GET') {
      await json(route, [{ ...listing, owner_id: USER_ID, title: listingTitle, price: 5500, price_period: 'month',
        rental_arrangement: 'fixed_term', lease_min_months: 1, lease_max_months: 6, lease_advance_months: 1, viewing_preference: 'optional' }])
      return true
    }
    if (url.pathname === '/rest/v1/bookings' && method === 'GET') {
      const state = url.searchParams.get('status')
      const result = url.searchParams.get('start_date')?.startsWith('gt.') ? [] : state === 'eq.accepted' ? [reservations[0]] : state === 'eq.pending' ? [reservations[1]] : reservations
      await availableRows(route, result)
      return true
    }
    if (url.pathname === actionCenterPath && method === 'POST') {
      expect(body).toEqual({ p_role: 'owner', p_listing_id: LISTING_ID, p_surface: 'calendar' })
      const pending = reservations[1]
      const hasOverlap = [...blocks.values()].some(block => block.start_date <= pending.end_date && block.end_date >= pending.start_date)
      await json(route, {
        role: 'owner', listing_id: LISTING_ID, as_of: '2026-12-07',
        attention: hasOverlap ? [{
          kind: 'availability_conflict', entity_id: pending.id, source_id: pending.id, listing_id: LISTING_ID, title: listingTitle,
          due_date: null, appointment_at: null, amount_centavos: null, payment_kind: null, priority: 2, status: 'blocking',
        }] : [],
        upcoming: [], recent: [],
        attention_has_more: false, upcoming_has_more: false, recent_has_more: false,
      })
      return true
    }
    if (url.pathname === blocksPath && method === 'GET') {
      await availableRows(route, [...blocks.values()])
      return true
    }
    if (url.pathname === createPath) {
      if (conflict) {
        await json(route, { code: '23P01', message: 'The block overlaps a confirmed rental.', details: appointment }, 409)
        return true
      }
      blocks.set(body.p_id, { id: body.p_id, start_date: body.p_start_date, end_date: body.p_end_date, category: body.p_category, note: body.p_note })
      if (loseFirstWrite) {
        loseFirstWrite = false
        await json(route, { code: 'TEMPORARILY_UNAVAILABLE', message: 'Temporary failure' }, 503)
      } else await json(route, body.p_id)
      return true
    }
    if (url.pathname === removePath) {
      blocks.delete(body.p_block_id)
      await json(route, null)
      return true
    }
    return false
  })
}

function availableRows(route, rows) {
  return route.fulfill({ json: rows, headers: {
    'content-range': rows.length ? `0-${rows.length - 1}/${rows.length}` : '*/0',
    'access-control-expose-headers': 'content-range',
  } })
}

async function capture(page, filename) {
  const output = process.env.ERENTAL_AVAILABILITY_CAPTURES
  if (!output) return
  await mkdir(output, { recursive: true })
  await page.screenshot({ path: join(output, filename + '.png'), animations: 'disabled' })
}

async function openDraft(page, from, through) {
  await page.getByRole('button', { name: 'Block dates', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'New date block' })
  await dialog.getByLabel('Start date').fill(from)
  await dialog.getByLabel('End date').fill(through)
  return dialog
}

test('the owner calendar distinguishes pending, occupied and blocked dates and reconciles the same block request', async ({ page }) => {
  const model = await seed(page, { loseFirstWrite: true })
  await page.setViewportSize({ width: 1440, height: 1100 })
  await page.goto(manage)
  const calendar = page.getByRole('region', { name: 'Owner availability calendar' })
  const actions = page.getByRole('region', { name: 'Action Center' })
  await expect(actions.getByText('Nothing needs your attention right now.')).toBeVisible()
  await expect(calendar.getByTitle(/December 11.*Owner block/)).toBeVisible()
  await expect(calendar.getByTitle(/December 14.*Pending application/)).toBeVisible()
  await expect(calendar.getByTitle(/December 8.*Active occupancy/)).toBeVisible()
  await expect(calendar.getByRole('link', { name: 'Rental record' })).toHaveAttribute('href', `/rentals/${appointment}`)
  await expect(calendar.getByRole('link', { name: 'Incoming requests' })).toHaveAttribute('href', '/bookings?tab=incoming')
  await expect.poll(() => new URLSearchParams(calls(model, blocksPath, 'GET').at(-1)?.search).get('listing_id')).toBe(`eq.${LISTING_ID}`)
  await calendar.scrollIntoViewIfNeeded()
  await capture(page, 'owner-calendar-desktop-light')

  const dialog = await openDraft(page, '2026-12-16', '2026-12-20')
  await dialog.getByLabel('Reason').selectOption('renovation')
  const note = dialog.getByLabel('Private note (optional)')
  await note.fill('Paint the reading nook.')
  await dialog.getByRole('button', { name: 'Block dates', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('Try again to check the same change')
  await expect(note).toBeDisabled()
  await dialog.getByRole('button', { name: 'Check and save date block' }).click()
  await expect(dialog).toBeHidden()
  const requests = calls(model, createPath, 'POST').map(call => call.body)
  expect(requests).toHaveLength(2)
  expect(requests[0]).toEqual(requests[1])
  await expect(calendar.getByTitle(/December 18.*Owner block/)).toBeVisible()
  await expect(actions.getByText('Review an availability conflict')).toBeVisible()
  const row = page.getByRole('listitem').filter({ hasText: 'Paint the reading nook.' })
  await row.getByRole('button', { name: 'Remove date block' }).click()
  await page.getByRole('dialog', { name: 'Remove this date block?' }).getByRole('button', { name: 'Remove date block' }).click()
  await expect(row).toBeHidden()
  await expect(calendar.getByTitle(/December 18.*Owner block/)).toHaveCount(0)
  await expect(actions.getByText('Nothing needs your attention right now.')).toBeVisible()
  expect(calls(model, removePath, 'POST')[0].body).toEqual({ p_listing_id: LISTING_ID, p_block_id: requests[0].p_id })
})

test('a conflicting date block links the confirmed rental without marking dates blocked', async ({ page }) => {
  await seed(page, { conflict: true })
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(manage)
  const dialog = await openDraft(page, '2026-12-08', '2026-12-10')
  await capture(page, 'maintenance-block-mobile-dark')
  await dialog.getByRole('button', { name: 'Block dates', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('The block overlaps a confirmed rental.')
  await expect(dialog.getByRole('link', { name: 'Open conflicting rental' })).toHaveAttribute('href', `/rentals/${appointment}`)
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('button', { name: 'Block dates', exact: true })).toBeFocused()
  await expect(page.getByTitle(/December 10.*Owner block/)).toHaveCount(0)
})
