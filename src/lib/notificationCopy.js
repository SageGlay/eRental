import { translateKnown } from './localization.js'

const filipino = new Map([
  ['Notifications', 'Mga notification'],
  ['Notification preferences', 'Mga kagustuhan sa notification'],
  ['Email preferences', 'Mga alerto sa email'],
  ['Choose which updates to receive by email.', 'Piliin kung aling mga update ang gusto mong matanggap sa email.'],
  ['Unsaved changes', 'May pagbabago pang hindi nase-save'],
  ['Email delivery is off. In-app notifications are still available.', 'Naka-off ang pagpapadala ng email. Makikita pa rin ang mga notification sa app.'],
  ['Email alerts are enabled for the categories you select. Email availability depends on the service.', 'Naka-on ang mga alerto sa email para sa mga uring pinili mo. Nakadepende sa serbisyo ang pagpapadala ng email.'],
  ['Enable email alerts', 'I-on ang mga alerto sa email'],
  ['Email language', 'Wika ng mga email'],
  ['Email alert categories', 'Mga uri ng alerto sa email'],
  ['New rental inquiries', 'Mga bagong tanong tungkol sa renta'],
  ['Application and rental status', 'Status ng application at renta'],
  ['Owner replies', 'Mga sagot ng may-ari'],
  ['Payment reminders and checkout issues', 'Mga paalala sa bayad at problema sa checkout'],
  ['Contracts, handovers, returns and disputes', 'Mga kasunduan, pag-abot, pagsasauli at reklamo'],
  ['Funding, rental releases and settlements', 'Pagpopondo, pag-release ng bayad at settlement'],
  ['Viewings, agreements, handovers, returns and lease reminders', 'Mga pagtingin, kasunduan, pag-abot, pagsasauli at paalala sa lease'],
  ['Simulated payment confirmations', 'Mga kumpirmasyon ng test na bayad'],
  ['Checking alert preferences…', 'Tinitingnan ang mga kagustuhan sa alerto…'],
  ['Preferences could not be checked. Try again.', 'Hindi matingnan ang mga kagustuhan. Subukang muli.'],
  ['Alert preferences saved.', 'Na-save ang mga kagustuhan sa alerto.'],
  ['Could not confirm your changes. Check the reloaded preferences before retrying.', 'Hindi makumpirma ang mga pagbabago. Tingnan ang mga kagustuhang muling ni-load bago subukang muli.'],
  ['Save preferences', 'I-save ang mga kagustuhan'],
  ['Reload preferences', 'I-reload ang mga kagustuhan'],
  ['Loading notifications…', 'Nilo-load ang mga notification…'],
  ['Unread count unavailable.', 'Hindi makita ang dami ng hindi pa nababasa.'],
  ['Checking unread count…', 'Tinitingnan ang dami ng hindi pa nababasa…'],
  ['Show notifications', 'Ipakita ang mga notification'],
  ['All notifications', 'Lahat ng notification'],
  ['Category', 'Uri ng notification'],
  ['All categories', 'Lahat ng uri'],
  ['Rentals and applications', 'Mga renta at aplikasyon'],
  ['Payments', 'Mga bayad'],
  ['Messages', 'Mga mensahe'],
  ['Viewings', 'Mga pagtingin sa renta'],
  ['Agreements and handovers', 'Mga kasunduan at pag-abot'],
  ['Leases and renewals', 'Mga lease at pag-renew'],
  ['Account and security', 'Account at seguridad'],
  ['Reminder', 'Paalala'],
  ['No notifications in this category', 'Walang notification sa uring ito'],
  ['No unread notifications in this category', 'Walang hindi pa nababasang notification sa uring ito'],
  ['Choose another category to see more activity.', 'Pumili ng ibang uri para makakita ng iba pang update.'],
  ['Show all categories', 'Ipakita ang lahat ng uri'],
  ['Unread', 'Hindi pa nababasa'],
  ['Your activity', 'Iyong aktibidad'],
  ['Unread activity', 'Mga hindi pa nababasang update'],
  ['Mark all as read', 'Markahan ang lahat bilang nabasa'],
  ['Marking as read…', 'Minamarkahan bilang nabasa…'],
  ['Notification marked as read.', 'Minarkahan bilang nabasa ang notification.'],
  ['Notifications marked as read.', 'Minarkahan bilang nabasa ang mga notification.'],
  ['We couldn’t load your notifications. Check your connection and try again.', 'Hindi ma-load ang mga notification. Suriin ang koneksyon at subukang muli.'],
  ['We couldn’t confirm the read status. Check the refreshed list before trying again.', 'Hindi makumpirma kung nabasa na ito. Tingnan ang na-refresh na listahan bago subukang muli.'],
  ['You’re all caught up', 'Nabasa mo na lahat'],
  ['No notifications yet', 'Wala pang notification'],
  ['You have no unread notifications.', 'Wala kang notification na hindi pa nababasa.'],
  ['Updates about rentals, messages and account verification will appear here.', 'Dito makikita ang mga update tungkol sa renta, mensahe at pag-verify ng account.'],
  ['Show all notifications', 'Ipakita ang lahat ng notification'],
  ['Today', 'Ngayon'],
  ['Yesterday', 'Kahapon'],
  ['Earlier this week', 'Mas maaga ngayong linggo'],
  ['Earlier activity', 'Mga naunang update'],
  ['Mark as read', 'Markahan bilang nabasa'],
  ['Read', 'Nabasa'],
  ['Notification pages', 'Mga pahina ng notification'],
])

