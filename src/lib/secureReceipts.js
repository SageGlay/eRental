import {terminalTotals} from './secureSettlement.js'
import {secureContractSummary,fundingRows} from './secureContract.js'
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function receiptRecords(agreement,rows,settlement){
 const s=secureContractSummary(agreement,rows)
 terminalTotals(rows,settlement?.outcome||null,settlement?.negotiated===true)
 if(!s.mutual||!uuid.test(agreement.booking_id))return []
 const records=[]
 for(const o of rows){
  if(!uuid.test(o.id))throw Error('Invalid receipt reference.')
  const add=(type,amount,date)=>{
   if(!Number.isSafeInteger(amount)||amount<=0||!Number.isFinite(Date.parse(date)))throw Error('Receipt record requires reconciliation.')
   records.push({reference:'ER-SIM-'+type.toUpperCase()+'-'+o.id.toUpperCase(),type,kind:o.kind,installment_no:o.installment_no,amount_centavos:amount,recorded_at:date,booking_id:agreement.booking_id,obligation_id:o.id})
  }
  const f=fundingRows(o.secure_funding_events)[0],r=fundingRows(o.secure_rental_releases)[0],a=fundingRows(o.secure_terminal_allocations)[0]
  if(f)add('funding',Number(f.amount_centavos),f.funded_at)
  if(r)add('release',Number(r.amount_centavos),r.released_at)
  if(a&&Number(a.refund_centavos)>0)add('refund',Number(a.refund_centavos),settlement?.settled_at)
  if(a&&Number(a.deduction_centavos)>0)add('deduction',Number(a.deduction_centavos),settlement?.settled_at)
 }
 return records.sort((a,b)=>Date.parse(b.recorded_at)-Date.parse(a.recorded_at)||a.reference.localeCompare(b.reference))
}
export function receiptText(r){
 if(!r||!['funding','release','refund','deduction'].includes(r.type)||!uuid.test(r.booking_id)||!uuid.test(r.obligation_id)||r.reference!=='ER-SIM-'+r.type.toUpperCase()+'-'+r.obligation_id.toUpperCase()||!Number.isSafeInteger(r.amount_centavos)||r.amount_centavos<=0||!Number.isFinite(Date.parse(r.recorded_at)))throw Error('Invalid receipt.')
 const kind=r.kind==='deposit'?'Security deposit':'Rental obligation '+r.installment_no
 return ['eRental — SIMULATED TRANSACTION RECORD','Not an official receipt, tax invoice, or proof of real money transfer.','Reference: '+r.reference,'Event: '+r.type,'Booking: '+r.booking_id,'Obligation: '+r.obligation_id,'Type: '+kind,'Amount: PHP '+(r.amount_centavos/100).toFixed(2),'Recorded timestamp: '+r.recorded_at,'Historical event only. Review the current rental record for balances and settlement status.'].join('\n')+'\n'
}
