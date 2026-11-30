import test from 'node:test'
import assert from 'node:assert/strict'
import {DEFAULT_PREFERENCES,parsePreferences,togglePreference,preferenceArgs} from '../../src/lib/notificationPreferences.js'
test('external channels default to opted out',()=>assert.deepEqual(preferenceArgs(DEFAULT_PREFERENCES),{p_email:0,p_sms:0,p_revision:0}))
test('separate channel and category toggles preserve other choices',()=>{
 const a=togglePreference(DEFAULT_PREFERENCES,'email_mask',1,true)
 const b=togglePreference(a,'sms_mask',8,true)
 const c=togglePreference(b,'email_mask',2,true)
 assert.deepEqual(c,{email_mask:3,sms_mask:8,revision:0})
 assert.deepEqual(togglePreference(c,'email_mask',1,false),{email_mask:2,sms_mask:8,revision:0})
 assert.equal(DEFAULT_PREFERENCES.email_mask,0)
})
test('all four categories can be selected independently',()=>{
 let p=DEFAULT_PREFERENCES
 for(const bit of [1,2,4,8])p=togglePreference(p,'sms_mask',bit,true)
 assert.equal(p.sms_mask,15);assert.equal(p.email_mask,0)
})
test('invalid masks, revision, channel and bit are rejected',()=>{
 for(const p of [{email_mask:16,sms_mask:0,revision:0},{email_mask:-1,sms_mask:0,revision:0},{email_mask:'1',sms_mask:0,revision:0},{email_mask:0,sms_mask:0,revision:-1}])assert.throws(()=>parsePreferences(p))
 for(const [channel,bit,checked] of [['other',1,true],['email_mask',3,true],['sms_mask',8,'yes']])assert.throws(()=>togglePreference(DEFAULT_PREFERENCES,channel,bit,checked))
})
test('save payload contains no recipient or contact details and retains revision',()=>assert.deepEqual(preferenceArgs({email_mask:5,sms_mask:10,revision:4,user_id:'ignored',phone:'ignored'}),{p_email:5,p_sms:10,p_revision:4}))
