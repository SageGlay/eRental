const messages = {
  heading: ['Action Center', 'Mga Kailangang Gawin'],
  attention: ['Needs your attention', 'Kailangan ang iyong pansin'],
  upcoming: ['Upcoming activity', 'Mga paparating na gawain'],
  recent: ['Recently completed', 'Katatapos lang'],
  loading: ['Checking your rental actions…', 'Sinusuri ang mga kailangang gawin sa iyong pagpapaupa o pagrenta…'],
  error: ['Your rental actions could not be checked.', 'Hindi masuri ang mga kailangang gawin.'],
  empty: ['Nothing needs your attention right now.', 'Wala kang kailangang asikasuhin ngayon.'],
  upcomingEmpty: ['No scheduled activity to show.', 'Walang nakatakdang gawain.'],
  moreAttention: ['Showing the highest-priority actions.', 'Ipinapakita ang mga dapat unahin.'],
  upcomingScope: ['Next activities within 30 days.', 'Mga susunod na gawain sa loob ng 30 araw.'],
  recentScope: ['Showing activity from the past 7 days.', 'Mga gawaing natapos sa nakaraang 7 araw.'],
  listing: ['Rental listing', 'Listing na pinaparenta'],
  overdue: ['Overdue', 'Lampas na sa takdang petsa'],
  blocking: ['Required to proceed', 'Kailangan bago magpatuloy'],
  today: ['Today', 'Ngayong araw'],
  scheduled: ['Scheduled', 'Nakatakda'],
  outstanding: ['For review', 'Para sa pagsusuri'],
  pending_checkout: ['Confirmation pending', 'Hinihintay ang kumpirmasyon'],
  under_review: ['Under review', 'Sinusuri pa'],
  completed: ['Recorded', 'Naitala'],
  rental: ['Rental installment', 'Hulog sa renta'],
  deposit: ['Security deposit', 'Depositong panseguridad'],
  reviewPayment: ['Review payment', 'Suriin ang bayad'],
  paymentSchedule: ['View payment schedule', 'Tingnan ang iskedyul ng bayad'],
  agreement: ['Open agreement', 'Buksan ang kasunduan'],
  application: ['Open application', 'Buksan ang aplikasyon'],
  viewing: ['Open viewing', 'Buksan ang iskedyul ng pagbisita'],
  handover: ['Open handover record', 'Buksan ang tala ng pag-abot'],
  return: ['Open return record', 'Buksan ang tala ng pagsasauli'],
  renewal: ['Open renewal options', 'Buksan ang mga opsiyon sa pag-renew'],
  record: ['Open rental record', 'Buksan ang tala ng pagrenta'],
  dispute: ['Open dispute record', 'Buksan ang tala ng pagtutol'],
  verification: ['Open verification', 'Buksan ang pagberipika'],
  calendar: ['Open listing calendar', 'Buksan ang kalendaryo ng listing'],
}

