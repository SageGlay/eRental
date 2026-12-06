export const PAGE_SIZE = 20
export const SUPPORT_MESSAGE_LIMIT = 100

export const categoryLabels = {
  account: 'Account access',
  marketplace: 'Using the marketplace',
  technical: 'Technical problem',
  privacy_access: 'Access my personal information',
  privacy_correction: 'Correct my personal information',
  privacy_deletion: 'Request deletion of personal information',
}

export const statusLabels = {
  awaiting_support: 'Awaiting support',
  awaiting_customer: 'Awaiting your reply',
  closed: 'Closed',
}

const filipino = {
  'Help and safety': 'Tulong at kaligtasan',
  'Search help': 'Maghanap ng tulong',
  'Find a rental': 'Maghanap ng mauupahan',
  'Browse available listings and check the rental period, deposit and pickup area before requesting a rental.': 'Tingnan ang mga listing at suriin ang panahon ng pagrenta, deposito at lugar ng pagkuha bago humiling.',
  'Review my rental': 'Suriin ang aking rental',
  'Open the rental record to review agreement terms, handover, return or a transaction dispute. Keep your evidence in the rental record.': 'Buksan ang tala ng rental upang suriin ang kasunduan, pag-abot, pagbabalik o dispute. Ilagay ang ebidensya sa tala ng rental.',
  'Account and preferences': 'Account at mga kagustuhan',
  'Verify my account': 'Iberipika ang aking account',
  'Open verification to check the identity requirements for your account and track your submission.': 'Buksan ang beripikasyon para suriin ang mga kinakailangan sa pagkakakilanlan at subaybayan ang iyong isinumite.',
  'Manage notification preferences': 'Pamahalaan ang mga kagustuhan sa abiso',
  'Inbox category filters change which in-app notifications you see. Use Email preferences to choose email alert categories, delivery and language. Email delivery depends on the service. In-app notifications stay available with either email setting.': 'Sa inbox, piliin ang uri ng mga abisong makikita sa app. Sa mga kagustuhan sa email, piliin ang mga abiso sa email, pagpapadala at wika. Nakadepende sa serbisyo ang pagpapadala. Mananatiling available ang mga abiso sa app kahit naka-on o naka-off ang email.',
  'Manage your profile, language, appearance and notification preferences in your account.': 'Pamahalaan ang profile, wika, hitsura at mga abiso sa iyong account.',
  'Handle unsafe messages': 'Asikasuhin ang hindi ligtas na mensahe',
  'Use the report or block controls in the conversation. Never share a password or agree to payment outside the platform.': 'Gamitin ang pag-uulat o pag-block sa usapan. Huwag magbahagi ng password o sumang-ayon sa bayad sa labas ng platform.',
  'Report an unsafe listing': 'Mag-ulat ng hindi ligtas na listing',
  'Open the listing and use Report this listing. Keep verification documents in the verification workflow.': 'Buksan ang listing at gamitin ang Iulat ang listing na ito. Ilagay ang dokumento sa proseso ng beripikasyon.',
  'Personal information requests': 'Mga kahilingan tungkol sa personal na impormasyon',
  'Request access, correction or deletion through a private ticket. An administrator reviews identity and applicable record retention before taking action.': 'Humiling ng access, pagwawasto o pagbura sa pribadong ticket. Susuriin muna ng tagapangasiwa ang pagkakakilanlan at kailangang panatilihing mga tala.',
  'No help topics match. Try another search or open a support ticket.': 'Walang tumugmang paksa. Gumamit ng ibang paghahanap o magbukas ng ticket.',
  'Support tickets': 'Mga ticket ng suporta',
  'Support queue': 'Mga ticket na susuriin',
  'Subject': 'Paksa',
  'Category': 'Kategorya',
  'Message': 'Mensahe',
  'Send ticket': 'Ipadala ang ticket',
  'New ticket': 'Bagong ticket',
  'Account access': 'Access sa account',
  'Using the marketplace': 'Paggamit ng marketplace',
  'Technical problem': 'Teknikal na problema',
  'Access my personal information': 'I-access ang aking personal na impormasyon',
  'Correct my personal information': 'Iwasto ang aking personal na impormasyon',
  'Request deletion of personal information': 'Humiling na burahin ang personal na impormasyon',
  'Awaiting support': 'Naghihintay sa suporta',
  'Awaiting your reply': 'Naghihintay sa iyong sagot',
  'Awaiting customer': 'Naghihintay sa sagot ng customer',
  'Closed': 'Sarado',
  'All statuses': 'Lahat ng status',
  'Track private questions about your account or the marketplace. Use rental disputes and reports for transaction or safety issues.': 'Subaybayan ang mga pribadong tanong tungkol sa iyong account o marketplace. Gamitin ang dispute at pag-uulat para sa problema sa transaksyon o kaligtasan.',
  'Include only information needed to review the request. Leave passwords, payment credentials and identity documents out of the message.': 'Isama lamang ang kailangang impormasyon. Huwag isama ang password, kredensyal sa pagbabayad at mga dokumento ng pagkakakilanlan.',
  'No tickets to show.': 'Walang maipapakitang ticket.',
  'Back to ticket list': 'Bumalik sa listahan ng ticket',
  'Loading tickets…': 'Nilo-load ang mga ticket…',
  'The tickets could not be loaded.': 'Hindi ma-load ang mga ticket.',
  'This ticket is unavailable.': 'Hindi available ang ticket na ito.',
  'Support': 'Suporta',
  'Requester': 'Humiling',
  'Send reply': 'Ipadala ang sagot',
  'Reply and close': 'Sumagot at isara',
  'Reply and wait for customer': 'Sumagot at hintayin ang customer',
  'Response status': 'Status ng sagot',
  'Final reply': 'Huling sagot',
  'Close ticket': 'Isara ang ticket',
  'Ticket closed.': 'Naisara ang ticket.',
  'The message limit was reached. You can add a final reply and close this ticket.': 'Naabot na ang limitasyon ng mensahe. Maaari kang magdagdag ng huling sagot at isara ang ticket na ito.',
  'The message limit was reached. Support can still close this ticket.': 'Naabot na ang limitasyon ng mensahe. Maaari pa ring isara ng suporta ang ticket na ito.',
  'The message limit was reached. Choose Reply and close to send a final reply.': 'Naabot na ang limitasyon ng mensahe. Piliin ang Sumagot at isara upang magpadala ng huling sagot.',
  'Message limit reached. You can still read ticket updates.': 'Naabot na ang limitasyon ng mensahe. Maaari mo pa ring basahin ang mga update sa ticket.',
  'Previous': 'Nakaraan',
  'Next': 'Susunod',
  'Saving…': 'Nagse-save…',
  'Ticket limit reached. Try again later.': 'Naabot ang limitasyon ng ticket. Subukang muli mamaya.',
  'Could not confirm the request. Retry with the same details.': 'Hindi nakumpirma ang kahilingan. Subukang muli gamit ang parehong detalye.',
  'This request was rejected. Refresh the ticket before retrying.': 'Tinanggihan ang kahilingan. I-refresh muna ang ticket bago muling subukan.',
  'Ticket saved.': 'Na-save ang ticket.',
  'Reply saved.': 'Na-save ang sagot.',
  'Other sessions': 'Ibang mga session',
  'Sign out other devices': 'Mag-sign out sa ibang device',
  'This device stays signed in. Other devices will need to sign in again after their current access tokens expire.': 'Mananatiling naka-sign in ang device na ito. Kailangang muling mag-sign in sa ibang device kapag nag-expire ang kanilang kasalukuyang access token.',
  'Confirm sign out': 'Kumpirmahin ang pag-sign out',
  'Other sessions were revoked.': 'Binawi ang ibang mga session.',
  'Could not revoke the other sessions. Try again.': 'Hindi mabawi ang ibang mga session. Subukang muli.',
  'Signing out other devices…': 'Sina-sign out ang ibang device…',
  'We haven’t received confirmation. You can keep using eRental while this request finishes.': 'Wala pang kumpirmasyon. Maaari mo pa ring gamitin ang eRental habang hinihintay ang resulta.',
  'Could not confirm sign-out. Check your other devices before trying again.': 'Hindi nakumpirma ang pag-sign out. Suriin ang iba mong device bago muling subukan.',
  'Cancel': 'Kanselahin',
}

