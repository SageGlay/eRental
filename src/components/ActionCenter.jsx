import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useLocale } from '../context/LocaleContext.jsx'
import { supabase } from '../lib/supabaseClient.js'
import { actionCenterText, actionPresentation, readActionCenter } from '../lib/actionCenter.js'
import { formatPrice } from '../lib/format.js'
import { focusDestination } from '../lib/routeFocus.js'
import Icon from './Icon.jsx'
import LoadError from './LoadError.jsx'
import '../styles/action-center.css'

const dateFormat = (locale, hasTime) => new Intl.DateTimeFormat(locale === 'fil' ? 'fil-PH' : 'en-PH', {
  dateStyle: 'medium',
  ...(hasTime ? { timeStyle: 'short', timeZone: 'Asia/Manila' } : { timeZone: 'UTC' }),
})

function ActionList({ rows, role }) {
  const { locale } = useLocale()
  const text = key => actionCenterText(locale, key)
  const day = dateFormat(locale, false)
  const time = dateFormat(locale, true)
  return (
    <ul className="action-center__list">
      {rows.map(row => {
        const item = actionPresentation(locale, row, role)
        const listing = row.title || text('listing')
        return (
          <li key={`${row.kind}-${row.source_id}`}>
            <Icon name={item.icon} size={18} className="action-center__icon" />
            <div className="action-center__body">
              <strong>{item.title}</strong>
              <p>{listing}</p>
              <div className="action-center__meta">
                <span className="action-center__status" data-status={row.status}>{text(row.status)}</span>
                {row.appointment_at ? <time dateTime={row.appointment_at}>{time.format(new Date(row.appointment_at))}</time>
                  : row.due_date && <time dateTime={row.due_date}>{day.format(new Date(`${row.due_date}T00:00:00Z`))}</time>}
                {row.amount_centavos !== null && <span>{row.payment_kind && `${text(row.payment_kind)} · `}{formatPrice(row.amount_centavos / 100)}</span>}
              </div>
              <p className="action-center__description">{item.detail}</p>
            </div>
            <Link to={item.link} className="btn btn-ghost action-center__link" aria-label={`${item.label} · ${listing}`}>
              {item.label}<Icon name="arrowRight" size={16} />
            </Link>
          </li>
        )
      })}
    </ul>
  )
}

export default function ActionCenter({ id, role, listingId = null, surface = 'all', refreshKey = 0 }) {
  const { locale, t } = useLocale()
  const text = key => actionCenterText(locale, key)
  const title = useId()
  const region = useRef(null)
  const [revision, setRevision] = useState(0)
  const [state, setState] = useState(null)
  const requestKey = `${role}/${listingId}/${surface}/${refreshKey}/${revision}`
  const current = state?.key === requestKey ? state : null
  const compact = surface !== 'all'

  useEffect(() => {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 15000)
    let active = true

    async function load() {
      try {
        const { data, error } = await supabase.rpc('rental_action_center', {
          p_role: role,
          ...(listingId ? { p_listing_id: listingId, p_surface: surface } : {}),
        }).abortSignal(controller.signal)
        if (error) throw error
        const value = readActionCenter(data, role, listingId, surface)
        if (active) setState({ key: requestKey, value })
      } catch {
        if (active) setState({ key: requestKey, error: true })
      } finally {
        clearTimeout(timeout)
      }
    }
    load()
    return () => {
      active = false
      controller.abort()
      clearTimeout(timeout)
    }
  }, [role, listingId, surface, requestKey])

  const items = current?.value
  const retry = () => {
    focusDestination(region.current)
    setRevision(value => value + 1)
  }
  return (
    <section id={id} ref={region} className={`action-center${compact ? ' action-center--compact' : ''}`} aria-labelledby={title}>
      <h2 id={title}>{text('heading')}</h2>
      {!current && <p role="status">{text('loading')}</p>}
      {current?.error && (compact
        ? <div className="action-center__recovery"><p role="status">{text('error')}</p><button className="btn btn-ghost" type="button" onClick={retry}>{t('tryAgain')}</button></div>
        : <LoadError onRetry={retry}>{text('error')}</LoadError>)}
      {items && <>
        <div className="action-center__lanes">
          <div className="action-center__lane">
            <h3>{text('attention')}</h3>
            {items.attention.length ? <ActionList rows={items.attention} role={role} /> : <p>{text('empty')}</p>}
            {items.attention_has_more && <p className="action-center__scope">{text('moreAttention')}</p>}
          </div>
          {(!compact || items.upcoming.length > 0) && <div className="action-center__lane">
            <h3>{text('upcoming')}</h3>
            {items.upcoming.length ? <><ActionList rows={items.upcoming} role={role} /><p className="action-center__scope">{text('upcomingScope')}</p></>
              : <p>{text('upcomingEmpty')}</p>}
          </div>}
        </div>
        {items.recent.length > 0 && <details className="action-center__recent">
          <summary>{text('recent')}</summary>
          <ActionList rows={items.recent} role={role} />
          <p className="action-center__scope">{text('recentScope')}</p>
        </details>}
      </>}
    </section>
  )
}
