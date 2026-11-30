// Sandbox fixture protocol ONLY. Not a PayMongo or other provider webhook.
const encoder=new TextEncoder()
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export async function verifySandboxEvent(body,signature,timestamp,secret,now=Date.now()){
 if(typeof secret!=='string'||encoder.encode(secret).length<32||typeof body!=='string'||encoder.encode(body).length>8192||
 typeof timestamp!=='string'||!/^\d{10}$/.test(timestamp)||Math.abs(Math.floor(now/1000)-Number(timestamp))>300||
 typeof signature!=='string'||!/^\w{64}$/.test(signature)||!/^[0-9a-f]{64}$/i.test(signature))throw Error('Invalid callback.')
 const key=await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['verify'])
 const bytes=Uint8Array.from(signature.match(/../g),h=>parseInt(h,16))
 if(!await crypto.subtle.verify('HMAC',key,bytes,encoder.encode(timestamp+'.'+body)))throw Error('Invalid callback signature.')
 let e
 try{e=JSON.parse(body)}catch{throw Error('Invalid event.')}
 if(!e||e.mode!=='sandbox'||!uuid.test(e.event_id)||!uuid.test(e.attempt_id)||!['succeeded','failed'].includes(e.outcome)||
 e.currency!=='PHP'||!Number.isSafeInteger(e.amount_centavos)||e.amount_centavos<1||e.amount_centavos>999999999999)throw Error('Invalid event.')
 return {p_attempt:e.attempt_id,p_event:e.event_id,p_outcome:e.outcome,p_amount:e.amount_centavos,p_currency:e.currency}
}
