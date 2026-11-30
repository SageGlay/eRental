import test from 'node:test'
import assert from 'node:assert/strict'
import {paymentReviewArgs} from '../../src/lib/paymentProof.js'
const b='12345678-1234-1234-1234-123456789abc',p='22345678-1234-1234-1234-123456789abc'
test('confirmation sends only authorized operation inputs, not payment amount',()=>assert.deepEqual(paymentReviewArgs(b,p,'confirmed',' '),{p_booking:b,p_proof:p,p_decision:'confirmed',p_note:null}))
test('rejection requires a bounded nonblank reason',()=>{
 assert.equal(paymentReviewArgs(b,p,'rejected',' test proof invalid ').p_note,'test proof invalid')
 for(const n of ['','   ','x'.repeat(501)])assert.throws(()=>paymentReviewArgs(b,p,'rejected',n))
})
test('invalid IDs and decisions rejected',()=>{
 assert.throws(()=>paymentReviewArgs('bad',p,'confirmed',''))
 assert.throws(()=>paymentReviewArgs(b,p,'paid',''))
})
