// Presentation only. Never infer physical possession or authorize a mutation
// from this summary; the server and detailed handover/return records decide.
export function rentalNextStep(booking, state, owner, selfService=false) {
 if (!state || state.failed) return {stage:'unavailable',title:'Progress not confirmed',detail:'Refresh the secure records before taking another action.'}
 if (state.settlement) return state.settlement.negotiated
  ? {stage:'closed',title:'Negotiated closure recorded',detail:'Review the settlement and audit records. Closure does not establish physical return.'}
  : {stage:'closed',title:state.settlement.outcome==='completed'?'Settlement recorded':'Cancellation settlement recorded',detail:'Review the simulated financial records and any available settlement review.'}
 if (state.disputed || state.cancelling) return {stage:'review',title:state.disputed?'Dispute under review':'Cancellation under review',detail:'Check the case or cancellation details below. Do not initiate another checkout while review is pending.'}
 if (booking.status!=='accepted') return {stage:'booking',title:'Booking decision',detail:booking.status==='pending'?(owner?'Review the rental request in Bookings.':'The owner needs to decide your rental request.'):'Check the recorded booking status. No new checkout is indicated.'}
 if (!state.agreement) return {stage:'agreement',title:'Agreement preparation',detail:owner?'Prepare and publish the digital agreement below.':'The owner needs to publish the digital agreement.'}
 if (!state.summary) return {stage:'unavailable',title:'Progress not confirmed',detail:'Refresh the secure records before taking another action.'}
 if (!state.summary.mutual) {
  const accepted=owner?state.agreement.owner_accepted_at:state.agreement.renter_accepted_at
  return {stage:'agreement',title:'Agreement acknowledgment',detail:accepted?'Your acknowledgment is recorded. The other participant still needs to accept.':'Review the exact agreement terms and acknowledge them below.'}
 }
 if (!state.summary.readyForHandoverReview) {
  const pending=state.obligations.some(o=>(o.kind==='deposit'||o.installment_no===1)&&o.secure_checkout_attempts?.some(a=>a.status==='pending'))
  return {stage:'funding',title:pending?'Initial checkout pending':'Initial funding needed',detail:pending?(selfService&&!owner?'Continue the existing test checkout below, or refresh to check its outcome.':'Server confirmation is still required. Refresh the contract before initiating any further checkout.'):owner?'The renter needs to complete the required initial simulated funding.':'Review the required deposit and first rental installment, then use the available test checkout actions.'}
 }
 return {stage:'handover',title:'Initial funding recorded',detail:'Review the handover and return sections for the current evidence, acknowledgments and administrative decisions. Funding alone does not establish receipt or return of an item.'}
}
