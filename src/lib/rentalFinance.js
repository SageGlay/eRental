// All calculations use integer centavos. The existing database remains authoritative.
export function toCentavos(value) {
  const text=String(value)
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(text)) throw Error('Invalid PHP amount.')
  const [whole,fraction='']=text.split('.')
  return Number(whole)*100+Number(fraction.padEnd(2,'0'))
}
function dayNumber(value) {
  if (typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw Error('Invalid rental date.')
  const date=new Date(value+'T00:00:00Z')
  if(!Number.isFinite(+date)||date.toISOString().slice(0,10)!==value) throw Error('Invalid rental date.')
  return +date/86400000
}
export function rentalCharge(booking) {
  const days=dayNumber(booking.end_date)-dayNumber(booking.start_date)+1
  if(days<1||days>366) throw Error('Invalid rental duration.')
  const units={hour:days*24,day:days,week:Math.ceil(days/7),month:Math.ceil(days/30),year:Math.ceil(days/365)}[booking.price_period]
  if(!Number.isInteger(units)||units<1) throw Error('Unsupported rental rate.')
  const rental=toCentavos(booking.price)*units,deposit=toCentavos(booking.deposit??0)
  if(!Number.isSafeInteger(rental+deposit)||rental>999999999999) throw Error('Rental amount exceeds supported limits.')
  return {rental,deposit,total:rental+deposit}
}
export function simulatedLedger(booking) {
  const charges=rentalCharge(booking)
  const totals={rental:0,deposit:0,refundedRental:0,refundedDeposit:0}
  const seen=new Set()
  if(!Array.isArray(booking.simulated_payments)) throw Error('Payment records unavailable.')
  for(const payment of booking.simulated_payments) {
    if(!['rental','deposit'].includes(payment.kind)||seen.has(payment.kind)||!['simulated_paid','simulated_refunded'].includes(payment.status)) throw Error('Payment records need reconciliation.')
    seen.add(payment.kind)
    const amount=toCentavos(payment.amount)
    if(amount!==charges[payment.kind]) throw Error('Payment amounts need reconciliation.')
    if(payment.status==='simulated_paid') totals[payment.kind]=amount
    else totals[payment.kind==='rental'?'refundedRental':'refundedDeposit']=amount
  }
  const active=['accepted','completed'].includes(booking.status)
  const closed=booking.status==='cancelled'
  if((!active&&!closed&&seen.size)||(closed&&(totals.rental||totals.deposit))||(active&&(totals.refundedRental||totals.refundedDeposit))) throw Error('Payment status needs reconciliation.')
  return {charges,...totals,active,closed,balance:active?charges.total-totals.rental-totals.deposit:null,
    depositState:charges.deposit===0?'Not required':totals.deposit?'Simulated held':totals.refundedDeposit?'Simulated refunded':closed?'Cancelled without deposit':'Not recorded'}
}
// Preview only: distribute a fixed total exactly across a proposed number of
// installments. These are not saved obligations or authorizations to pay.
export function installmentPreview(total, count, start, end) {
  const first=dayNumber(start),last=dayNumber(end),days=last-first+1
  if(!Number.isSafeInteger(total)||total<0||!Number.isInteger(count)||count<1||count>12||days<1||count>days||count>total&&count>1) throw Error('Choose a valid installment count.')
  const base=Math.floor(total/count),remainder=total%count
  return Array.from({length:count},(_,i)=>({
    dueDate:new Date((first+(count===1?0:Math.floor(i*(days-1)/(count-1))))*86400000).toISOString().slice(0,10),
    amount:base+(i<remainder?1:0)
  }))
}
