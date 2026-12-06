import { expect } from '@playwright/test'
import { join } from 'node:path'
import { apiError, calls, json, mockMarketplace, OWNER_ID, sessionFor, test, USER_ID } from './fixtures.js'

const entityId = '51000000-0000-4000-8000-000000000001'
const row = (i, type, fields = {}) => ({
  id: '71000000-0000-4000-8000-' + String(i).padStart(12, '0'),
  recipient_id: USER_ID,
  event_type: type,
  recipient_role: 'renter',
  entity_id: entityId,
  created_at: new Date(Date.UTC(2026, 0, i)).toISOString(),
  read_at: null,
  ...fields,
})

test('viewing and moderation notices use the existing recipient center and known internal destinations', async ({ page }) => {
  await fixture(page, [
    row(1, 'viewing_requested', { recipient_role: 'owner' }),
    row(2, 'viewing_reschedule_proposed'),
    row(3, 'conversation_report_resolved', { recipient_role: 'reporter' }),
    row(4, 'review_dispute_resolved', { recipient_role: 'owner' }),
    row(5, 'review_response_published'),
    row(6, 'review_published', { recipient_role: 'owner', entity_id: 'https://example.test/' }),
    row(7, 'viewing_completed', { recipient_id: OWNER_ID }),
  ])
  await page.goto('/notifications')
  await expect(page.getByRole('link', { name: 'New viewing request' })).toHaveAttribute('href', '/viewings?tab=incoming#viewing-' + entityId)
  await expect(page.getByRole('link', { name: 'New viewing time proposed' })).toHaveAttribute('href', '/viewings#viewing-' + entityId)
  await expect(page.getByRole('link', { name: 'Conversation report resolved' })).toHaveAttribute('href', '/messages/' + entityId + '#conversation-reports')
  await expect(page.getByRole('link', { name: 'Review dispute resolved' })).toHaveAttribute('href', '/review-disputes#dispute-' + entityId)
  await expect(page.getByRole('link', { name: 'Owner responded to your review' })).toHaveAttribute('href', '/listings/' + entityId + '#rental-reviews')
  await expect(page.getByRole('link', { name: 'New rental review' })).toHaveCount(0)
  await expect(page.getByText('Viewing completed', { exact: true })).toHaveCount(0)
})

async function fixture(page, rows, options) {
  const state = { rows, failWrite: false, failList: false, failCount: false }
  const model = await mockMarketplace(page, async (route, { url, method, body }) => {
    if (method === 'OPTIONS') return false
    if (url.pathname === '/auth/v1/token') {
      await json(route, sessionFor(OWNER_ID))
      return true
    }
    const token = route.request().headers().authorization?.split('.')[1]
    const actor = token ? JSON.parse(Buffer.from(token, 'base64').toString()).sub : null
    const own = rows.filter((item) => item.recipient_id === actor)
    if (url.pathname === '/rest/v1/notifications') {
      if ((method === 'GET' && state.failList) || (method === 'HEAD' && state.failCount)) {
        await apiError(route, 'Read unavailable', 403)
        return true
      }
      expect(url.searchParams.get('recipient_id')).toBe('eq.' + actor)
      let filtered = url.searchParams.has('read_at') ? own.filter((item) => !item.read_at) : own
      const eventFilter = url.searchParams.get('event_type')
      if (eventFilter) {
        const included = eventFilter.startsWith('in.(')
        const events = eventFilter.slice(included ? 4 : 8, -1).split(',')
        filtered = filtered.filter(({ event_type }) => events.includes(event_type) === included)
      }
      const count = filtered.length
      const offset = Number(url.searchParams.get('offset') ?? 0)
      if (method === 'GET') {
        expect(url.searchParams.get('order')).toBe('created_at.desc,id.desc')
        filtered = [...filtered].sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
        filtered = filtered.slice(offset, offset + Number(url.searchParams.get('limit')))
      }
      await route.fulfill({
        status: 200, contentType: 'application/json',
        headers: {
          'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-range',
          'content-range': (filtered.length ? `${offset}-${offset + filtered.length - 1}` : '*') + '/' + count,
        },
        ...(method === 'HEAD' ? {} : { body: JSON.stringify(filtered) }),
      })
      return true
    }
    if (url.pathname.startsWith('/rest/v1/rpc/mark_') && url.pathname.endsWith('_read')) {
      if (state.failWrite) {
        await apiError(route)
        return true
      }
      const targets = url.pathname.endsWith('/mark_all_notifications_read') ? own : own.filter((n) => n.id === body.p_notification_id)
      for (const item of targets) item.read_at ??= new Date().toISOString()
      await route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } })
      return true
    }
    return options?.override?.(route, { url, method, body }) ?? false
  }, options)
  return { state, model }
}

