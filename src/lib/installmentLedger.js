import {rentalCharge,toCentavos} from './rentalFinance.js'
export function summarizeObligations(booking,rows){
 const expected=rentalCharge(booking)
 if(!Array.isArray(rows)||!rows.length)throw Error('No payment plan.')
 const totals={rental:0,deposit:0,paid:0,refunded:0,voided:0,outstanding:0}
 const ids=new Set(),slots=new Set()
 for(const row of rows){
  const cents=Number(row.amount_centavos),slot=row.kind+':'+row.installment_no
  if(!['rental','deposit'].includes(row.kind)||!Number.isSafeInteger(cents)||cents<1||ids.has(row.id)||slots.has(slot)||!row.id||
   Boolean(row.paid_at)!==Boolean(row.confirmed_proof_id)||row.refunded_at&&!row.paid_at||row.voided_at&&row.paid_at||
   !Number.isInteger(row.installment_no)||(row.kind==='deposit'?row.installment_no!==0:row.installment_no<1||row.installment_no>12))
   throw Error('Payment plan requires reconciliation.')
  if(booking.status==='cancelled'&&!row.refunded_at&&!row.voided_at)throw Error('Cancellation requires reconciliation.')
  if(booking.status!=='cancelled'&&(row.refunded_at||row.voided_at))throw Error('Payment plan requires reconciliation.')
  ids.add(row.id);slots.add(slot);totals[row.kind]+=cents
  if(row.refunded_at)totals.refunded+=cents
  else if(row.voided_at)totals.voided+=cents
  else if(row.paid_at)totals.paid+=cents
  else totals.outstanding+=cents
 }
 if(totals.rental!==expected.rental||totals.deposit!==expected.deposit)throw Error('Payment plan totals do not match booking.')
 if(booking.status==='completed'&&totals.outstanding)throw Error('Completed plan has unpaid obligations.')
 return totals
}
export function planArgs(booking,count,down){
 const {rental}=rentalCharge(booking)
 const cents=toCentavos(down||'0')
 const days=Math.round((new Date(booking.end_date)-new Date(booking.start_date))/86400000)+1
 if(!Number.isInteger(count)||count<1||count>12||count>days||count>rental||cents>0&&(count<2||rental-cents<count-1))throw Error('Choose a valid installment count and down payment.')
 return {p_booking:booking.id,p_count:count,p_down_centavos:cents}
}
export function obligationStatus(row,today){
 if(row.refunded_at)return 'Refunded (simulated)'
 if(row.voided_at)return 'Cancelled'
 if(row.paid_at)return 'Paid (simulated)'
 return row.due_date<today?'Overdue':'Outstanding'
}
