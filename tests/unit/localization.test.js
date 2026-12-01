import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_LOCALE, LOCALE_STORAGE_KEY, LOCALES, normalizeLocale, readLocale, saveLocale, translate, translateKnown, financeDisplayLabel, messageKeys } from '../../src/lib/localization.js'

test('only supported locale identifiers are accepted', () => {
  for (const locale of LOCALES) assert.equal(normalizeLocale(locale), locale)
  for (const invalid of [null, undefined, '', 'fr', 'fil-PH', '__proto__', 1]) assert.equal(normalizeLocale(invalid), DEFAULT_LOCALE)
})
test('all initial shared messages resolve in both locales', () => {
  for (const locale of LOCALES) for (const key of messageKeys()) assert.ok(translate(locale, key).trim(), `${locale}:${key}`)
  assert.equal(translate('fil', 'messages'), 'Mga mensahe')
  assert.equal(translate('en', 'messages'), 'Messages')
})
test('invalid locale falls back to English and unknown keys are safe', () => {
  assert.equal(translate('unknown', 'login'), 'Log in')
  for (const key of ['unknown', '__proto__', 'constructor', null]) assert.equal(translate('fil', key), '')
})
test('storage contains only the normalized language preference', () => {
  const values = new Map()
  const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) }
  assert.equal(readLocale(storage), 'en')
  assert.equal(saveLocale(storage, 'fil'), 'fil')
  assert.deepEqual([...values], [[LOCALE_STORAGE_KEY, 'fil']])
  assert.equal(readLocale(storage), 'fil')
  assert.equal(saveLocale(storage, 'invalid'), 'en')
  assert.equal(readLocale(storage), 'en')
})
test('unavailable or blocked storage does not break preference handling', () => {
  const blocked = { getItem() { throw new Error('blocked') }, setItem() { throw new Error('blocked') } }
  assert.equal(readLocale(blocked), 'en')
  assert.equal(saveLocale(blocked, 'fil'), 'fil')
  assert.equal(readLocale(undefined), 'en')
  assert.equal(saveLocale(undefined, 'fil'), 'fil')
})

test('known account and recovery errors translate without rewriting stored state', () => {
  const message = 'Please enter a valid email address.'
  assert.equal(translateKnown('en', message), message)
  assert.equal(translateKnown('fil', message), 'Maglagay ng wastong email address.')
  assert.equal(translateKnown('fil', 'Unmapped provider error'), 'Unmapped provider error')
  assert.equal(translateKnown('fil', 'Password must be at least 8 characters.'), 'Dapat may hindi bababa sa 8 character ang password.')
})
test('public filters preserve canonical period and sorting values while labels translate', () => {
  assert.equal(translate('en', 'day'), 'day')
  assert.equal(translate('fil', 'day'), 'araw')
  assert.equal(translate('fil', 'priceAsc'), 'Presyo: mababa hanggang mataas')
  assert.equal(translate('en', 'listingFound'), 'listing found')
  assert.equal(translate('en', 'listingsFound'), 'listings found')
  assert.equal(translate('fil', 'simulatedPayments'), 'Simulasyon lamang ang mga bayad. Walang totoong perang inililipat sa eRental.')
})


test('rental request validation and screening messages localize without changing values', () => {
  assert.equal(translateKnown('fil', 'The end date can’t be before the start date.'), 'Hindi maaaring mas maaga ang petsa ng pagtatapos kaysa simula.')
  assert.equal(translateKnown('fil', 'Personal use'), 'Personal na paggamit')
  assert.equal(translateKnown('fil', 'Review and acknowledge the rental rules.'), 'Suriin at kilalanin ang mga patakaran ng rental.')
})
test('calendar labels preserve the difference between reserved and unconfirmed dates', () => {
  assert.equal(translateKnown('en', 'Reserved'), 'Reserved')
  assert.notEqual(translateKnown('fil', 'Reserved'), translateKnown('fil', 'No confirmed booking'))
  assert.notEqual(translateKnown('fil', 'Past'), translateKnown('fil', 'Unavailable'))
})
test('message quick replies are localized but unknown message text remains untouched', () => {
  assert.equal(translateKnown('fil', 'Is this still available?'), 'Available pa ba ito?')
  assert.equal(translateKnown('fil', 'My unique rental title'), 'My unique rental title')
  assert.equal(translate('invalid', 'send'), 'Send')
})

test('financial display labels preserve distinctions and never mutate canonical states', () => {
  const states = ['settled','released','held','closed_unfunded','pending_checkout','overdue','failed_checkout','due_today','upcoming','recorded']
  assert.equal(new Set(states.map(s => financeDisplayLabel('fil', s))).size, states.length)
  assert.equal(financeDisplayLabel('fil','held'),'Naka-hold')
  assert.equal(financeDisplayLabel('en','held'),'Held')
  assert.equal(financeDisplayLabel('fil','unknown_state'),'unknown state')
  assert.equal(financeDisplayLabel('fil',null),'')
})
test('known message index preserves fallback and duplicate first-match semantics', () => {
  assert.equal(translateKnown('fil','Unknown external message'), 'Unknown external message')
  assert.equal(translateKnown('fil','Messages'), translate('fil','messages'))
  assert.equal(translateKnown('en','No real money is charged.'), 'No real money is charged.')
})