async function mockNotificationSocket(page) {
  const joins = []
  const leaves = []
  await page.routeWebSocket('wss://test-project.supabase.co/**', (socket) => {
    socket.onMessage((frame) => {
      const [joinRef, ref, topic, event, payload] = JSON.parse(frame)
      const reply = (response) => socket.send(JSON.stringify([joinRef, ref, topic, 'phx_reply', { status: 'ok', response }]))
      if (event === 'phx_join') {
        const bindings = payload.config.postgres_changes?.map((binding, index) => ({ ...binding, id: index + 1 })) ?? []
        if (bindings.some(({ table }) => table === 'notifications')) {
          joins.push({ socket, joinRef, topic, bindings })
          expect(payload.config.postgres_changes_options).toEqual({ wait: true })
        }
        reply({ postgres_changes: bindings })
      } else if (event === 'heartbeat' || event === 'phx_leave') {
        if (event === 'phx_leave') leaves.push(topic)
        reply({})
      }
    })
  })
  return { joins, leaves }
}

function emitNotificationChange(subscription, type) {
  const { socket, joinRef, topic, bindings } = subscription
  const binding = bindings.find((item) => item.event === type)
  socket.send(JSON.stringify([joinRef, null, topic, 'postgres_changes', {
    ids: [binding.id], data: {
      type, schema: 'public', table: 'notifications', commit_timestamp: '2026-12-04T02:01:00Z',
      columns: [{ name: 'event_type', type: 'text' }], record: { event_type: 'review_published' },
    },
  }]))
}

async function capture(page, filename, target) {
  const directory = process.env.ERENTAL_NOTIFICATION_CAPTURE_DIR
  if (directory) {
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
    const options = { path: join(directory, filename), animations: 'disabled' }
    if (target) await target.screenshot(options)
    else await page.screenshot({ ...options, fullPage: true })
  }
}

