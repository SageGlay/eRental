import test from 'node:test'
import assert from 'node:assert/strict'
import {secureContractSummary} from '../../src/lib/secureContract.js'
const a={id:'a',booking_id:'b',owner_accepted_at:'now',renter_accepted_at:'now',secure_contract:{schema_version:1,currency:'PHP',mode:'sandbox_only',rental_centavos:10001,deposit_centavos:3000,installment_count:2}}
const row=(id,kind,installment_no,amount_centavos,funded=false)=>({id,booking_id:'b',agreement_id:'a',kind,installment_no,amount_centavos,secure_funding_events:funded?[{obligation_id:id,amount_centavos,funded_at:'now'}]:[]})
const rows=[row('r1','rental',1,5001,true),row('r2','rental',2,5000),row('d','deposit',0,3000,true)]
test('first installment and entire deposit required',()=>{const s=secureContractSummary(a,rows);assert.equal(s.held,8001);assert.equal(s.initialDue,8001);assert.equal(s.remaining,5000);assert.equal(s.readyForHandoverReview,true)})
test('missing deposit funding blocks readiness',()=>assert.equal(secureContractSummary(a,[...rows.slice(0,2),row('d','deposit',0,3000)]).readyForHandoverReview,false))
test('unaccepted contract cannot have funding',()=>assert.throws(()=>secureContractSummary({...a,renter_accepted_at:null},rows)))
test('reject duplicate and inconsistent funding rows',()=>{assert.throws(()=>secureContractSummary(a,[...rows,rows[0]]));assert.throws(()=>secureContractSummary(a,[{...rows[0],secure_funding_events:[{obligation_id:'r1',amount_centavos:1,funded_at:'now'}]},...rows.slice(1)]))})
test('reject missing obligations and mixed agreement',()=>{assert.throws(()=>secureContractSummary(a,rows.slice(0,2)));assert.throws(()=>secureContractSummary(a,[{...rows[0],agreement_id:'other'},...rows.slice(1)]))})
test('full payment without required deposit',()=>{const s=secureContractSummary({...a,secure_contract:{...a.secure_contract,deposit_centavos:0,installment_count:1}},[row('r1','rental',1,10001,true)]);assert.equal(s.initialDue,10001);assert.equal(s.remaining,0);assert.equal(s.readyForHandoverReview,true)})
test('accepts PostgREST to-one object and null funding embeds',()=>{const mapped=rows.map(o=>({...o,secure_funding_events:o.secure_funding_events[0]||null}));assert.equal(secureContractSummary(a,mapped).held,8001)})

test('calendar lease uses the agreed multi-month advance and exact billing dates',()=>{
 const schedule=[
  {installment_no:1,start_date:'2028-01-31',end_date:'2028-02-28',due_date:'2028-01-31',amount_centavos:5001,prorated:false},
  {installment_no:2,start_date:'2028-02-29',end_date:'2028-03-30',due_date:'2028-02-29',amount_centavos:5000,prorated:false},
 ]
 const lease={...a,secure_contract:{...a.secure_contract,pricing_version:'calendar_month_v1',start_date:'2028-01-31',end_date:'2028-03-30',
  lease_billing:{pricing_version:'calendar_month_v1',start_date:'2028-01-31',end_date:'2028-03-30',rental_centavos:10001,deposit_centavos:3000,
   total_centavos:13001,initial_centavos:13001,advance_months:2,schedule}}}
 const dated=rows.map(o=>({...o,due_date:o.kind==='rental'?schedule[o.installment_no-1].due_date:'2028-01-31'}))
 assert.equal(secureContractSummary(lease,dated).initialDue,13001)
 assert.equal(secureContractSummary(lease,dated).advanceMonths,2)
 assert.equal(secureContractSummary(lease,dated).readyForHandoverReview,false)
 dated[1].secure_funding_events={obligation_id:'r2',amount_centavos:5000,funded_at:'now'}
 assert.equal(secureContractSummary(lease,dated).readyForHandoverReview,true)
 assert.throws(()=>secureContractSummary(lease,[dated[0],{...dated[1],due_date:'2028-03-01'},dated[2]]),/reconciliation/)
 assert.throws(()=>secureContractSummary({...lease,secure_contract:{...lease.secure_contract,pricing_version:'future'}},dated),/reconciliation/)
})
