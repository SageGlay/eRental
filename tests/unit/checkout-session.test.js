import test from 'node:test'
import assert from 'node:assert/strict'
import { checkoutAllowed, checkoutResult } from '../../src/lib/checkoutSession.js'

const reference = 'ER-SIM-FUNDING-OBLIGATION'
const receipt = { reference, type: 'funding', obligation_id: 'obligation', amount_centavos: 110000, recorded_at: '2026-12-04T10:23:00Z' }
const session = { obligation: { id: 'obligation', amountCentavos: 110000 }, attemptId: 'attempt', requestId: 'request' }

function ledger(status, funding = null) {
  return {
    obligations: [{
      id: 'obligation', amount_centavos: 110000, kind: 'rental', installment_no: 1,
      secure_checkout_attempts: [{ id: 'attempt', request_id: 'request', status, currency: 'PHP', amount_centavos: 110000 }],
      secure_funding_events: funding, secure_rental_releases: null, secure_terminal_allocations: null,
    }],
    receipts: funding ? [receipt] : [], summary: { mutual: true },
  }
}

test('success requires a reconciled amount and funding receipt linked to the selected checkout attempt', () => {
  const state = ledger('succeeded', { sandbox_reference: 'attempt' })
  assert.equal(checkoutResult(state, session).result.reference, reference)
  assert.equal(checkoutResult(state, session).result.checkoutReference, 'attempt')
  assert.equal(checkoutResult(state, session).result.status, 'held')
  assert.equal(checkoutResult(state, { ...session, attemptId: 'other' }).stage, 'uncertain')
  assert.equal(checkoutResult(ledger('succeeded', { sandbox_reference: 'other' }), session).recovery, 'reconciliation')
  assert.equal(checkoutResult({ ...state, receipts: [] }, session).stage, 'uncertain')

  const row = state.obligations[0]
  row.secure_rental_releases = { amount_centavos: 110000 }
  assert.equal(checkoutResult(state, session).result.status, 'released')
  row.secure_rental_releases = null
  row.secure_terminal_allocations = { refund_centavos: 110000, deduction_centavos: 0 }
  assert.equal(checkoutResult(state, session).result.status, 'refunded')
  row.secure_terminal_allocations = { refund_centavos: 100000, deduction_centavos: 10000 }
  assert.equal(checkoutResult(state, session).result.status, 'settled')
})

test('only an exact recorded failure, without funding, produces a confirmed failure', () => {
  assert.equal(checkoutResult(ledger('failed'), session).stage, 'unsuccessful')
  assert.equal(checkoutResult(ledger('pending'), session).stage, 'uncertain')
  assert.equal(checkoutResult(ledger('failed', { sandbox_reference: 'other' }), session).stage, 'uncertain')
})

test('a status check distinguishes an unobserved request from a lost completion response', () => {
  const recovered = checkoutResult(ledger('pending'), { ...session, attemptId: null, requestedOutcome: null })
  assert.equal(recovered.attemptId, 'attempt')
  assert.equal(recovered.stage, 'uncertain')
  const narrowed = checkoutResult(ledger('pending'), { ...session, requestedOutcome: 'succeeded' })
  assert.equal(narrowed.canResume, true)
  const missing = checkoutResult({ ...ledger('pending'), obligations: [{ id: 'obligation', amount_centavos: 110000, secure_checkout_attempts: [], secure_funding_events: null }] }, session)
  assert.equal(missing.canResume, false)
})

test('holds, disputes, cancellation, owner access and payment order gate checkout presentation', () => {
  const booking = { status: 'accepted' }
  const state = ledger('pending')
  const row = state.obligations[0]
  assert.equal(checkoutAllowed(booking, state, row, false), true)
  for (const restriction of ['held', 'cancelling', 'disputed', 'settlement']) {
    assert.equal(checkoutAllowed(booking, { ...state, [restriction]: true }, row, false), false)
  }
  assert.equal(checkoutAllowed(booking, state, row, true), false)
  assert.equal(checkoutAllowed(booking, state, { ...row, installment_no: 2 }, false), false)
})
