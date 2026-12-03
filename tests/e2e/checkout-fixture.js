import { randomUUID } from 'node:crypto'
import { apiError, json, mockMarketplace, OWNER_ID, profile, sessionFor, USER_ID } from './fixtures.js'

export const checkoutBooking = '90000000-0000-4000-8000-000000000001'
export const rentalObligation = '90000000-0000-4000-8000-000000000003'
export const depositObligation = '90000000-0000-4000-8000-000000000004'
export const pendingAttempt = '90000000-0000-4000-8000-000000000005'
export const checkoutPath = '/rentals/' + checkoutBooking
export const checkoutTitle = 'Fujifilm camera kit'
export const paidAt = '2026-12-14T03:30:00Z'
const requestReference = '90000000-0000-4000-8000-000000000006'
const agreementId = '90000000-0000-4000-8000-000000000002'
const laterObligation = '90000000-0000-4000-8000-000000000007'

export function receiptReference(id) {
  return 'ER-SIM-FUNDING-' + id.toUpperCase()
}

export function makeCheckoutModel({ pending = true, installments = 1 } = {}) {
  const obligations = [
    { id: depositObligation, kind: 'deposit', installment_no: 0, amount_centavos: 50000 },
    { id: rentalObligation, kind: 'rental', installment_no: 1, amount_centavos: 150000 },
  ]
  if (installments > 1) obligations.push({ id: laterObligation, kind: 'rental', installment_no: 2, amount_centavos: 150000 })
  return {
    obligations,
    attempts: pending ? [{ id: pendingAttempt, request_id: requestReference, obligation_id: rentalObligation, amount_centavos: 150000, currency: 'PHP', status: 'pending' }] : [],
    beginWrites: [],
    checkoutWrites: [],
    balance: true,
    bookingStatus: 'accepted',
    mutual: true,
    installments,
  }
}

function readObligations(model) {
  return model.obligations.map(obligation => {
    const attempts = model.attempts.filter(attempt => attempt.obligation_id === obligation.id)
    const funded = attempts.find(attempt => attempt.status === 'succeeded')
    return {
      ...obligation,
      booking_id: checkoutBooking,
      agreement_id: agreementId,
      due_date: '2026-12-14',
      secure_checkout_attempts: attempts,
      secure_funding_events: funded && !model.hideFunding ? [{
        obligation_id: obligation.id,
        amount_centavos: obligation.amount_centavos,
        funded_at: paidAt,
        sandbox_reference: model.fundingReference || funded.id,
      }] : [],
      secure_rental_releases: [],
      secure_terminal_allocations: [],
    }
  })
}

function financialRecords(model, body, role) {
  const history = body.p_view === 'events'
  const day = '2026-12-14'
  const rows = model.balance && body.p_role === role && body.p_from <= day && day <= body.p_to
    ? readObligations(model).filter(row => !history || row.secure_funding_events.length).map(row => ({
      reference: history ? receiptReference(row.id) : row.id,
      booking_id: checkoutBooking,
      title: checkoutTitle,
      kind: row.kind,
      installment_no: row.installment_no,
      event_type: history ? 'funding' : 'obligation',
      amount_centavos: row.amount_centavos,
      day,
      recorded_at: history ? paidAt : null,
      state: history ? 'recorded' : row.secure_funding_events.length ? 'held' : 'due_today',
      restricted: false,
    })) : []
  return { role: body.p_role, view: body.p_view, from: body.p_from, through: body.p_to, as_of: day, balanced: model.balance, overflow: false, legacy: 0, rows }
}

