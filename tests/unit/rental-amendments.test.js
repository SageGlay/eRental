import assert from 'node:assert/strict'
import { test } from 'node:test'
import { amendmentDate, amendmentError, amendmentQuote } from '../../src/lib/rentalAmendments.js'

test('standard amendment quotes retain the exact server totals and dates', () => {
  const quote = {
    pricing_version: 'booking_rate_v1',
    start_date: '2027-01-01', end_date: '2027-01-04',
    rental_centavos: 10173, deposit_centavos: 10001, total_centavos: 20174, base_revision: 1,
  }
  assert.equal(amendmentQuote(quote), quote)
  assert.equal(amendmentQuote({ ...quote, total_centavos: 20173 }), null)
  assert.equal(amendmentQuote({ ...quote, rental_centavos: -1 }), null)
  assert.equal(amendmentQuote({ ...quote, end_date: '2026-12-31' }), null)
  assert.equal(amendmentQuote({ ...quote, pricing_version: 'unknown' }), null)
  assert.equal(amendmentDate({}), false)
})

test('amendment errors use localized copy keys and leave unexpected details private', () => {
  assert.equal(amendmentError({ code: '23P01', message: 'Private database details' }), 'Those dates are no longer available.')
  assert.equal(amendmentError({ code: 'XX000', message: 'Private database details' }), undefined)
})