export const supportText = (locale, value) => locale === 'fil' ? filipino[value] ?? value : value

export const helpTopics = [
  ['/listings', 'Find a rental', 'Browse available listings and check the rental period, deposit and pickup area before requesting a rental.'],
  ['/bookings', 'Review my rental', 'Open the rental record to review agreement terms, handover, return or a transaction dispute. Keep your evidence in the rental record.'],
  ['/profile#account-settings', 'Account and preferences', 'Manage your profile, language, appearance and notification preferences in your account.'],
  ['/verification', 'Verify my account', 'Open verification to check the identity requirements for your account and track your submission.'],
  ['/notifications#notification-preferences', 'Manage notification preferences', 'Inbox category filters change which in-app notifications you see. Use Email preferences to choose email alert categories, delivery and language. Email delivery depends on the service. In-app notifications stay available with either email setting.'],
  ['/messages', 'Handle unsafe messages', 'Use the report or block controls in the conversation. Never share a password or agree to payment outside the platform.'],
  ['/listings', 'Report an unsafe listing', 'Open the listing and use Report this listing. Keep verification documents in the verification workflow.'],
  ['/support?category=privacy_access', 'Personal information requests', 'Request access, correction or deletion through a private ticket. An administrator reviews identity and applicable record retention before taking action.'],
]

export function matchingHelpTopics(locale, input) {
  const tokens = input.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  return helpTopics.filter(([, title, body]) => {
    const searchable = [title, body, supportText(locale, title), supportText(locale, body)].join(' ').toLocaleLowerCase()
    return tokens.every(token => searchable.includes(token))
  })
}

export function supportError(code, replyRole) {
  if (code === '54000') {
    if (replyRole === 'administrator') return 'The message limit was reached. Choose Reply and close to send a final reply.'
    if (replyRole === 'requester') return 'Message limit reached. You can still read ticket updates.'
    return 'Ticket limit reached. Try again later.'
  }
  if (['22023', '42501', '23505'].includes(code)) return 'This request was rejected. Refresh the ticket before retrying.'
  return 'Could not confirm the request. Retry with the same details.'
}
