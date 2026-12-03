import { checkoutAttempts } from './secureCheckout.js'
import { fundingRows } from './secureContract.js'

export function checkoutAllowed(booking, state, row, owner) {
  if (owner || booking.status !== 'accepted' || !state?.summary?.mutual || state.settlement || state.cancelling || state.disputed || state.held) return false
  return row.kind !== 'rental' || row.installment_no === 1 || state.obligations
    .filter(prior => prior.kind === 'deposit' || (prior.kind === 'rental' && prior.installment_no < row.installment_no))
    .every(prior => fundingRows(prior.secure_funding_events).length > 0)
}

export function checkoutResult(state, session) {
  const unavailable = { stage: 'uncertain', recovery: 'reconciliation', canResume: false }
  if (!state || state.failed) return unavailable
  const row = state.obligations.find(item => item.id === session.obligation.id)
  if (!row || Number(row.amount_centavos) !== session.obligation.amountCentavos) return unavailable
  const attempts = checkoutAttempts(row.secure_checkout_attempts)
  const attempt = attempts.find(item => session.attemptId
    ? item.id === session.attemptId
    : Boolean(session.requestId) && item.request_id === session.requestId)
  const funding = fundingRows(row.secure_funding_events)[0]

  if (!attempt) {
    if (session.attemptId || funding) return unavailable
    return { stage: 'uncertain', canResume: true }
  }
  if (attempt.currency !== 'PHP' || Number(attempt.amount_centavos) !== session.obligation.amountCentavos) return unavailable
  if (attempt.status === 'cancelled') return { stage: 'blocked', recovery: 'restricted' }
  if (attempt.status === 'failed') return funding ? unavailable : { stage: 'unsuccessful' }
  if (attempt.status === 'pending') return { stage: 'uncertain', attemptId: attempt.id, canResume: true }

  const receipt = state.receipts.find(item => item.type === 'funding' && item.obligation_id === row.id)
  if (funding?.sandbox_reference !== attempt.id || receipt?.amount_centavos !== session.obligation.amountCentavos) return unavailable
  const allocation = fundingRows(row.secure_terminal_allocations)[0]
  const released = fundingRows(row.secure_rental_releases).length > 0
  const status = allocation
    ? (Number(allocation.refund_centavos) === receipt.amount_centavos ? 'refunded' : 'settled')
    : (released ? 'released' : 'held')
  return {
    stage: 'successful',
    receipt,
    result: { reference: receipt.reference, checkoutReference: attempt.id, recordedAt: receipt.recorded_at, amountCentavos: receipt.amount_centavos, status },
  }
}
