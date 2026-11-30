import test from 'node:test'
import assert from 'node:assert/strict'
import {DEFAULT_PREFERENCES,parsePreferences,togglePreference,preferenceArgs} from '../../src/lib/notificationPreferences.js'
test('email defaults off',()=>assert.deepEqual(preferenceArgs(DEFAULT_PREFERENCES),{p_email:0,p_revision:0}))
test('independent email category toggles',()=>{
 const a=togglePreference(DEFAULT_PREFERENCES,1,true)
 const b=togglePreference(a,8,true)
 assert.deepEqual(togglePreference(b,1,false),{email_mask:8,revision:0})
 assert.equal(DEFAULT_PREFERENCES.email_mask,0)
})
test('all categories selected',()=>{
 let p=DEFAULT_PREFERENCES
 for(const bit of [1,2,4,8])p=togglePreference(p,bit,true)
 assert.equal(p.email_mask,15)
})
test('invalid masks and revision rejected',()=>{
 for(const p of [{email_mask:16,revision:0},{email_mask:-1,revision:0},{email_mask:'1',revision:0},{email_mask:0,revision:-1}])assert.throws(()=>parsePreferences(p))
 assert.throws(()=>togglePreference(DEFAULT_PREFERENCES,3,true))
 assert.throws(()=>togglePreference(DEFAULT_PREFERENCES,1,'yes'))
})
test('save payload is email only',()=>assert.deepEqual(preferenceArgs({email_mask:5,revision:4,user_id:'ignored',phone:'ignored',sms_mask:15}),{p_email:5,p_revision:4}))
