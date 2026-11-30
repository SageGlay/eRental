// Example staging-only runtime entrypoint. Not deployed or configured.
import {sandboxCallback} from './handler.mjs'
const env={
 ENABLE_ERENTAL_SANDBOX_CALLBACK:Deno.env.get('ENABLE_ERENTAL_SANDBOX_CALLBACK'),
 ERENTAL_SANDBOX_SECRET:Deno.env.get('ERENTAL_SANDBOX_SECRET'),
}
Deno.serve(request=>sandboxCallback(request,env,async args=>{
 const url=Deno.env.get('SUPABASE_URL'),key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
 if(!url||!key)throw Error('Missing server configuration')
 const response=await fetch(url+'/rest/v1/rpc/resolve_sandbox_checkout',{
  method:'POST',headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(args),signal:AbortSignal.timeout(10000)
 })
 if(!response.ok)throw Error('Reconciliation required')
}))
