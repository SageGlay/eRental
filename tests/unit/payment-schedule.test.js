import test from 'node:test'
import assert from 'node:assert/strict'
import {schedulePage,scheduleLabel} from '../../src/lib/paymentSchedule.js'
const id='12345678-1234-1234-1234-123456789abc'
const row={entry_id:'obligation:'+id,booking_id:id,kind:'rental',installment_no:1,booking_status:'accepted',amount_centavos:10025,due_date:'2028-02-29',status:'due_today',under_review:false}
const data=(entries=[row],more=false)=>({as_of:'2028-02-29',entries,has_more:more})
test('due today and review state are distinct',()=>{assert.equal(schedulePage(data([{...row,under_review:true}])).entries[0].status,'due_today');assert.equal(scheduleLabel(row),'Rental installment 1')})
test('valid leap day and date classification',()=>{assert.doesNotThrow(()=>schedulePage(data([{...row,due_date:'2028-02-28',status:'overdue'},{...row,entry_id:'next',due_date:'2028-03-01',status:'upcoming'}])));for(const date of ['2028-02-30','2028-02-28'])assert.throws(()=>schedulePage(data([{...row,due_date:date}])))})
test('legacy unscheduled never invents amount or due date',()=>{const r={...row,kind:'full_payment',status:'unscheduled',due_date:null,amount_centavos:null};assert.doesNotThrow(()=>schedulePage(data([r])));assert.throws(()=>schedulePage(data([{...r,amount_centavos:1}])))})
test('closed payments cannot be presented as overdue',()=>assert.throws(()=>schedulePage(data([{...row,booking_status:'cancelled',status:'overdue',due_date:'2028-02-28'}]))))
test('invalid amount, duplicate record and pagination rejected',()=>{for(const d of [data([{...row,amount_centavos:1.5}]),data([row,row]),data([row],true),data(Array.from({length:26},(_,i)=>({...row,entry_id:String(i)})))])assert.throws(()=>schedulePage(d))})
