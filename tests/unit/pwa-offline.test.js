import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
const source=readFileSync(new URL('../../public/sw.js',import.meta.url),'utf8')
function harness(fetcher){
  const handlers={}
  vm.runInNewContext(source,{self:{location:{origin:'https://erental.example'},addEventListener:(name,fn)=>{handlers[name]=fn}},URL,Response,fetch:fetcher})
  const request=(overrides={})=>{let response;handlers.fetch({request:{method:'GET',mode:'navigate',url:'https://erental.example/rentals/private',...overrides},respondWith:p=>{response=p}});return response}
  return {request,handlers}
}
test('online navigation passes through original response including server errors',async()=>{for(const status of [200,403,500]){const original=new Response('server',{status});const h=harness(async()=>original);assert.equal(await h.request(),original)}})
test('offline navigation returns static 503 without reflecting sensitive URL',async()=>{const h=harness(async()=>{throw Error('offline')});const response=await h.request({url:'https://erental.example/rentals/secret?token=secret-value'});assert.equal(response.status,503);assert.equal(response.headers.get('cache-control'),'no-store');assert.ok(response.headers.get('content-security-policy').includes("default-src 'none'"));const html=await response.text();assert.ok(html.includes('offline'));assert.ok(!html.includes('secret-value'));assert.ok(!html.includes('/rentals/secret'));assert.ok(html.includes('No payment or other action has been queued'))})
test('writes, resources, cross-origin navigation and API requests are not intercepted',()=>{let calls=0;const h=harness(async()=>{calls++;return new Response('unexpected')});for(const request of [{method:'POST'},{method:'DELETE'},{mode:'cors'},{mode:'same-origin'},{mode:'no-cors'},{url:'https://storage.example/private'}])assert.equal(h.request(request),undefined);assert.equal(calls,0)})
test('no background sync, cache or forced activation handlers',()=>{const h=harness(async()=>new Response('ok'));assert.deepEqual(Object.keys(h.handlers),['fetch']);assert.doesNotMatch(source,/caches\.|indexedDB|skipWaiting|clients\.claim/)} )
