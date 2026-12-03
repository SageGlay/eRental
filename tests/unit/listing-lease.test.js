import assert from 'node:assert/strict'
import test from 'node:test'
import { isLeaseQuote, isMissingLeaseColumn, leaseDateBounds, leasePriceInCentavos } from '../../src/lib/listingLease.js'

test('lease date inputs clamp the original day before translating to an inclusive end', () => {
  assert.deepEqual(leaseDateBounds('2028-01-31', 1, 2), { min: '2028-02-28', max: '2028-03-30' })
  assert.deepEqual(leaseDateBounds('2027-01-31', 1, 12), { min: '2027-02-27', max: '2028-01-30' })
  assert.deepEqual(leaseDateBounds('2028-02-29', 1, 12), { min: '2028-03-28', max: '2029-02-27' })
  assert.deepEqual(leaseDateBounds('2027-02-29', 1, 12), {})
  assert.deepEqual(leaseDateBounds('2028-01-01', 3, 2), {})
  assert.deepEqual(leaseDateBounds('2028-01-01', 1, 13), {})
})

test('lease price validation reads decimal centavos exactly', () => {
  assert.equal(leasePriceInCentavos('5000.01'), 500001)
  assert.equal(leasePriceInCentavos('.20'), 20)
  assert.equal(leasePriceInCentavos('0'), 0)
  for (const amount of ['', '5e3', '5000.001', '-1', '99107199254740991.23']) {
    assert.equal(leasePriceInCentavos(amount), null)
  }
})

test('only schema errors identifying lease columns permit the ordinary projection fallback', () => {
  assert.equal(isMissingLeaseColumn({ code: '42703', message: 'column listings.rental_arrangement does not exist' }), true)
  assert.equal(isMissingLeaseColumn({ code: '42501', message: 'permission denied for column rental_arrangement' }), false)
  assert.equal(isMissingLeaseColumn({ code: '42703', message: 'column listings.title does not exist' }), false)
})

test('lease estimates must match the listing and exact date range', () => {
  const start = '2028-01-31', end = '2028-02-28'
  const quote = {
    pricing_version: 'calendar_month_v1', listing_id: 'example-listing', start_date: start, end_date: end,
    monthly_centavos: 500000, rental_centavos: 500000, deposit_centavos: 100000, total_centavos: 600000,
    initial_centavos: 600000, advance_months: 1,
    schedule: [{ start_date: start, end_date: end, due_date: start, amount_centavos: 500000 }],
  }
  assert.equal(isLeaseQuote(quote, 'example-listing', start, end), true)
  assert.equal(isLeaseQuote(quote, 'another-listing', start, end), false)
  assert.equal(isLeaseQuote(quote, 'example-listing', start, '2028-02-29'), false)
  assert.equal(isLeaseQuote({ ...quote, initial_centavos: 600001 }, 'example-listing', start, end), false)
})
