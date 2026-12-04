// Event facts are displayed using this registry and the localized copy in notificationCopy.js.
// The source identifier in each row points to the record used by its approved route.
export const NOTIFICATION_CATEGORIES = Object.freeze({
  rentals: { label: 'Rentals and applications', icon: 'box' },
  payments: { label: 'Payments', icon: 'wallet' },
  messages: { label: 'Messages', icon: 'message' },
  viewings: { label: 'Viewings', icon: 'calendar' },
  agreements: { label: 'Agreements and handovers', icon: 'file' },
  leases: { label: 'Leases and renewals', icon: 'home' },
  account: { label: 'Account and security', icon: 'shield' },
})

const participants = ['owner', 'renter']
const rentalRecord = (id) => '/rentals/' + id
const booking = (id, role) => '/bookings' + (role === 'owner' ? '?tab=incoming' : '') + '#booking-' + id

const destinations = {
  bookings: ['rentals', 'booking', booking],
  legacyPayment: ['payments', 'booking', booking],
  rentalUpdates: ['rentals', 'booking', rentalRecord],
  payments: ['payments', 'booking', rentalRecord],
  agreements: ['agreements', 'booking', rentalRecord],
  leases: ['leases', 'booking', rentalRecord],
  security: ['account', 'booking', rentalRecord],
  messages: ['messages', 'conversation', (id) => '/messages/' + id],
  viewings: ['viewings', 'viewing', (id, role) => '/viewings' + (role === 'owner' ? '?tab=incoming' : '') + '#viewing-' + id],
  verification: ['account', 'verification', () => '/verification', ['applicant']],
  conversationReport: ['account', 'conversation', (id) => '/messages/' + id + '#conversation-reports', ['reporter']],
  reviewDispute: ['account', 'reviewDispute', (id) => '/review-disputes#dispute-' + id, ['owner']],
  listingReview: ['rentals', 'listing', (id) => '/listings/' + id + '#rental-reviews'],
}

function event(destination, title, description, options = {}) {
  const [category, sourceEntityType, route, defaultRoles = participants] = destinations[destination]
  return {
    category, sourceEntityType, route, title, description, icon: NOTIFICATION_CATEGORIES[category].icon,
    recipientRoles: options.role ? [options.role] : defaultRoles,
    actionability: options.review ? 'review-record' : 'information',
    reminder: Boolean(options.reminder),
    deduplication: options.deduplication ?? 'recipient + event + source',
  }
}

const reminder = { reminder: true, review: true, deduplication: 'recipient + event + source + phase' }
const expiration = event('leases', 'Lease expiration reminder',
  'This reminder was sent as the scheduled end approached. Open the rental record for the current end date and renewal options.', reminder)

