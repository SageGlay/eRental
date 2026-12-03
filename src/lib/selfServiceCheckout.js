// Public build flag controls presentation only; the server has independent
// activation, authentication and authorization. Never include service secrets.
export async function completeSandboxCheckout(client,config,attemptId,outcome,signal){
 if(!['succeeded','failed'].includes(outcome)||typeof attemptId!=='string')throw Error('Invalid checkout request')
 const {data,error}=await client.auth.getSession()
 if(error||!data?.session?.access_token)throw Object.assign(Error('Checkout not confirmed'),{reason:'session'})
 if(signal?.aborted||!config?.url||!config?.key)throw Error('Checkout not confirmed')
 const r=await fetch(config.url+'/functions/v1/sandbox-self-service',{
  method:'POST',headers:{apikey:config.key,Authorization:'Bearer '+data.session.access_token,'Content-Type':'application/json'},
  body:JSON.stringify({attempt_id:attemptId,outcome}),signal,credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'
 })
 if(r.status===401)throw Object.assign(Error('Checkout not confirmed'),{reason:'session'})
 const response=await r.json()
 if(!r.ok||response?.status!==outcome){
  const reason=r.status===503&&response?.error==='Simulator disabled'?'disabled':undefined
  throw Object.assign(Error('Checkout not confirmed'),{reason})
 }
 // The caller must reload authoritative reconciled funding records.
}
