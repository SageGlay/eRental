import test from 'node:test'
import assert from 'node:assert/strict'
import { calendarDays, shiftMonth } from '../../src/lib/availabilityCalendar.js'

const cells = (month, today, ranges = [], available = true) =>
  calendarDays(month, today, ranges, available).flat().filter(Boolean)
const status = (days, date) => days.find(day => day.date === date)?.status

test('inclusive reservations cover both endpoints and leave adjacent dates unreserved', () => {
  const days = cells('2028-02', '2028-02-01', [{start_date:'2028-02-10',end_date:'2028-02-12'}])
  assert.equal(status(days,'2028-02-09'),'No confirmed booking')
  for (const day of [10,11,12]) assert.equal(status(days,'2028-02-'+day),'Reserved')
  assert.equal(status(days,'2028-02-13'),'No confirmed booking')
})
test('one-day and cross-month reservations are represented', () => {
  const ranges = [{start_date:'2028-01-30',end_date:'2028-02-02'}, {start_date:'2028-02-29',end_date:'2028-02-29'}]
  const days = cells('2028-02','2028-02-01',ranges)
  assert.equal(status(days,'2028-02-01'),'Reserved')
  assert.equal(status(days,'2028-02-02'),'Reserved')
  assert.equal(status(days,'2028-02-03'),'No confirmed booking')
  assert.equal(status(days,'2028-02-29'),'Reserved')
})
test('past dates and unavailable listings do not appear available', () => {
  const days = cells('2028-02','2028-02-15',[{start_date:'2028-02-17',end_date:'2028-02-18'}],false)
  assert.equal(status(days,'2028-02-14'),'Past')
  assert.equal(status(days,'2028-02-15'),'Unavailable')
  assert.equal(status(days,'2028-02-17'),'Reserved')
})
test('month boundaries and leap years use date-only arithmetic', () => {
  assert.equal(shiftMonth('2027-12',1),'2028-01')
  assert.equal(shiftMonth('2028-01',-1),'2027-12')
  assert.equal(cells('2028-02','2028-02-01').length,29)
  assert.equal(cells('2027-02','2027-02-01').length,28)
  assert.equal(calendarDays('2028-02','2028-02-01',[],true).every(row=>row.length===7),true)
  assert.equal(calendarDays('2028-02','2028-02-01',[],true)[0][2].date,'2028-02-01')
})
