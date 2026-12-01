import test from 'node:test'
import assert from 'node:assert/strict'
import {agreementAcceptance,orderedAgreementSchedule} from '../../src/lib/agreementPresentation.js'
test('acceptance display preserves missing and invalid timestamps without inventing a date',()=>{
 assert.deepEqual(agreementAcceptance(null),{label:'Awaiting acceptance',timestamp:null})
 assert.deepEqual(agreementAcceptance('invalid'),{label:'Acceptance timestamp unavailable',timestamp:null})
 const result=agreementAcceptance('2026-12-01T18:00:00Z')
 assert.equal(result.label,'Accepted')
 assert.match(result.timestamp,/Dec 2, 2026/)
 assert.match(result.timestamp,/2:00/)
 assert.match(result.timestamp,/PHT/)
})
test('display orders stored obligations without mutating or recalculating them',()=>{
 const rows=[{id:'r2',installment_no:2,amount_centavos:5000},{id:'d',installment_no:0,amount_centavos:3000},{id:'r1',installment_no:1,amount_centavos:5001}]
 assert.deepEqual(orderedAgreementSchedule(rows).map(o=>o.id),['d','r1','r2'])
 assert.deepEqual(rows.map(o=>o.id),['r2','d','r1'])
 assert.equal(orderedAgreementSchedule(rows)[1].amount_centavos,5001)
})