test('notification links use confirmed events and read changes persist across filters and refresh', async ({ page }) => {
  const rows = [
    row(1, 'simulated_payment_recorded'), row(2, 'verification_approved', { recipient_role: 'applicant' }),
    row(3, 'booking_requested', { recipient_role: 'owner', read_at: '2026-03-03T12:00:00Z' }),
    row(4, 'message_received', { recipient_id: OWNER_ID }),
  ]
  const { model } = await fixture(page, rows)
  await page.goto('/notifications')
  await expect(page.getByRole('heading', { name: 'Notifications', exact: true })).toBeVisible()
  const bell = page.getByRole('link', { name: 'Notifications, 2 unread' })
  await expect(bell).toBeVisible()
  await expect(page.getByRole('link', { name: 'New booking request' })).toHaveAttribute('href', '/bookings?tab=incoming#booking-' + entityId)
  await expect(page.getByRole('link', { name: 'Simulated payment recorded' })).toHaveAttribute('href', '/bookings#booking-' + entityId)
  await expect(page.getByText('No money changed hands.', { exact: false })).toBeVisible()
  await expect(page.getByRole('link', { name: 'New rental message' })).toHaveCount(0)
  const markApproved = page.getByRole('button', { name: 'Mark Account verification approved as read' })
  await markApproved.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Your activity' })).toBeFocused()
  await expect(markApproved).toHaveCount(0)
  await page.getByRole('button', { name: 'Unread', exact: true }).click()
  await expect(page).toHaveURL(/view=unread/)
  await expect(page.getByRole('link', { name: 'New booking request' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Notifications, 1 unread' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Account verification approved' })).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('link', { name: 'Notifications, 1 unread' })).toBeVisible()
  await page.getByRole('button', { name: 'Mark all as read' }).click()
  await expect(page.getByRole('heading', { name: 'You’re all caught up' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Notifications, 0 unread' })).toBeVisible()
  await page.getByRole('button', { name: 'Show all notifications' }).click()
  await expect(page.locator('.notification-row')).toHaveCount(3)
  expect(rows[3].read_at).toBeNull()
  expect(calls(model, '/rest/v1/rpc/mark_all_notifications_read', 'POST')).toHaveLength(1)
  expect(calls(model, '/rest/v1/messages', 'PATCH')).toHaveLength(0)
})

test('a failed notification read stays actionable and opening a confirmed update navigates to its private page', async ({ page }) => {
  const { state, model } = await fixture(page, [row(1, 'verification_rejected', { recipient_role: 'applicant' })])
  state.failList = true
  state.failCount = true
  await page.goto('/notifications')
  await expect(page.getByRole('alert')).toContainText('load your notifications')
  await expect(page.getByText('Unread count unavailable.')).toBeVisible()
  state.failList = false
  state.failCount = false
  await page.getByRole('button', { name: 'Try again' }).click()
  state.failWrite = true
  const decision = page.getByRole('link', { name: 'Verification request declined' })
  await expect(decision).toHaveAttribute('href', '/verification')
  await decision.click()
  await expect(page.getByRole('alert')).toContainText('couldn’t confirm the read status')
  await expect(page).toHaveURL(/\/notifications$/)
  await expect(page.getByRole('link', { name: 'Notifications, 1 unread' })).toBeVisible()
  expect(state.rows[0].read_at).toBeNull()
  state.failWrite = false
  await page.route('**/rest/v1/verification_submissions?**', (route) => json(route, []))
  await decision.click()
  await expect(page).toHaveURL(/\/verification$/)
  await expect(page.getByRole('link', { name: 'Notifications, 0 unread' })).toBeVisible()
  expect(calls(model, '/rest/v1/rpc/mark_notification_read', 'POST')).toHaveLength(2)
  expect(calls(model, '/rest/v1/rpc/review_verification', 'POST')).toHaveLength(0)
})

test('notification paging uses stable order and only recognized internal destinations', async ({ page }) => {
  const rows = Array.from({ length: 15 }, (_, i) => row(i + 1, 'message_received'))
  rows.push(row(16, 'not_a_known_type', { entity_id: 'https://invalid.example' }))
  rows.push(row(17, 'message_received', { entity_id: '../outside?return=elsewhere' }))
  rows.push(row(18, 'booking_accepted', { recipient_role: 'unexpected' }))
  await fixture(page, rows)
  await page.goto('/notifications')
  const items = page.locator('.notification-row')
  await expect(items).toHaveCount(15)
  await expect(items.nth(0)).toContainText('Booking accepted')
  await expect(items.nth(2)).toContainText('Account update')
  for (const index of [0, 1, 2]) await expect(items.nth(index).getByRole('link')).toHaveCount(0)
  await expect(items.nth(3).getByRole('link')).toHaveAttribute('href', '/messages/' + entityId)
  await page.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(items).toHaveCount(3)
  await expect(page.getByText('Page 2 of 2')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Your activity' })).toBeFocused()
  await page.goBack()
  await expect(items).toHaveCount(15)
  await page.getByLabel('Category', { exact: true }).selectOption('account')
  await expect(items).toHaveCount(1)
  await expect(items.first()).toContainText('Account update')
})

test('logout and subsequent login replace notification content and badges with the new account’s records', async ({ page }) => {
  const { joins, leaves } = await mockNotificationSocket(page)
  await fixture(page, [
    row(1, 'inquiry_received'),
    row(2, 'simulated_refund_recorded', { recipient_id: OWNER_ID, read_at: '2026-03-03T12:00:00Z' }),
  ], { realtime: true })
  await page.goto('/notifications')
  await expect(page.getByRole('link', { name: 'New rental inquiry' })).toBeVisible()
  await expect.poll(() => joins.length).toBe(1)
  expect(joins[0].bindings.every(({ filter }) => filter === 'recipient_id=eq.' + USER_ID)).toBe(true)
  await page.getByLabel('My account', { exact: true }).click()
  await page.getByRole('button', { name: 'Log out', exact: true }).click()
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.locator('.notification-bell')).toHaveCount(0)
  await expect.poll(() => leaves).toContain(joins[0].topic)
  await page.getByLabel('Email', { exact: true }).fill('owner@example.test')
  await page.getByLabel('Password', { exact: true }).fill('fixture-password')
  await page.getByRole('button', { name: 'Log in', exact: true }).click()
  await page.getByRole('link', { name: 'Notifications, 0 unread' }).click()
  await expect(page.getByRole('link', { name: 'Simulated refund recorded' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'New rental inquiry' })).toHaveCount(0)
  await expect.poll(() => joins.length).toBe(2)
  expect(joins[1].bindings.every(({ filter }) => filter === 'recipient_id=eq.' + OWNER_ID)).toBe(true)
})

test('guest notification entry requires authentication and has no personal data requests', async ({ page }) => {
  const { model } = await fixture(page, [], { signedIn: false })
  await page.goto('/notifications')
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.locator('.notification-bell')).toHaveCount(0)
  expect(model.calls.filter(({ path }) => path === '/rest/v1/notifications')).toHaveLength(0)
})


test('email preview preferences use opt-in and reload the confirmed revision after a conflict', async ({ page }) => {
  let prefs = { email_mask: 0, revision: 0 }
  let conflict = true
  const model = await mockMarketplace(page, async (route, { url, method, body }) => {
    if (url.pathname === '/rest/v1/notification_preferences' && method === 'GET') {
      expect(url.searchParams.get('user_id')).toBe('eq.' + USER_ID)
      await json(route, prefs.revision ? [prefs] : [])
      return true
    }
    if (url.pathname === '/rest/v1/rpc/save_notification_preferences' && method === 'POST') {
      if (conflict) {
        conflict = false
        prefs = { email_mask: 2, revision: 1 }
        await apiError(route, 'Preference revision conflict', 409, '40001')
      } else {
        expect(body.p_revision).toBe(prefs.revision)
        prefs = { email_mask: body.p_email, revision: prefs.revision + 1 }
        await json(route, prefs)
      }
      return true
    }
    return false
  })
  await page.goto('/notifications')
  const panel = page.getByRole('region', { name: 'Notification preferences' })
  const disclosure = panel.locator('details')
  const summary = disclosure.locator('summary')
  const inquiry = panel.getByRole('checkbox', { name: 'New rental inquiries' })
  const application = panel.getByRole('checkbox', { name: 'Application and rental status' })
  const save = panel.getByRole('button', { name: 'Save preferences' })
  await expect(disclosure).toHaveJSProperty('open', false)
  await expect(save).toBeHidden()
  await summary.focus()
  await page.keyboard.press('Enter')
  await expect(disclosure).toHaveJSProperty('open', true)
  await expect(panel.getByRole('checkbox')).toHaveCount(6)
  await expect(inquiry).not.toBeChecked()
  await expect(application).not.toBeChecked()
  await expect(save).toBeDisabled()
  await inquiry.check()
  await summary.focus()
  await page.keyboard.press('Space')
  await expect(disclosure).toHaveJSProperty('open', false)
  await expect(summary).toContainText('Unsaved changes')
  expect(calls(model, '/rest/v1/rpc/save_notification_preferences', 'POST')).toHaveLength(0)
  await page.keyboard.press('Enter')
  await expect(inquiry).toBeChecked()
  await save.click()
  await expect(panel.getByRole('alert')).toContainText('Could not confirm your changes')
  await expect(application).toBeChecked()
  await expect(inquiry).not.toBeChecked()
  await expect(save).toBeDisabled()
  await inquiry.check()
  await save.click()
  await expect(page.getByRole('status').filter({ hasText: 'Alert preferences saved.' })).toBeVisible()
  await expect(save).toBeDisabled()
  const writes = calls(model, '/rest/v1/rpc/save_notification_preferences', 'POST')
  expect(writes.map(write => write.body)).toEqual([{ p_email: 1, p_revision: 0 }, { p_email: 3, p_revision: 1 }])
  await page.reload()
  await expect(disclosure).toHaveJSProperty('open', false)
  await summary.click()
  await expect(inquiry).toBeChecked()
  await expect(application).toBeChecked()
})

test('Filipino notification activity and email controls fit both themes at narrow, tablet and desktop widths', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('erental-locale', 'fil')
    localStorage.setItem('erental-theme', 'system')
  })
  await fixture(page, [row(1, 'inquiry_received')])
  await page.goto('/notifications')
  await expect(page.getByRole('heading', { name: 'Mga notification', exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Bagong tanong tungkol sa renta' })).toBeVisible()
  const disclosure = page.locator('details.notification-preferences')
  await expect(disclosure).toHaveJSProperty('open', false)
  await disclosure.locator('summary').click()
  const checkbox = page.getByRole('checkbox', { name: 'Mga paalala sa bayad at problema sa checkout' })
  await expect(checkbox).toBeVisible()
  await expect(page.getByText('Naka-off ang pagpapadala ng email.', { exact: false })).toBeVisible()
  for (const theme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    for (const width of [320, 360, 390, 768, 1024, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 })
      await expect.poll(() => page.evaluate(() =>
        document.documentElement.scrollWidth <= window.innerWidth,
      )).toBe(true)
      await expect(checkbox).toBeVisible()
    }
  }
})

