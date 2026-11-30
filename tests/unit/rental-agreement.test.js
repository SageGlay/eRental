import test from 'node:test'
import assert from 'node:assert/strict'
import {rentalProgress,validateAgreementPdf} from '../../src/lib/rentalAgreement.js'
test('both parties and both handover stages are required',()=>{
 const a={owner_accepted_at:'now',renter_accepted_at:null}
 assert.equal(rentalProgress(a,[]).canComplete,false)
 a.renter_accepted_at='now'
 assert.equal(rentalProgress(a,[{stage:'check_in'}]).canComplete,false)
 assert.equal(rentalProgress(a,[{stage:'check_in'},{stage:'check_out'}]).canComplete,true)
})
test('PDF signature and size checks',async()=>{
 await validateAgreementPdf(new Blob(['%PDF-test'],{type:'application/pdf'}))
 await assert.rejects(()=>validateAgreementPdf(new Blob(['not pdf'],{type:'application/pdf'})))
 await assert.rejects(()=>validateAgreementPdf(new Blob(['%PDF-test'],{type:'text/plain'})))
 await assert.rejects(()=>validateAgreementPdf({type:'application/pdf',size:5242881}))
})
