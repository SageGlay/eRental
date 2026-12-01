import test from 'node:test'
import assert from 'node:assert/strict'
import {selfServiceCheckout} from '../../supabase/proposals/sandbox-self-service/handler.mjs'
const actor='11111111-1111-4111-8111-111111111111',attempt='22222222-2222-4222-8222-222222222222'
const env={ENABLE_ERENTAL_SELF_SERVICE_SANDBOX:'true',ERENTAL_SANDBOX_ALLOWED_ORIGINS:'https://example.test'}
const body={attempt_id:attempt,outcome:'succeeded'}
const req=(input=body,token='test-token',origin='https://example.test',method='POST')=>new Request('https://example.invalid',{method,headers:{Origin:origin,Authorization:'Bearer '+token,'Content-Type':'application/json'},...(method==='POST'?{body:JSON.stringify(input)}:{})})
const session='33333333-3333-4333-8333-333333333333'
const user=async()=>({id:actor,session_id:session,role:'authenticated',is_anonymous:false})
test('disabled simulator and disallowed origins do not authenticate or mutate',async()=>{
 const never=async()=>assert.fail('adapter called')
 assert.equal((await selfServiceCheckout(req(),{},never,never)).status,403)
 assert.equal((await selfServiceCheckout(req(),{...env,ENABLE_ERENTAL_SELF_SERVICE_SANDBOX:'false'},never,never)).status,503)
 assert.equal((await selfServiceCheckout(req(body,'token','https://evil.test'),env,never,never)).status,403)
 assert.equal((await selfServiceCheckout(req(body,'token','https://example.test','OPTIONS'),env,never,never)).status,204)
})
test('rejects forged identity, amount, live mode, invalid outcome and oversized body',async()=>{
 const never=async()=>assert.fail('adapter called')
 for(const extra of [{p_actor:actor},{amount_centavos:1},{mode:'live'},{outcome:'paid'},{attempt_id:'x'}]){
  assert.equal((await selfServiceCheckout(req({...body,...extra}),env,never,never)).status,400)
 }
 assert.equal((await selfServiceCheckout(req({...body,extra:'x'.repeat(2000)}),env,never,never)).status,413)
})
test('invalid or anonymous user never reaches resolver',async()=>{
 for(const identity of [null,{id:actor,role:'anon'},{id:actor,role:'authenticated'},{id:actor,session_id:session,role:'authenticated',is_anonymous:true}]){
  assert.equal((await selfServiceCheckout(req(),env,async()=>identity,async()=>assert.fail())).status,401)
 }
})
test('only verified adapter identity and allowed outcome reach resolver',async()=>{
 for(const outcome of ['succeeded','failed']){
  const r=await selfServiceCheckout(req({...body,outcome}),env,user,async args=>{
   assert.deepEqual(args,{p_actor:actor,p_session:session,p_attempt:attempt,p_outcome:outcome})
   return outcome
  })
  assert.equal(r.status,200);assert.deepEqual(await r.json(),{status:outcome})
  assert.equal(r.headers.get('access-control-allow-origin'),'https://example.test')
  assert.equal(r.headers.get('cache-control'),'no-store')
 }
})
test('resolver denial, uncertainty or mismatched result never claims success',async()=>{
 for(const complete of [async()=>{throw Error('private database detail')},async()=> 'failed']){
  const r=await selfServiceCheckout(req(),env,user,complete)
  assert.equal(r.status,409);assert.match((await r.json()).error,/not confirmed/)
 }
})
