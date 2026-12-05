const count=n=>Number.isSafeInteger(n)&&n>=0
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const validDay=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s
export const manilaToday=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())
export const percent=(n,d)=>d===0?null:Math.round(n/d*1000)/10
export const moneyKeys=['funded','released','refunded','deducted','held','outstanding','overdue','due_soon','deposit_held','rental_held']
export function dashboardData(d,role){
 if(!d||d.role!==role||!['owner','renter'].includes(role)||!validDay(d.as_of)||typeof d.balanced!=='boolean'||typeof d.has_more!=='boolean'||!Array.isArray(d.recent)||d.recent.length>25||!Array.isArray(d.due)||d.due.length>8)throw Error('Invalid dashboard.')
 for(const k of ['pending','active','upcoming','legacy','unscheduled','handover_pending','return_pending','disputes','eligible','available','unavailable','reserved'])if(!count(d[k]))throw Error('Invalid dashboard count.')
 if(d.reserved>d.eligible||d.available+d.unavailable!==d.eligible)throw Error('Invalid listing totals.')
 for(const k of moneyKeys)if(d.balanced?!count(d[k+'_centavos']):d[k+'_centavos']!==null)throw Error('Invalid financial amount.')
 if(d.balanced&&(d.funded_centavos!==d.released_centavos+d.refunded_centavos+d.deducted_centavos+d.held_centavos||d.held_centavos!==d.deposit_held_centavos+d.rental_held_centavos||d.overdue_centavos+d.due_soon_centavos>d.outstanding_centavos))throw Error('Dashboard requires reconciliation.')
 if(!d.balanced&&d.due.length)throw Error('Invalid due records.')
 if(d.recent.some(b=>!uuid.test(b.id)||!['pending','accepted','rejected','cancelled','completed'].includes(b.status)||!validDay(b.start_date)||!validDay(b.end_date)||b.start_date>b.end_date))throw Error('Invalid booking.')
 if(d.due.some(o=>!uuid.test(o.id)||!uuid.test(o.booking_id)||!['rental','deposit'].includes(o.kind)||!count(o.amount_centavos)||o.amount_centavos===0||!validDay(o.due_date)))throw Error('Invalid schedule.')
 return d
}
export function reportRange(start,end,today=manilaToday()){
 if(![start,end,today].every(validDay)||start>end||end>today||(Date.parse(end)-Date.parse(start))/86400000>365)throw Error('Choose up to 366 inclusive days ending today or earlier.')
 return {p_start:start,p_end:end}
}
const reportMoney=['collected','deposit_funded','released','refunded','deducted']
function reportRow(r,balanced){
 if(!r||!validDay(r.lo)||!validDay(r.hi)||r.lo>r.hi)throw Error('Invalid report period.')
 for(const k of ['applications','accepted_now','completed','cancelled','inquiries','capacity_days','reserved_days'])if(!count(r[k]))throw Error('Invalid report count.')
 if(r.views!==null&&!count(r.views)||r.accepted_now>r.applications||r.completed>r.accepted_now||r.cancelled+r.accepted_now>r.applications||r.reserved_days>r.capacity_days)throw Error('Inconsistent report.')
 for(const k of reportMoney)if(balanced?!count(r[k]):r[k]!==undefined)throw Error('Invalid report money.')
}
export function analyticsData(d,start,end){
 if(!d||d.start!==start||d.end!==end||!validDay(d.as_of)||!count(d.legacy_bookings)||typeof d.balanced!=='boolean'||!Array.isArray(d.months)||d.months.length>13||!Array.isArray(d.listings)||d.listings.length>250||!d.total)throw Error('Invalid report.')
 reportRange(start,end,d.as_of)
 for(const r of [d.total,...d.months,...d.listings]){reportRow(r,d.balanced);if(r.lo<start||r.hi>end)throw Error('Report range mismatch.')}
 if(d.total.lo!==start||d.total.hi!==end||d.months.length===0||d.months[0].lo!==start||d.months.at(-1).hi!==end||d.listings.some(r=>!uuid.test(r.listing_id)||r.lo!==start||r.hi!==end))throw Error('Incomplete report.')
 for(let i=1;i<d.months.length;i++)if(Date.parse(d.months[i].lo)-Date.parse(d.months[i-1].hi)!==86400000)throw Error('Noncontiguous report months.')
 if(new Set(d.listings.map(r=>r.listing_id)).size!==d.listings.length)throw Error('Duplicate listing.')
 for(const key of ['applications','accepted_now','completed','cancelled','inquiries','capacity_days','reserved_days',...(d.balanced?reportMoney:[])]){
  if(d.months.reduce((n,r)=>n+r[key],0)!==d.total[key]||d.listings.reduce((n,r)=>n+r[key],0)!==d.total[key])throw Error('Report totals require reconciliation.')
 }
 if(d.total.views!==null&&(d.months.some(r=>r.views===null)||d.listings.some(r=>r.views===null)||d.months.reduce((n,r)=>n+r.views,0)!==d.total.views||d.listings.reduce((n,r)=>n+r.views,0)!==d.total.views))throw Error('View totals require reconciliation.')
 return d
}
const cell=value=>{
 let text=String(value??'')
 // Neutralize spreadsheet formulas including control/whitespace prefixes.
 if(/^[\s\u0000-\u001f\u007f]*[=+\-@]/.test(text)||/^[\t\r\n]/.test(text))text="'"+text
 return '"'+text.replaceAll('"','""')+'"'
}
export function spreadsheetCsv(rows) {
 return '\uFEFF'+rows.map(row=>row.map(cell).join(',')).join('\r\n')+'\r\n'
}
function centavosAsDecimal(value) {
 const digits = String(value).padStart(3, '0')
 return digits.slice(0, -2) + '.' + digits.slice(-2)
}
export function analyticsCsv(report){
 const d=analyticsData(report,report.start,report.end)
 if(!d.balanced)throw Error('Resolve financial reconciliation before exporting.')
 const headers=['Scope','Listing ID','Listing title','From Manila','Through Manila','Daily signed-in views','New inquiry threads','Applications','Accepted or completed now','Completed now','Cancelled now','Current-cohort conversion percent','Reserved listing-days','Eligible listing-days','Reservation utilization percent','Rent funded PHP','Deposit funded PHP','Rent released PHP','Refunded PHP','Deposit compensation PHP','Financial mode','View coverage starts','Legacy booking count (report scope)']
 const rows=[d.total,...d.months,...d.listings].map(r=>[r.key,r.listing_id,r.title,r.lo,r.hi,r.views??'Unavailable',r.inquiries,r.applications,r.accepted_now,r.completed,r.cancelled,percent(r.accepted_now,r.applications)??'N/A',r.reserved_days,r.capacity_days,percent(r.reserved_days,r.capacity_days)??'N/A',...reportMoney.map(k=>centavosAsDecimal(r[k])),'Simulated secure ledger only',d.view_coverage_start??'Unavailable',d.legacy_bookings])
 return spreadsheetCsv([headers,...rows])
}
export function downloadText(text,name,type='text/plain;charset=utf-8'){
 const url=URL.createObjectURL(new Blob([text],{type})),a=document.createElement('a')
 a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000)
}
