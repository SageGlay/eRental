import test from 'node:test'
import assert from 'node:assert/strict'
import {rentalNextStep} from '../../src/lib/rentalNextStep.js'
const b={status:'accepted'}
const s={agreement:{owner_accepted_at:'yes',renter_accepted_at:'yes'},summary:{mutual:true,readyForHandoverReview:false},obligations:[]}
test('unavailable or failed data never suggests funding',()=>{
 for(const state of [null,{failed:true}])assert.equal(rentalNextStep(b,state,false).stage,'unavailable')
})
test('review and settlement take precedence over payment guidance',()=>{
 for(const gate of ['disputed','cancelling'])assert.equal(rentalNextStep(b,{...s,[gate]:true},false).stage,'review')
 assert.equal(rentalNextStep(b,{...s,settlement:{negotiated:true}},false).stage,'closed')
 assert.match(rentalNextStep(b,{...s,settlement:{negotiated:true}},false).detail,/does not establish physical return/)
})
test('booking and agreement next actions distinguish roles',()=>{
 assert.match(rentalNextStep({status:'pending'},s,false).detail,/owner needs/)
 assert.match(rentalNextStep(b,{agreement:null},true).detail,/Prepare and publish/)
 assert.match(rentalNextStep(b,{...s,agreement:{owner_accepted_at:'yes'},summary:{mutual:false}},true).detail,/other participant/)
 assert.match(rentalNextStep(b,{...s,agreement:{owner_accepted_at:'yes'},summary:{mutual:false}},false).detail,/acknowledge/)
})
test('pending checkout never appears as confirmed funding',()=>{
 const pending={...s,obligations:[{kind:'deposit',secure_checkout_attempts:[{status:'pending'}]}]}
 assert.equal(rentalNextStep(b,pending,false).title,'Initial checkout pending')
 assert.match(rentalNextStep(b,s,true).detail,/renter needs/)
 assert.match(rentalNextStep(b,{...s,summary:{mutual:true,readyForHandoverReview:true}},false).detail,/does not establish receipt/)
})
