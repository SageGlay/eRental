import assert from 'node:assert/strict'
import { test } from 'node:test'
import { matchingHelpTopics, supportError } from '../../src/lib/support.js'

test('help searches evaluated topics in English and Filipino', () => {
  assert.ok(matchingHelpTopics('en', 'handover').some(([path]) => path === '/bookings'))
  assert.deepEqual(matchingHelpTopics('fil', 'hindi ligtas listing').map(([path]) => path), ['/listings'])
  assert.ok(matchingHelpTopics('fil', 'personal impormasyon').some(([path]) => path.includes('privacy_access')))
  assert.deepEqual(matchingHelpTopics('en', '<unmatched>'), [])
})

test('support preserves expected failures without matching database or provider messages', () => {
  assert.match(supportError('54000'), /limit/)
  assert.match(supportError('42501'), /rejected/)
  assert.match(supportError('TEST_UNKNOWN'), /same details/)
})