export function notificationText(locale, message) {
  return locale === 'fil' ? filipino.get(message) ?? translateKnown(locale, message) : message
}

const filipinoEvents = new Map([
  ['booking_requested', ['Bagong kahilingan sa booking', 'Humiling ang renter ng mga petsa para sa iyong listing.']],
  ['booking_accepted', ['Tinanggap ang booking', 'Tinanggap ang iyong kahilingan. Buksan ang booking para sa mga petsa at susunod na hakbang.']],
  ['booking_rejected', ['Tinanggihan ang booking', 'Tinanggihan ng may-ari ang kahilingan mong magrenta.']],
  ['booking_cancelled', ['Kinansela ang booking', 'Buksan ang booking para makita ang pinakabagong status.']],
  ['rental_completed', ['Natapos ang renta', 'Minarkahang tapos na ang renta. Buksan ang booking para sa mga detalye.']],
  ['inquiry_received', ['Bagong tanong tungkol sa renta', 'Buksan ang pag-uusap para mabasa ang unang mensahe.']],
  ['message_received', ['Bagong mensahe tungkol sa renta', 'May bago kang mensahe sa pag-uusap tungkol sa renta.']],
  ['simulated_payment_recorded', ['Naitala ang test na bayad', 'May test na bayad sa booking. Walang totoong perang inilipat.']],
  ['simulated_refund_recorded', ['Naitala ang test na refund', 'May test na refund sa booking. Walang totoong perang inilipat.']],
  ['verification_approved', ['Naaprubahan ang pag-verify ng account', 'Buksan ang pag-verify ng account para makita ang kasalukuyang status.']],
  ['verification_rejected', ['Tinanggihan ang kahilingan sa pag-verify', 'Buksan ang pag-verify ng account para makita ang desisyon at mga susunod na hakbang.']],
  ['viewing_requested', ['Bagong kahilingang tumingin ng renta', 'Humiling ang renter ng oras para makita ang iyong pinaparenta.']],
  ['viewing_confirmed', ['Kumpirmado ang pagtingin sa renta', 'Buksan ang appointment para sa kumpirmadong oras at mga detalye.']],
  ['viewing_declined', ['Tinanggihan ang kahilingang tumingin', 'Tinanggihan ng may-ari ang kahilingan mong tumingin.']],
  ['viewing_reschedule_proposed', ['May mungkahing bagong oras ng pagtingin', 'Buksan ang appointment para suriin ang mungkahing oras.']],
  ['viewing_reschedule_accepted', ['Kumpirmado ang bagong oras ng pagtingin', 'Tinanggap ang mungkahing oras. Buksan ang appointment para sa mga detalye.']],
  ['viewing_reschedule_declined', ['Tinanggihan ang mungkahing oras ng pagtingin', 'Buksan ang appointment para makita ang kasalukuyang iskedyul.']],
  ['viewing_cancelled', ['Kinansela ang pagtingin sa renta', 'Kinansela ang appointment para tumingin sa renta.']],
  ['viewing_completed', ['Natapos ang pagtingin sa renta', 'Minarkahang tapos na ang appointment.']],
  ['review_published', ['Bagong review sa renta', 'Nag-publish ang renter ng review para sa iyong listing.']],
  ['review_response_published', ['Sumagot ang may-ari sa iyong review', 'Buksan ang listing para makita ang sagot.']],
  ['review_dispute_resolved', ['Nalutas ang reklamo sa review', 'Buksan ang iyong mga reklamo sa review para makita ang desisyon.']],
  ['review_visibility_updated', ['Na-update ang visibility ng review', 'Sinuri ng administrator kung sino ang maaaring makakita ng iyong review.']],
  ['rental_agreement_published', ['Handa na ang kasunduan sa renta', 'Suriin ang kasalukuyang pribadong kasunduan sa renta.']],
  ['rental_agreement_accepted', ['Kinilala ang kasunduan', 'Tinanggap ng kabilang panig ang bersyong ito.']],
  ['rental_agreement_mutual', ['Tinanggap ng magkabilang panig ang kasunduan', 'Buksan ang record ng renta para sa mga susunod na hakbang.']],
  ['secure_settlement_appeal_opened', ['Humiling ng pagsusuri ng settlement', 'Humiling ng hiwalay na pagsusuri. Walang pagbabago sa mga naunang financial record.']],
  ['secure_settlement_appeal_reviewed', ['Naitala ang pagsusuri ng settlement', 'Tingnan ang mga natuklasan sa record ng renta.']],
  ['secure_payment_due_soon', ['Paalala sa iskedyul ng bayad', 'Tingnan ang napagkasunduang iskedyul para sa kasalukuyang status. Walang awtomatikong singil.']],
  ['secure_payment_overdue', ['Abiso sa lumampas na takdang bayad', 'Lampas na sa takdang petsa ang bayad noong ipadala ang abisong ito. Tingnan ang kasalukuyang status. Walang awtomatikong multa.']],
  ['secure_funding_confirmed', ['Kumpirmado ang test na pagpopondo', 'Tingnan ang nakahawak na balanse at mga hakbang sa pag-verify. Walang totoong perang inilipat.']],
  ['secure_checkout_failed', ['Hindi natuloy ang test checkout', 'Tingnan ang record ng bayad bago subukang muli.']],
  ['secure_dispute_opened', ['Nagbukas ng reklamo sa transaksyon', 'Suriin ang kaso at isumite ang iyong salaysay. Nakahinto ang mga natitirang release.']],
  ['secure_dispute_proposed', ['May mungkahing resolusyon sa reklamo', 'Suriin ang mungkahing desisyon at magsumite ng apela bago ito aprubahan.']],
  ['secure_dispute_appealed', ['May bagong ebidensya o apela', 'Suriin ang kaso. Kailangan itong muling tingnan ng administrator.']],
  ['secure_dispute_resolved', ['Nalutas ang reklamo sa transaksyon', 'Tingnan ang desisyon at na-update na mga record ng transaksyon.']],
  ['secure_return_submitted', ['Naisumite ang ebidensya ng pagsasauli', 'Suriin ang kondisyon ng isinauling gamit at anumang mungkahing bawas sa deposito.']],
  ['secure_return_responded', ['Naitala ang tugon sa pagsasauli', 'Tingnan ang sagot ng renter at status ng settlement.']],
  ['secure_cancellation_requested', ['Humiling ng pagsusuri ng pagkansela', 'Suriin ang pahayag na walang perang inilipat sa pagkansela.']],
  ['secure_transaction_settled', ['Natapos ang test na transaksyon', 'Tingnan ang huling mga record ng renta at refund. Walang totoong perang inilipat.']],
  ['secure_handover_approved', ['Naaprubahan ang pag-abot ng gamit', 'Tingnan ang test na release at record ng renta.']],
  ['secure_handover_rejected', ['Tinanggihan ang ebidensya ng pag-abot', 'Tingnan ang dahilan ng desisyon at maghanda ng bagong ebidensya.']],
  ['secure_rental_released', ['Na-release ang test na bayad sa renta', 'Tingnan ang record ng renta. Walang totoong perang inilipat.']],
  ['secure_release_frozen', ['Nakahinto ang natitirang release ng bayad', 'Suriin ang iniulat na problema sa transaksyon.']],
  ['secure_handover_submitted', ['Naisumite ang ebidensya ng pag-abot', 'Tingnan ang pribadong larawan at kondisyon bago kilalanin ang pagtanggap.']],
  ['secure_handover_ready', ['Naghihintay ng pagsusuri sa pag-abot', 'Kinilala ng magkabilang panig ang pag-abot. Wala pang awtorisadong payout.']],
  ['rental_check_in', ['Naitala ang check-in ng renta', 'Tingnan ang naitalang kondisyon ng renta.']],
  ['rental_check_out', ['Naitala ang check-out ng renta', 'Tingnan ang naitalang kondisyon sa pagsasauli.']],
  ['conversation_report_resolved', ['Nalutas ang ulat tungkol sa pag-uusap', 'Buksan ang pag-uusap para makita ang status ng ulat.']],
  ['secure_payment_due_today', ['Paalala sa takdang petsa ng bayad', 'Dumating na ang takdang petsa ng isang bayad. Tingnan ang kasalukuyang status sa iskedyul ng bayad. Walang awtomatikong singil.']],
  ['secure_payment_overdue_followup', ['Follow-up sa lumampas na takdang bayad', 'May natitirang bayad noong ipadala ang abisong ito. Tingnan ang kasalukuyang iskedyul. Walang awtomatikong multa.']],
  ['viewing_reminder', ['Paalala sa pagtingin sa renta', 'Buksan ang appointment para sa pinakabagong kumpirmadong petsa at oras.']],
  ['rental_agreement_reminder', ['Paalala sa pagtanggap ng kasunduan', 'May kasunduang naghihintay ng sagot mo noong ipadala ang paalalang ito. Tingnan ang pinakabagong bersyon at status sa tala ng renta.']],
  ['rental_handover_agreement_pending', ['Status ng kasunduan bago magsimula ang pagrenta', 'Hinihintay pa ang pagtanggap sa kasunduan noong ipadala ito. Tingnan sa tala ng renta ang kasalukuyang mga hakbang.']],
  ['rental_handover_payment_pending', ['Status ng bayad bago magsimula ang pagrenta', 'Hinihintay pa ang unang simulasyong bayad noong ipadala ito. Tingnan sa tala ng renta ang kasalukuyang status.']],
  ['rental_handover_evidence_required', ['Paalala sa pagsisimula ng pagrenta', 'Buksan ang tala ng renta para makita ang kailangang gawin sa pag-abot o pagpapatuloy ng paninirahan.']],
  ['rental_handover_acknowledgment_required', ['Paalala sa pagkilala sa simula ng pagrenta', 'Hinihintay pa ang pagkilala noong ipadala ito. Buksan ang tala ng renta para sa kasalukuyang status.']],
  ['rental_handover_review_pending', ['Update sa pagsusuri ng pagsisimula ng pagrenta', 'Sinusuri pa ang tala noong ipadala ito. Buksan ang tala ng renta para sa kasalukuyang status.']],
  ['rental_return_upcoming', ['Paalala sa pagsasauli ng renta', 'Buksan ang tala ng renta para sa napagkasunduang petsa at mga hakbang sa pagsasauli.']],
  ['rental_return_due_today', ['Paalala sa takdang petsa ng pagsasauli', 'Dumating na ang takdang petsa ng pagsasauli. Buksan ang tala ng renta para sa kasalukuyang status.']],
  ['rental_return_overdue', ['Abiso sa lumampas na petsa ng pagsasauli', 'Lumampas na ang takdang petsa ng pagsasauli noong ipadala ang abisong ito. Tingnan ang mga update sa tala ng renta.']],
  ['lease_expiration_30_days', ['Paalala sa pagtatapos ng lease', 'Ipinadala ang paalalang ito nang malapit na ang takdang pagtatapos. Tingnan sa tala ng renta ang kasalukuyang petsa at mga opsyon sa pag-renew.']],
  ['lease_renewal_requested', ['May kahilingang i-renew ang lease', 'Humiling ang nangungupahan ng bagong termino ng lease. Tingnan ang aplikasyon at kasalukuyang status sa tala ng pag-renew.']],
  ['lease_renewal_accepted', ['Tinanggap ang aplikasyon sa pag-renew ng lease', 'Buksan ang tala ng pag-renew para sa kasunduan at mga susunod na hakbang.']],
  ['lease_renewal_declined', ['Tinanggihan ang aplikasyon sa pag-renew ng lease', 'Buksan ang tala ng pag-renew para sa desisyon.']],
])

