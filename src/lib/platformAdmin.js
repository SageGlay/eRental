const natural=n=>Number.isSafeInteger(n)&&n>=0
export const SECTIONS=['overview','accounts','listings','reports','catalog','transactions','audit']
export const COUNTS=['accounts','suspended','verified','visible_listings','listing_reports','user_reports','verification_pending','applications_pending','secure_bookings','disputes','handover_pending','return_pending']
export const AMOUNTS=['funded','released','held','refunded','deducted']
export function reasonText(value,max=1000){
 const text=typeof value==='string'?value.trim():''
 if(!text||text.length>max)throw Error('Enter a reason of up to '+max+' characters.')
 return text
}
export function overviewData(d){
 if(!d||!/^\d{4}-\d{2}-\d{2}$/.test(d.as_of)||typeof d.balanced!=='boolean'||!COUNTS.every(k=>natural(d[k]))||d.suspended>d.accounts||d.verified>d.accounts||!Array.isArray(d.months)||d.months.length!==6)throw Error('Overview requires reconciliation.')
 if(d.months.some((m,i)=>!/^\d{4}-\d{2}-01$/.test(m.month)||!natural(m.registrations)||!natural(m.applications)||!natural(m.listings)||!natural(m.inquiries)||(m.views!==null&&!natural(m.views))||(d.balanced?(!natural(m.rent_funded)||!natural(m.rent_released)):(m.rent_funded!==null||m.rent_released!==null))||i>0&&m.month<=d.months[i-1].month))throw Error('Invalid monthly trend.')
 if(d.balanced?(!AMOUNTS.every(k=>natural(d[k]))||d.funded!==d.released+d.held+d.refunded+d.deducted):!AMOUNTS.every(k=>d[k]===null))throw Error('Overview requires reconciliation.')
 return d
}
export function reviewBalance(r){
 if(!r||typeof r.balanced!=='boolean'||!Array.isArray(r.issues))throw Error('Reconciliation unavailable.')
 if(!r.balanced)return null
 const d=Object.fromEntries(AMOUNTS.map(k=>[k,r[k+'_centavos']]))
 if(!AMOUNTS.every(k=>natural(d[k]))||d.funded!==d.released+d.held+d.refunded+d.deducted)throw Error('Invalid financial total.')
 return d
}
export function allowedActions(section,row,actor,now=Date.now()){
 if(section==='accounts')return row.id===actor||row.administrator?[]:[row.suspended?'reinstate':'suspend']
 if(section==='listings'){
  if(row.owner_id===actor)return []
  if(row.status==='removed'||row.removed_by_admin)return row.restorable&&!row.owner_suspended?['restore']:[]
  return ['unpublish',...(!row.owner_suspended?['quality_needs_changes',...(row.photos>0?['quality_passed']:[])]:[]),...(row.status==='available'&&!row.owner_suspended&&row.photos>0&&row.quality_state==='passed'?['promote']:[]),...(row.promotion_until&&Date.parse(row.promotion_until)>now?['unpromote']:[])]
 }
 if(section==='reports')return row.status==='open'&&actor!==row.reporter_id&&actor!==row.subject_id?['dismissed','substantiated']:[]
 return []
}
export function catalogInput(kind,name,active){
 const value=typeof name==='string'?name.trim():''
 if(!['category','barangay','landmark','amenity'].includes(kind)||value.length<2||value.length>100||typeof active!=='boolean'||kind==='category'&&!/[a-z0-9]/i.test(value))throw Error('Enter a valid directory name (2–100 characters).')
 return {p_kind:kind,p_name:value,p_active:active}
}
