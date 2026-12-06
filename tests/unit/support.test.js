import assert from 'node:assert/strict'
import { test } from 'node:test'
import { matchingHelpTopics, supportError, supportText } from '../../src/lib/support.js'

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

test('notification help explains email preferences separately from inbox filters', () => {
  const en = matchingHelpTopics('en', 'email preferences').find(([path]) => path.startsWith('/notifications'))
  const fil = matchingHelpTopics('fil', 'mga abiso sa email').find(([path]) => path.startsWith('/notifications'))
  assert.equal(en?.[0], '/notifications#notification-preferences')
  assert.equal(fil?.[0], en[0])
  assert.match(en[2], /Inbox category filters/)
  assert.match(en[2], /Email delivery depends on the service/)
  assert.match(supportText('fil', fil[2]), /Mananatiling available ang mga abiso sa app/)
})