export const NOTIFICATION_EVENTS = Object.freeze({
  booking_requested: event('bookings', 'New booking request', 'A renter requested dates for your listing.', { role: 'owner', review: true }),
  booking_accepted: event('bookings', 'Booking accepted', 'Your rental request has been accepted. Check the booking for dates and next steps.', { role: 'renter' }),
  booking_rejected: event('bookings', 'Booking declined', 'The owner declined your rental request.', { role: 'renter' }),
  booking_cancelled: event('bookings', 'Booking cancelled', 'Open the booking to check its updated status.'),
  rental_completed: event('bookings', 'Rental completed', 'Your rental was marked complete. Open the booking for details.'),
  inquiry_received: event('messages', 'New rental inquiry', 'Open the conversation to read the first message.', { deduplication: 'recipient + message' }),
  message_received: event('messages', 'New rental message', 'You have a new message in a rental conversation.', { deduplication: 'recipient + message' }),
  simulated_payment_recorded: event('legacyPayment', 'Simulated payment recorded', 'The booking has a simulated payment entry. No money changed hands.'),
  simulated_refund_recorded: event('legacyPayment', 'Simulated refund recorded', 'The booking has a simulated refund entry. No money changed hands.'),
  verification_approved: event('verification', 'Account verification approved', 'Open account verification to see your current status.'),
  verification_rejected: event('verification', 'Verification request declined', 'Open account verification to read the decision and available next steps.'),
  viewing_requested: event('viewings', 'New viewing request', 'A renter requested a time to view your rental.', { role: 'owner', review: true }),
  viewing_confirmed: event('viewings', 'Viewing confirmed', 'Open the appointment for the confirmed time and details.', { role: 'renter' }),
  viewing_declined: event('viewings', 'Viewing declined', 'The owner declined your viewing request.', { role: 'renter' }),
  viewing_reschedule_proposed: event('viewings', 'New viewing time proposed', 'Open the appointment to review the proposed time.', { review: true }),
  viewing_reschedule_accepted: event('viewings', 'New viewing time confirmed', 'The proposed time was accepted. Open the appointment for details.'),
  viewing_reschedule_declined: event('viewings', 'Proposed viewing time declined', 'Open the appointment to check its current schedule.'),
  viewing_cancelled: event('viewings', 'Viewing cancelled', 'The viewing appointment was cancelled.'),
  viewing_completed: event('viewings', 'Viewing completed', 'The appointment was marked complete.'),
  review_published: event('listingReview', 'New rental review', 'A renter published a review for your listing.', { role: 'owner' }),
  review_response_published: event('listingReview', 'Owner responded to your review', 'Open the listing to see the response.', { role: 'renter' }),
  review_dispute_resolved: event('reviewDispute', 'Review dispute resolved', 'Open your review disputes to see the decision.'),
  review_visibility_updated: event('listingReview', 'Review visibility updated', 'An administrator reviewed the visibility of your rental review.', { role: 'renter' }),
  rental_agreement_published: event('agreements', 'Rental agreement available', 'Review the current private rental agreement.', { review: true }),
  rental_agreement_accepted: event('agreements', 'Agreement acknowledged', 'The other participant accepted this version.'),
  rental_agreement_mutual: event('agreements', 'Agreement accepted by both parties', 'Open the rental record for the next steps.'),
  secure_settlement_appeal_opened: event('payments', 'Settlement review requested', 'An independent review was requested. Previous financial records remain unchanged.'),
  secure_settlement_appeal_reviewed: event('payments', 'Settlement review recorded', 'Review the findings in the rental record.'),
  secure_payment_due_soon: event('payments', 'Payment schedule reminder', 'Check the agreed payment schedule for the latest status. No automatic charge occurs.', { reminder: true, review: true, deduplication: 'recipient + obligation + phase' }),
  secure_payment_overdue: event('payments', 'Overdue payment notice', 'A payment was recorded as overdue when this notice was sent. Check the latest status. No automatic penalty applies.', { reminder: true, review: true, deduplication: 'recipient + obligation + phase' }),
  secure_funding_confirmed: event('payments', 'Simulated funding confirmed', 'Review the held balance and next verification steps. No real money changed hands.'),
  secure_checkout_failed: event('payments', 'Sandbox checkout failed', 'Review the payment record before retrying.', { role: 'renter' }),
  secure_dispute_opened: event('security', 'Transaction dispute opened', 'Review the case and submit your statement. Remaining releases are frozen.', { review: true }),
  secure_dispute_proposed: event('security', 'Dispute resolution proposed', 'Review the proposed decision and submit any appeal before approval.', { review: true }),
  secure_dispute_appealed: event('security', 'Dispute evidence or appeal added', 'Review the case; a renewed administrative review is required.'),
  secure_dispute_resolved: event('security', 'Transaction dispute resolved', 'Review the decision and updated transaction records.'),
  secure_return_submitted: event('agreements', 'Return evidence submitted', 'Review the returned item condition and any proposed deposit deduction.', { review: true }),
  secure_return_responded: event('agreements', 'Return response recorded', 'Review the renter response and settlement status.'),
  secure_cancellation_requested: event('agreements', 'Cancellation review requested', 'Review the no-transfer cancellation statement.'),
  secure_transaction_settled: event('payments', 'Simulated transaction settled', 'Review the final rental and refund records. No real money changed hands.'),
  secure_handover_approved: event('agreements', 'Handover approved', 'Review the simulated release and rental record.'),
  secure_handover_rejected: event('agreements', 'Handover evidence rejected', 'Review the decision reason and prepare new evidence.', { review: true }),
  secure_rental_released: event('payments', 'Simulated rental funds released', 'Review the rental record. No real money changed hands.'),
  secure_release_frozen: event('security', 'Remaining rental releases frozen', 'Review the reported transaction problem.'),
  secure_handover_submitted: event('agreements', 'Handover evidence submitted', 'Review the private photograph and condition before acknowledging receipt.', { review: true }),
  secure_handover_ready: event('agreements', 'Handover awaiting admin review', 'Both participants acknowledged the handover. No payout is authorized yet.'),
  rental_check_in: event('agreements', 'Rental check-in recorded', 'Review the recorded rental condition.'),
  rental_check_out: event('agreements', 'Rental check-out recorded', 'Review the recorded return condition.'),
  conversation_report_resolved: event('conversationReport', 'Conversation report resolved', 'Open your conversation to check the report status.'),

  secure_payment_due_today: event('payments', 'Payment due date reminder', 'A scheduled payment reached its due date. Check the current status in the payment schedule. No automatic charge occurs.', { ...reminder, role: 'renter' }),
  secure_payment_overdue_followup: event('payments', 'Overdue payment follow-up', 'A payment was still outstanding when this notice was sent. Check the current payment schedule. No automatic penalty applies.',
    { ...reminder, role: 'renter', deduplication: 'recipient + obligation + overdue week' }),
  viewing_reminder: event('viewings', 'Viewing appointment reminder', 'Open the appointment for the latest confirmed date and time.',
    { ...reminder, deduplication: 'recipient + appointment + scheduled timestamp' }),
  rental_agreement_reminder: event('agreements', 'Agreement acceptance reminder', 'An agreement was awaiting your response when this was sent. Open the rental record for its latest version and status.', reminder),
  rental_handover_agreement_pending: event('agreements', 'Agreement status before handover', 'Agreement acceptance was pending when this was sent. Check the rental record for the current handover steps.', reminder),
  rental_handover_payment_pending: event('agreements', 'Payment status before handover', 'The initial payment was pending when this was sent. Check the rental record for funding and handover status.', reminder),
  rental_handover_evidence_required: event('agreements', 'Handover evidence reminder', 'Handover evidence was pending when this was sent. Open the rental record for the latest status.', reminder),
  rental_handover_acknowledgment_required: event('agreements', 'Handover acknowledgment reminder', 'An acknowledgment was pending when this was sent. Open the rental record for the latest status.', reminder),
  rental_handover_review_pending: event('agreements', 'Handover review update', 'The handover was awaiting review when this was sent. Open the rental record for the latest status.', { ...reminder, review: false }),
  rental_return_upcoming: event('rentalUpdates', 'Rental return reminder', 'Open the rental record for the agreed return date and the current return steps.', reminder),
  rental_return_due_today: event('rentalUpdates', 'Rental return date reminder', 'The rental reached its scheduled return date. Open the rental record to check the current status.', reminder),
  rental_return_overdue: event('rentalUpdates', 'Overdue rental return notice', 'The expected return date had passed when this notice was sent. Check the rental record for updates.', reminder),
  lease_expiration_30_days: expiration,
  lease_expiration_7_days: expiration,
  lease_expiration_1_day: expiration,
  lease_renewal_requested: event('leases', 'Lease renewal requested', 'A tenant requested a new lease term. Open the renewal record for the application and its latest status.', { role: 'owner', review: true }),
  lease_renewal_accepted: event('leases', 'Lease renewal application accepted', 'Open the renewal record to review its agreement and next steps.', { role: 'renter', review: true }),
  lease_renewal_declined: event('leases', 'Lease renewal application declined', 'Open the renewal record for the outcome.', { role: 'renter' }),
})

