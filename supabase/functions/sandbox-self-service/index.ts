// Local-tested candidate; disabled unless explicitly enabled by server configuration.
import {selfServiceCheckout} from './handler.mjs'
Deno.serve(request=>selfServiceCheckout(request,{
 ENABLE_ERENTAL_SELF_SERVICE_SANDBOX:Deno.env.get('ENABLE_ERENTAL_SELF_SERVICE_SANDBOX'),
 ERENTAL_SANDBOX_ALLOWED_ORIGINS:Deno.env.get('ERENTAL_SANDBOX_ALLOWED_ORIGINS')
},async token=>{
 const url=Deno.env.get('SUPABASE_URL'),key=Deno.env.get('SUPABASE_ANON_KEY')
 if(!url||!key)throw Error('Missing authentication configuration')
 const r=await fetch(url+'/auth/v1/user',{headers:{apikey:key,Authorization:'Bearer '+token},signal:AbortSignal.timeout(10000)})
 if(r.status===401||r.status===403)return null
 if(!r.ok)throw Error('Auth unavailable')
 const user=await r.json()
 // The claim is used only after Auth has validated this exact token.
 try{
  const payload=token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')
  const claims=JSON.parse(atob(payload.padEnd(Math.ceil(payload.length/4)*4,'=')))
  if(claims.sub!==user.id||typeof claims.session_id!=='string')return null
  return {...user,session_id:claims.session_id}
 }catch{return null}
},async args=>{
 const url=Deno.env.get('SUPABASE_URL'),key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
 if(!url||!key)throw Error('Missing server configuration')
 const r=await fetch(url+'/rest/v1/rpc/complete_self_service_sandbox',{
  method:'POST',headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},
  body:JSON.stringify(args),signal:AbortSignal.timeout(10000)
 })
 if(!r.ok)throw Error('Checkout not confirmed')
 return await r.json()
}))
