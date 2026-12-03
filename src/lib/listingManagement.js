import { supabase } from './supabaseClient.js'
import { LEASE_LISTING_FIELDS } from './listingLease.js'

const LISTING_FIELDS = `id,owner_id,title,location_text,price,price_period,deposit,status,removed_by_admin,${LEASE_LISTING_FIELDS},categories(name),listing_photos(storage_path,sort_order)`
const BOOKING_FIELDS = 'id,listing_id,owner_id,status,start_date,end_date,secure_payment_required,lease_snapshot,renewal_of,renter:profiles!bookings_renter_id_fkey(display_name),rental_agreements(version,owner_accepted_at,renter_accepted_at),rental_handovers(stage),secure_handover_evidence(review_status),secure_returns(renter_response)'

export const managementPageSize = 12

export async function managementListing(id, ownerId, signal) {
  const { data, error } = await supabase.from('listings').select(LISTING_FIELDS)
    .eq('id', id).eq('owner_id', ownerId).maybeSingle().abortSignal(signal)
  if (error) throw error
  return data?.id === id && data.owner_id === ownerId ? data : null
}

export async function managementBookings(id, ownerId, group, today, page, signal) {
  const size = group === 'calendar' ? 250 : managementPageSize
  let query = supabase.from('bookings').select(BOOKING_FIELDS, { count: 'exact' })
    .eq('listing_id', id).eq('owner_id', ownerId)
    .order(group === 'current' || group === 'past' ? 'end_date' : 'start_date', { ascending: group !== 'current' && group !== 'past' })
    .order('id').order('version', { ascending: false, referencedTable: 'rental_agreements' })
    .limit(1, { referencedTable: 'rental_agreements' })

  switch (group) {
    case 'pending': query = query.eq('status', 'pending'); break
    case 'current': query = query.eq('status', 'accepted').lte('start_date', today); break
    case 'upcoming': query = query.eq('status', 'accepted').gt('start_date', today); break
    case 'past': query = query.in('status', ['completed', 'cancelled', 'rejected']); break
    case 'renewals': query = query.not('renewal_of', 'is', null); break
    case 'calendar': query = query.or(`status.eq.accepted,and(status.eq.pending,end_date.gte.${today})`); break
    default: throw Error('Unknown rental group')
  }

  const { data, error, count } = await query.range(page * size, (page + 1) * size - 1).abortSignal(signal)
  if (error) throw error
  if (!Array.isArray(data) || !Number.isSafeInteger(count) || count < data.length || data.length > size ||
      data.some(row => row.listing_id !== id || row.owner_id !== ownerId)) throw Error('Rental scope could not be verified')
  if (group === 'calendar' && count > size) throw Error('Calendar scope is incomplete')
  return { rows: data, count }
}

const one = value => Array.isArray(value) ? value[0] : value

export function agreementState(row) {
  const agreement = one(row.rental_agreements)
  if (row.status === 'pending' || row.status === 'rejected') return null
  if (!agreement) return 'Agreement not published'
  return agreement.owner_accepted_at && agreement.renter_accepted_at ? 'Agreement accepted' : 'Awaiting acceptance'
}

export function managementRentalState(row, today) {
  if (row.status !== 'accepted') return { pending: 'Pending', completed: 'Completed', rejected: 'Declined', cancelled: 'Cancelled' }[row.status] || 'Unavailable'
  if (row.start_date > today) return 'Upcoming reservation'
  const legacyStages = row.rental_handovers || []
  const returnResponse = one(row.secure_returns)?.renter_response
  if (returnResponse === 'accept' || returnResponse === 'dispute' || legacyStages.some(stage => stage.stage === 'check_out')) return 'Return recorded'
  const checkedIn = row.secure_payment_required ? one(row.secure_handover_evidence)?.review_status === 'approved'
    : legacyStages.some(stage => stage.stage === 'check_in')
  if (checkedIn) return row.end_date < today ? 'Return pending' : row.lease_snapshot ? 'Occupied' : 'In rental'
  return row.end_date < today ? 'Reservation ended' : 'Confirmed reservation'
}

export function managementOccupancy(current, today) {
  if (!current) return 'Occupancy unavailable'
  const states = current.rows.map(row => managementRentalState(row, today))
  return ['Return pending', 'Occupied', 'In rental', 'Return recorded', 'Confirmed reservation'].find(state => states.includes(state)) ||
    (current.count > current.rows.length ? 'Occupancy unavailable' : 'No current reservation')
}
