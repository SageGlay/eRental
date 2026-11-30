import test from 'node:test'
import assert from 'node:assert/strict'
import {validateHandoverPhoto,handoverStatus,handoverPath,HANDOVER_CODE,MAX_PHOTO_BYTES} from '../../src/lib/secureHandover.js'
const b='12345678-1234-1234-1234-123456789abc',h='22345678-1234-1234-1234-123456789abc'
test('JPEG header accepted',async()=>await validateHandoverPhoto(new Blob([Uint8Array.of(255,216,255,217)],{type:'image/jpeg'})))
test('wrong type or forged header refused',async()=>{
 await assert.rejects(validateHandoverPhoto(new Blob(['fake'],{type:'image/jpeg'})))
 await assert.rejects(validateHandoverPhoto(new Blob([Uint8Array.of(255,216,255,217)],{type:'image/png'})))
})
test('missing and oversized photos refused',async()=>{
 await assert.rejects(validateHandoverPhoto(null))
 await assert.rejects(validateHandoverPhoto({type:'image/jpeg',size:MAX_PHOTO_BYTES+1}))
})
test('private object path requires two UUID references',()=>{
 assert.equal(handoverPath(b,h),b+'/'+h+'.jpg')
 assert.throws(()=>handoverPath('../other',h));assert.equal(HANDOVER_CODE.test('123456'),false)
})
test('handover readiness requires both acknowledgments',()=>{
 assert.equal(handoverStatus(null),'not_submitted')
 assert.equal(handoverStatus({}),'awaiting_renter')
 assert.equal(handoverStatus({renter_ack_at:'now'}),'awaiting_owner')
 assert.equal(handoverStatus({renter_ack_at:'now',owner_confirmed_at:'now'}),'awaiting_admin')
 assert.throws(()=>handoverStatus({owner_confirmed_at:'now'}))
})
