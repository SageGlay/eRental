import { useState } from 'react'
import { calendarDays, shiftMonth } from '../lib/availabilityCalendar.js'
import { today } from '../lib/bookings.js'
import '../styles/availability-calendar.css'

const monthLabel = new Intl.DateTimeFormat('en-PH', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const dayLabel = new Intl.DateTimeFormat('en-PH', { dateStyle: 'full', timeZone: 'UTC' })
const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export default function AvailabilityCalendar({ ranges, listingAvailable, refresh, busy = false }) {
  const currentDate = today()
  const currentMonth = currentDate.slice(0, 7)
  const [monthOffset, setMonthOffset] = useState(0)
  const month = shiftMonth(currentMonth, monthOffset)
  const label = monthLabel.format(new Date(month + '-01T00:00:00Z'))
  const rows = calendarDays(month, currentDate, ranges, listingAvailable)
  return (
    <section className="availability-calendar" aria-label="Rental availability calendar">
      <h3>Availability calendar</h3>
      <div className="availability-calendar__navigation">
        <button type="button" className="btn btn-ghost" aria-label="Previous calendar month" disabled={monthOffset === 0} onClick={() => setMonthOffset(n => Math.max(0,n-1))}>‹</button>
        <strong aria-live="polite">{label}</strong>
        <button type="button" className="btn btn-ghost" aria-label="Next calendar month" disabled={monthOffset === 11} onClick={() => setMonthOffset(n => Math.min(11,n+1))}>›</button>
      </div>
      <table className="availability-calendar__grid" aria-label={label + ' booking dates'}>
        <thead><tr>{weekdays.map(day => <th key={day} scope="col">{day}</th>)}</tr></thead>
        <tbody>{rows.map((row,i) => <tr key={i}>{row.map((cell,j) => {
          if (!cell) return <td key={j} />
          const variant = cell.status === 'Reserved' ? 'reserved' : cell.status === 'No confirmed booking' ? 'open' : 'closed'
          return <td key={j}><span className={'availability-calendar__day availability-calendar__day--' + variant} title={dayLabel.format(new Date(cell.date + 'T00:00:00Z')) + ': ' + cell.status}>
            <span aria-hidden="true">{cell.day}{variant === 'reserved' ? ' ×' : ''}</span>
            <span className="sr-only">{dayLabel.format(new Date(cell.date + 'T00:00:00Z'))}: {cell.status}</span>
          </span></td>
        })}</tr>)}</tbody>
      </table>
      <p className="availability-calendar__legend"><span><b aria-hidden="true">×</b> Reserved</span><span className="availability-calendar__open-key">No confirmed booking</span><span>Muted: past/unavailable</span></p>
      <p className="detail__meta">Shows accepted bookings for the next 12 calendar months. Dates are inclusive. Pending requests are not reservations; dates without a confirmed booking are not guaranteed. Availability is checked again when you submit.</p>
      <button type="button" className="btn btn-ghost" disabled={busy} onClick={refresh}>Refresh availability</button>
    </section>
  )
}
