const PREVIEW_ORIGIN = 'https://erental.pages.dev'
export function parseSiteOrigin(value) {
  if (typeof value !== 'string') return null
  try {
    const origin = new URL(value)
    if (origin.protocol !== 'https:' || origin.username || origin.password || origin.port
      || origin.pathname !== '/' || origin.search || origin.hash || !origin.hostname.includes('.')) return null
    return origin.origin
  } catch {
    return null
  }
}
export const isEventId = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
const escapeByCharacter = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
export const escapeHtml = value => String(value).replace(/[&<>"']/g, character => escapeByCharacter[character])

const messages = {
  inquiry_received: ['messages',
    ['New rental inquiry', 'Someone sent an inquiry about one of your rentals. Sign in to read and reply in eRental.'],
    ['Bagong tanong tungkol sa paupahan', 'May nagtanong tungkol sa isa sa mga paupahan mo. Mag-sign in para basahin at sagutin ito sa eRental.']],
  message_received: ['messages',
    ['New reply about your rental', 'The owner replied to your rental conversation. Sign in to read the reply.'],
    ['Bagong sagot tungkol sa pag-upa mo', 'Sumagot ang may-ari sa usapan tungkol sa pag-upa mo. Mag-sign in para basahin ang sagot.']],
  booking_requested: ['bookings',
    ['New rental application', 'A renter submitted an application for your listing. Open the application to review the requested dates and next steps.'],
    ['Bagong aplikasyon sa pag-upa', 'May aplikasyong isinumite para sa iyong paupahan. Buksan ito para suriin ang mga petsa at susunod na hakbang.']],
  booking_accepted: ['bookings',
    ['Rental application accepted', 'The owner accepted your application. Sign in to review the rental record and any remaining steps.'],
    ['Tinanggap ang aplikasyon sa pag-upa', 'Tinanggap ng may-ari ang aplikasyon mo. Mag-sign in para suriin ang rekord at mga natitirang hakbang.']],
  booking_rejected: ['bookings',
    ['Rental application declined', 'The owner declined your rental application. You can review its status in eRental.'],
    ['Tinanggihan ang aplikasyon sa pag-upa', 'Tinanggihan ng may-ari ang aplikasyon mo. Makikita mo ang katayuan nito sa eRental.']],
  booking_cancelled: ['bookings',
    ['Rental cancelled', 'A rental involving your account was cancelled. Open the booking to review its current status.'],
    ['Kinansela ang pag-upa', 'Kinansela ang isang pag-upang may kaugnayan sa account mo. Buksan ang booking para makita ang katayuan nito.']],
  rental_completed: ['bookings',
    ['Rental completed', 'The rental is complete. You can review the record in eRental.'],
    ['Natapos ang pag-upa', 'Tapos na ang pag-upa. Makikita mo ang rekord nito sa eRental.']],
  rental_agreement_published: ['rentals',
    ['Rental agreement ready for review', 'Your current rental agreement is available. Sign in to read it and review the acceptance step.'],
    ['Handa nang suriin ang kasunduan sa pag-upa', 'Makikita na ang kasunduan mo sa pag-upa. Mag-sign in para basahin ito at suriin ang hakbang sa pagtanggap.']],
  rental_agreement_reminder: ['rentals',
    ['Rental agreement awaiting acceptance', 'The current agreement still needs your acceptance. Review its terms in your rental record.'],
    ['Kailangan pang tanggapin ang kasunduan sa pag-upa', 'Kailangan mo pang tanggapin ang kasalukuyang kasunduan. Suriin ang mga kondisyon sa rekord ng pag-upa.']],
  secure_payment_due_soon: ['rentals',
    ['Simulated payment due soon', 'An installment in your agreed payment schedule is due soon. Open the rental record to review the schedule.'],
    ['Malapit na ang takdang petsa ng simuladong bayad', 'Malapit na ang takdang petsa ng isang hulog sa napagkasunduang iskedyul. Buksan ang rekord para suriin ang iskedyul.'], true],
  secure_payment_due_today: ['rentals',
    ['Simulated payment due today', 'An installment in your agreed payment schedule is due today. Open the rental record to check its status.'],
    ['Ngayong araw ang takdang petsa ng simuladong bayad', 'Ngayong araw ang takdang petsa ng isang hulog sa napagkasunduang iskedyul. Buksan ang rekord para makita ang katayuan nito.'], true],
  secure_payment_overdue: ['rentals',
    ['Simulated payment overdue', 'An installment is past its agreed due date. Sign in to review the current payment status.'],
    ['Lampas na sa takdang petsa ang simuladong bayad', 'Lumampas na sa napagkasunduang petsa ang isang hulog. Mag-sign in para makita ang kasalukuyang katayuan nito.'], true],
  secure_payment_overdue_followup: ['rentals',
    ['Simulated payment still overdue', 'An installment remains outstanding after its agreed due date. Check its current status in the rental record.'],
    ['Lampas pa rin sa takdang petsa ang simuladong bayad', 'Nakabinbin pa rin ang isang hulog matapos ang takdang petsa. Tingnan ang katayuan nito sa rekord ng pag-upa.'], true],
  secure_checkout_failed: ['rentals',
    ['Simulated checkout needs attention', 'A simulated checkout attempt did not finish successfully. Check the latest status in the rental record.'],
    ['Kailangang suriin ang simuladong checkout', 'Hindi natapos nang maayos ang simuladong checkout. Tingnan ang pinakabagong katayuan sa rekord ng pag-upa.'], true],
  viewing_reminder: ['viewings',
    ['Your viewing is coming up', 'A confirmed viewing is coming up. Open the appointment for its time and meeting details.'],
    ['Malapit na ang nakatakdang pagtingin', 'Malapit na ang nakumpirmang pagtingin. Buksan ang appointment para makita ang oras at mga detalye ng pagkikita.']],
  viewing_reschedule_accepted: ['viewings',
    ['New viewing schedule confirmed', 'A new appointment time was confirmed. Open the viewing to check the updated schedule.'],
    ['Nakumpirma ang bagong iskedyul ng pagtingin', 'Nakumpirma ang bagong oras ng appointment. Buksan ang appointment para makita ang bagong iskedyul.']],
  rental_handover_agreement_pending: ['rentals',
    ['Handover depends on agreement acceptance', 'Your rental is approaching its start date. The agreement still needs acceptance before the handover can proceed.'],
    ['Kailangang tanggapin ang kasunduan bago ibigay ang inuupahan', 'Malapit na ang simula ng pag-upa. Kailangan pang tanggapin ang kasunduan bago maibigay ang inuupahan.']],
  rental_handover_payment_pending: ['rentals',
    ['Handover depends on simulated payment', 'Your rental is approaching its start date. An initial simulated payment still needs to be recorded before the handover can proceed.'],
    ['Kailangan pa ang simuladong bayad bago maibigay ang inuupahan', 'Malapit na ang simula ng pag-upa. Kailangan munang maitala ang unang simuladong bayad bago maibigay ang inuupahan.'], true],
  rental_handover_evidence_required: ['rentals',
    ['Handover evidence needed', 'A rental handover is approaching. Open the rental record to review the required evidence.'],
    ['Kailangan ang patunay sa pagbibigay ng inuupahan', 'Malapit nang ibigay ang inuupahan. Buksan ang rekord para suriin ang kinakailangang patunay.']],
  rental_handover_acknowledgment_required: ['rentals',
    ['Handover acknowledgment needed', 'The handover record is available. Open the rental to review it and check the required acknowledgment step.'],
    ['Kailangang kilalanin ang pagbibigay ng inuupahan', 'Makikita na ang rekord ng pagbibigay. Buksan ito para suriin ang kinakailangang pagkilala.']],
  rental_handover_review_pending: ['rentals',
    ['Handover awaiting review', 'The handover is awaiting administrative review. You can check the status in your rental record.'],
    ['Hinihintay ang pagsusuri sa pagbibigay ng inuupahan', 'Hinihintay ang pagsusuri ng administrator. Makikita ang katayuan sa rekord ng pag-upa.']],
  rental_return_upcoming: ['rentals',
    ['Rental return coming up', 'The agreed return date is approaching. Open the rental record to review the return steps.'],
    ['Malapit na ang takdang pagsasauli', 'Malapit na ang napagkasunduang petsa ng pagsasauli. Buksan ang rekord para suriin ang mga hakbang.']],
  rental_return_due_today: ['rentals',
    ['Rental return due today', 'The agreed return date is today. Open the rental record to review any steps that still need attention.'],
    ['Ngayong araw ang takdang pagsasauli', 'Ngayong araw ang napagkasunduang pagsasauli. Buksan ang rekord para suriin ang mga natitirang hakbang.']],
  rental_return_overdue: ['rentals',
    ['Rental return needs attention', 'The agreed return date has passed and the return is still open. Check its current status in eRental.'],
    ['Kailangang suriin ang pagsasauli', 'Lumipas na ang napagkasunduang pagsasauli at bukas pa ang rekord. Tingnan ang katayuan nito sa eRental.']],
  lease_expiration_30_days: ['rentals',
    ['Your lease is approaching its end', 'Your fixed-term lease is scheduled to end within 30 days. Open the rental record to review the dates and available options.'],
    ['Malapit nang matapos ang iyong pag-upa', 'Nakatakdang matapos ang pag-upa mo sa loob ng 30 araw. Buksan ang rekord para suriin ang mga petsa at opsyon.']],
  lease_expiration_7_days: ['rentals',
    ['Your lease ends within seven days', 'Your fixed-term lease is nearing its end date. Open the rental record to review the dates and available options.'],
    ['Matatapos ang pag-upa sa loob ng pitong araw', 'Malapit na ang takdang pagtatapos ng pag-upa mo. Buksan ang rekord para suriin ang mga petsa at opsyon.']],
  lease_expiration_1_day: ['rentals',
    ['Your lease is near its end date', 'Your fixed-term lease is near its scheduled end. Check the end date and any remaining steps in the rental record.'],
    ['Nalalapit na ang pagtatapos ng lease mo', 'Malapit na ang takdang pagtatapos ng lease mo. Tingnan ang petsa at anumang natitirang hakbang sa rekord ng pag-upa.']],
  lease_renewal_requested: ['bookings',
    ['Lease renewal requested', 'The tenant requested a renewal. Open the application to review the proposed term.'],
    ['May kahilingan na i-renew ang pag-upa', 'Humiling ang umuupa na i-renew ang pag-upa. Buksan ang aplikasyon para suriin ang iminumungkahing panahon.']],
  lease_renewal_accepted: ['bookings',
    ['Lease renewal accepted', 'The owner accepted your renewal application. Open the new booking to review the agreement and next steps.'],
    ['Tinanggap ang pag-renew ng pag-upa', 'Tinanggap ng may-ari ang aplikasyon mo sa pag-renew. Buksan ang bagong booking para suriin ang kasunduan at mga susunod na hakbang.']],
  lease_renewal_declined: ['bookings',
    ['Lease renewal declined', 'The owner declined your renewal application. Open the application to review its status.'],
    ['Tinanggihan ang pag-renew ng pag-upa', 'Tinanggihan ng may-ari ang aplikasyon mo sa pag-renew. Buksan ang aplikasyon para makita ang katayuan nito.']],
  secure_funding_confirmed: ['rentals',
    ['Simulated payment confirmed', 'An installment in your rental was recorded as funded in the simulation. Review the current status in eRental.'],
    ['Nakumpirma ang simuladong bayad', 'Naitala sa simulation ang bayad sa isang hulog. Tingnan ang kasalukuyang katayuan sa eRental.'], true],
  simulated_payment_recorded: ['bookings',
    ['Simulated payment recorded', 'A simulated payment was recorded for your rental. Sign in to review the booking.'],
    ['Naitala ang simuladong bayad', 'Naitala ang isang simuladong bayad para sa iyong pag-upa. Mag-sign in para suriin ang booking.'], true],
}

const chrome = {
  en: { action: 'Open in eRental', preferences: 'Manage email preferences', simulation: 'This is a simulation. No real money was collected or transferred.' },
  fil: { action: 'Buksan sa eRental', preferences: 'Pamahalaan ang mga kagustuhan sa email', simulation: 'Simulasyon ito. Walang totoong pera na nakolekta o nailipat.' },
}

function destination(siteOrigin, section, id, role) {
  if (section === 'rentals' || section === 'messages') return `${siteOrigin}/${section}/${id}`
  const incoming = role === 'owner' ? '?tab=incoming' : ''
  const anchor = section === 'viewings' ? 'viewing' : 'booking'
  return `${siteOrigin}/${section}${incoming}#${anchor}-${id}`
}

function render({ locale, title, body, url, simulation, siteOrigin, test = false }) {
  const preferencesUrl = `${siteOrigin}/notifications#notification-preferences`
  const { action, preferences, simulation: simulationNotice } = chrome[locale]
  const subject = `${test ? 'eRental test' : 'eRental'} · ${title}`
  const paragraphs = [title, body, ...(simulation ? [simulationNotice] : []), `${action}\n${url}`, `${preferences}\n${preferencesUrl}`]
  const html = `<!doctype html>
<html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;background:#f0f3f7;color:#15283f;font:16px/1.6 Arial,sans-serif;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f0f3f7;"><tr><td align="center" style="padding:28px 14px;">
<!--[if mso]><table role="presentation" width="568"><tr><td><![endif]-->
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:568px;border:1px solid #c6d0dc;background:#fff;">
<tr><td style="padding:22px 24px;border-top:4px solid #ffae63;background:#14283f;color:#fff;font-size:24px;font-weight:bold;">e<span style="color:#ffb777;">Rental</span></td></tr>
<tr><td style="padding:28px 24px 30px;">
<h1 style="margin:0 0 14px;color:#14283f;font-size:28px;line-height:1.2;">${escapeHtml(title)}</h1>
<p style="margin:0 0 24px;color:#33475c;">${escapeHtml(body)}</p>
${simulation ? `<p style="margin:0 0 24px;padding:12px 14px;border:1px solid #e6c293;background:#fff3e2;color:#532905;">${escapeHtml(simulationNotice)}</p>` : ''}
<table role="presentation" cellspacing="0" cellpadding="0"><tr><td style="border:1px solid #c57935;border-radius:6px;background:#ffad63;"><a href="${escapeHtml(url)}" style="display:inline-block;padding:10px 16px;color:#172b43;font-weight:bold;text-decoration:underline;">${escapeHtml(action)}</a></td></tr></table>
</td></tr>
<tr><td style="padding:12px 24px;border-top:1px solid #c6d0dc;background:#f7f9fc;"><a href="${escapeHtml(preferencesUrl)}" style="display:inline-block;padding:4px 0;color:#294e78;font-size:14px;text-decoration:underline;">${escapeHtml(preferences)}</a></td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`
  return { subject, text: paragraphs.join('\n\n'), html }
}

export function renderEmail({ template, recipient_role: role, entity_id: id, locale }, origin = PREVIEW_ORIGIN) {
  const siteOrigin = parseSiteOrigin(origin)
  if (!siteOrigin || !Object.hasOwn(messages, template) || !isEventId(id)
    || !['owner', 'renter'].includes(role) || !Object.hasOwn(chrome, locale)) {
    throw Error('Invalid email event')
  }
  const [section, english, filipino, simulation] = messages[template]
  const [title, body] = locale === 'fil' ? filipino : english
  return render({ locale, title, body, url: destination(siteOrigin, section, id, role), simulation, siteOrigin })
}

export function renderProviderTestEmail() {
  return render({ locale: 'en', title: 'Transactional email test',
    body: 'This synthetic eRental message checks the provider connection. No rental or account information is included.',
    url: `${PREVIEW_ORIGIN}/notifications`, siteOrigin: PREVIEW_ORIGIN, test: true })
}
