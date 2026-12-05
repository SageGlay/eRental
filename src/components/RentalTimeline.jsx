import { useEffect, useId, useState } from 'react'
import { useLocale } from '../context/LocaleContext.jsx'
import { supabase } from '../lib/supabaseClient.js'
import { presentRentalEvent, readTimelinePage, timelineText } from '../lib/rentalTimeline.js'
import RentalDisclosure from './RentalDisclosure.jsx'
import '../styles/rental-timeline.css'

export default function RentalTimeline({ bookingId }) {
  const { locale } = useLocale()
  const [open, setOpen] = useState(false)

  return (
    <RentalDisclosure className="rental-section" label={timelineText(locale, 'heading')} onToggle={setOpen}>
      {open && <TimelineEvents key={bookingId} bookingId={bookingId} locale={locale} />}
    </RentalDisclosure>
  )
}

function TimelineEvents({ bookingId, locale }) {
  const labelId = useId()
  const copy = key => timelineText(locale, key)
  const [cursors, setCursors] = useState([null])
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState(null)
  const cursor = cursors.at(-1)
  const viewing = result?.cursor === cursor && result?.attempt === attempt ? result : null

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    const timer = setTimeout(() => controller.abort(), 15000)

    async function load() {
      try {
        const { data, error } = await supabase.rpc('rental_record_timeline', {
          p_booking: bookingId, ...cursor,
        }).abortSignal(controller.signal)
        if (error) throw error
        const page = readTimelinePage(data)
        if (active) setResult({ cursor, attempt, page })
      } catch {
        if (active) setResult({ cursor, attempt, error: true })
      } finally {
        clearTimeout(timer)
      }
    }

    load()
    return () => {
      active = false
      controller.abort()
      clearTimeout(timer)
    }
  }, [bookingId, cursor, attempt])

  return (
    <section aria-labelledby={labelId} aria-busy={!viewing} className="rental-timeline">
      <h2 id={labelId} className="sr-only">{copy('heading')}</h2>
      <p className="detail__meta">{copy('description')}</p>
      {viewing?.error ? <p role="alert">{copy('unavailable')}</p>
        : !viewing ? <p role="status">{copy('loading')}</p>
          : viewing.page.rows.length === 0 ? <p>{copy('empty')}</p>
            : <ol role="list" className="rental-timeline__events">
              {viewing.page.rows.map(row => {
                const event = presentRentalEvent(locale, row)
                return (
                  <li key={row.event_key}>
                    <strong>{event.label}</strong>
                    {event.state && <span>{event.state}</span>}
                    <span className="detail__meta">
                      {event.actor && <>{event.actor} · </>}
                      {event.time ? <time dateTime={row.happened_at}>{event.time}</time> : copy('unknownTime')}
                    </span>
                    <span className="detail__meta">{copy('reference')} {row.reference}</span>
                  </li>
                )
              })}
            </ol>}
      <div className="rental-workspace__actions">
        <button type="button" className="btn btn-ghost" disabled={!viewing}
          onClick={() => {
            if (!viewing.error) setCursors([null])
            setAttempt(value => value + 1)
          }}>
          {copy(viewing?.error ? 'retry' : 'refresh')}
        </button>
        <button type="button" className="btn btn-ghost" disabled={!viewing || cursors.length === 1}
          onClick={() => setCursors(stack => stack.slice(0, -1))}>{copy('newer')}</button>
        <button type="button" className="btn btn-ghost" disabled={!viewing?.page?.before}
          onClick={() => setCursors(stack => [...stack, viewing.page.before])}>{copy('older')}</button>
      </div>
    </section>
  )
}
