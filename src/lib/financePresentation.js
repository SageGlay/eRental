import { translateKnown } from './localization.js'

const filipinoFinanceCopy = {
  'Review payment schedules and transaction history.': 'Tingnan ang iskedyul ng mga bayarin at kasaysayan ng mga transaksyon.',
  'As renter': 'Bilang renter',
  'As owner': 'Bilang may-ari',
  'Transaction history': 'Kasaysayan ng transaksyon',
  'Date range': 'Saklaw ng petsa',
  'Date changes are ready to apply.': 'May bagong petsang handang ilapat.',
  'Totals on this page': 'Mga kabuuan sa pahinang ito',
  'Amounts cover the records on the current page.': 'Saklaw ng mga halaga ang mga tala sa kasalukuyang pahina.',
  'Outstanding includes payments awaiting confirmation and overdue payments.': 'Kasama sa natitirang bayarin ang naghihintay ng kumpirmasyon at lampas na sa takdang petsa.',
  'Totals are unavailable for these records.': 'Hindi available ang mga kabuuan para sa mga talang ito.',
  'Scheduled payments': 'Mga nakatakdang bayarin',
  'Outstanding payments': 'Mga natitirang bayarin',
  'Overdue payments': 'Mga bayaring lampas sa takdang petsa',
  'Payments': 'Mga bayad',
  'Releases': 'Mga inilabas na bayad',
  'Refunds': 'Mga refund',
  'Deductions': 'Mga bawas',
  'Payment due': 'Takdang petsa ng bayad',
  'Transaction date': 'Petsa ng transaksyon',
  'Actions': 'Mga aksyon',
  'Financial record pages': 'Mga pahina ng mga tala ng bayarin',
  'Try a different date range or switch views.': 'Pumili ng ibang saklaw ng petsa o palitan ang view.',
  'Transaction type': 'Uri ng transaksyon',
  'Transaction status': 'Status ng transaksyon',
  'Simulation only': 'Simulation lamang',
  'No real money is collected, transferred or refunded.': 'Walang totoong perang kinokolekta, inililipat o ibinabalik.',
  'CSV download ready.': 'Handa nang i-download ang CSV.',
  'Awaiting checkout confirmation': 'Naghihintay ng kumpirmasyon sa checkout',
  'Listing payments': 'Mga bayad para sa listing',
  'Funds held': 'Mga pondong hawak pa',
  'Billing period': 'Panahon ng pagsingil',
  'Upcoming payments': 'Mga paparating na bayad',
  'Listing payment totals': 'Kabuuang bayad ng listing',
  'Totals cover all dates for mutually accepted secure agreements. Amounts are simulated.': 'Saklaw ng mga kabuuan ang lahat ng petsa sa mga secure na kasunduang tinanggap ng magkabilang panig. Simulated ang mga halaga.',
  'Agreed rent': 'Napagkasunduang upa',
  'Released funds': 'Mga pondong inilabas na',
  'Deposits held': 'Mga depositong hawak pa',
  'Loading listing payment totals…': 'Nilo-load ang kabuuang bayad ng listing…',
  'Could not load listing payment totals.': 'Hindi ma-load ang kabuuang bayad ng listing.',
  'Payment totals are withheld pending reconciliation.': 'Hindi muna ipinapakita ang kabuuang bayad habang sinusuri ang pagkakatugma ng mga tala.',
}

export function financeCopy(locale, message) {
  if (locale === 'fil' && Object.hasOwn(filipinoFinanceCopy, message)) return filipinoFinanceCopy[message]
  return translateKnown(locale, message)
}

export function financeTone(state) {
  if (['released', 'settled'].includes(state)) return 'success'
  if (['due_today', 'pending_checkout'].includes(state)) return 'warning'
  if (['overdue', 'failed_checkout'].includes(state)) return 'danger'
  return 'neutral'
}
