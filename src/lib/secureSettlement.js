import {releaseTotals} from './secureRelease.js'
export const RETURN_BUCKET='secure-return-photos'
export function centavos(value){
 if(typeof value!=='string'||!/^\d{1,10}(\.\d{1,2})?$/.test(value))throw Error('Enter a valid peso amount (up to two decimals).')
 const [whole,fraction='']=value.split('.')
 const n=Number(whole)*100+Number(fraction.padEnd(2,'0'))
 if(n>999999999999)throw Error('Amount exceeds supported range.')
 return n
}
export function terminalTotals(rows,outcome=null,negotiated=false){
 if(typeof negotiated!=='boolean'||negotiated&&outcome!=='cancelled')throw Error('Invalid negotiated closure.')
 const totals=releaseTotals(rows)
 let refunded=0,deducted=0,depositSettled=0
 for(const o of rows){
  const a=o.secure_terminal_allocations
  const allocations=Array.isArray(a)?a:a?[a]:[]
  const funded=Array.isArray(o.secure_funding_events)?o.secure_funding_events.length>0:Boolean(o.secure_funding_events)
  const released=Array.isArray(o.secure_rental_releases)?o.secure_rental_releases.length>0:Boolean(o.secure_rental_releases)
  if(allocations.length>1)throw Error('Duplicate settlement.')
  const x=allocations[0]
  if(x){
   const refund=Number(x.refund_centavos),deduction=Number(x.deduction_centavos)
   if(!outcome||x.obligation_id!==o.id||!funded||released||!Number.isSafeInteger(refund)||!Number.isSafeInteger(deduction)||refund<0||deduction<0||refund+deduction!==Number(o.amount_centavos)||deduction>0&&(o.kind!=='deposit'||outcome==='cancelled')||outcome==='completed'&&o.kind!=='deposit')throw Error('Settlement requires reconciliation.')
   refunded+=refund;deducted+=deduction
   if(o.kind==='deposit')depositSettled+=refund+deduction
  }
  if(outcome==='completed'&&(!funded||(o.kind==='rental'?!released:!x)))throw Error('Incomplete completed rental.')
  if(outcome==='cancelled'&&((released&&!negotiated)||funded&&!released&&!x))throw Error('Incomplete cancellation.')
 }
 if(outcome!==null&&!['completed','cancelled'].includes(outcome))throw Error('Invalid outcome.')
 const held=totals.held-refunded-deducted
 if(held<0||outcome&&held!==0)throw Error('Unbalanced settlement.')
 return {...totals,held,depositHeld:totals.depositHeld-depositSettled,refunded,deducted}
}
export function claimAmount(input,condition,reason,deposit){
 const amount=centavos(input)
 if(!Number.isSafeInteger(deposit)||deposit<0||amount>deposit||amount>0&&(condition!=='damaged'||!reason.trim()||reason.trim().length>1000))throw Error('A deduction requires damage evidence, a reason and an amount within the deposit.')
 return amount
}
export function deductionAmount(input,record){
 const amount=centavos(input)
 if(!record||!['accept','dispute'].includes(record.renter_response)||amount>Number(record.claim_centavos)||amount>0&&(record.renter_response!=='accept'||record.condition!=='damaged'))throw Error('Only an accepted damage claim may be deducted.')
 return amount
}

// The settlement queue is a review queue, not a server authorization decision.
// Cancellation does not require the rental end date to have arrived.
export function settlementBlocker(row, outcome, day) {
 if (!row || !Number.isSafeInteger(Number(row.pending_attempts)) || Number(row.pending_attempts) < 0 || row.pending_attempts == null) return 'Settlement requirements not confirmed'
 if (Number(row.pending_attempts) > 0) return 'Reconciliation required'
 if (outcome === 'cancelled') return row.cancellation?.confirmed_at ? null : 'Mutual cancellation not confirmed'
 if (outcome !== 'completed' || !['accept','dispute'].includes(row.return_record?.renter_response)) return 'Return acknowledgment required'
 if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(row.end_date ?? '') || !/^\\d{4}-\\d{2}-\\d{2}$/.test(day ?? '')) return 'Settlement requirements not confirmed'
 return row.end_date > day ? 'Awaiting rental end date' : null
}

// Only translate known server decisions. Transport failures and unknown responses
// may have committed, so never represent them as a confirmed rejection.
export function settlementFailure(error) {
 if (error?.code === '42501' && error.message === 'Settlement unavailable.') return 'Settlement unavailable. An independent administrator must review the rental.'
 if (error?.code === 'P0001') {
  switch (error.message) {
   case 'Payment records require reconciliation.': return 'Payment records require reconciliation before settlement.'
   case 'Verified return, ended rental and all rental releases required.': return 'Settlement requires the rental end date, verified return and all rental releases.'
   case 'Deduction is not supported by accepted evidence.': return 'The deduction is not supported by accepted return evidence.'
   case 'Mutual no-handover cancellation required.': return 'Both participants must confirm that no item transfer occurred before cancellation.'
   case 'Already settled.': return 'A settlement is already recorded. Refresh the queue to review the result.'
  }
 }
 return 'Settlement not confirmed. Check the queue and outstanding payment or evidence requirements.'
}
