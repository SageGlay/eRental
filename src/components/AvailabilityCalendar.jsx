import { useLocale } from '../context/LocaleContext.jsx'
import { translateKnown } from '../lib/localization.js'
import { useState } from 'react'
import { calendarDays, shiftMonth } from '../lib/availabilityCalendar.js'
import { today } from '../lib/bookings.js'
import '../styles/availability-calendar.css'


export default function AvailabilityCalendar({ ranges, listingAvailable, refresh, busy = false }) {
  const { locale, t } = useLocale()
  const tag = locale === 'fil' ? 'fil-PH' : 'en-PH'
  const monthLabel = new Intl.DateTimeFormat(tag, { month: 'long', year: 'numeric', timeZone: 'UTC' })
  const dayLabel = new Intl.DateTimeFormat(tag, { dateStyle: 'full', timeZone: 'UTC' })
  const weekdayLabel = new Intl.DateTimeFormat(tag, { weekday: 'short', timeZone: 'UTC' })
  const weekdays = Array.from({ length: 7 }, (_, day) => weekdayLabel.format(new Date(Date.UTC(2026, 0, 4 + day))))
  const currentDate = today()
  const currentMonth = currentDate.slice(0, 7)
  const [monthOffset, setMonthOffset] = useState(0)
  const month = shiftMonth(currentMonth, monthOffset)
  const label = monthLabel.format(new Date(month + '-01T00:00:00Z'))
  const rows = calendarDays(month, currentDate, ranges, listingAvailable)
  return (
    <section lang={locale} className="availability-calendar" aria-label={t('rentalAvailabilityCalendar')}>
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
          const variant = cell.status === 'Reserved' ? 'reserved' : cell.status === 'No confirmed booking' ? 'open' : 'closed'
          return <td key={j}><span className={'availability-calendar__day availability-calendar__day--' + variant} title={dayLabel.format(new Date(cell.date + 'T00:00:00Z'))  + ': ' + translateKnown(locale, cell.status)}>
            <span aria-hidden="true">{cell.day}{variant === 'reserved' ? ' ×' : ''}</span>
            <span className="sr-only">{dayLabel.format(new Date(cell.date + 'T00:00:00Z'))}: {translateKnown(locale, cell.status)}</span>
          </span></td>
        })}</tr>)}</tbody>
      </table>
      <p className="availability-calendar__legend"><span><b aria-hidden="true">×</b> {t('reserved')}</span><span className="availability-calendar__open-key">{t('noConfirmedBooking')}</span><span>{t('mutedDates')}</span></p>
      <p className="detail__meta">{t('calendarNotice')}</p>
      <button type="button" className="btn btn-ghost" disabled={busy} onClick={refresh}>{t('refreshAvailability')}</button>
    </section>
  )
}