export function notificationEventCopy(locale, type, display) {
  if (locale !== 'fil') return display
  const copyType = type === 'lease_expiration_7_days' || type === 'lease_expiration_1_day' ? 'lease_expiration_30_days' : type
  const [title, description] = filipinoEvents.get(copyType) ?? ['Update sa account', 'May update sa iyong account.']
  return { ...display, title, description }
}

const timestamp = {
  en: new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila' }),
  fil: new Intl.DateTimeFormat('fil-PH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila' }),
}

export function formatNotificationTime(locale, value) {
  if (!value) return ''
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return ''
  return timestamp[locale === 'fil' ? 'fil' : 'en'].format(date)
}

const manilaDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit',
})
const dayMs = 24 * 60 * 60 * 1000

function manilaDayNumber(date) {
  const parts = Object.fromEntries(manilaDate.formatToParts(date).map(({ type, value }) => [type, value]))
  return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)) / dayMs
}

export function notificationDateGroup(value, now = new Date()) {
  const date = new Date(value)
  if (!value || !Number.isFinite(date.getTime())) return 'Earlier activity'
  const today = manilaDayNumber(now)
  const day = manilaDayNumber(date)
  if (day === today) return 'Today'
  if (day === today - 1) return 'Yesterday'
  const daysSinceMonday = (new Date(today * dayMs).getUTCDay() + 6) % 7
  return day >= today - daysSinceMonday && day < today ? 'Earlier this week' : 'Earlier activity'
}
