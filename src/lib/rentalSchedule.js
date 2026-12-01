import { shiftMonth } from './availabilityCalendar.js'

export function ownerMonthSchedule(rows, month) {
  const first = month + '-01'
  const next = shiftMonth(month, 1) + '-01'
  return rows.filter(row => ['accepted','pending'].includes(row.status)
    && row.start_date < next && row.end_date >= first)
    .sort((a,b)=>a.start_date.localeCompare(b.start_date)||a.id.localeCompare(b.id))
}
