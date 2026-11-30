const count=n=>Number.isSafeInteger(n)&&n>=0
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function dashboardData(data,role){
 if(!data||data.role!==role||!['owner','renter'].includes(role)||typeof data.reconcile!=='boolean'||!Array.isArray(data.recent)||data.recent.length>8)throw Error('Invalid dashboard')
 for(const key of ['pending','current','confirmed','eligible_listings','occupied_listings','unscheduled'])if(!count(data[key]))throw Error('Invalid count')
 if(data.current>data.confirmed||data.occupied_listings>data.eligible_listings||data.unscheduled>data.confirmed)throw Error('Inconsistent dashboard')
 for(const key of ['collected_centavos','outstanding_centavos','overdue_centavos'])if(data.reconcile?data[key]!==null:!count(data[key]))throw Error('Invalid financial total')
 if(!data.reconcile&&data.overdue_centavos>data.outstanding_centavos)throw Error('Invalid overdue total')
 if(data.recent.some(r=>!uuid.test(r.id)||!['pending','accepted','rejected','cancelled','completed'].includes(r.status)))throw Error('Invalid recent booking')
 return data
}
export function occupancy(data){
 return data.eligible_listings===0?null:Math.round(data.occupied_listings*1000/data.eligible_listings)/10
}
