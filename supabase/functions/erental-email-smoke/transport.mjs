// No live recipients or user data are accepted in this test-only transport.
const fixtures = Object.freeze({delivered:'delivered@resend.dev',bounced:'bounced@resend.dev',complained:'complained@resend.dev'})
const subjects = Object.freeze({payment:'Payment reminder',contract:'Rental agreement update',settlement:'Settlement update',inquiry:'Rental inquiry'})
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function emailPayload(scenario, category) {
  if (!Object.hasOwn(fixtures,scenario) || !Object.hasOwn(subjects,category)) throw Error('Invalid test fixture')
  const title=subjects[category]
  return {from:'eRental <onboarding@resend.dev>',to:[fixtures[scenario]],subject:'eRental TEST — '+title,text:`${title}\nThis is a synthetic eRental notification test. No rental, payment or personal data is included. No action is required.`,html:`<!doctype html><html lang="en"><body style="background:#eee9df;color:#1b2632;font:16px Arial,sans-serif"><div style="max-width:540px;margin:24px auto;background:white;padding:24px"><h1 style="background:#2c3b4d;color:#ffb162;padding:18px">eRental</h1><h2>${title}</h2><p>This is a synthetic notification test. No rental, payment or personal data is included. No action is required.</p><p style="color:#555">Academic prototype · TEST ONLY</p></div></body></html>`}
}
export async function sendTestEmail({apiKey,scenario='delivered',category='payment',requestId,fetcher=fetch,sleep=ms=>new Promise(r=>setTimeout(r,ms))}) {
  if (typeof apiKey!=='string'||!apiKey.trim()) return {status:'not_configured',attempts:0}
  if (!uuid.test(requestId)) throw Error('Invalid request ID')
  const body=JSON.stringify(emailPayload(scenario,category)), key=`erental-test-v1/${requestId}/${scenario}/${category}`
  for(let attempt=1;attempt<=3;attempt++) {
    let response
    try { response=await fetcher('https://api.resend.com/emails',{method:'POST',redirect:'error',headers:{Authorization:`Bearer ${apiKey}`,'Content-Type':'application/json','Idempotency-Key':key},body,signal:AbortSignal.timeout(8000)}) } catch { if(attempt===3)return {status:'unknown',attempts:attempt};await sleep(attempt*1000);continue }
    if(response.ok){let data;try{data=await response.json()}catch{return {status:'unknown',attempts:attempt}};return uuid.test(data?.id)?{status:'accepted',providerId:data.id,attempts:attempt}:{status:'unknown',attempts:attempt}}
    if(response.status===429||response.status>=500){if(attempt===3)return {status:'retry_exhausted',httpStatus:response.status,attempts:attempt};const delay=response.headers.get('retry-after');const seconds=delay===null?attempt: Number(delay);if(!Number.isFinite(seconds)||seconds>5)return {status:'retry_later',httpStatus:response.status,attempts:attempt};await sleep(Math.max(1,seconds)*1000);continue}
    // Never surface provider response bodies, which may contain private information.
    return {status:response.status===409?'conflict':'rejected',httpStatus:response.status,attempts:attempt}
  }
}
// A dedicated, high-entropy smoke-test token; never use a database service key.
async function authorized(expected, supplied) {
  if(typeof expected!=='string'||expected.length<32||expected.length>128||typeof supplied!=='string'||supplied.length!==expected.length)return false
  const enc=new TextEncoder()
  const [a,b]=await Promise.all([expected,supplied].map(s=>crypto.subtle.digest('SHA-256',enc.encode(s))))
  const x=new Uint8Array(a),y=new Uint8Array(b)
  let diff=0
  for(let i=0;i<x.length;i++)diff|=x[i]^y[i]
  return diff===0
}
export function makeHandler({testToken,apiKey,fetcher=fetch,sleep}) {
  const reply=(status,data)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}})
  return async req=>{
    if(req.method!=='POST')return reply(405,{error:'method_not_allowed'})
    if(!await authorized(testToken,req.headers.get('x-erental-test-token')))return reply(403,{error:'forbidden'})
    let input;try{const raw=await req.text();if(raw.length>512)throw Error();input=JSON.parse(raw)}catch{return reply(400,{error:'invalid_body'})}
    if(!input||Object.keys(input).some(k=>!['scenario','category','requestId'].includes(k))||!uuid.test(input.requestId)||!Object.hasOwn(fixtures,input.scenario)||!Object.hasOwn(subjects,input.category))return reply(400,{error:'invalid_fixture'})
    const result=await sendTestEmail({apiKey,...input,fetcher,sleep});return reply(result.status==='accepted'?200:result.status==='not_configured'?503:502,{mode:'test_only',...result})
  }
}
