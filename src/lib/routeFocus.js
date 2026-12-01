// Route fragments are element IDs, never selectors or executable URLs.
export function fragmentId(hash) {
  if (typeof hash !== 'string' || !hash.startsWith('#') || hash.length < 2) return null
  try { return decodeURIComponent(hash.slice(1)) || null } catch { return null }
}

export function focusDestination(target) {
  if (!target || typeof target.focus !== 'function' || typeof target.scrollIntoView !== 'function') return false
  if (target.hidden || target.closest?.('[hidden], [inert]') || target.getClientRects?.().length === 0) return false
  const native = target.matches('a[href], button, input, select, textarea, summary, [tabindex], [contenteditable="true"]')
  if (!native) {
    target.setAttribute('tabindex', '-1')
    target.addEventListener('blur', () => {
      if (target.getAttribute('tabindex') === '-1') target.removeAttribute('tabindex')
    }, { once: true })
  }
  target.scrollIntoView({ block: 'start', behavior: 'auto' })
  target.focus({ preventScroll: true })
  return true
}

export function reachFragment(document, hash) {
  const id = fragmentId(hash)
  return id !== null && focusDestination(document.getElementById(id))
}
