// Pure request handler; injected adapters permit deterministic unit tests.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export async function selfServiceCheckout(request,env,authenticate,complete){
 const origin=request.headers.get('origin')
 const allowed=(env.ERENTAL_SANDBOX_ALLOWED_ORIGINS||'').split(',').map(s=>s.trim()).filter(Boolean)
 const headers={'Cache-Control':'no-store','Content-Type':'application/json','Vary':'Origin'}
 if(origin&&allowed.includes(origin)){
  headers['Access-Control-Allow-Origin']=origin
  headers['Access-Control-Allow-Methods']='POST, OPTIONS'
  headers['Access-Control-Allow-Headers']='authorization, apikey, content-type, x-client-info'
 }
 const reply=(status,body)=>new Response(JSON.stringify(body),{status,headers})
 if(origin&&!allowed.includes(origin))return reply(403,{error:'Checkout unavailable'})
 if(request.method==='OPTIONS')return new Response(null,{status:204,headers})
 if(env.ENABLE_ERENTAL_SELF_SERVICE_SANDBOX!=='true')return reply(503,{error:'Simulator disabled'})
 if(request.method!=='POST')return reply(405,{error:'Method not allowed'})
 const token=request.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1]
 if(!token||token.length>8192)return reply(401,{error:'Sign in required'})
 if(!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')||''))return reply(400,{error:'Invalid checkout request'})
 let input
 const reader=request.body?.getReader()
 if(!reader)return reply(400,{error:'Invalid checkout request'})
 try{
  let size=0;const chunks=[]
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength
   if(size>1024){await reader.cancel();return reply(413,{error:'Invalid checkout request'})}
   chunks.push(value)
  }
  const bytes=new Uint8Array(size);let offset=0
  for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}
  input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
 }catch{return reply(400,{error:'Invalid checkout request'})}
 finally{reader.releaseLock()}
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==2||
  typeof input.attempt_id!=='string'||!uuid.test(input.attempt_id)||!['succeeded','failed'].includes(input.outcome))
 return reply(400,{error:'Invalid checkout request'})
 let actor
 try{actor=await authenticate(token)}catch{return reply(503,{error:'Authentication unavailable'})}
 if(!actor||typeof actor.id!=='string'||!uuid.test(actor.id)||typeof actor.session_id!=='string'||!uuid.test(actor.session_id)||actor.role!=='authenticated'||actor.is_anonymous===true)
 return reply(401,{error:'Sign in required'})
 try{
  const status=await complete({p_actor:actor.id,p_session:actor.session_id,p_attempt:input.attempt_id,p_outcome:input.outcome})
  if(status!==input.outcome)throw Error('Unconfirmed')
  return reply(200,{status})
 }catch{return reply(409,{error:'Checkout not confirmed. Refresh before retrying.'})}
}
