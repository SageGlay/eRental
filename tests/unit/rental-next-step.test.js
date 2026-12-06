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

const funded={...s,summary:{mutual:true,readyForHandoverReview:true}}
const pendingRow={review_status:'pending',renter_ack_at:null,owner_confirmed_at:null}
const approvedRow={review_status:'approved',renter_ack_at:'yes',owner_confirmed_at:'yes'}
const evidence=(row=null,returned=null,extra={})=>({handover:{row,rejected:[],hold:null,eligibility:{status:'open'}},returns:{approved:row?.review_status==='approved',returnRecord:returned,cancellation:null},disputes:[],...extra})
const next=(l,owner=false)=>rentalNextStep(b,funded,owner,false,l)
test('handover and return use confirmed evidence, not calendar or payment assumptions',()=>{
 assert.equal(next(null).stage,'unavailable')
 assert.equal(next(evidence()).title,'Handover evidence required')
 assert.equal(next(evidence(pendingRow)).title,'Awaiting renter acknowledgment')
 assert.equal(next(evidence({...pendingRow,renter_ack_at:'yes'})).title,'Awaiting owner confirmation')
 assert.equal(next(evidence({...pendingRow,renter_ack_at:'yes',owner_confirmed_at:'yes'})).title,'Awaiting handover review')
 assert.equal(next(evidence(approvedRow)).stage,'active')
 assert.equal(next(evidence(approvedRow,{renter_response:null})).stage,'return')
 assert.equal(next(evidence(approvedRow,{renter_response:'accept'})).stage,'settlement')
 assert.equal(next(evidence(approvedRow,{renter_response:'dispute'})).stage,'review')
})
test('conflicts, holds, disputes and cancellation cannot imply an active rental',()=>{
 assert.equal(next(evidence(approvedRow,null,{returns:{approved:false}})).stage,'unavailable')
 assert.equal(next(evidence(null,null,{handover:{failed:true}})).stage,'unavailable')
 assert.equal(next(evidence(approvedRow,null,{disputes:null})).stage,'unavailable')
 assert.equal(next(evidence(approvedRow,null,{handover:{row:approvedRow,hold:{reason:'review'}}})).stage,'review')
 assert.equal(next(evidence(approvedRow,null,{disputes:[{status:'open'}]})).stage,'review')
 assert.equal(next(evidence(null,null,{returns:{approved:false,cancellation:{}}})).stage,'review')
})
test('return instructions differ for owner and renter',()=>{
 const l=evidence(approvedRow,{renter_response:null})
 assert.match(next(l,true).detail,/renter needs/)
 assert.match(next(l,false).detail,/Review the return evidence/)
})

test('initial funding does not grant physical handover eligibility',()=>{
 const l=evidence()
 l.handover.eligibility={status:'scheduled',opens_on:'2028-02-29'}
 assert.deepEqual(next(l,true),{stage:'handover',title:'Handover scheduled',detail:'Initial funding is confirmed. Handover opens on',date:'2028-02-29'})
 for(const [status,title] of [['ended','Handover dates ended'],['requirements','Handover requirements pending'],['unknown','Handover eligibility pending']]){
  l.handover.eligibility={status}
  assert.equal(next(l,true).title,title)
 }
 l.handover.eligibility={status:'paused'}
 assert.equal(next(l,true).stage,'review')
})

test('a closed handover window does not hide recorded administrator review',()=>{
 const l=evidence({...pendingRow,renter_ack_at:'yes',owner_confirmed_at:'yes'})
 l.handover.eligibility={status:'ended'}
 assert.equal(next(l,true).title,'Awaiting handover review')
})

test('an acknowledged return before its end date explains the settlement wait',()=>{
 const lifecycle=evidence(approvedRow,{renter_response:'accept'})
 const booking={...b,end_date:'2026-12-07'}
 const early=rentalNextStep(booking,funded,true,false,lifecycle,'2026-12-06')
 assert.deepEqual(early,{stage:'settlement',title:'Awaiting rental end date',detail:'Return acknowledged. Settlement cannot be finalized before',date:'2026-12-07'})
 assert.equal(rentalNextStep(booking,funded,false,false,lifecycle,'2026-12-07').title,'Awaiting settlement review')
 assert.match(rentalNextStep(booking,funded,false,false,lifecycle,'2026-12-07').detail,/independent administrator/)
})