const tasks = {
  application_review: ['user', 'application', ['Review incoming application', 'Suriin ang natanggap na aplikasyon'], ['Check the requested dates and the applicant’s screening information.', 'Tingnan ang hiniling na mga petsa at ang impormasyon ng aplikante.']],
  agreement_publish: ['bookmark', 'agreement', ['Publish rental agreement', 'Ilathala ang kasunduan sa pagrenta'], ['Prepare the agreement for both parties to accept.', 'Ihanda ang kasunduang tatanggapin ng dalawang panig.']],
  agreement_accept: ['bookmark', 'agreement', ['Review and accept agreement', 'Suriin at tanggapin ang kasunduan'], ['Read the published terms before recording your acceptance.', 'Basahin ang nailathalang mga tuntunin bago itala ang pagtanggap.']],
  verification_required: ['shield', 'verification', ['Complete identity verification', 'Kumpletuhin ang pagberipika ng pagkakakilanlan'], ['Verification is required for secure payment and handover.', 'Kailangan ang pagberipika para sa ligtas na pagbabayad at pag-abot.']],
  payment_initial: ['shield', 'reviewPayment', ['Complete required initial payment', 'Kumpletuhin ang paunang bayad'], ['Initial payments are required before handover.', 'Kailangan ang paunang bayad bago ang pag-abot.']],
  payment_monthly: ['calendar', 'reviewPayment', ['Monthly rent is due', 'Nakatakda ang buwanang renta'], ['Review the agreed installment in the payment schedule.', 'Suriin ang napagkasunduang hulog sa iskedyul ng bayad.']],
  payment_installment: ['calendar', 'reviewPayment', ['Rental installment is due', 'Nakatakda ang hulog sa renta'], ['Review the agreed installment in the payment schedule.', 'Suriin ang napagkasunduang hulog sa iskedyul ng bayad.']],
  payment_overdue: ['clock', 'reviewPayment', ['Review an overdue payment', 'Suriin ang bayad na lampas sa takdang petsa'], ['This payment is still outstanding.', 'Hindi pa nababayaran ang obligasyong ito.']],
  payment_expected: ['calendar', 'paymentSchedule', ['Review scheduled tenant payment', 'Suriin ang nakatakdang bayad ng umuupa'], ['Check the obligation in the agreed payment schedule.', 'Tingnan ang obligasyon sa napagkasunduang iskedyul.']],
  payment_pending: ['clock', 'reviewPayment', ['Check pending checkout', 'Suriin ang checkout na hinihintay ang kumpirmasyon'], ['Check the existing checkout for its latest result.', 'Tingnan ang pinakabagong resulta ng kasalukuyang checkout.']],
  payment_reconciliation: ['shield', 'record', ['Payment records need reconciliation', 'Kailangang pagtugmain ang mga tala ng bayad'], ['Open the rental record to review the payment status.', 'Buksan ang tala ng pagrenta upang suriin ang kalagayan ng bayad.']],
  viewing_request: ['calendar', 'viewing', ['Respond to a viewing request', 'Sagutin ang kahilingang bumisita'], ['Review the requested time and confirm, propose a time, or decline.', 'Suriin ang hiniling na oras at kumpirmahin, magmungkahi ng oras, o tanggihan.']],
  viewing_proposal: ['calendar', 'viewing', ['Review proposed viewing time', 'Suriin ang mungkahing oras ng pagbisita'], ['Review the owner’s proposed change in the viewing record.', 'Suriin ang iminungkahing pagbabago ng may-ari sa tala ng pagbisita.']],
  viewing_confirmed: ['calendar', 'viewing', ['Confirmed viewing', 'Kumpirmadong pagbisita'], ['Check the appointment time and meeting details.', 'Tingnan ang oras at mga detalye ng pagkikita.']],
  viewing_complete: ['check', 'viewing', ['Review past viewing', 'Suriin ang nakaraang pagbisita'], ['Record completion if the appointment took place.', 'Itala ang pagkumpleto kung natuloy ang pagbisita.']],
  viewing_completed: ['check', 'viewing', ['Viewing completed', 'Natapos ang pagbisita'], ['The viewing record shows the completed appointment.', 'Naitala na tapos na ang pagbisita.']],
  handover_scheduled: ['key', 'handover', ['Upcoming rental start', 'Paparating na simula ng rental'], ['Review the agreed dates and the steps in the rental record.', 'Suriin ang mga napagkasunduang petsa at mga hakbang sa tala ng rental.']],
  handover_prepare: ['key', 'handover', ['Prepare handover', 'Ihanda ang pag-abot'], ['Record the condition and submit evidence through handover verification.', 'Itala ang kondisyon at isumite ang katibayan sa pagberipika ng pag-abot.']],
  handover_resubmit: ['key', 'handover', ['Resubmit handover evidence', 'Muling magsumite ng katibayan ng pag-abot'], ['Review the rejection reason before submitting a new version.', 'Basahin ang dahilan ng pagtanggi bago magsumite ng bagong bersiyon.']],
  handover_acknowledge: ['key', 'handover', ['Acknowledge handover', 'Kilalanin ang pagtanggap'], ['Review the evidence and acknowledge after receiving the rental.', 'Suriin ang katibayan at kilalanin ang pagtanggap kapag nakarating na sa iyo ang nirentahan.']],
  handover_confirm: ['key', 'handover', ['Confirm handover', 'Kumpirmahin ang pag-abot'], ['Use the renter’s single-use code in the handover record.', 'Gamitin ang pang-isahang code ng umuupa sa tala ng pag-abot.']],
  occupancy_upcoming: ['building', 'record', ['Upcoming reservation', 'Paparating na reserbasyon'], ['Review the rental record before the agreed start date.', 'Suriin ang tala ng pagrenta bago ang napagkasunduang simula.']],
  return_prepare: ['box', 'return', ['Prepare for rental return', 'Maghanda para sa pagsasauli'], ['Check the agreed end date and arrange the return with the owner.', 'Tingnan ang napagkasunduang petsa ng pagtatapos at ayusin ang pagsasauli kasama ang may-ari.']],
  return_submit: ['box', 'return', ['Submit return evidence', 'Isumite ang katibayan ng pagsasauli'], ['Record the condition after receiving the returned rental.', 'Itala ang kondisyon kapag natanggap na ang isinauli.']],
  return_review: ['box', 'return', ['Review return and deposit claim', 'Suriin ang pagsasauli at kahilingan sa deposito'], ['Check the recorded condition and any proposed deduction.', 'Tingnan ang naitalang kondisyon at anumang iminumungkahing kaltas.']],
  return_disputed: ['shield', 'return', ['Review disputed return', 'Suriin ang tinututulang pagsasauli'], ['The recorded return claim is under review.', 'Sinusuri pa ang naitalang kahilingan sa pagsasauli.']],
  dispute_review: ['shield', 'dispute', ['Review an open dispute', 'Suriin ang bukas na pagtutol'], ['Check the case for any statement or response you can provide.', 'Tingnan kung may pahayag o tugon kang maibibigay sa kaso.']],
  release_hold: ['shield', 'handover', ['Review release hold', 'Suriin ang pagpigil sa paglabas ng pondo'], ['Check the rental record for the current hold.', 'Tingnan ang tala ng pagrenta para sa kasalukuyang pagpigil.']],
  cancellation_review: ['shield', 'return', ['Review pending cancellation', 'Suriin ang pagkanselang hinihintay'], ['Check the cancellation details in the rental record.', 'Tingnan ang mga detalye ng pagkansela sa tala ng pagrenta.']],
  renewal_request: ['calendar', 'renewal', ['Request lease renewal', 'Humiling ng pag-renew ng lease'], ['Check renewal options for a new term.', 'Tingnan ang mga opsiyon sa pag-renew para sa bagong termino.']],
  renewal_review: ['calendar', 'application', ['Review renewal request', 'Suriin ang kahilingan sa pag-renew'], ['Review the proposed new term in its application.', 'Suriin sa aplikasyon ang iminungkahing bagong termino.']],
  renewal_approved: ['check', 'record', ['Review approved renewal', 'Suriin ang inaprubahang pag-renew'], ['The renewed term has its own agreement and payment record.', 'May sariling kasunduan at tala ng bayad ang bagong termino.']],
  lease_expiration: ['calendar', 'renewal', ['Review upcoming lease expiration', 'Suriin ang paparating na pagtatapos ng lease'], ['Check the agreed end date and the lease’s current options.', 'Tingnan ang napagkasunduang huling petsa at mga opsiyon para sa lease.']],
  availability_conflict: ['calendar', 'calendar', ['Review an availability conflict', 'Suriin ang salungatan sa mga petsa'], ['An application overlaps blocked dates or a confirmed reservation.', 'May aplikasyong kasabay ng mga nakasarang petsa o ng kumpirmadong reserbasyon.']],
  settlement_review: ['check', 'return', ['Review deposit settlement', 'Suriin ang huling pagtutuos ng deposito'], ['The reviewed settlement is recorded in the rental.', 'Naitala sa rekord ng pagrenta ang nasuring pagtutuos.']],
}

