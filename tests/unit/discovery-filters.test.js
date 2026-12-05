import assert from 'node:assert/strict'
import { test } from 'node:test'
import { discoveryDateProblem, discoveryFacet, parseAvailabilityPage } from '../../src/lib/discoveryFilters.js'

test('date discovery validates both inclusive endpoints at the Manila day boundary', () => {
  assert.equal(discoveryDateProblem('', '', '2028-02-20'), null)
  assert.equal(discoveryDateProblem('2028-02-29', '2028-02-29', '2028-02-20'), null)
  assert.equal(discoveryDateProblem('2028-02-29', '2029-02-28', '2028-02-20'), null)
  assert.equal(discoveryDateProblem('2028-02-29', '2029-03-01', '2028-02-20')[0], 'end')
  assert.equal(discoveryDateProblem('2028-02-30', '2028-03-02', '2028-02-20')[0], 'start')
  assert.equal(discoveryDateProblem('2028-02-29', '', '2028-02-20')[0], 'end')
  assert.equal(discoveryDateProblem('2028-02-19', '2028-02-23', '2028-02-20')[0], 'start')
})

test('category facets reuse enum values from the listing form', () => {
  assert.ok(discoveryFacet('residential-properties').options.includes('Boarding house or dorm'))
  assert.equal(discoveryFacet('electronics-gadgets'), undefined)
  assert.equal(discoveryFacet('unknown'), undefined)
})

test('availability payloads retain the eligible count without accepting malformed or unavailable rows', () => {
  assert.deepEqual(parseAvailabilityPage({ total_count: 18, items: [] }), { rows: [], total: 18 })
  assert.throws(() => parseAvailabilityPage({ total_count: 1, items: [{ id: 'fixture', status: 'unavailable' }] }))
  assert.throws(() => parseAvailabilityPage({ total_count: 0, items: [{ id: 'fixture', status: 'available' }] }))
})
