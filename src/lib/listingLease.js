export const LEASE_LISTING_FIELDS = 'rental_arrangement,lease_min_months,lease_max_months,lease_advance_months,viewing_preference'
export const MAX_RENTAL_CENTAVOS = 999_999_999_999

export const isFixedTerm = listing => listing.rental_arrangement === 'fixed_term'

export const isPropertyCategory = slug => ['residential-properties', 'commercial-properties', 'land-lots'].includes(slug)

export function isMissingLeaseColumn(error) {
  return error?.code === '42703' && LEASE_LISTING_FIELDS.split(',').some(column => error.message?.includes(column))
}

export function isLeaseDay(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false
  const stamp = new Date(`${day}T00:00:00Z`)
  return Number.isFinite(stamp.getTime()) && stamp.toISOString().slice(0, 10) === day
}

function leaseEndForMonths(start, months) {
  const anniversary = new Date(`${start}T00:00:00Z`)
  const originalDay = anniversary.getUTCDate()
  anniversary.setUTCMonth(anniversary.getUTCMonth() + months, 1)
  const lastDay = new Date(anniversary)
  lastDay.setUTCMonth(lastDay.getUTCMonth() + 1, 0)
  anniversary.setUTCDate(Math.min(originalDay, lastDay.getUTCDate()) - 1)
  const end = anniversary.toISOString().slice(0, 10)
  return isLeaseDay(end) ? end : undefined
}

// These inclusive input bounds provide early feedback. The quote RPC applies
// the authoritative booking and calendar-billing policy.
export function leaseDateBounds(start, minimum, maximum) {
  if (!isLeaseDay(start) || ![minimum, maximum].every(months => Number.isInteger(months) && months >= 1 && months <= 12) || minimum > maximum) return {}
  return { min: leaseEndForMonths(start, minimum), max: leaseEndForMonths(start, maximum) }
}

const validAmount = cents => Number.isSafeInteger(cents) && cents >= 0

export function isLeaseQuote(quote, listingId, start, end) {
  return quote?.pricing_version === 'calendar_month_v1' && quote.listing_id === listingId && quote.start_date === start && quote.end_date === end
    && [quote.monthly_centavos, quote.rental_centavos, quote.deposit_centavos, quote.total_centavos, quote.initial_centavos].every(validAmount)
    && quote.monthly_centavos > 0 && quote.rental_centavos > 0
    && quote.total_centavos === quote.rental_centavos + quote.deposit_centavos
    && quote.initial_centavos > 0 && quote.initial_centavos <= quote.total_centavos
    && Array.isArray(quote.schedule) && quote.schedule.length >= 1 && quote.schedule.length <= 12
    && Number.isInteger(quote.advance_months) && quote.advance_months >= 1 && quote.advance_months <= quote.schedule.length
    && quote.schedule.every(period => isLeaseDay(period?.due_date) && isLeaseDay(period?.start_date)
      && isLeaseDay(period?.end_date) && validAmount(period?.amount_centavos))
}

export function leasePriceInCentavos(amount) {
  if (typeof amount !== 'string' || !/^(?:\d+|\d*\.\d{1,2})$/.test(amount)) return null
  const [whole, fraction = ''] = amount.split('.')
  const cents = Number(whole || 0) * 100 + Number(fraction.padEnd(2, '0'))
  return validAmount(cents) && cents <= MAX_RENTAL_CENTAVOS ? cents : null
}

export const listingPricingErrors = [
  'Enter a positive rental price with up to two decimal places.',
  'Enter a valid security deposit with up to two decimal places.',
  'The minimum rental charge exceeds the supported amount.',
]
