import assert from 'node:assert/strict'
import { test } from 'node:test'
import { presentRentalEvent, readTimelinePage, rentalEventTime } from '../../src/lib/rentalTimeline.js'

const sample = {
  event_key: 'checkout:1', kind: 'checkout', state: 'pending', actor_role: 'renter',
  reference: 'source', happened_at: '2026-12-04T01:00:00.000123+00:00',
}

test('preserves the exact server cursor and separates pending and unknown facts', () => {
  const rows = Array.from({ length: 26 }, (_, i) => ({ ...sample, event_key: 'checkout:' + (26 - i) }))
  const page = readTimelinePage(rows)
  assert.equal(page.rows.length, 25)
  assert.deepEqual(page.before, { p_before_at: sample.happened_at, p_before_key: 'checkout:2' })
  assert.equal(readTimelinePage(rows.slice(0, 25)).before, null)
  assert.throws(() => readTimelinePage([sample, sample]), /Invalid timeline response/)
  assert.throws(() => readTimelinePage([{ ...sample, happened_at: 'unknown' }]), /Invalid timeline response/)
  assert.equal(presentRentalEvent('en', sample).state, 'Pending at this event')
  assert.equal(presentRentalEvent('fil', sample).actor, 'Umuupa')
  assert.equal(presentRentalEvent('en', { ...sample, state: 'unknown' }).state, 'State unavailable')
  assert.equal(rentalEventTime('en', 'unknown'), null)
})
