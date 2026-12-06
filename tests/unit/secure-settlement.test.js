import test from 'node:test'
import assert from 'node:assert/strict'
import {centavos,terminalTotals,claimAmount,deductionAmount,settlementBlocker,settlementFailure} from '../../src/lib/secureSettlement.js'
const row=(id,kind,n,funded=true,released=false,allocation=null)=>({id,kind,amount_centavos:n,secure_funding_events:funded?{obligation_id:id,amount_centavos:n}:null,secure_rental_releases:released?{obligation_id:id,amount_centavos:n}:null,secure_terminal_allocations:allocation?{obligation_id:id,refund_centavos:allocation[0],deduction_centavos:allocation[1]}:null})
test('exact centavos and bounded claim',()=>{
 assert.equal(centavos('123.45'),12345)
 assert.equal(claimAmount('25.25','damaged','Broken lens',5000),2525)
 for(const value of ['1.001','-2','1e3',''])assert.throws(()=>centavos(value))
 assert.throws(()=>claimAmount('51','damaged','x',5000));assert.throws(()=>claimAmount('1','good','x',5000))
})
test('completed deposit refund and deduction conserve original funding',()=>{
 const d=terminalTotals([row('r','rental',10000,true,true),row('d','deposit',5000,true,false,[3500,1500])],'completed')
 assert.deepEqual(d,{funded:15000,released:10000,held:0,depositHeld:0,refunded:3500,deducted:1500})
})
test('cancelled partial funding refunds all funded obligations only',()=>{
 const d=terminalTotals([row('r','rental',10000,true,false,[10000,0]),row('d','deposit',5000,false)],'cancelled')
 assert.equal(d.refunded,10000);assert.equal(d.held,0)
})
test('duplicate distribution, unfunded, incomplete and excess allocation rejected',()=>{
 for(const rows of [[row('r','rental',100,true,true,[100,0])],[row('r','rental',100,true,false,[99,0])],[row('d','deposit',100,false,false,[100,0])],[row('r','rental',100,true,false)]])assert.throws(()=>terminalTotals(rows,'cancelled'))
 assert.throws(()=>terminalTotals([row('r','rental',100,true,false,[100,0])]))
})
test('disputed claim permits zero deduction only',()=>{
 const r={renter_response:'dispute',condition:'damaged',claim_centavos:5000}
 assert.equal(deductionAmount('0',r),0);assert.throws(()=>deductionAmount('1',r))
 assert.equal(deductionAmount('25',{...r,renter_response:'accept'}),2500)
 assert.throws(()=>deductionAmount('51',{...r,renter_response:'accept'}))
})
test('no deposit required on completed fully released rental',()=>assert.equal(terminalTotals([row('r','rental',100,true,true)],'completed').held,0))

test('settlement review waits for the Manila end date, without delaying mutual cancellation',()=>{
 const row={pending_attempts:0,end_date:'2026-12-07',return_record:{renter_response:'accept'}}
 assert.equal(settlementBlocker(row,'completed','2026-12-06'),'Awaiting rental end date')
 assert.equal(settlementBlocker(row,'completed','2026-12-07'),null)
 assert.equal(settlementBlocker(row,'completed','2026-12-08'),null)
 assert.equal(settlementBlocker({...row,pending_attempts:1},'completed','2026-12-07'),'Reconciliation required')
 assert.equal(settlementBlocker({...row,pending_attempts:null},'completed','2026-12-07'),'Settlement requirements not confirmed')
 assert.equal(settlementBlocker({...row,return_record:{}},'completed','2026-12-07'),'Return acknowledgment required')
 assert.equal(settlementBlocker({...row,cancellation:{confirmed_at:'yes'}},'cancelled','2026-12-06'),null)
 assert.equal(settlementBlocker(row,'cancelled','2026-12-06'),'Mutual cancellation not confirmed')
})
test('known database errors explain the blocker while unknown errors stay unconfirmed',()=>{
 assert.match(settlementFailure({code:'42501',message:'Settlement unavailable.'}),/independent administrator/)
 assert.match(settlementFailure({code:'P0001',message:'Verified return, ended rental and all rental releases required.'}),/rental end date/)
 assert.match(settlementFailure({code:'P0001',message:'Payment records require reconciliation.'}),/reconciliation/)
 assert.match(settlementFailure({code:'P0001',message:'Deduction is not supported by accepted evidence.'}),/deduction/)
 assert.match(settlementFailure({code:'P0001',message:'Mutual no-handover cancellation required.'}),/Both participants/)
 assert.match(settlementFailure({code:'P0001',message:'Already settled.'}),/already recorded/)
 assert.match(settlementFailure(new Error('timeout')),/^Settlement not confirmed/)
 assert.match(settlementFailure({code:'P0001',message:'unrecognized internal detail'}),/^Settlement not confirmed/)
})
