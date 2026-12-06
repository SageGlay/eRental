import { handoverEligibilityNotice } from './secureHandover.js'

// Presentation only. Never infer physical possession or authorize a mutation
// from this summary; the server and detailed handover/return records decide.
export function rentalNextStep(booking, state, owner, selfService=false, lifecycle=null, businessDay=null) {
 if (!state || state.failed) return {stage:'unavailable',title:'Progress not confirmed',detail:'Refresh the secure records before taking another action.'}
 if (state.settlement?.continuation_id) return {stage:'closed',title:'Closed through continued occupancy',detail:'The original deposit was fully refunded in the simulation. Possession continued under the linked term.'}
 if (state.settlement) return state.settlement.negotiated
  ? {stage:'closed',title:'Negotiated closure recorded',detail:'Review the settlement and audit records. Closure does not establish physical return.'}
  : {stage:'closed',title:state.settlement.outcome==='completed'?'Settlement recorded':'Cancellation settlement recorded',detail:'Review the financial records and any available settlement review.'}
 if (state.disputed || lifecycle?.disputes?.some(d=>d.status!=='resolved') || state.cancelling || lifecycle?.returns?.cancellation) return {stage:'review',title:state.disputed||lifecycle?.disputes?.some(d=>d.status!=='resolved')?'Dispute under review':'Cancellation under review',detail:'Check the case or cancellation details below. Do not initiate another checkout while review is pending.'}
 if (booking.status!=='accepted') return {stage:'booking',title:'Booking decision',detail:booking.status==='pending'?(owner?'Review the rental request in Bookings.':'The owner needs to decide your rental request.'):'Check the recorded booking status. No new checkout is indicated.'}
 if (!state.agreement && lifecycle?.invalidRentalCharge) return {stage:'review',title:'Review the recorded rental price',detail:'The recorded price cannot be used for a secure agreement. Open the rental record to request cancellation if no handover occurred. Use the dispute section if review is needed.'}
 if (!state.agreement) return {stage:'agreement',title:'Agreement preparation',detail:owner?'Prepare and publish the digital agreement below.':'The owner needs to publish the digital agreement.'}
 if (!state.summary) return {stage:'unavailable',title:'Progress not confirmed',detail:'Refresh the secure records before taking another action.'}
 if (!state.summary.mutual) {
  const accepted=owner?state.agreement.owner_accepted_at:state.agreement.renter_accepted_at
  return {stage:'agreement',title:'Agreement acknowledgment',detail:accepted?'Your acknowledgment is recorded. The other participant still needs to accept.':'Review the exact agreement terms and acknowledge them below.'}
 }
 if (!state.summary.readyForHandoverReview) {
  const pending=state.obligations.some(o=>initialObligation(o,state.summary.advanceMonths)&&o.secure_checkout_attempts?.some(a=>a.status==='pending'))
  const fundingDetail=state.agreement.secure_contract?.lease_billing
   ? 'Review the required advance periods and deposit, then use the available checkout actions.'
   : 'Review the required deposit and first rental installment, then use the available checkout actions.'
  return {stage:'funding',title:pending?'Initial checkout pending':'Initial funding needed',detail:pending?(selfService&&!owner?'Continue the existing checkout below, or refresh to check its outcome.':'Server confirmation is still required. Refresh the contract before initiating any further checkout.'):owner?'The renter needs to complete the required initial funding.':fundingDetail}
 }
 // The detailed panels own these reads. Do not claim progress while
 // either snapshot is loading, failed, or inconsistent with the other.
 const h=lifecycle?.handover,r=lifecycle?.returns,d=lifecycle?.disputes
 if(!h||h.failed||!r||r.failed||!Array.isArray(d))
  return {stage:'unavailable',title:'Handover and return status not confirmed',detail:'Initial funding is recorded, but the latest evidence is unavailable. Refresh the rental record. Funding alone does not establish receipt or return of an item.'}
 if(h.hold) return {stage:'review',title:'Release hold recorded',detail:'Review the hold and transaction dispute details. Remaining releases are frozen; prior releases remain recorded.'}
 const row=h.row
 if(Boolean(row?.review_status==='approved')!==r.approved||r.returnRecord&&!r.approved)
  return {stage:'unavailable',title:'Records need reconciliation',detail:'Refresh the contract, handover and return records before continuing.'}
 if(r.returnRecord){
  const response=r.returnRecord.renter_response
  if(response==='dispute')return {stage:'review',title:'Return claim disputed',detail:'The recorded return claim requires review. Check the return and dispute sections for the next action.'}
  if(response==='accept'){
   if (businessDay && booking.end_date > businessDay) return {stage:'settlement',title:'Awaiting rental end date',detail:'Return acknowledged. Settlement cannot be finalized before',date:booking.end_date}
   return {stage:'settlement',title:'Awaiting settlement review',detail:'The return and claim have been acknowledged. An independent administrator must review the records before settlement.'}
  }
  if(response!=null)return {stage:'unavailable',title:'Return status not confirmed',detail:'Refresh the return record before continuing.'}
  return {stage:'return',title:'Return evidence recorded',detail:owner?'The renter needs to review the recorded condition and proposed deduction.':'Review the return evidence and confirm the return and condition, or dispute the claim.'}
 }
 if(h.method==='continued_occupancy'){
  if(r.approved)return {stage:'active',title:'Continued occupancy approved',detail:'The new term runs under its own agreement, obligations and deposit.'}
  if(row?.renter_ack_at)return {stage:'handover',title:'Continued occupancy under review',detail:'Both confirmations are recorded. An independent administrator will review the transition and separate payments.'}
  return {stage:'handover',title:'Continued occupancy confirmation',detail:'Check both lease records and confirm the transition before any settlement.'}
 }
 if(r.approved)return {stage:'active',title:'Handover approved',detail:owner?'Monitor the payment schedule and document the returned item when received.':'Check the agreed rental dates and payment schedule. Arrange the item return with the owner.'}
 if(row?.owner_confirmed_at&&row.renter_ack_at)return {stage:'handover',title:'Awaiting handover review',detail:'Both acknowledgments are recorded. An administrator must review the evidence before the first release.'}
 const availability=handoverEligibilityNotice(h.eligibility)
 if(availability)return {stage:h.eligibility?.status==='paused'?'review':'handover',...availability}
 if(!row)return {stage:'handover',title:h.rejected?.length?'Handover evidence needs resubmission':'Handover evidence required',detail:owner?'Record the item condition and submit the required handover photo.':'The owner needs to submit handover evidence. Acknowledge receipt only after actually receiving the item.'}
 if(row.renter_ack_at)return {stage:'handover',title:'Awaiting owner confirmation',detail:owner?'Confirm the handover using the code supplied by the renter.':'Provide the handover code to the owner only after receiving the item.'}
 return {stage:'handover',title:'Awaiting renter acknowledgment',detail:owner?'The renter must acknowledge actual receipt.':'Review the evidence and acknowledge receipt only after receiving the item.'}
}
import { initialObligation } from './secureContract.js'
