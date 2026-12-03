const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const validDay=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s
export const scheduleStates=['settled','released','held','closed_unfunded','pending_checkout','overdue','failed_checkout','due_today','upcoming']
export const eventTypes=['funding','release','refund','deduction']
const listingPaymentFields = [
  'contracted_centavos', 'outstanding_centavos', 'overdue_centavos', 'held_centavos',
  'released_centavos', 'refunded_centavos', 'deposit_held_centavos', 'upcoming_centavos',
]
const nonnegativeAmount = value => Number.isSafeInteger(value) && value >= 0

export function listingPaymentData(data, listingId, bookingIds = []) {
  const unavailable = () => new Error('Listing payment summary could not be verified.')
  if (!data || !uuid.test(listingId) || data.listing_id !== listingId || typeof data.balanced !== 'boolean' || !Array.isArray(data.rentals)) throw unavailable()
  if (!data.balanced) {
    if (data.summary !== null || data.rentals.length !== 0) throw unavailable()
    return data
  }
  const { summary } = data
  if (!summary || !listingPaymentFields.every(key => nonnegativeAmount(summary[key])) ||
      summary.deposit_held_centavos > summary.held_centavos ||
      summary.upcoming_centavos + summary.overdue_centavos > summary.outstanding_centavos) throw unavailable()

  const remaining = new Set(bookingIds)
  for (const rental of data.rentals) {
    if (!rental || !remaining.delete(rental.booking_id) || !nonnegativeAmount(rental.outstanding_centavos) ||
        !nonnegativeAmount(rental.next_due_centavos) || rental.next_due_centavos > rental.outstanding_centavos) throw unavailable()
    if (rental.outstanding_centavos === 0 ? rental.next_due_date !== null
      : !validDay(rental.next_due_date) || rental.next_due_centavos === 0) throw unavailable()
  }
  if (remaining.size) throw unavailable()
  return data
}