test('Manila-date groups, categories and unread filters preserve historical rental reminders', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 950 })
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await page.clock.setFixedTime(new Date('2026-12-04T02:30:00Z'))
  await fixture(page, [
    row(1, 'secure_payment_due_today', { created_at: '2026-12-03T23:30:00Z' }),
    row(2, 'lease_expiration_7_days', { created_at: '2026-12-03T01:50:00Z' }),
    row(3, 'rental_agreement_published', { created_at: '2026-12-01T02:00:00Z', read_at: '2026-12-02T02:00:00Z' }),
    row(4, 'message_received', { created_at: '2026-11-28T02:00:00Z', read_at: '2026-11-29T02:00:00Z' }),
  ])
  await page.goto('/notifications')
  const payment = page.getByRole('link', { name: 'Payment due date reminder' })
  const expiration = page.getByRole('link', { name: 'Lease expiration reminder' })
  await expect(page.getByRole('list', { name: 'Today', exact: true }).locator('time')).toHaveAttribute('datetime', '2026-12-03T23:30:00Z')
  await expect(page.getByRole('list', { name: 'Yesterday', exact: true }).getByRole('link')).toHaveText('Lease expiration reminder')
  await expect(page.getByRole('heading', { name: 'Earlier this week' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Earlier activity' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Notifications, 2 unread' })).toBeVisible()
  await capture(page, 'notification-center-desktop-light-en.png')
  await capture(page, 'notification-payment-reminder-desktop-light-en.png', page.getByRole('list', { name: 'Today', exact: true }))
  await capture(page, 'notification-lease-expiration-desktop-light-en.png', page.getByRole('list', { name: 'Yesterday', exact: true }))

  const category = page.getByLabel('Category', { exact: true })
  await category.selectOption('payments')
  await expect(page).toHaveURL(/category=payments/)
  await expect(payment).toBeVisible()
  await expect(expiration).toHaveCount(0)
  await category.selectOption('leases')
  await expect(payment).toHaveCount(0)
  await expect(expiration).toHaveAttribute('href', '/rentals/' + entityId)
  await category.selectOption('messages')
  await page.getByRole('button', { name: 'Unread', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'No unread notifications in this category' })).toBeVisible()
  await page.getByRole('button', { name: 'Show all categories' }).click()
  await expect(page.locator('.notification-row')).toHaveCount(2)
  await expect(page.getByRole('heading', { name: 'Unread activity' })).toBeFocused()
  await capture(page, 'notification-unread-desktop-light-en.png')

  await page.evaluate(() => {
    localStorage.setItem('erental-locale', 'fil')
    localStorage.setItem('erental-theme', 'dark')
  })
  await page.setViewportSize({ width: 390, height: 1240 })
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(page.getByRole('link', { name: 'Paalala sa takdang petsa ng bayad' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Paalala sa pagtatapos ng lease' })).toBeVisible()
  await capture(page, 'notification-unread-mobile-dark-fil.png')
})

test('an inaccessible historical rental opens its guarded recovery state', async ({ page }) => {
  await fixture(page, [row(1, 'lease_expiration_1_day', { read_at: '2026-02-01T10:00:00Z' })], {
    override: async (route, { url }) => {
      if (url.pathname !== '/rest/v1/bookings') return false
      await json(route, [])
      return true
    },
  })
  await page.goto('/notifications')
  await page.getByRole('link', { name: 'Lease expiration reminder' }).click()
  await expect(page).toHaveURL(new RegExp('/rentals/' + entityId + '$'))
  await expect(page.getByRole('alert')).toContainText('This rental record could not be loaded.')
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
})

test('notification socket events reload recipient-scoped data and reconnect recovers missed updates', async ({ page }) => {
  const { joins } = await mockNotificationSocket(page)
  const { state, model } = await fixture(page, [row(1, 'inquiry_received')], { realtime: true })
  await page.goto('/notifications')
  await expect.poll(() => joins.length).toBe(1)
  await expect(page.getByRole('link', { name: 'Notifications, 1 unread' })).toBeVisible()
  expect(joins[0].bindings).toEqual(['INSERT', 'UPDATE'].map((event, index) => ({
    schema: 'public', table: 'notifications', event, filter: 'recipient_id=eq.' + USER_ID,
    select: ['id', 'recipient_id', 'read_at'], id: index + 1,
  })))

  state.rows.push(row(2, 'secure_payment_due_today'))
  emitNotificationChange(joins[0], 'INSERT')
  emitNotificationChange(joins[0], 'INSERT')
  await expect(page.getByRole('link', { name: 'Payment due date reminder' })).toHaveCount(1)
  await expect(page.getByRole('link', { name: 'Notifications, 2 unread' })).toBeVisible()
  await expect(page.getByText('New rental review')).toHaveCount(0)
  state.rows[0].read_at = '2026-12-04T02:00:00Z'
  emitNotificationChange(joins[0], 'UPDATE')
  await expect(page.getByRole('button', { name: 'Mark New rental inquiry as read' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Notifications, 1 unread' })).toBeVisible()

  joins[0].socket.close({ code: 1011 })
  state.rows.push(row(3, 'lease_expiration_7_days'))
  await expect.poll(() => joins.length).toBe(2)
  await expect(page.getByRole('link', { name: 'Lease expiration reminder' })).toBeVisible()
  expect(calls(model, '/rest/v1/notifications', 'GET').every(({ search }) => search.includes('recipient_id=eq.' + USER_ID))).toBe(true)

  const { socket, joinRef, topic } = joins[1]
  await socket.send(JSON.stringify([joinRef, null, topic, 'phx_close', {}]))
  await expect.poll(() => page.evaluate(async () => {
    const { supabase } = await import('/src/lib/supabaseClient.js')
    return supabase.getChannels().filter((channel) => channel.topic.startsWith('realtime:notifications-')).length
  })).toBe(0)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect.poll(() => joins.length).toBe(3)
})

test('in-app read changes reach another tab when both realtime sockets are unavailable', async ({ page }) => {
  const rows = [row(1, 'secure_payment_due_today')]
  await fixture(page, rows)
  const second = await page.context().newPage()
  await fixture(second, rows)
  await second.addInitScript(() => Object.defineProperty(document, 'hidden', { get: () => true }))
  await second.goto('/notifications?view=unread')
  await expect(second.getByRole('link', { name: 'Payment due date reminder' })).toBeVisible()
  await page.goto('/notifications')
  await page.getByRole('button', { name: 'Mark Payment due date reminder as read' }).click()
  await expect(second.getByRole('heading', { name: 'You’re all caught up' })).toBeVisible()
  await expect(second.getByRole('link', { name: 'Notifications, 0 unread' })).toBeVisible()
})

test('unavailable realtime polls every 30 seconds while visible and resumes on visibility changes', async ({ page }) => {
  await page.clock.install()
  const { state, model } = await fixture(page, [])
  await page.goto('/notifications')
  await expect(page.getByRole('heading', { name: 'No notifications yet' })).toBeVisible()
  await page.clock.runFor(200)
  const listCalls = () => calls(model, '/rest/v1/notifications', 'GET').length
  const initialReads = listCalls()
  state.rows.push(row(1, 'secure_payment_due_today'))
  await page.clock.runFor(29900)
  await expect(page.getByRole('link', { name: 'Payment due date reminder' })).toBeVisible()
  expect(listCalls()).toBe(initialReads + 1)
  state.rows.push(row(2, 'lease_expiration_7_days'))
  await page.clock.runFor(30000)
  await expect(page.getByRole('link', { name: 'Lease expiration reminder' })).toBeVisible()
  expect(listCalls()).toBe(initialReads + 2)

  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  state.rows.push(row(3, 'rental_agreement_published'))
  await page.clock.runFor(60000)
  expect(listCalls()).toBe(initialReads + 2)
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'hidden')
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.clock.runFor(200)
  await expect(page.getByRole('link', { name: 'Rental agreement available' })).toBeVisible()
})

test('the email preference link opens consent settings and saves explicit opt-in, language and opt-out', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 })
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  let prefs = { email_mask: 0, revision: 0, email_delivery_enabled: false, email_locale: 'en' }
  const { model } = await fixture(page, [row(1, 'rental_agreement_published'), row(2, 'simulated_payment_recorded')], {
    override: async (route, { url, body }) => {
      if (url.pathname === '/rest/v1/notification_preferences') {
        await json(route, [prefs])
      } else if (url.pathname === '/rest/v1/rpc/save_notification_delivery_preferences') {
        expect(body.p_revision).toBe(prefs.revision)
        prefs = { email_mask: body.p_email, revision: prefs.revision + 1,
          email_delivery_enabled: body.p_email_delivery_enabled, email_locale: body.p_email_locale }
        await json(route, prefs)
      } else return false
      return true
    },
  })
  await page.goto('/notifications#notification-preferences')
  const preferences = page.getByRole('region', { name: 'Notification preferences' })
  await expect(preferences.locator('summary')).toHaveAttribute('id', 'notification-preferences')
  await expect(preferences.locator('details')).toHaveJSProperty('open', true)
  await expect(preferences.locator('summary')).toBeFocused()
  const consent = preferences.getByRole('switch', { name: 'Enable email alerts' })
  await expect(consent).not.toBeChecked()
  await expect(preferences.getByText('Email delivery is off.', { exact: false })).toBeVisible()
  await capture(page, 'notification-preferences-desktop-light-en.png')
  await consent.focus()
  await page.keyboard.press('Space')
  await preferences.getByLabel('Email language').selectOption('fil')
  await preferences.getByRole('checkbox', { name: 'Payment reminders and checkout issues' }).check()
  await preferences.getByRole('button', { name: 'Save preferences' }).click()
  await expect(preferences.getByText('Email alerts are enabled', { exact: false })).toBeVisible()
  await capture(page, 'notification-preferences-opted-in-desktop-light-en.png')
  await page.reload()
  await expect(consent).toBeChecked()
  await expect(preferences.getByLabel('Email language')).toHaveValue('fil')
  await consent.uncheck()
  await preferences.getByRole('button', { name: 'Save preferences' }).click()
  await expect(preferences.getByText('Email delivery is off.', { exact: false })).toBeVisible()
  expect(calls(model, '/rest/v1/rpc/save_notification_delivery_preferences', 'POST').map(({ body }) => body)).toEqual([
    { p_email: 8, p_revision: 0, p_email_delivery_enabled: true, p_email_locale: 'fil' },
    { p_email: 8, p_revision: 1, p_email_delivery_enabled: false, p_email_locale: 'fil' },
  ])
  const agreementNotice = page.getByRole('link', { name: 'Rental agreement available' })
  const paymentNotice = page.getByRole('link', { name: 'Simulated payment recorded' })
  await expect(agreementNotice).toBeVisible()
  await expect(paymentNotice).toBeVisible()
  await page.getByLabel('Category', { exact: true }).selectOption('agreements')
  await expect(agreementNotice).toBeVisible()
  await expect(paymentNotice).toHaveCount(0)
})

for (const [locale, search, title, serviceCopy] of [
  ['en', 'email preferences', 'Manage notification preferences', 'Email delivery depends on the service.'],
  ['fil', 'mga abiso sa email', 'Pamahalaan ang mga kagustuhan sa abiso', 'Nakadepende sa serbisyo ang pagpapadala.'],
]) {
  test('notification help explains and opens email settings in ' + locale, async ({ page }) => {
    await page.addInitScript(value => localStorage.setItem('erental-locale', value), locale)
    await fixture(page, [])
    await page.goto('/help')
    await page.getByRole('searchbox').fill(search)
    const link = page.getByRole('link', { name: title })
    await expect(link).toHaveAttribute('href', '/notifications#notification-preferences')
    await expect(page.getByText(serviceCopy, { exact: false })).toBeVisible()
    await link.focus()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/\/notifications#notification-preferences$/)
    const summary = page.locator('#notification-preferences')
    await expect(summary).toBeFocused()
    await expect(summary.locator('..')).toHaveJSProperty('open', true)
  })
}
