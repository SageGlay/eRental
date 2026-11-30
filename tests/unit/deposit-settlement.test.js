import test from 'node:test'
import assert from 'node:assert/strict'
import {depositBreakdown,depositProposalArgs} from '../../src/lib/depositSettlement.js'
const base={booking_status:'completed',required_centavos:100000,paid_centavos:100000,refunded:false,settlement:null,deduction_allowed:true}
const s=(status,final=null)=>({status,deposit_centavos:100000,proposed_deduction_centavos:25000,final_deduction_centavos:final})
test('held deposit and cancellation return reconcile exactly',()=>{
 assert.equal(depositBreakdown(base).held,100000)
 const d=depositBreakdown({...base,booking_status:'cancelled',refunded:true})
 assert.equal(d.held,0);assert.equal(d.returned,100000)
})
test('proposed and disputed deductions do not release funds',()=>{
 for(const status of ['proposed','disputed']){
  const d=depositBreakdown({...base,settlement:s(status)})
  assert.equal(d.held,100000);assert.equal(d.deducted,0);assert.equal(d.returned,0)
 }
})
test('settled deductions and waiver preserve the original paid amount',()=>{
 const d=depositBreakdown({...base,settlement:s('settled',25000)})
 assert.deepEqual([d.held,d.returned,d.deducted,d.paid],[0,75000,25000,100000])
 const w=depositBreakdown({...base,settlement:s('settled',0)})
 assert.equal(w.returned,100000);assert.equal(w.deducted,0)
 const full=depositBreakdown({...base,settlement:{...s('settled',100000),proposed_deduction_centavos:100000}})
 assert.equal(full.status,'Fully deducted')
})
test('invalid mixed and incomplete records are rejected',()=>{
 for(const x of [{...base,paid_centavos:500},{...base,booking_status:'cancelled'},{...base,refunded:true},{...base,settlement:s('settled',50000)},{...base,settlement:s('proposed',25000)}])assert.throws(()=>depositBreakdown(x))
})
test('deduction input requires reason and checkout, exact cents, and completed status',()=>{
 assert.deepEqual(depositProposalArgs('b',base,'250.25',' Damage '),{p_booking:'b',p_deduction_centavos:25025,p_reason:'Damage'})
 assert.equal(depositProposalArgs('b',{...base,deduction_allowed:false},'0','').p_deduction_centavos,0)
 for(const [summary,amount,reason] of [[base,'1000.01','x'],[base,'1',''],[{...base,deduction_allowed:false},'1','x'],[{...base,booking_status:'accepted'},'0',''],[{...base,settlement:s('proposed')},'0','']])assert.throws(()=>depositProposalArgs('b',summary,amount,reason))
})
