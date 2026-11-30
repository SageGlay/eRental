import test from 'node:test'
import assert from 'node:assert/strict'
import {releaseTotals,reviewReason,evidenceState} from '../../src/lib/secureRelease.js'
const row=(id,kind,amount,paid,released)=>({id,kind,amount_centavos:amount,secure_funding_events:paid?{obligation_id:id,amount_centavos:amount}:null,secure_rental_releases:released?{obligation_id:id,amount_centavos:amount}:null})
test('only released rental funds reduce held balance',()=>assert.deepEqual(releaseTotals([row('r','rental',10025,true,true),row('d','deposit',5000,true,false),row('r2','rental',8000,true,false)]),{funded:23025,released:10025,held:13000,depositHeld:5000}))
test('deposit release and unfunded release rejected',()=>{assert.throws(()=>releaseTotals([row('d','deposit',5000,true,true)]));assert.throws(()=>releaseTotals([row('r','rental',10000,false,true)]))})
test('duplicate or mismatched release rejected',()=>{const r=row('r','rental',100,true,true);assert.throws(()=>releaseTotals([r,r]));assert.throws(()=>releaseTotals([{...r,secure_rental_releases:{obligation_id:'r',amount_centavos:99}}]))})
test('decision reason is mandatory and bounded',()=>{assert.equal(reviewReason(' reviewed '),'reviewed');assert.throws(()=>reviewReason(' '));assert.throws(()=>reviewReason('a'.repeat(1001)))})
test('rejected evidence history preserved without two active versions',()=>{const r={review_status:'rejected',renter_ack_at:'now',owner_confirmed_at:'now'},p={review_status:'pending'};assert.deepEqual(evidenceState([r,p]),{current:p,rejected:[r]});assert.throws(()=>evidenceState([p,p]));assert.throws(()=>evidenceState([{review_status:'approved'}]))})
