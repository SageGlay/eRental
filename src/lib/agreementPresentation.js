// Present stored values only. No recalculation of installments or dates.
const stamp=new Intl.DateTimeFormat('en-PH',{timeZone:'Asia/Manila',dateStyle:'medium',timeStyle:'short'})
export function agreementAcceptance(value){
 if(value==null)return {label:'Awaiting acceptance',timestamp:null}
 const date=new Date(value)
 if(typeof value!=='string'||!Number.isFinite(date.getTime()))return {label:'Acceptance timestamp unavailable',timestamp:null}
 return {label:'Accepted',timestamp:stamp.format(date)+' (PHT)'}
}
export function orderedAgreementSchedule(rows){
 return [...rows].sort((a,b)=>a.installment_no-b.installment_no)
}
