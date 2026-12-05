import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inventoryCsv, MAX_INVENTORY_EXPORT, portfolioRange } from '../../src/lib/ownerBusiness.js'

test('owner date ranges are inclusive, valid calendar dates and bounded', () => {
  assert.deepEqual(portfolioRange('2024-01-01', '2024-12-31'), { p_start: '2024-01-01', p_end: '2024-12-31' })
  assert.deepEqual(portfolioRange('2024-02-29', '2024-02-29'), { p_start: '2024-02-29', p_end: '2024-02-29' })
  assert.throws(() => portfolioRange('2024-01-01', '2025-01-01'))
  assert.throws(() => portfolioRange('2026-02-29', '2026-03-01'))
  assert.throws(() => portfolioRange('2026-12-06', '2026-12-05'))
})

test('inventory export is bounded and escapes formulas without exporting private fields', () => {
  const row = {
    id: 'listing-a', title: '  @untrusted', categories: { name: 'One, "Two"' },
    price: '12.30', price_period: 'day', status: 'available', location_text: 'private address',
    listing_photos: [{ storage_path: 'private-path' }],
  }
  const csv = inventoryCsv([row])
  assert.ok(csv.includes('"\'  @untrusted"'))
  assert.ok(csv.includes('"One, ""Two"""'))
  assert.ok(csv.includes('"12.30"'))
  assert.ok(!csv.includes('private address') && !csv.includes('private-path'))
  assert.throws(() => inventoryCsv(Array(MAX_INVENTORY_EXPORT + 1).fill(row)))
})