export async function mockCheckout(page, model = makeCheckoutModel(), role = 'renter') {
  const owner = role === 'owner'
  const identity = owner ? OWNER_ID : USER_ID
  await page.clock.setFixedTime(new Date(paidAt))
  if (role !== 'guest') {
    await page.addInitScript(session => {
      if (localStorage.getItem('fixture-seeded')) return
      localStorage.setItem('fixture-seeded', 'true')
      localStorage.setItem('sb-test-project-auth-token', JSON.stringify(session))
    // Use the browser's fixed clock for session validity and rental/finance dates.
    }, { ...sessionFor(identity), expires_at: Math.floor(Date.parse(paidAt) / 1000) + 3600 })
  }
  await mockMarketplace(page, async (route, { url, method, body }) => {
    if (method === 'OPTIONS') return false
    switch (url.pathname) {
      case '/rest/v1/profiles':
        await json(route, { ...profile, id: identity, display_name: owner ? 'Test owner' : 'Test renter', verified_kind: model.unverified ? null : 'identity', verified_at: model.unverified ? null : '2026-12-01T09:00:00Z' })
        return true
      case '/rest/v1/bookings':
        await json(route, { id: checkoutBooking, secure_payment_required: true, status: model.bookingStatus, renter_id: USER_ID, owner_id: OWNER_ID, start_date: '2026-12-14', end_date: '2026-12-16', price: 500, price_period: 'day', deposit: 500, listings: { title: checkoutTitle, listing_photos: [] } })
        return true
      case '/rest/v1/rental_agreements': {
        const agreement = {
          id: agreementId, booking_id: checkoutBooking, version: 1,
          terms: 'Return the kit with its charger and padded case.',
          owner_accepted_at: '2026-12-03T09:00:00Z',
          renter_accepted_at: model.mutual ? '2026-12-03T10:00:00Z' : null,
          secure_contract: {
            schema_version: 1, currency: 'PHP', mode: 'sandbox_only', listing_title: checkoutTitle,
            start_date: '2026-12-14', end_date: '2026-12-16', rental_centavos: 150000 * model.installments,
            deposit_centavos: 50000, installment_count: model.installments,
            payment_policy: 'First payment and security deposit due before pickup.',
            dispute_policy: 'Both participants can request a review through the rental record.',
          },
        }
        await json(route, url.searchParams.has('order') ? [agreement] : agreement)
        return true
      }
      case '/rest/v1/secure_payment_obligations':
        await json(route, readObligations(model))
        return true
      case '/rest/v1/rpc/secure_transaction_reconciliation': {
        if (model.beforeLedger) await model.beforeLedger()
        const funded = model.obligations.filter(row => model.attempts.some(attempt => attempt.obligation_id === row.id && attempt.status === 'succeeded'))
          .reduce((amount, row) => amount + row.amount_centavos, 0)
        await json(route, { balanced: model.balance, funded_centavos: funded, held_centavos: funded, released_centavos: 0, refunded_centavos: 0, deducted_centavos: 0 })
        return true
      }
      case '/rest/v1/rpc/secure_finance_records':
        await json(route, financialRecords(model, body, role))
        return true
      case '/rest/v1/rpc/begin_sandbox_checkout': {
        model.beginWrites.push(body)
        const obligation = model.obligations.find(row => row.id === body.p_obligation)
        if (model.unverified) {
          await apiError(route, 'Participant verification required.', 403, '42501')
          return true
        }
        if (owner || !obligation || !model.mutual || model.bookingStatus !== 'accepted') {
          await apiError(route, 'Checkout unavailable.', 403, '42501')
          return true
        }
        const existing = model.attempts.find(attempt => attempt.request_id === body.p_request || attempt.obligation_id === obligation.id && attempt.status === 'pending')
        const attempt = existing || { id: randomUUID(), request_id: body.p_request, obligation_id: obligation.id, amount_centavos: obligation.amount_centavos, currency: 'PHP', status: 'pending' }
        if (!existing) model.attempts.push(attempt)
        if (model.onBegin && await model.onBegin(route)) return true
        await json(route, attempt.id)
        return true
      }
      case '/functions/v1/sandbox-self-service': {
        model.checkoutWrites.push(body)
        if (model.onResolve && await model.onResolve(route, body)) return true
        const attempt = model.attempts.find(item => item.id === body.attempt_id)
        if (!attempt || owner || !['pending', body.outcome].includes(attempt.status)) {
          await json(route, { error: 'Checkout not confirmed. Refresh before retrying.' }, 409)
          return true
        }
        attempt.status = body.outcome
        await json(route, { status: attempt.status })
        return true
      }
      case '/rest/v1/secure_handover_evidence':
        await json(route, url.searchParams.has('review_status') ? null : [])
        return true
      case '/rest/v1/rental_handovers':
      case '/rest/v1/secure_transaction_audit':
        await json(route, [])
        return true
      case '/rest/v1/secure_dispute_cases':
        await json(route, url.searchParams.has('status') ? model.dispute || null : model.dispute ? [model.dispute] : [])
        return true
      case '/rest/v1/secure_release_holds':
        await json(route, model.hold || null)
        return true
      case '/rest/v1/secure_cancellation_requests':
        await json(route, model.cancellation || null)
        return true
      case '/rest/v1/secure_returns':
      case '/rest/v1/secure_transaction_settlements':
        await json(route, null)
        return true
      default:
        return false
    }
  }, { signedIn: false })
  return model
}
