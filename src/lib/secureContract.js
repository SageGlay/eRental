// PostgREST may return an embedded to-one relation as an object or null.
export const fundingRows=value=>value===null?[]:Array.isArray(value)?value:value&&typeof value==='object'?[value]:null
export const initialObligation = (row, advanceMonths = 1) => row.kind === 'deposit'
  || (row.kind === 'rental' && row.installment_no >= 1 && row.installment_no <= advanceMonths)

function leaseSchedule(terms) {
 if (terms.lease_billing == null && terms.pricing_version == null) return null
 const billing = terms.lease_billing
 if (!billing || terms.pricing_version !== 'calendar_month_v1' || billing.pricing_version !== terms.pricing_version
   || billing.start_date !== terms.start_date || billing.end_date !== terms.end_date
   || billing.rental_centavos !== terms.rental_centavos || billing.deposit_centavos !== terms.deposit_centavos
   || billing.total_centavos !== terms.rental_centavos + terms.deposit_centavos
   || !Number.isInteger(billing.advance_months) || billing.advance_months < 1 || billing.advance_months > 2
   || billing.advance_months > terms.installment_count
   || !Array.isArray(billing.schedule) || billing.schedule.length !== terms.installment_count
   || billing.schedule.some((period, index) => period?.installment_no !== index + 1
     || !Number.isSafeInteger(period.amount_centavos) || period.amount_centavos <= 0
     || typeof period.start_date !== 'string' || period.start_date !== period.due_date
     || typeof period.end_date !== 'string' || period.end_date < period.start_date
     || typeof period.prorated !== 'boolean')) {
  throw Error('Lease schedule requires reconciliation.')
 }
 return billing
}

export function secureContractSummary(contract, obligations) {
 const c=contract?.secure_contract
 if(!c||c.schema_version!==1||c.currency!=='PHP'||c.mode!=='sandbox_only'||!Number.isSafeInteger(c.rental_centavos)||c.rental_centavos<=0||!Number.isSafeInteger(c.deposit_centavos)||c.deposit_centavos<0||!Number.isInteger(c.installment_count)||c.installment_count<1||c.installment_count>12||!Array.isArray(obligations))throw Error('Contract unavailable.')
 const billing=leaseSchedule(c)
 const advanceMonths=billing?.advance_months ?? 1
 let rent=0,deposit=0,held=0,initialDue=0,initialHeld=0
 const slots=new Set()
 for(const o of obligations){
  const amount=Number(o.amount_centavos),slot=o.kind+':'+o.installment_no
  if(o.agreement_id!==contract.id||o.booking_id!==contract.booking_id||!['rental','deposit'].includes(o.kind)||!Number.isSafeInteger(amount)||amount<=0||slots.has(slot)||!Number.isInteger(o.installment_no)||(o.kind==='deposit'?o.installment_no!==0:o.installment_no<1||o.installment_no>c.installment_count))throw Error('Invalid obligation.')
  slots.add(slot)
  if(billing){
   const period=o.kind==='rental'?billing.schedule[o.installment_no-1]:null
   if(period?(period.amount_centavos!==amount||period.due_date!==o.due_date):billing.start_date!==o.due_date)throw Error('Lease schedule requires reconciliation.')
  }
  if(o.kind==='rental')rent+=amount
  else deposit+=amount
  const events=fundingRows(o.secure_funding_events)
  if(!Array.isArray(events)||events.length>1)throw Error('Invalid funding records.')
  const funded=events.length===1
  if(funded&&(events[0].obligation_id!==o.id||Number(events[0].amount_centavos)!==amount||!events[0].funded_at))throw Error('Funding requires reconciliation.')
  if(funded)held+=amount
  if(initialObligation(o, advanceMonths)){initialDue+=amount;if(funded)initialHeld+=amount}
 }
 if(rent!==c.rental_centavos||deposit!==c.deposit_centavos||obligations.filter(o=>o.kind==='rental').length!==c.installment_count||!Number.isSafeInteger(rent+deposit))throw Error('Contract totals require reconciliation.')
 if(billing&&initialDue!==billing.initial_centavos)throw Error('Lease initial funding requires reconciliation.')
 const mutual=Boolean(contract.owner_accepted_at&&contract.renter_accepted_at)
 if(held&&!mutual)throw Error('Funding requires accepted contract.')
 return {rent,deposit,held,initialDue,initialHeld,advanceMonths,remaining:rent+deposit-held,mutual,readyForHandoverReview:mutual&&initialDue>0&&initialHeld===initialDue}
}
