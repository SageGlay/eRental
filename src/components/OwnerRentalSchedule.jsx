import { useState } from 'react'
import { Link } from 'react-router-dom'
import { formatRange, today } from '../lib/bookings.js'
import { shiftMonth } from '../lib/availabilityCalendar.js'
import { ownerMonthSchedule } from '../lib/rentalSchedule.js'
import '../styles/availability-calendar.css'
const label = new Intl.DateTimeFormat('en-PH',{month:'long',year:'numeric',timeZone:'UTC'})

export default function OwnerRentalSchedule({rows}) {
  const [offset,setOffset]=useState(0)
  const month=shiftMonth(today().slice(0,7),offset)
  const scheduled=ownerMonthSchedule(rows,month)
  return <section className="availability-calendar" aria-label="Owner rental schedule">
    <h3>Rental schedule</h3>
    <div className="availability-calendar__navigation">
      <button type="button" className="btn btn-ghost" aria-label="Previous schedule month" disabled={offset===0} onClick={()=>setOffset(n=>Math.max(0,n-1))}>‹</button>
      <strong aria-live="polite">{label.format(new Date(month+'-01T00:00:00Z'))}</strong>
      <button type="button" className="btn btn-ghost" aria-label="Next schedule month" disabled={offset===11} onClick={()=>setOffset(n=>Math.min(11,n+1))}>›</button>
    </div>
    <p className="detail__meta">All your listings, independent of the booking filter. Pending requests do not reserve dates.</p>
    {scheduled.length===0?<p>No confirmed reservations or pending requests for this month.</p>:<ul className="booked-list">{scheduled.map(b=><li key={b.id}>
      <strong>{b.listings?.title||'Rental'}</strong> · {formatRange(b.start_date,b.end_date)} · {b.status==='accepted'?'Confirmed':'Pending request'}
      {b.status==='accepted'&&<> · <Link to={'/rentals/'+b.id}>Rental record</Link></>}
    </li>)}</ul>}
  </section>
}
