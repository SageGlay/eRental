import test from 'node:test'
import assert from 'node:assert/strict'
import { fragmentId, focusDestination, reachFragment } from '../../src/lib/routeFocus.js'

function element({ native = false, hidden = false, inert = false, disabled = false, visible = true, canFocus = true, tabindex } = {}) {
  const calls = [], attrs = new Map(), listeners = new Map()
  if (tabindex !== undefined) attrs.set('tabindex', tabindex)
  const target = { calls, attrs, listeners, hidden, ownerDocument: { activeElement: null },
    closest: () => inert ? {} : null,
    getClientRects: () => visible ? [{}] : [],
    matches: selector => selector === ':disabled' ? disabled : native || attrs.has('tabindex'),
    setAttribute: (k, v) => attrs.set(k, v), getAttribute: k => attrs.get(k), removeAttribute: k => attrs.delete(k),
    addEventListener: (k, fn) => listeners.set(k, fn),
    scrollIntoView: options => calls.push(['scroll', options]),
    focus: options => {
      calls.push(['focus', options])
      if (canFocus) target.ownerDocument.activeElement = target
    },
  }
  return target
}

test('fragment decoding handles spaces, Unicode, malformed encoding and empty input', () => {
  assert.equal(fragmentId('#account%20settings'), 'account settings')
  assert.equal(fragmentId('#%C3%B1'), 'ñ')
  for (const invalid of ['#', '', '#%ZZ', 'javascript:alert(1)', null]) assert.equal(fragmentId(invalid), null)
})
test('static section receives temporary focus and removes tabindex on blur', () => {
  const el = element()
  assert.equal(focusDestination(el), true)
  assert.equal(el.attrs.get('tabindex'), '-1')
  assert.deepEqual(el.calls, [['scroll', { block: 'start', behavior: 'auto' }], ['focus', { preventScroll: true }]])
  el.listeners.get('blur')()
  assert.equal(el.attrs.has('tabindex'), false)
})
test('existing focusable controls and explicit tabindex remain unchanged', () => {
  for (const el of [element({ native: true }), element({ tabindex: '0' }), element({ tabindex: '-1' })]) {
    const before = [...el.attrs]
    assert.equal(focusDestination(el), true)
    assert.deepEqual([...el.attrs], before)
    assert.equal(el.listeners.size, 0)
  }
})
test('hidden, inert, disabled and nonrendered targets are never focused', () => {
  for (const el of [element({ hidden: true }), element({ inert: true }), element({ disabled: true }), element({ visible: false })]) {
    assert.equal(focusDestination(el), false)
    assert.equal(el.calls.length, 0)
  }
  assert.equal(focusDestination(null), false)
})
test('failed focus restores a static target and allows later attempts', () => {
  const el = element({ canFocus: false })
  assert.equal(focusDestination(el), false)
  assert.equal(el.attrs.has('tabindex'), false)
  assert.equal(el.listeners.size, 0)
})
test('fragment lookup uses literal IDs and tolerates missing targets', () => {
  const el = element(), ids = []
  const doc = { getElementById: id => { ids.push(id); return id === 'a[b]' ? el : null } }
  assert.equal(reachFragment(doc, '#a%5Bb%5D'), true)
  assert.equal(reachFragment(doc, '#missing'), false)
  assert.equal(reachFragment(doc, '#%ZZ'), false)
  assert.deepEqual(ids, ['a[b]', 'missing'])
})
