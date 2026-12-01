import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_LOCALE, LOCALE_STORAGE_KEY, LOCALES, normalizeLocale, readLocale, saveLocale, translate, messageKeys } from '../../src/lib/localization.js'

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
