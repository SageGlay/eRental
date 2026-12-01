import test from 'node:test'
import assert from 'node:assert/strict'
import {financePageTotals,financePreset} from '../../src/lib/secureFinanceCenter.js'
const row=(reference,state,amount_centavos,event_type='obligation')=>({reference,state,amount_centavos,event_type})
test('page schedule totals distinguish unpaid, pending, overdue and closed obligations',()=>{
 const rows=[row('a','held',10000),row('b','pending_checkout',3000),row('c','overdue',2000),row('d','closed_unfunded',7000),row('e','due_today',1500)]
 assert.deepEqual(financePageTotals({balanced:true,view:'schedule',rows}),{scheduled:23500,unfunded:6500,pending:3000,overdue:2000})
})
test('event totals remain separate and never imply a net balance',()=>{
 const rows=[row('a','recorded',10000,'funding'),row('b','recorded',7000,'release'),row('c','recorded',2000,'refund'),row('d','recorded',1000,'deduction')]
 assert.deepEqual(financePageTotals({balanced:true,view:'events',rows}),{funding:10000,release:7000,refund:2000,deduction:1000})
})
test('withheld, duplicate, unsafe and malformed amounts do not yield totals',()=>{
 for(const rows of [[row('a','held',1),row('a','held',1)],[row('a','held',Number.MAX_SAFE_INTEGER),row('b','held',1)],[row('a','held',-1)],[row('a','unknown',1)]])assert.equal(financePageTotals({balanced:true,view:'schedule',rows}),null)
 assert.equal(financePageTotals({balanced:false,view:'events',rows:[]}),null)
})
test('date shortcuts use Philippine calendar days across months and years',()=>{
 assert.deepEqual(financePreset('2026-12-02','month'),{p_from:'2026-12-01',p_to:'2026-12-02'})
 assert.deepEqual(financePreset('2026-12-02','upcoming'),{p_from:'2026-12-02',p_to:'2027-01-01'})
 assert.throws(()=>financePreset('2026-02-30','month'))
})
