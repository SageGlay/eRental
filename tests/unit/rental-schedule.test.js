import test from 'node:test'
import assert from 'node:assert/strict'
import {ownerMonthSchedule} from '../../src/lib/rentalSchedule.js'
const row=(id,status,start_date,end_date)=>({id,status,start_date,end_date})
test('month schedule includes inclusive overlaps across year boundary',()=>{
 const input=[row('a','accepted','2027-12-29','2028-01-01'),row('b','pending','2028-01-31','2028-02-02'),row('c','accepted','2028-02-01','2028-02-03'),row('d','accepted','2027-12-01','2027-12-31')]
 assert.deepEqual(ownerMonthSchedule(input,'2028-01').map(x=>x.id),['a','b'])
})
test('schedule excludes terminal statuses and does not mutate caller rows',()=>{
 const input=[row('b','pending','2028-01-10','2028-01-12'),row('a','accepted','2028-01-01','2028-01-03'),row('c','cancelled','2028-01-01','2028-01-05'),row('d','completed','2028-01-01','2028-01-02'),row('e','rejected','2028-01-01','2028-01-03')]
 assert.deepEqual(ownerMonthSchedule(input,'2028-01').map(x=>x.id),['a','b'])
 assert.equal(input[0].id,'b')
})
