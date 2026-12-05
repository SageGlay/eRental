import assert from 'node:assert/strict'
import { test } from 'node:test'
import { comparisonAmount, suggestionPrefix, toggleComparisonId } from '../../src/lib/marketplaceComparison.js'

test('a browsing session compares at most three unique valid listing IDs', () => {
  const ids = [1, 2, 3, 4].map(index => '00000000-0000-0000-0000-00000000000' + index)
  const chosen = ids.reduce(toggleComparisonId, [])
  assert.deepEqual(chosen, ids.slice(0, 3))
  assert.deepEqual(toggleComparisonId(chosen, ids[0]), ids.slice(1, 3))
  assert.equal(toggleComparisonId(chosen, 'malformed'), chosen)
})

test('suggestions use short literal prefixes and preserve unrestricted manual search', () => {
  for (const invalid of ['', 'C', 'ca%', 'ca_me', 'a'.repeat(61), 'cam\\era', 'cam\nera']) {
    assert.equal(suggestionPrefix(invalid), '')
  }
  assert.equal(suggestionPrefix('  Cámera 2  '), 'Cámera 2')
  assert.equal(suggestionPrefix("Owner's cam"), "Owner's cam")
})

test('zero deposit and unknown deposit remain distinguishable', () => {
  for (const unknown of [null, '', ' ', undefined, false, -1, 'unknown']) {
    assert.equal(comparisonAmount(unknown), null)
  }
  assert.equal(comparisonAmount('0.00'), 0)
  assert.equal(comparisonAmount(123.45), 123.45)
})
