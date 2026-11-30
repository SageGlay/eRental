export function checkoutAttempts(value){
 if(value===null)return []
 if(!Array.isArray(value))throw Error('Invalid checkout history.')
 const ids=new Set()
 for(const a of value){
  if(!a||typeof a.id!=='string'||ids.has(a.id)||!['pending','failed','succeeded','cancelled'].includes(a.status))throw Error('Invalid checkout attempt.')
  ids.add(a.id)
 }
 if(value.filter(a=>['pending','succeeded'].includes(a.status)).length>1)throw Error('Checkout requires reconciliation.')
 return value
}
export function checkoutState(obligation,funded){
 const attempts=checkoutAttempts(obligation.secure_checkout_attempts)
 const active=attempts.find(a=>['pending','succeeded'].includes(a.status))
 if(active?.status==='succeeded'&&!funded||active?.status==='pending'&&funded)throw Error('Checkout requires reconciliation.')
 return funded?'held':active?.status==='pending'?'pending':attempts.some(a=>a.status==='failed')?'failed':'unfunded'
}
