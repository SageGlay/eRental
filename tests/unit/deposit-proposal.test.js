import test from 'node:test'
import assert from 'node:assert/strict'
import {depositProposal} from '../../src/lib/depositProposal.js'
test('deposit proposal uses exact centavos and preserves zero/full deduction',()=>{
 assert.deepEqual(depositProposal(10001,2500),{deposit:10001,claim:2500,remainder:7501})
 assert.equal(depositProposal(10001,0).remainder,10001)
 assert.equal(depositProposal(10001,10001).remainder,0)
 assert.equal(depositProposal(0,0).remainder,0)
})
test('invalid and missing proposal data cannot imply an approved amount',()=>{
 for(const [deposit,claim] of [[100,null],[100,101],[100,-1],[100,1.1],[100,'1'],[-1,0],[NaN,0]])assert.equal(depositProposal(deposit,claim),null)
})
