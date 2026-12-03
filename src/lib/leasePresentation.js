const filipino = {
  'Lease record': 'Tala ng lease',
  'Tenant view': 'Tanaw ng umuupa',
  'Digital lease agreement': 'Digital na kasunduan sa lease',
  'Fixed-term lease': 'Lease na may takdang panahon',
  'Lease renewal application': 'Aplikasyon para sa pag-renew ng lease',
  'Original lease': 'Naunang lease',
  'Back to listing management': 'Bumalik sa pamamahala ng listing',
  'Listing conditions at application': 'Mga kondisyon ng listing noong nag-apply',
  'Property details at application': 'Mga detalye ng property noong nag-apply',
  'Lease terms unavailable': 'Hindi available ang mga tuntunin ng lease',
  'Monthly rent': 'Buwanang upa',
  'Contractual rent': 'Kabuuang upa sa kasunduan',
  'Advance rent': 'Paunang upa',
  'Security deposit': 'Deposito',
  'Total obligations': 'Kabuuang bayarin',
  'Required before handover': 'Kailangan bago ang handover',
  'Billing anchor': 'Batayang petsa ng singil',
  'Billing periods': 'Mga panahon ng singil',
  'Calendar-month payment schedule': 'Iskedyul ng bayad ayon sa kalendaryo',
  'Rental period': 'Panahon ng rental',
  'Payment due': 'Takdang bayad',
  'Rental installment': 'Hulog sa upa',
  'Partial period': 'Bahagi ng panahon ng singil',
  'Advance rent pays the first agreed installments. The deposit is a separate obligation.': 'Saklaw ng paunang upa ang unang mga napagkasunduang hulog. Hiwalay na bayarin ang deposito.',
  'Contact owner about maintenance': 'Kontakin ang may-ari tungkol sa maintenance',
  'Opening conversation…': 'Binubuksan ang usapan…',
  'Owner and tenant both accept this fixed payment schedule.': 'Parehong tatanggapin ng may-ari at umuupa ang nakatakdang iskedyul ng bayad.',
  'Initial funding includes all advance rent and the separate deposit.': 'Kasama sa paunang bayad ang lahat ng napagkasunduang paunang upa at ang hiwalay na deposito.',
  'Lease application': 'Aplikasyon para sa lease',
  'Tenant': 'Umuupa',
}

const calendarDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
const centavos = value => Number.isSafeInteger(value) && value >= 0

export function leaseText(locale, message) {
  return locale === 'fil' ? filipino[message] ?? message : message
}

// The server calculates and stores this schedule. Rendering keeps the published
// due date and exact centavo amount on each ledger row.
export function calendarLease(value) {
  if (value?.pricing_version !== 'calendar_month_v1' || !calendarDate(value.start_date) || !calendarDate(value.end_date)) return null
  if (!['monthly_centavos', 'rental_centavos', 'deposit_centavos', 'total_centavos', 'initial_centavos'].every(key => centavos(value[key]))) return null
  if (!Array.isArray(value.schedule) || value.schedule.length < 1 || value.schedule.length > 12
    || !Number.isInteger(value.advance_months) || value.advance_months < 1 || value.advance_months > value.schedule.length) return null

  const valid = value.schedule.every((period, index) => period?.installment_no === index + 1
    && calendarDate(period.start_date) && calendarDate(period.end_date) && calendarDate(period.due_date)
    && period.end_date >= period.start_date && centavos(period.amount_centavos) && period.amount_centavos > 0)
  if (!valid || value.monthly_centavos === 0 || value.total_centavos !== value.rental_centavos + value.deposit_centavos
    || value.rental_centavos !== value.schedule.reduce((sum, period) => sum + period.amount_centavos, 0)
    || value.initial_centavos !== value.deposit_centavos + value.schedule.slice(0, value.advance_months).reduce((sum, period) => sum + period.amount_centavos, 0)) return null
  return value
}
