import { apiError, json, LISTING_ID, mockMarketplace, OWNER_ID, USER_ID } from './fixtures.js'
import { checkoutBooking } from './checkout-fixture.js'

export const actionCenterRpc = '/rest/v1/rpc/rental_action_center'
export const rentalId = checkoutBooking
export const applicationId = '10203040-0000-4000-8000-000000000002'
export const viewingId = '10203040-0000-4000-8000-000000000003'
export const renewalId = '10203040-0000-4000-8000-000000000006'
export const leaseId = '10203040-0000-4000-8000-000000000007'
export const rentalTitle = 'Sunlit studio near the university and public market'
export const applicationTitle = 'Fern House apartment'
export const viewingTitle = 'Acacia Court one-bedroom'
export const leaseTitle = 'Orchid House apartment'

const date = '2026-12-04'
const obligationId = '10203040-0000-4000-8000-000000000005'
const payment = {
  kind: 'payment_overdue', entity_id: rentalId, source_id: obligationId, listing_id: LISTING_ID, title: rentalTitle,
  due_date: '2026-12-03', appointment_at: null, amount_centavos: 500000, payment_kind: 'rental', priority: 1, status: 'overdue',
}
const application = {
  kind: 'application_review', entity_id: applicationId, source_id: applicationId, listing_id: LISTING_ID,
  title: applicationTitle, due_date: null, appointment_at: null, amount_centavos: null,
  payment_kind: null, priority: 5, status: 'outstanding',
}
const viewing = {
  kind: 'viewing_confirmed', entity_id: viewingId, source_id: viewingId, listing_id: LISTING_ID, title: viewingTitle,
  due_date: '2026-12-06', appointment_at: '2026-12-06T04:00:00.000Z', amount_centavos: null,
  payment_kind: null, priority: 4, status: 'scheduled',
}
const renewal = {
  kind: 'renewal_review', entity_id: renewalId, source_id: renewalId, listing_id: LISTING_ID, title: leaseTitle,
  due_date: null, appointment_at: null, amount_centavos: null, payment_kind: null, priority: 5, status: 'outstanding',
}
const lease = {
  kind: 'lease_expiration', entity_id: leaseId, source_id: leaseId, listing_id: LISTING_ID, title: leaseTitle,
  due_date: '2026-12-11', appointment_at: null, amount_centavos: null, payment_kind: null, priority: 4, status: 'scheduled',
}
const notification = {
  id: '10203040-0000-4000-8000-000000000004', event_type: 'viewing_confirmed', recipient_role: 'renter',
  entity_id: viewingId, created_at: '2026-12-04T01:00:00Z', read_at: null,
}

export function actionDashboardOverview(role) {
  const owner = role === 'owner'
  const booking = {
    id: owner ? applicationId : rentalId, title: owner ? applicationTitle : rentalTitle,
    status: owner ? 'pending' : 'accepted', start_date: '2026-12-01', end_date: '2027-06-01',
    secure_payment_required: !owner, contract_accepted: !owner, handover_status: owner ? null : 'approved',
  }
  return {
    role, as_of: date, balanced: true, has_more: false, pending: owner ? 1 : 0,
    active: owner ? 0 : 1, upcoming: owner ? 1 : 0, legacy: 0, unscheduled: 0,
    handover_pending: 0, return_pending: 0, disputes: 0,
    eligible: owner ? 1 : 0, available: owner ? 1 : 0, unavailable: 0, reserved: 0,
    due: owner ? [] : [{
      id: obligationId, booking_id: rentalId,
      title: rentalTitle, due_date: payment.due_date, kind: 'rental', amount_centavos: payment.amount_centavos,
    }],
    recent: [booking], funded_centavos: owner ? 0 : 500000, released_centavos: 0, refunded_centavos: 0,
    deducted_centavos: 0, held_centavos: owner ? 0 : 500000, outstanding_centavos: owner ? 0 : 500000,
    overdue_centavos: owner ? 0 : 500000, due_soon_centavos: 0,
    deposit_held_centavos: owner ? 0 : 500000, rental_held_centavos: 0,
  }
}

export function actionsForRole({ p_role: role, p_listing_id: listingId = null }, state = {}) {
  const owner = role === 'owner'
  return {
    role, listing_id: listingId, as_of: date,
    attention: owner ? [application, renewal] : state.funded ? [] : [payment],
    upcoming: owner ? [lease] : state.viewingCancelled ? [] : [viewing],
    recent: [], attention_has_more: false, upcoming_has_more: false, recent_has_more: false,
  }
}

export async function mockActionCenter(page, state = {}) {
  return mockMarketplace(page, async (route, { body, method, url }) => {
    if (method === 'OPTIONS') return false
    if (url.pathname === '/rest/v1/rpc/secure_user_dashboard') {
      await json(route, actionDashboardOverview(body.p_role))
      return true
    }
    if (url.pathname === actionCenterRpc) {
      await state.beforeActions?.(body.p_role)
      if (state.unavailable) await apiError(route, 'Action Center temporarily unavailable')
      else await json(route, actionsForRole(body, state))
      return true
    }
    if (url.pathname === '/rest/v1/notifications' && ['GET', 'HEAD'].includes(method)) {
      const readAt = state.notificationRead ? '2026-12-04T02:00:00Z' : null
      const unreadOnly = url.searchParams.get('read_at') === 'is.null'
      const rows = unreadOnly && readAt ? [] : [{ ...notification, read_at: readAt }]
      await route.fulfill({
        ...(method === 'GET' ? { json: rows } : {}),
        status: 200,
        headers: { 'content-range': rows.length ? '0-0/1' : '*/0', 'access-control-expose-headers': 'content-range' },
      })
      return true
    }
    if (url.pathname === '/rest/v1/rpc/mark_notification_read' && body.p_notification_id === notification.id) {
      state.notificationRead = true
      await json(route, null)
      return true
    }
    if (url.pathname === '/rest/v1/bookings' && method === 'GET' && url.searchParams.get('id') === 'eq.' + applicationId) {
      const scoped = url.searchParams.get('owner_id') === 'eq.' + USER_ID
      await json(route, scoped ? [{
        id: applicationId, status: 'pending', start_date: '2026-12-08', end_date: '2026-12-12',
        price: 250, price_period: 'day', deposit: 1000, lease_snapshot: null, application_requirement_mask: 0,
        listings: { id: LISTING_ID, title: applicationTitle }, renter: { display_name: 'Test renter' },
      }] : [])
      return true
    }
    if (url.pathname === '/rest/v1/viewing_appointments' && method === 'GET') {
      const selected = url.searchParams.get('id')
      const forRenter = url.searchParams.get('renter_id') === 'eq.' + USER_ID
      const rows = forRenter && (!selected || selected === 'eq.' + viewingId) && !state.viewingCancelled ? [{
        id: viewingId, listing_id: LISTING_ID, renter_id: USER_ID, owner_id: OWNER_ID,
        status: 'confirmed', revision: 2, requested_start_at: viewing.appointment_at,
        confirmed_start_at: viewing.appointment_at, confirmed_end_at: '2026-12-06T04:30:00Z',
        listings: { title: viewingTitle }, renter: { display_name: 'Test renter' }, owner: { display_name: 'Test owner' },
      }] : []
      await json(route, rows)
      return true
    }
    return false
  })
}