const localized = (locale, pair) => pair[locale === 'fil' ? 1 : 0]
export const actionCenterText = (locale, key) => localized(locale, messages[key])

const id = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const validId = value => typeof value === 'string' && id.test(value)
const validDay = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value
const validAppointment = value => typeof value === 'string' && Number.isFinite(Date.parse(value))
const nonnegativeAmount = value => Number.isSafeInteger(value) && value > 0
const statuses = ['overdue', 'blocking', 'today', 'scheduled', 'outstanding', 'pending_checkout', 'under_review', 'completed']

export function readActionCenter(data, role, listingId, surface) {
  const cap = surface === 'all' ? 6 : 3
  const validRow = row => row && Object.hasOwn(tasks, row.kind) && validId(row.entity_id) && validId(row.source_id)
    && (row.listing_id === null || validId(row.listing_id)) && (!listingId || row.listing_id === listingId)
    && (row.title === null || typeof row.title === 'string')
    && (row.due_date === null || validDay(row.due_date))
    && (row.appointment_at === null || validAppointment(row.appointment_at))
    && (row.amount_centavos === null || nonnegativeAmount(row.amount_centavos))
    && (row.payment_kind === null || ['rental', 'deposit'].includes(row.payment_kind))
    && Number.isInteger(row.priority) && row.priority >= 1 && row.priority <= 5 && statuses.includes(row.status)
  const validLane = (lane, more) => Array.isArray(lane) && lane.length <= cap && lane.every(validRow)
    && typeof more === 'boolean' && (!more || lane.length === cap)
  if (!data || data.role !== role || data.listing_id !== listingId || !validDay(data.as_of)
    || !validLane(data.attention, data.attention_has_more) || !validLane(data.upcoming, data.upcoming_has_more)
    || !validLane(data.recent, data.recent_has_more)) throw new Error('Invalid rental action data')
  return data
}

const fragments = {
  agreement: 'secure-agreement-heading',
  handover: 'rental-handover-heading',
  return: 'rental-return-heading',
  dispute: 'rental-disputes-heading',
  reviewPayment: 'secure-payment-schedule',
  paymentSchedule: 'secure-payment-schedule',
  renewal: 'lease-renewal',
}

export function actionPresentation(locale, row, role) {
  const [icon, destination, title, detail] = tasks[row.kind]
  const action = row.kind === 'handover_scheduled' ? 'record'
    : role === 'owner' && destination === 'reviewPayment' ? 'paymentSchedule' : destination
  const rental = `/rentals/${row.entity_id}`
  const link = {
    application: `/bookings?tab=incoming#booking-${row.entity_id}`,
    viewing: `/viewings${role === 'owner' ? '?tab=incoming' : ''}#viewing-${row.entity_id}`,
    calendar: `/listings/${row.listing_id}/manage?section=calendar`,
    verification: '/verification',
    record: rental,
  }[destination] || `${rental}#${fragments[destination]}`
  return { icon, title: localized(locale, title), detail: localized(locale, detail), label: actionCenterText(locale, action), link }
}
