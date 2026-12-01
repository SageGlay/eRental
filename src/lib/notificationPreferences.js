export const ALERT_CATEGORIES = [
 {bit:1,label:'New rental inquiries'},
 {bit:2,label:'Application and rental status'},
 {bit:4,label:'Owner replies'},
 {bit:8,label:'Payment reminders and checkout issues'},
 {bit:16,label:'Contracts, handovers, returns and disputes'},
 {bit:32,label:'Funding, rental releases and settlements'},
]
export const DEFAULT_PREFERENCES={email_mask:0,revision:0}
export function parsePreferences(value){
 if(!value||!Number.isInteger(value.email_mask)||value.email_mask<0||value.email_mask>63||
 !Number.isInteger(value.revision)||value.revision<0||value.revision>2147483647)throw Error('Invalid notification preferences.')
 return {email_mask:value.email_mask,revision:value.revision}
}
export function togglePreference(prefs,bit,checked){
 const p=parsePreferences(prefs)
 if(!ALERT_CATEGORIES.some(c=>c.bit===bit)||typeof checked!=='boolean')throw Error('Invalid notification selection.')
 return {...p,email_mask:checked?p.email_mask|bit:p.email_mask&~bit}
}
export function preferenceArgs(prefs){
 const p=parsePreferences(prefs)
 return {p_email:p.email_mask,p_revision:p.revision}
}
