import test from 'node:test'
import assert from 'node:assert/strict'
import {toCentavos,rentalCharge,simulatedLedger,installmentPreview} from '../../src/lib/rentalFinance.js'
const booking=(overrides={})=>({price:'125.25',deposit:'50.00',price_period:'day',start_date:'2028-02-28',end_date:'2028-03-01',status:'accepted',simulated_payments:[],...overrides})
test('money conversion is exact and rejects invalid amounts',()=>{
 assert.equal(toCentavos('0.29'),29)
 assert.equal(toCentavos(125.25),12525)
 for(const x of [-1,'1.001','1e3',null,Infinity])assert.throws(()=>toCentavos(x))
})
test('inclusive dates and rate units match booking convention',()=>{
 assert.deepEqual(rentalCharge(booking()),{rental:37575,deposit:5000,total:42575})
 assert.equal(rentalCharge(booking({price_period:'hour'})).rental,901800)
 assert.equal(rentalCharge(booking({price_period:'week'})).rental,12525)
 assert.throws(()=>rentalCharge(booking({end_date:'2028-02-30'})))
})
test('paid and unpaid totals are separate from deposit state',()=>{
 assert.equal(simulatedLedger(booking()).balance,42575)
 const paid=simulatedLedger(booking({simulated_payments:[{kind:'rental',amount:'375.75',status:'simulated_paid'},{kind:'deposit',amount:50,status:'simulated_paid'}]}))
 assert.equal(paid.balance,0)
 assert.equal(paid.depositState,'Simulated held')
})
test('cancelled refunds do not become new amounts due',()=>{
 const l=simulatedLedger(booking({status:'cancelled',simulated_payments:[{kind:'rental',amount:'375.75',status:'simulated_refunded'},{kind:'deposit',amount:50,status:'simulated_refunded'}]}))
 assert.equal(l.balance,null)
 assert.equal(l.refundedRental+l.refundedDeposit,42575)
 assert.equal(l.depositState,'Simulated refunded')
})
test('malformed, duplicate or mismatched records fail closed',()=>{
 for(const rows of [null,[{kind:'rental',amount:1,status:'simulated_paid'}],[{kind:'deposit',amount:50,status:'simulated_paid'},{kind:'deposit',amount:50,status:'simulated_paid'}]])assert.throws(()=>simulatedLedger(booking({simulated_payments:rows})))
 assert.throws(()=>simulatedLedger(booking({status:'cancelled',simulated_payments:[{kind:'deposit',amount:50,status:'simulated_paid'}]})))
})
test('installments preserve exact centavos and date boundaries',()=>{
 const schedule=installmentPreview(100,3,'2028-02-28','2028-03-01')
 assert.deepEqual(schedule,[{dueDate:'2028-02-28',amount:34},{dueDate:'2028-02-29',amount:33},{dueDate:'2028-03-01',amount:33}])
 assert.throws(()=>installmentPreview(100,4,'2028-02-28','2028-03-01'))
})
