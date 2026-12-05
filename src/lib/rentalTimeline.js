export const TIMELINE_PAGE_SIZE = 25

const events = {
  booking_created: ['Booking created', 'Nagawa ang booking'],
  application_submitted: ['Application submitted', 'Naisumite ang aplikasyon'],
  booking_status: ['Booking status updated', 'Na-update ang status ng booking'],
  agreement_published: ['Agreement published', 'Nailathala ang kasunduan'],
  owner_accepted: ['Owner accepted the agreement', 'Tinanggap ng may-ari ang kasunduan'],
  renter_accepted: ['Renter accepted the agreement', 'Tinanggap ng umuupa ang kasunduan'],
  check_in: ['Check-in condition recorded', 'Naitala ang kondisyon sa check-in'],
  check_out: ['Check-out condition recorded', 'Naitala ang kondisyon sa check-out'],
  legacy_payment: ['Simulated payment recorded', 'Naitala ang simulasyong bayad'],
  legacy_refund: ['Simulated refund recorded', 'Naitala ang simulasyong refund'],
  funding: ['Simulated funding confirmed', 'Kumpirmado ang simulasyong pagpopondo'],
  release: ['Simulated release recorded', 'Naitala ang simulasyong release'],
  handover_submitted: ['Handover evidence submitted', 'Naisumite ang katibayan ng pag-abot'],
  handover_renter_ack: ['Renter acknowledged receipt', 'Kinilala ng umuupa ang pagtanggap'],
  handover_owner_ack: ['Owner confirmed handover', 'Kinumpirma ng may-ari ang pag-abot'],
  handover_review: ['Handover evidence reviewed', 'Nasuri ang katibayan ng pag-abot'],
  continuity_submitted: ['Owner acknowledged continued possession', 'Kinilala ng may-ari ang patuloy na paggamit'],
  continuity_renter_ack: ['Renter acknowledged continued possession', 'Kinilala ng umuupa ang patuloy na paggamit'],
  continuity_review: ['Continued possession reviewed', 'Nasuri ang patuloy na paggamit'],
  continuity_settlement: ['Predecessor lease settled for continued possession', 'Na-settle ang naunang lease para sa patuloy na paggamit'],
  return_submitted: ['Return evidence submitted', 'Naisumite ang katibayan ng pagsasauli'],
  return_response: ['Renter responded to return evidence', 'Tumugon ang umuupa sa katibayan ng pagsasauli'],
  cancellation_requested: ['Cancellation requested', 'Hiniling ang pagkansela'],
  cancellation_confirmed: ['No-transfer statement confirmed', 'Kinumpirma ang pahayag na walang paglipat'],
  settlement: ['Simulated settlement recorded', 'Naitala ang simulasyong settlement'],
  dispute_opened: ['Dispute opened', 'Nabuksan ang dispute'],
  dispute_resolved: ['Dispute resolved', 'Nalutas ang dispute'],
  checkout: ['Simulated checkout updated', 'Na-update ang simulasyong checkout'],
  hold_recorded: ['Release hold recorded', 'Naitala ang pag-hold sa release'],
  hold_cleared: ['Release hold cleared', 'Inalis ang pag-hold sa release'],
}

const states = {
  pending: ['Pending at this event', 'Nakabinbin noong pangyayaring ito'],
  accepted: ['Confirmed', 'Kumpirmado'],
  rejected: ['Declined', 'Tinanggihan'],
  cancelled: ['Cancelled', 'Kinansela'],
  completed: ['Completed', 'Nakumpleto'],
  rental: ['Rental payment', 'Bayad sa rental'],
  deposit: ['Deposit', 'Deposito'],
  approved: ['Approved', 'Inaprubahan'],
  accept: ['Condition and claim accepted', 'Tinanggap ang kondisyon at claim'],
  dispute: ['Condition or claim disputed', 'Tinutulan ang kondisyon o claim'],
  failed: ['Failed', 'Nabigo'],
}
const roleLabels = {
  owner: ['Owner', 'May-ari'],
  renter: ['Renter', 'Umuupa'],
  reviewer: ['Independent reviewer', 'Tagasuring walang kinikilingan'],
}

const copy = {
  heading: ['Rental timeline', 'Timeline ng rental'],
  description: ['Review recorded events and their references. The booking record and payment receipts show the current state.', 'Suriin ang mga naitalang pangyayari at reference. Makikita ang kasalukuyang status sa booking at mga resibo ng bayad.'],
  loading: ['Loading timeline…', 'Nilo-load ang timeline…'],
  unavailable: ['The rental timeline could not be loaded.', 'Hindi ma-load ang timeline ng rental.'],
  empty: ['No events are available on this page.', 'Walang available na pangyayari sa pahinang ito.'],
  retry: ['Retry timeline', 'Subukan muli ang timeline'],
  refresh: ['Refresh timeline', 'I-refresh ang timeline'],
  newer: ['Newer events', 'Mas bagong pangyayari'],
  older: ['Older events', 'Mas lumang pangyayari'],
  reference: ['Reference', 'Reference'],
  unknownState: ['State unavailable', 'Hindi available ang status'],
  unknownTime: ['Time unavailable', 'Hindi available ang oras'],
  unknownEvent: ['Recorded event', 'Naitalang pangyayari'],
}
const localized = (locale, value) => value[locale === 'fil' ? 1 : 0]
const lookup = (records, key) => Object.hasOwn(records, key) ? records[key] : null

export const timelineText = (locale, key) => localized(locale, copy[key])

export function rentalEventTime(locale, at) {
  if (typeof at !== 'string' || !Number.isFinite(Date.parse(at))) return null
  return new Intl.DateTimeFormat(locale === 'fil' ? 'fil-PH' : 'en-PH', {
    timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short',
  }).format(new Date(at)) + ' PHT'
}

export function presentRentalEvent(locale, event) {
  const label = lookup(events, event.kind)
  const state = lookup(states, event.state)
  const actor = lookup(roleLabels, event.actor_role)
  return {
    label: label ? localized(locale, label) : timelineText(locale, 'unknownEvent'),
    state: state ? localized(locale, state) : event.state == null ? null : timelineText(locale, 'unknownState'),
    actor: actor ? localized(locale, actor) : null,
    time: rentalEventTime(locale, event.happened_at),
  }
}

export function readTimelinePage(rows) {
  if (!Array.isArray(rows) || rows.length > TIMELINE_PAGE_SIZE + 1 ||
      rows.some(row => !row || typeof row.event_key !== 'string' || !row.event_key ||
        typeof row.kind !== 'string' || typeof row.reference !== 'string' ||
        typeof row.happened_at !== 'string' || !Number.isFinite(Date.parse(row.happened_at))) ||
      new Set(rows.map(row => row.event_key)).size !== rows.length) {
    throw new Error('Invalid timeline response')
  }
  const page = rows.slice(0, TIMELINE_PAGE_SIZE)
  const last = page.at(-1)
  return {
    rows: page,
    before: rows.length > TIMELINE_PAGE_SIZE
      ? { p_before_at: last.happened_at, p_before_key: last.event_key }
      : null,
  }
}
