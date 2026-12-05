export const COMPARISON_LIMIT = 3
const listingIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

export function isComparisonId(id) {
  return typeof id === 'string' && listingIdPattern.test(id)
}

export function toggleComparisonId(ids, id) {
  if (!isComparisonId(id)) return ids
  if (ids.includes(id)) return ids.filter(selected => selected !== id)
  return ids.length < COMPARISON_LIMIT ? [...ids, id] : ids
}

export function suggestionPrefix(value) {
  const prefix = value.trim()
  if (Array.from(prefix).length > 60) return ''
  return /^[\p{L}\p{N}][\p{L}\p{N} .'-]*[\p{L}\p{N}]$/u.test(prefix) ? prefix : ''
}

export function comparisonAmount(amount) {
  if ((typeof amount !== 'string' && typeof amount !== 'number') || String(amount).trim() === '') return null
  const value = Number(amount)
  return Number.isFinite(value) && value >= 0 ? value : null
}
