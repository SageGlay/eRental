export const SCHEDULE_STATUS={upcoming:'Upcoming',due_today:'Due today',overdue:'Overdue',paid:'Paid (simulated)',refunded:'Refunded (simulated)',cancelled:'Cancelled',unscheduled:'No recorded due date',reconcile:'Needs reconciliation'}
const dateOnly=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function schedulePage(data){
 if(!data||!dateOnly(data.as_of)||!Array.isArray(data.entries)||data.entries.length>25||typeof data.has_more!=='boolean'||data.has_more&&data.entries.length!==25)throw Error('Payment schedule unavailable.')
 const ids=new Set()
 for(const e of data.entries){
  if(!e||!uuid.test(e.booking_id)||typeof e.entry_id!=='string'||ids.has(e.entry_id)||!Object.hasOwn(SCHEDULE_STATUS,e.status)||!['rental','deposit','full_payment'].includes(e.kind)||typeof e.under_review!=='boolean')throw Error('Invalid schedule entry.')
  if(e.amount_centavos!==null&&(!Number.isSafeInteger(e.amount_centavos)||e.amount_centavos<0||e.amount_centavos>999999999999))throw Error('Invalid payment amount.')
  if(e.due_date!==null&&!dateOnly(e.due_date))throw Error('Invalid due date.')
  if(['upcoming','due_today','overdue'].includes(e.status)&&(!e.due_date||e.amount_centavos===null||e.amount_centavos===0||e.booking_status!=='accepted'||e.status!==(e.due_date<data.as_of?'overdue':e.due_date===data.as_of?'due_today':'upcoming')))throw Error('Payment date requires reconciliation.')
  if(e.status==='unscheduled'&&(e.due_date!==null||e.amount_centavos!==null))throw Error('Unscheduled payment cannot have an invented date or amount.')
  if(e.status!=='reconcile'&&e.status!=='unscheduled'&&e.amount_centavos===null)throw Error('Payment amount missing.')
  ids.add(e.entry_id)
 }
 return data
}
export function scheduleLabel(entry){
 if(entry.kind==='deposit')return 'Deposit'
 if(entry.kind==='full_payment')return 'Full-payment booking'
 return entry.installment_no==null?'Rental payment':'Rental installment '+entry.installment_no
}