const fallback = { category: 'account', icon: 'bell', title: 'Account update', description: 'An update was recorded for your account.' }
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const typesByCategory = Object.fromEntries(Object.keys(NOTIFICATION_CATEGORIES).map((category) => [
  category, Object.keys(NOTIFICATION_EVENTS).filter((type) => NOTIFICATION_EVENTS[type].category === category),
]))
const nonAccountTypes = Object.keys(NOTIFICATION_EVENTS).filter((type) => NOTIFICATION_EVENTS[type].category !== 'account')

export function filterNotificationCategory(query, category) {
  // Unrecognized historical events remain visible as account updates.
  if (category === 'account') return query.not('event_type', 'in', `(${nonAccountTypes.join(',')})`)
  return typesByCategory[category] ? query.in('event_type', typesByCategory[category]) : query
}

export function notificationDisplay({ event_type: type, recipient_role: role, entity_id: id }) {
  const template = Object.hasOwn(NOTIFICATION_EVENTS, type) ? NOTIFICATION_EVENTS[type] : null
  const { icon, title, description, category, reminder = false } = template ?? fallback
  const to = template?.recipientRoles.includes(role) && typeof id === 'string' && uuid.test(id)
    ? template.route(id, role)
    : null
  return { icon, title, description, category, reminder, to }
}
