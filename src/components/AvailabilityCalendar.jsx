import { useLocale } from '../context/LocaleContext.jsx'
import { translateKnown } from '../lib/localization.js'
import { propertyCopy } from '../lib/propertyCopy.js'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { calendarDays, shiftMonth } from '../lib/availabilityCalendar.js'
import { formatRange } from '../lib/bookings.js'
import { useManilaDay } from '../hooks/useManilaDay.js'
import { listingAvailabilityText } from '../lib/listingAvailabilityCopy.js'
import '../styles/availability-calendar.css'

const calendarStates = {
  Reserved: ['reserved', '×'],
  'Owner block': ['blocked', '■'],
  'Pending application': ['pending', '◇'],
  'Active occupancy': ['occupied', '●'],
  'Return pending': ['return-pending', '!'],
  'No confirmed booking': ['open', ''],
}
const ownerStates = ['Owner block', 'Pending application', 'Active occupancy', 'Return pending']
const reservationLabels = {
  pending: 'Pending application', occupied: 'Active occupancy', return_pending: 'Return pending',
}

export default function AvailabilityCalendar({ ranges, listingAvailable, refresh, busy = false, publicRangeLabels = false, asOf, owner = false }) {
  const { locale, t } = useLocale()
  const ownerText = value => listingAvailabilityText(locale, value)
  const tag = locale === 'fil' ? 'fil-PH' : 'en-PH'
  const monthLabel = new Intl.DateTimeFormat(tag, { month: 'long', year: 'numeric', timeZone: 'UTC' })
  const dayLabel = new Intl.DateTimeFormat(tag, { dateStyle: 'full', timeZone: 'UTC' })
  const weekdayLabel = new Intl.DateTimeFormat(tag, { weekday: 'short', timeZone: 'UTC' })
  const weekdays = Array.from({ length: 7 }, (_, day) => weekdayLabel.format(new Date(Date.UTC(2026, 0, 4 + day))))
  const manilaDay = useManilaDay()
  const currentDate = asOf ?? manilaDay
  const currentMonth = currentDate.slice(0, 7)
  const [monthOffset, setMonthOffset] = useState(0)
  const month = shiftMonth(currentMonth, monthOffset)
  const label = monthLabel.format(new Date(month + '-01T00:00:00Z'))
  const rows = calendarDays(month, currentDate, ranges, listingAvailable)
  const upcomingMonth = shiftMonth(month, 1)
  const scheduled = owner ? ranges.filter(range => range.id && range.kind !== 'blocked'
    && range.start_date < upcomingMonth + '-01' && range.end_date >= month + '-01') : []
  return (
    <section lang={locale} className="availability-calendar" aria-label={owner ? ownerText('Owner availability calendar') : t('rentalAvailabilityCalendar')}>
      <h3>{t('availabilityCalendar')}</h3>
      <div className="availability-calendar__navigation">
        <button type="button" className="btn btn-ghost" aria-label={t('previousMonth')} disabled={monthOffset === 0} onClick={() => setMonthOffset(n => Math.max(0,n-1))}>‹</button>
        <strong aria-live="polite">{label}</strong>
        <button type="button" className="btn btn-ghost" aria-label={t('nextMonth')} disabled={monthOffset === 11} onClick={() => setMonthOffset(n => Math.min(11,n+1))}>›</button>
      </div>
      <table className="availability-calendar__grid" aria-label={label + ' ' + t('bookingDates')}>
        <thead><tr>{weekdays.map(day => <th key={day} scope="col">{day}</th>)}</tr></thead>
        <tbody>{rows.map((row,i) => <tr key={i}>{row.map((cell,j) => {
          if (!cell) return <td key={j} />
          const [variant, symbol] = calendarStates[cell.status] || ['closed', '']
          const availabilityLabel = publicRangeLabels && variant === 'reserved' ? propertyCopy(locale, 'Unavailable dates')
            : owner && ownerStates.includes(cell.status) ? ownerText(cell.status) : translateKnown(locale, cell.status)
          const cellLabel = dayLabel.format(new Date(cell.date + 'T00:00:00Z')) + ': ' + availabilityLabel
          return <td key={j}><span className={'availability-calendar__day availability-calendar__day--' + variant} title={cellLabel}>
            <span aria-hidden="true">{cell.day}{symbol && ` ${symbol}`}</span>
            <span className="sr-only">{cellLabel}</span>
          </span></td>
        })}</tr>)}</tbody>
      </table>
      <p className="availability-calendar__legend">
        <span><b aria-hidden="true">×</b> {owner ? ownerText('Confirmed reservation') : publicRangeLabels ? propertyCopy(locale, 'Unavailable dates') : t('reserved')}</span>
        {owner && ownerStates.map(value => (
          <span key={value} className={'availability-calendar__key--' + calendarStates[value][0]}>
            <span aria-hidden="true">{calendarStates[value][1]}</span> {ownerText(value)}
          </span>
        ))}
        <span className="availability-calendar__open-key">{t('noConfirmedBooking')}</span><span>{t('mutedDates')}</span>
      </p>
      <p className="detail__meta">{owner ? ownerText('Blocked dates prevent new requests and approvals. Pending applications do not reserve dates.')
        : publicRangeLabels ? propertyCopy(locale, 'Check availability when you apply. Restrictions can change.') : t('calendarNotice')}</p>
      {scheduled.length > 0 && <ul className="booked-list">{scheduled.map(range => (
        <li key={range.id}>
          <strong>{ownerText(reservationLabels[range.kind] || 'Confirmed reservation')}</strong> ·{' '}
          {formatRange(range.reservation_start_date || range.start_date, range.reservation_end_date || range.end_date)} ·{' '}
          {range.kind === 'pending' ? <Link to="/bookings?tab=incoming">{ownerText('Incoming requests')}</Link>
            : <Link to={'/rentals/' + range.id}>{ownerText('Rental record')}</Link>}
        </li>
      ))}</ul>}
      <button type="button" className="btn btn-ghost" disabled={busy} onClick={refresh}>{t('refreshAvailability')}</button>
    </section>
  )
}
