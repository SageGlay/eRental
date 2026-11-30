import {toCentavos} from './rentalFinance.js'
const validCents=n=>Number.isSafeInteger(n)&&n>=0&&n<=999999999999
export function depositBreakdown(summary){
 const required=summary.required_centavos, paid=summary.paid_centavos, s=summary.settlement
 if(!validCents(required)||!validCents(paid)||(paid!==0&&paid!==required)||typeof summary.refunded!=='boolean')throw Error('Deposit needs reconciliation.')
 if(summary.refunded&&(paid===0||s||summary.booking_status!=='cancelled'))throw Error('Deposit needs reconciliation.')
 if(summary.booking_status==='cancelled'&&paid>0&&!summary.refunded)throw Error('Deposit needs reconciliation.')
 if(s){
  if(!paid||summary.booking_status!=='completed'||s.deposit_centavos!==paid||!validCents(s.proposed_deduction_centavos)||s.proposed_deduction_centavos>paid||!['proposed','disputed','settled'].includes(s.status))throw Error('Deposit needs reconciliation.')
  if(s.status==='settled'){
   const d=s.final_deduction_centavos
   if(!validCents(d)||d>paid||(d!==0&&d!==s.proposed_deduction_centavos))throw Error('Deposit needs reconciliation.')
   return {required,paid,held:0,returned:paid-d,deducted:d,status:d===0?'Returned':d===paid?'Fully deducted':'Partially deducted'}
  }
  if(s.final_deduction_centavos!==null||!s.proposed_deduction_centavos)throw Error('Deposit needs reconciliation.')
  return {required,paid,held:paid,returned:0,deducted:0,status:s.status==='disputed'?'Disputed — held':'Awaiting renter decision — held'}
 }
 return {required,paid,held:summary.refunded?0:paid,returned:summary.refunded?paid:0,deducted:0,status:required===0?'Not required':summary.refunded?'Returned on cancellation':paid?'Held':summary.booking_status==='cancelled'?'Cancelled without payment':'Not paid'}
}
export function depositProposalArgs(bookingId,summary,amount,reason){
 const cents=toCentavos(amount||'0'),note=reason.trim()
 const d=depositBreakdown(summary)
 if(summary.booking_status!=='completed'||summary.settlement||!d.held||cents>d.held||note.length>1000||(cents>0&&(!summary.deduction_allowed||!note)))throw Error('Choose an eligible deduction and provide a reason.')
 return {p_booking:bookingId,p_deduction_centavos:cents,p_reason:note||null}
}
