// Nondeployed proposal. Move into an isolated staging Edge Function only after
// SQL rehearsal, reviewed configuration, and explicit authorization.
import {verifySandboxEvent} from './verify.mjs'
export async function sandboxCallback(request,env,resolve){
 if(env.ENABLE_ERENTAL_SANDBOX_CALLBACK!=='true')return new Response('Disabled',{status:503})
 if(request.method!=='POST')return new Response('Method not allowed',{status:405})
 // Bound the body even for a request without Content-Length.
 const reader=request.body?.getReader()
 if(!reader)return new Response('Invalid callback',{status:400})
 let size=0;const parts=[]
 try{
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength
   if(size>8192){await reader.cancel();return new Response('Too large',{status:413})}
   parts.push(value)
  }
  const bytes=new Uint8Array(size);let offset=0
  for(const p of parts){bytes.set(p,offset);offset+=p.byteLength}
  const body=new TextDecoder('utf-8',{fatal:true}).decode(bytes)
  const args=await verifySandboxEvent(body,request.headers.get('x-erental-signature'),request.headers.get('x-erental-timestamp'),env.ERENTAL_SANDBOX_SECRET)
  try{await resolve(args)}catch{return new Response('Reconciliation required',{status:503})}
  return new Response(null,{status:204})
 }catch{return new Response('Invalid callback',{status:400})}
 finally{reader.releaseLock()}
}
