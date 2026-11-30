export const ALERT_CATEGORIES = [
 {bit:1,label:'New rental inquiries'},
 {bit:2,label:'Application and rental status'},
 {bit:4,label:'Owner replies'},
 {bit:8,label:'Upcoming and overdue payments'},
]
export const DEFAULT_PREFERENCES={email_mask:0,sms_mask:0,revision:0}
export function parsePreferences(value){
 if(!value||!Number.isInteger(value.email_mask)||value.email_mask<0||value.email_mask>15||
 !Number.isInteger(value.sms_mask)||value.sms_mask<0||value.sms_mask>15||
 !Number.isInteger(value.revision)||value.revision<0||value.revision>2147483647)throw Error('Invalid notification preferences.')
 return {email_mask:value.email_mask,sms_mask:value.sms_mask,revision:value.revision}
}
export function togglePreference(prefs,channel,bit,checked){
 const p=parsePreferences(prefs)
 if(!['email_mask','sms_mask'].includes(channel)||!ALERT_CATEGORIES.some(c=>c.bit===bit)||typeof checked!=='boolean')throw Error('Invalid notification selection.')
 return {...p,[channel]:checked?p[channel]|bit:p[channel]&~bit}
}
export function preferenceArgs(prefs){
 const p=parsePreferences(prefs)
 return {p_email:p.email_mask,p_sms:p.sms_mask,p_revision:p.revision}
}
