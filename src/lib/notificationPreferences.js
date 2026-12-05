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

export function parseDeliveryPreferences(value, defaultLocale = 'en') {
 const prefs = parsePreferences(value)
 const enabled = value.email_delivery_enabled ?? false
 const locale = value.email_locale ?? defaultLocale
 if (typeof enabled !== 'boolean' || (locale !== 'en' && locale !== 'fil')) throw Error('Invalid email delivery preferences.')
 return { ...prefs, email_delivery_enabled: enabled, email_locale: locale }
}

export function deliveryPreferenceArgs(value) {
 const prefs = parseDeliveryPreferences(value)
 return { ...preferenceArgs(prefs), p_email_delivery_enabled: prefs.email_delivery_enabled, p_email_locale: prefs.email_locale }
}
