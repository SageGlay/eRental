import test from 'node:test'
import assert from 'node:assert/strict'
import {createHmac} from 'node:crypto'
import {verifySandboxEvent} from '../../supabase/proposals/sandbox-checkout/verify.mjs'
import {sandboxCallback} from '../../supabase/proposals/sandbox-checkout/handler.mjs'
import {checkoutState} from '../../src/lib/secureCheckout.js'
const secret='test-only-secret-not-for-production-0000',ts=String(Math.floor(Date.now()/1000))
const e={mode:'sandbox',event_id:'12345678-1234-1234-1234-123456789abc',attempt_id:'22345678-1234-1234-1234-123456789abc',outcome:'succeeded',amount_centavos:12345,currency:'PHP'}
const raw=JSON.stringify(e),sign=(body=raw,t=ts)=>createHmac('sha256',secret).update(t+'.'+body).digest('hex')
test('signed callback maps exact amount and identity',async()=>assert.deepEqual(await verifySandboxEvent(raw,sign(),ts,secret),{p_attempt:e.attempt_id,p_event:e.event_id,p_outcome:'succeeded',p_amount:12345,p_currency:'PHP'}))
test('changed body, wrong key and stale timestamps fail',async()=>{
 await assert.rejects(verifySandboxEvent(JSON.stringify({...e,amount_centavos:1}),sign(),ts,secret))
 await assert.rejects(verifySandboxEvent(raw,sign(),ts,'another-test-secret-of-sufficient-length'))
 const old=String(Number(ts)-301);await assert.rejects(verifySandboxEvent(raw,sign(raw,old),old,secret))
})
test('signed non-sandbox or invalid currency/amount rejected',async()=>{
 for(const row of [{...e,mode:'live'},{...e,currency:'USD'},{...e,amount_centavos:0},{...e,amount_centavos:1.5}]){
 const body=JSON.stringify(row);await assert.rejects(verifySandboxEvent(body,sign(body),ts,secret))}
})
const req=(body=raw,sig=sign(body))=>new Request('https://example.invalid',{method:'POST',body,headers:{'x-erental-timestamp':ts,'x-erental-signature':sig}})
const env={ENABLE_ERENTAL_SANDBOX_CALLBACK:'true',ERENTAL_SANDBOX_SECRET:secret}
test('disabled or forged callback never calls database adapter',async()=>{
 let calls=0;const resolve=async()=>{calls++}
 assert.equal((await sandboxCallback(req(),{},resolve)).status,503)
 assert.equal((await sandboxCallback(req(raw,'0'.repeat(64)),env,resolve)).status,400)
 assert.equal(calls,0)
})
test('valid callback calls adapter; uncertain result is not reported as success',async()=>{
 let calls=0
 assert.equal((await sandboxCallback(req(),env,async args=>{assert.equal(args.p_amount,12345);calls++})).status,204)
 assert.equal(calls,1)
 assert.equal((await sandboxCallback(req(),env,async()=>{throw Error('db timeout')})).status,503)
})
test('oversized callback rejected before resolving',async()=>{
 const body='x'.repeat(8193);assert.equal((await sandboxCallback(req(body),env,async()=>assert.fail())).status,413)
})
test('checkout labels distinguish pending, failed, held and inconsistencies',()=>{
 const row=status=>({secure_checkout_attempts:[{id:'a',status}]})
 assert.equal(checkoutState(row('pending'),false),'pending')
 assert.equal(checkoutState(row('failed'),false),'failed')
 assert.equal(checkoutState(row('succeeded'),true),'held')
 assert.throws(()=>checkoutState(row('succeeded'),false))
 assert.throws(()=>checkoutState(row('pending'),true))
})
