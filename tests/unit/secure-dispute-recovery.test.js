import test from 'node:test'
import assert from 'node:assert/strict'
import {caseNote,reviewAvailable,paymentTiming} from '../../src/lib/secureDispute.js'
import {contractHtml} from '../../src/lib/secureContractDownload.js'
const proposal={reviewer_id:'admin-a',action:'refund_no_transfer',review_after:'2028-01-03T00:00:00Z'}
const caseRow={status:'proposed',balanced:true,pending_attempts:0,proposal}
const now=Date.parse('2028-01-03T00:00:00Z')
test('second reviewer and response window required',()=>{
 assert.equal(reviewAvailable(caseRow,'admin-b',now),true)
 assert.equal(reviewAvailable(caseRow,'admin-a',now),false)
 assert.equal(reviewAvailable(caseRow,'admin-b',now-1),false)
})
test('appeal, inconsistent ledger and unresolved checkout block refund',()=>{
 for(const change of [{status:'appealed'},{balanced:false},{pending_attempts:1}])assert.equal(reviewAvailable({...caseRow,...change},'admin-b',now),false)
})
test('case notes are mandatory and bounded',()=>{
 assert.equal(caseNote(' evidence '),'evidence')
 assert.throws(()=>caseNote(' '));assert.throws(()=>caseNote('x'.repeat(2001)))
})
test('Philippine date labels distinguish funding and delinquency',()=>{
 assert.equal(paymentTiming('2028-01-01',false,'2028-01-02'),'overdue')
 assert.equal(paymentTiming('2028-01-02',false,'2028-01-02'),'due_today')
 assert.equal(paymentTiming('2028-01-03',false,'2028-01-02'),'upcoming')
 assert.equal(paymentTiming('2028-01-01',true,'2028-01-02'),'funded')
 assert.throws(()=>paymentTiming('2028-02-30',false,'2028-03-01'))
})
const a={id:'a',booking_id:'b',version:1,terms:'<script>alert(1)</script>',owner_accepted_at:'2028-01-01T01:00:00Z',renter_accepted_at:'2028-01-01T02:00:00Z',secure_contract:{schema_version:1,currency:'PHP',mode:'sandbox_only',rental_centavos:10025,deposit_centavos:5000,installment_count:1,booking_id:'b',owner_id:'owner',renter_id:'renter',listing_title:'<camera>',start_date:'2028-01-02',end_date:'2028-01-03',payment_policy:'Online only',dispute_policy:'No forced deduction'}}
const row=(id,kind,installment_no,amount_centavos)=>({id,kind,installment_no,amount_centavos,booking_id:'b',agreement_id:'a',due_date:'2028-01-02',secure_funding_events:null})
const rows=[row('r','rental',1,10025),row('d','deposit',0,5000)]
test('accepted contract contains exact amounts, schedule and acceptance timestamps',()=>{
 const html=contractHtml(a,rows)
 for(const value of ['PHP 100.25','PHP 50.00','PHP 150.25','2028-01-02','2028-01-01T02:00:00Z','SIMULATION ONLY'])assert.ok(html.includes(value))
})
test('download escapes user-authored HTML and excludes executable scripts',()=>{
 const html=contractHtml(a,rows)
 assert.ok(html.includes('&lt;script&gt;'));assert.ok(html.includes('&lt;camera&gt;'));assert.ok(!html.includes('<script>'))
})
test('unsigned, incomplete or inconsistent contract cannot be downloaded',()=>{
 assert.throws(()=>contractHtml({...a,renter_accepted_at:null},rows))
 assert.throws(()=>contractHtml({...a,secure_contract:{...a.secure_contract,booking_id:'other'}},rows))
 assert.throws(()=>contractHtml(a,rows.slice(0,1)))
})
