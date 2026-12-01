import test from 'node:test'
import assert from 'node:assert/strict'
import {financeData,financeRange,financialCsv,financeReceipt} from '../../src/lib/secureFinanceCenter.js'
import {terminalTotals} from '../../src/lib/secureSettlement.js'
import {reviewAvailable} from '../../src/lib/secureDispute.js'
import {DEFAULT_PREFERENCES,togglePreference,preferenceArgs,parsePreferences} from '../../src/lib/notificationPreferences.js'
const booking='12345678-1234-1234-1234-123456789abc',obligation='22345678-1234-1234-1234-123456789abc',deposit='32345678-1234-1234-1234-123456789abc'
const request={p_role:'owner',p_view:'events',p_from:'2028-02-01',p_to:'2028-02-29',p_page:0,p_export:true}
const event={reference:'ER-SIM-FUNDING-'+obligation.toUpperCase(),booking_id:booking,title:' =HYPERLINK("bad")',kind:'rental',installment_no:1,event_type:'funding',amount_centavos:10025,day:'2028-02-01',recorded_at:'2028-02-01T03:00:00Z',state:'recorded',restricted:false}
const data={role:'owner',view:'events',from:request.p_from,through:request.p_to,as_of:'2028-02-29',balanced:true,overflow:false,legacy:1,rows:[event]}
test('finance date filters support future due dates and enforce inclusive bounds',()=>{
 assert.deepEqual(financeRange('2028-01-01','2028-12-31'),{p_from:'2028-01-01',p_to:'2028-12-31'})
 assert.throws(()=>financeRange('2028-02-30','2028-03-01'));assert.throws(()=>financeRange('2027-12-31','2028-12-31'))
})
test('finance history validates role, filters and immutable event references',()=>{
 assert.equal(financeData(data,request),data)
 assert.throws(()=>financeData(data,{...request,p_role:'renter'}))
 assert.throws(()=>financeData({...data,rows:[event,event]},request))
 assert.throws(()=>financeData({...data,rows:[{...event,reference:'wrong'}]},request))
})
test('finance export is exact, formula safe and refuses overflow or inconsistency',()=>{
 const csv=financialCsv(data,request)
 assert.ok(csv.startsWith('\uFEFF'));assert.ok(csv.includes('"100.25"'));assert.ok(csv.includes('"\' =HYPERLINK(""bad"")"'))
 assert.throws(()=>financialCsv({...data,overflow:true},request));assert.throws(()=>financialCsv({...data,balanced:false,rows:[]},request))
})
test('simulated receipt preserves canonical reference and exact amount',()=>{
 assert.ok(financeReceipt(event).includes(event.reference));assert.ok(financeReceipt(event).includes('PHP 100.25'));assert.throws(()=>financeReceipt({...event,recorded_at:null}))
})
test('schedule distinguishes closed unpaid obligations from held and overdue',()=>{
 const q={...request,p_view:'schedule',p_export:false},row={...event,reference:obligation,event_type:'obligation',recorded_at:null,state:'closed_unfunded'}
 assert.equal(financeData({...data,view:'schedule',rows:[row]},q).rows[0].state,'closed_unfunded')
 assert.throws(()=>financeData({...data,view:'schedule',rows:[{...row,state:'paid'}]},q))
})
const rows=[{id:obligation,kind:'rental',amount_centavos:10000,secure_funding_events:{obligation_id:obligation,amount_centavos:10000},secure_rental_releases:{obligation_id:obligation,amount_centavos:10000}},{id:deposit,kind:'deposit',amount_centavos:5000,secure_funding_events:{obligation_id:deposit,amount_centavos:5000},secure_terminal_allocations:{obligation_id:deposit,refund_centavos:5000,deduction_centavos:0}}]
test('negotiated closure preserves released rent and refunds only remaining funding',()=>{
 assert.throws(()=>terminalTotals(rows,'cancelled'))
 const result=terminalTotals(rows,'cancelled',true)
 assert.equal(result.released,10000);assert.equal(result.refunded,5000);assert.equal(result.held,0)
 assert.throws(()=>terminalTotals(rows,'completed',true));assert.throws(()=>terminalTotals([rows[0],{...rows[1],secure_terminal_allocations:null}],'cancelled',true))
})
test('negotiated closure requires consent, independent review and resolved checkout',()=>{
 const row={status:'proposed',balanced:true,pending_attempts:0,consent_count:2,proposal:{action:'terminate_mutual',reviewer_id:'a',review_after:'2028-02-01T00:00:00Z'}},now=Date.parse('2028-02-01T00:00:00Z')
 assert.equal(reviewAvailable(row,'b',now),true)
 for(const change of [{consent_count:1},{pending_attempts:1},{status:'appealed'}])assert.equal(reviewAvailable({...row,...change},'b',now),false)
 assert.equal(reviewAvailable(row,'a',now),false);assert.equal(reviewAvailable(row,'b',now-1),false)
})
test('email opt-in includes contract and settlement events and no SMS',()=>{
 const p=togglePreference(togglePreference(DEFAULT_PREFERENCES,16,true),32,true)
 assert.deepEqual(preferenceArgs(p),{p_email:48,p_revision:0});assert.equal(togglePreference(p,16,false).email_mask,32)
 assert.throws(()=>parsePreferences({email_mask:64,revision:0}));assert.throws(()=>togglePreference(p,64,true))
})
