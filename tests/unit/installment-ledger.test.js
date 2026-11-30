import test from 'node:test'
import assert from 'node:assert/strict'
import {summarizeObligations,planArgs,obligationStatus} from '../../src/lib/installmentLedger.js'
const b={id:'booking',status:'accepted',price:'100',deposit:'50',price_period:'day',start_date:'2028-01-01',end_date:'2028-01-02'}
const rows=[{id:'a',kind:'rental',installment_no:1,amount_centavos:10000,paid_at:'now',confirmed_proof_id:'p'},{id:'b',kind:'rental',installment_no:2,amount_centavos:10000},{id:'d',kind:'deposit',installment_no:0,amount_centavos:5000}]
test('partial payment and separate deposit sum without double counting',()=>assert.deepEqual(summarizeObligations(b,rows),{rental:20000,deposit:5000,paid:10000,refunded:0,voided:0,outstanding:15000}))
test('cancelled ledger preserves refunds and voided obligations',()=>assert.equal(summarizeObligations({...b,status:'cancelled'},rows.map(r=>({...r,...(r.paid_at?{refunded_at:'now'}:{voided_at:'now'})}))).outstanding,0))
test('reject duplicate, missing, mismatched or incomplete closed obligations',()=>{
 for(const r of [[...rows,rows[0]],rows.slice(0,2),[{...rows[0],amount_centavos:1},...rows.slice(1)]])assert.throws(()=>summarizeObligations(b,r))
 assert.throws(()=>summarizeObligations({...b,status:'completed'},rows))
 assert.throws(()=>summarizeObligations({...b,status:'cancelled'},rows))
})
test('down payment is exact and must leave positive remaining installments',()=>{
 assert.deepEqual(planArgs(b,2,'25.25'),{p_booking:'booking',p_count:2,p_down_centavos:2525})
 assert.throws(()=>planArgs(b,1,'25'))
 assert.throws(()=>planArgs(b,2,'200'))
 assert.throws(()=>planArgs(b,3,'0'))
})
test('status prioritizes refund and paid over overdue',()=>{
 assert.equal(obligationStatus({due_date:'2028-01-01'},'2028-01-02'),'Overdue')
 assert.equal(obligationStatus({due_date:'2028-01-02'},'2028-01-02'),'Outstanding')
 assert.equal(obligationStatus({paid_at:'now',refunded_at:'now'},'2028-01-02'),'Refunded (simulated)')
})
