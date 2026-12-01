export const CASE_CATEGORIES={owner_no_show:'Owner no-show',renter_no_show:'Renter no-show',missing_item:'Missing item',damage:'Damage claim',nonreturn:'Item not returned',overdue_installment:'Overdue installment',failed_checkout:'Failed or uncertain checkout',handover:'Handover disagreement',refund:'Refund problem',other:'Other transaction problem'}
export const DISPUTE_BUCKET='secure-dispute-photos'
export function caseNote(input){
 const note=typeof input==='string'?input.trim():''
 if(!note||note.length>2000)throw Error('Enter a statement of up to 2,000 characters.')
 return note
}
export function reviewAvailable(row,actor,now=Date.now()){
 const p=row?.proposal
 return Boolean(p&&p.reviewer_id!==actor&&row.status==='proposed'&&row.balanced===true&&Number.isFinite(Date.parse(p.review_after))&&Date.parse(p.review_after)<=now&&(!['refund_no_transfer','terminate_mutual'].includes(p.action)||row.pending_attempts===0)&&(p.action!=='terminate_mutual'||row.consent_count===2))
}
export function paymentTiming(dueDate,funded,today){
 const valid=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s
 if(!valid(dueDate)||!valid(today))throw Error('Invalid payment date.')
 return funded?'funded':dueDate<today?'overdue':dueDate===today?'due_today':'upcoming'
}
