export function releaseTotals(rows){
 let funded=0,released=0,depositHeld=0
 const ids=new Set()
 for(const o of rows){
  const f=o.secure_funding_events,r=o.secure_rental_releases
  const funds=Array.isArray(f)?f:f?[f]:[],releases=Array.isArray(r)?r:r?[r]:[]
  if(ids.has(o.id)||!['rental','deposit'].includes(o.kind)||funds.length>1||releases.length>1)throw Error('Release records need reconciliation.')
  ids.add(o.id)
  const amount=Number(o.amount_centavos)
  if(!Number.isSafeInteger(amount)||amount<=0)throw Error('Invalid amount.')
  if(funds.length){if(funds[0].obligation_id!==o.id||Number(funds[0].amount_centavos)!==amount)throw Error('Invalid funding.');funded+=amount;if(o.kind==='deposit')depositHeld+=amount}
  if(releases.length){if(o.kind!=='rental'||!funds.length||releases[0].obligation_id!==o.id||Number(releases[0].amount_centavos)!==amount)throw Error('Invalid release.');released+=amount}
 }
 if(!Number.isSafeInteger(funded))throw Error('Invalid total.')
 return {funded,released,held:funded-released,depositHeld}
}
export function reviewReason(value){
 const reason=typeof value==='string'?value.trim():''
 if(!reason||reason.length>1000)throw Error('Enter a reason of up to 1,000 characters.')
 return reason
}
export function evidenceState(rows){
 if(!Array.isArray(rows))throw Error('Invalid evidence history.')
 const active=rows.filter(h=>h.review_status!=='rejected')
 if(active.length>1||rows.some(h=>!['pending','approved','rejected'].includes(h.review_status)||h.review_status!=='pending'&&(!h.renter_ack_at||!h.owner_confirmed_at)))throw Error('Evidence history requires reconciliation.')
 return {current:active[0]||null,rejected:rows.filter(h=>h.review_status==='rejected')}
}