export function financeRange(from,through){
 if(!validDay(from)||!validDay(through)||from>through||(Date.parse(through)-Date.parse(from))/86400000>365)throw Error('Choose up to 366 inclusive days.')
 return {p_from:from,p_to:through}
}
export function financeData(d,request){
 if(!d||d.role!==request.p_role||d.view!==request.p_view||d.from!==request.p_from||d.through!==request.p_to||!validDay(d.as_of)||typeof d.balanced!=='boolean'||typeof d.overflow!=='boolean'||!Number.isSafeInteger(d.legacy)||d.legacy<0||!Array.isArray(d.rows)||d.rows.length>(request.p_export?1000:25)||!d.balanced&&(d.rows.length||d.overflow))throw Error('Financial records require reconciliation.')
 if(request.p_listing&&(!uuid.test(request.p_listing)||d.listing_id!==request.p_listing||d.role!=='owner'))throw Error('Financial records require reconciliation.')
 financeRange(d.from,d.through)
 const ids=new Set()
 for(const r of d.rows){
  if(!uuid.test(r.booking_id)||typeof r.reference!=='string'||ids.has(r.reference)||!['rental','deposit'].includes(r.kind)||!Number.isInteger(r.installment_no)||(r.kind==='deposit'?r.installment_no!==0:r.installment_no<1||r.installment_no>12)||!Number.isSafeInteger(r.amount_centavos)||r.amount_centavos<=0||!validDay(r.day)||r.day<d.from||r.day>d.through||typeof r.restricted!=='boolean')throw Error('Invalid financial record.')
  if(request.p_listing&&(r.period_start!=null||r.period_end!=null)&&
   (r.kind!=='rental'||!validDay(r.period_start)||!validDay(r.period_end)||r.period_start>r.period_end||d.view==='schedule'&&r.day!==r.period_start))throw Error('Invalid billing period.')
  ids.add(r.reference)
  if(d.view==='schedule'){
   if(!uuid.test(r.reference)||r.event_type!=='obligation'||!scheduleStates.includes(r.state)||r.recorded_at!==null)throw Error('Invalid obligation.')
  }else{
   const prefix='ER-SIM-'+String(r.event_type).toUpperCase()+'-'
   if(!eventTypes.includes(r.event_type)||!r.reference.startsWith(prefix)||!uuid.test(r.reference.slice(prefix.length))||r.state!=='recorded'||!Number.isFinite(Date.parse(r.recorded_at))||r.event_type==='release'&&r.kind!=='rental'||r.event_type==='deduction'&&r.kind!=='deposit')throw Error('Invalid event.')
  }
 }
 return d
}
export function financialCsv(d,request){
 financeData(d,request)
 if(!request.p_export||!d.balanced||d.overflow)throw Error('Export unavailable; narrow the range or reconcile the ledger.')
 const quote=value=>{let s=String(value??'');if(/^[\s\u0000-\u001f\u007f]*[=+\-@]/.test(s)||/^[\t\r\n]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'}
 const rows=[['Reference','Booking','Listing','Role','Event','Obligation type','Installment','Philippine date','Recorded timestamp','Amount PHP','Status','Restricted','Mode'],...d.rows.map(r=>[r.reference,r.booking_id,r.title,d.role,r.event_type,r.kind,r.installment_no,r.day,r.recorded_at,(r.amount_centavos/100).toFixed(2),r.state,r.restricted?'Yes':'No','SIMULATION ONLY'])]
 return '\uFEFF'+rows.map(r=>r.map(quote).join(',')).join('\r\n')+'\r\n'
}
export function financeReceipt(r){
 const prefix='ER-SIM-'+String(r.event_type).toUpperCase()+'-'
 if(!eventTypes.includes(r.event_type)||typeof r.reference!=='string'||!r.reference.startsWith(prefix)||!uuid.test(r.reference.slice(prefix.length))||!uuid.test(r.booking_id)||!Number.isSafeInteger(r.amount_centavos)||r.amount_centavos<=0||!Number.isFinite(Date.parse(r.recorded_at)))throw Error('Invalid event record.')
 return ['eRental — SIMULATED TRANSACTION RECORD','Not an official receipt, tax invoice or real money transfer.','Reference: '+r.reference,'Booking: '+r.booking_id,'Event: '+r.event_type,'Obligation: '+r.kind+' '+r.installment_no,'Amount: PHP '+(r.amount_centavos/100).toFixed(2),'Recorded timestamp: '+r.recorded_at].join('\n')+'\n'
}

// Totals deliberately apply only to one validated page. Event categories
// are distinct historical flows, not additive account balances.
export function financePageTotals(data){
 if(!data?.balanced||!Array.isArray(data.rows)||!['schedule','events'].includes(data.view))return null
 const totals=data.view==='schedule'?{scheduled:0,unfunded:0,pending:0,overdue:0}:{funding:0,release:0,refund:0,deduction:0}
 const ids=new Set()
 function add(key,amount){const n=totals[key]+amount;if(!Number.isSafeInteger(n))throw Error('Amount unavailable');totals[key]=n}
 try{
  for(const row of data.rows){
   if(!Number.isSafeInteger(row.amount_centavos)||row.amount_centavos<=0||ids.has(row.reference))return null
   ids.add(row.reference)
   const n=row.amount_centavos
   if(data.view==='events'){if(!eventTypes.includes(row.event_type))return null;add(row.event_type,n)}
   else {
    if(!scheduleStates.includes(row.state))return null
    add('scheduled',n)
    if(['pending_checkout','overdue','failed_checkout','due_today','upcoming'].includes(row.state))add('unfunded',n)
    if(row.state==='pending_checkout')add('pending',n)
    if(row.state==='overdue')add('overdue',n)
   }
  }
  return totals
 }catch{return null}
}
export function financePreset(today,kind){
 if(!validDay(today))throw Error('Invalid Philippine date.')
 if(kind==='month')return financeRange(today.slice(0,7)+'-01',today)
 if(kind==='upcoming'){
  const through=new Date(Date.parse(today+'T00:00:00Z')+30*86400000).toISOString().slice(0,10)
  return financeRange(today,through)
 }
 throw Error('Unknown date range.')
}
