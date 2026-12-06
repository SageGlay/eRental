import { supabase } from './supabaseClient.js'
import { formatDate } from './format.js'
import { isLeaseDay, leasePriceInCentavos, MAX_RENTAL_CENTAVOS } from './listingLease.js'

export { manilaToday as today } from './businessDate.js'

export const STATUS_LABELS = {
  pending: 'Pending',
  accepted: 'Confirmed',
  rejected: 'Declined',
  cancelled: 'Cancelled',
  completed: 'Completed',
}
export const formatRange = (start, end) =>
  start === end
    ? formatDate(start)
    : `${formatDate(start)} – ${formatDate(end)}`
// The database raises clear messages for most rules; this only rewrites the technical ones.
export function friendlyBookingError(error) {
  const message = error?.message ?? ''
  if (message.includes('bookings_one_pending_per_renter'))
    return 'You already have a pending request for this listing.'
  if (message.includes('bookings_no_overlap'))
    return 'Those dates overlap with another confirmed booking.'
  return message || 'Something went wrong. Please try again.'
}

// Returns null on success, or an error message. The database decides whether the change is allowed.
export async function setBookingStatus(id, status, signal) {
  const {
    data,
    error,
    status: responseStatus,
  } = await supabase
    .from('bookings')
    .update({ status })
    .eq('id', id)
    .select('id')
    .abortSignal(signal)
  if (error) return bookingActionError(error, responseStatus)
  if (!data?.length) return 'That booking could not be updated.'
  return null
}

export async function simulateBookingPayment(id, signal) {
  const { error, status } = await supabase
    .rpc('simulate_payment', { p_booking_id: id })
    .abortSignal(signal)
  return error ? bookingActionError(error, status) : null
}

function bookingActionError(error, status) {
  // An unavailable response can hide a committed change. Reload the booking
  // before letting the user repeat the action.
  if (!status || status === 408 || status >= 500) throw error
  return friendlyBookingError(error)
}

// Display-only estimate. The database calculates the real simulated amounts when the renter pays.
function rentalUnits(b) {
  const days =
    Math.round((new Date(b.end_date) - new Date(b.start_date)) / 86400000) + 1
  return {
    days,
    units:
    {
      hour: days * 24,
      day: days,
      week: Math.ceil(days / 7),
      month: Math.ceil(days / 30),
    }[b.price_period] ?? Math.ceil(days / 365),
  }
}

export function hasSupportedStandardCharge(b) {
  if (!isLeaseDay(b.start_date) || !isLeaseDay(b.end_date)) return false
  if (!['hour', 'day', 'week', 'month', 'year'].includes(b.price_period)) return false
  const rental = leasePriceInCentavos(String(b.price))
  const deposit = leasePriceInCentavos(String(b.deposit ?? 0))
  const { days, units } = rentalUnits(b)
  return rental > 0 && deposit !== null && days >= 1 && days <= 366 && rental * units <= MAX_RENTAL_CENTAVOS
}

export function estimateAmounts(b) {
  const { units } = rentalUnits(b)
  const rental = Number(b.price) * units
  const deposit = Number(b.deposit ?? 0)
  return { rental, deposit, total: rental + deposit }
}
