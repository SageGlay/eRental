import { useLocale } from '../context/LocaleContext.jsx'
import { translateKnown } from '../lib/localization.js'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { formatRange } from '../lib/bookings.js'
import { useManilaDay } from '../hooks/useManilaDay.js'
import { shiftMonth } from '../lib/availabilityCalendar.js'
import { ownerMonthSchedule } from '../lib/rentalSchedule.js'
import '../styles/availability-calendar.css'

export default function OwnerRentalSchedule({rows}) {
 const {locale}=useLocale()
 const tr=value=>translateKnown(locale,value)
 const label = new Intl.DateTimeFormat(locale==='fil'?'fil-PH':'en-PH',{month:'long',year:'numeric',timeZone:'UTC'})
  const [offset,setOffset]=useState(0)
  const month=shiftMonth(useManilaDay().slice(0,7),offset)
  const scheduled=ownerMonthSchedule(rows,month)
  return <section lang={locale} className="availability-calendar owner-rental-schedule" aria-label={tr("Owner rental schedule")}>
    <h3>{tr("Rental schedule")}</h3>
    <div className="availability-calendar__navigation">
      <button type="button" className="btn" aria-label={tr("Previous schedule month")} disabled={offset===0} onClick={()=>setOffset(n=>Math.max(0,n-1))}>‹</button>
      <strong aria-live="polite">{label.format(new Date(month+'-01T00:00:00Z'))}</strong>
      <button type="button" className="btn" aria-label={tr("Next schedule month")} disabled={offset===11} onClick={()=>setOffset(n=>Math.min(11,n+1))}>›</button>
    </div>
    <p className="detail__meta">{tr("All your listings, independent of the booking filter. Pending requests do not reserve dates.")}</p>
    {scheduled.length===0?<p className="owner-rental-schedule__empty">{tr("No confirmed reservations or pending requests for this month.")}</p>:<ul className="owner-rental-schedule__list" role="list">{scheduled.map(b=><li key={b.id} className="owner-rental-schedule__row">
      <div className="owner-rental-schedule__identity">
        <strong>{b.listings?.title||tr("Rental")}</strong>
        <span className="owner-rental-schedule__dates">{formatRange(b.start_date,b.end_date)}</span>
      </div>
      <span className={'owner-rental-schedule__status owner-rental-schedule__status--'+(b.status==='accepted'?'confirmed':'pending')}>{b.status==='accepted'?tr("Confirmed"):tr("Pending request")}</span>
      {b.status==='accepted'&&<Link className="btn btn-small owner-rental-schedule__action" to={'/rentals/'+b.id}>{tr("Rental record")}</Link>}
    </li>)}</ul>}
  </section>
}
