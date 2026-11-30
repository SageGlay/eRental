import test from 'node:test'
import assert from 'node:assert/strict'
import {evaluationArgs} from '../../src/lib/renterEvaluation.js'
const id='12345678-1234-1234-1234-123456789abc'
test('evaluation payload contains only booking and three ratings',()=>{
 assert.deepEqual(evaluationArgs(id,{payment:1,conduct:5,care:4,owner_id:'ignored'}),{p_booking:id,p_payment:1,p_conduct:5,p_care:4})
})
test('reject missing, noninteger, string and out of range ratings',()=>{
 for(const payment of [undefined,null,0,6,2.5,'4',NaN])assert.throws(()=>evaluationArgs(id,{payment,conduct:3,care:3}))
 assert.throws(()=>evaluationArgs(id,{payment:3,conduct:3}))
 assert.throws(()=>evaluationArgs('bad',{payment:3,conduct:3,care:3}))
})
