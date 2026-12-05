import { calendarLease } from './leasePresentation.js'

export const amendmentDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)

export function amendmentQuote(value) {
  if (value?.pricing_version === 'calendar_month_v1') return calendarLease(value)
  if (value?.pricing_version !== 'booking_rate_v1' || !amendmentDate(value.start_date)
      || !amendmentDate(value.end_date) || value.start_date > value.end_date) return null
  const amounts = [value.rental_centavos, value.deposit_centavos, value.total_centavos]
  if (!amounts.every(amount => Number.isSafeInteger(amount) && amount >= 0)
      || value.rental_centavos + value.deposit_centavos !== value.total_centavos) return null
  return value
}

export const amendmentError = error => ({
  '23P01': 'Those dates are no longer available.',
  '22023': 'The revised dates or quote need to be checked.',
  '42501': 'This change is no longer available for the rental.',
  '23505': 'Check the current amendment before starting another.',
  '40001': 'The rental changed. Check its current terms and try again.',
})[error?.code]
