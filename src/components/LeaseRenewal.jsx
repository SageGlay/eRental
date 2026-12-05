import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext.jsx'
import { useLocale } from '../context/LocaleContext.jsx'
import { supabase } from '../lib/supabaseClient.js'
import { formatRange, STATUS_LABELS } from '../lib/bookings.js'
import { calendarLease } from '../lib/leasePresentation.js'
import { rentalText } from '../lib/rentalRecordCopy.js'
import { buildApplicationAnswers } from '../lib/rentalScreening.js'
import { ScreeningQuestions, useRentalScreening } from './RentalScreening.jsx'
import LeaseTerms from './LeaseTerms.jsx'

const filipino = {
  'Lease renewal': 'Pag-renew ng lease',
  'A renewed term has its own agreement and separate payments. If the renter stays, both parties confirm continued occupancy for independent review. The current lease keeps its original terms and records.': 'May sariling kasunduan at hiwalay na bayad ang bagong lease. Kung mananatili ang umuupa, parehong kukumpirmahin ng mga partido ang patuloy na paninirahan para sa hiwalay na pagsusuri. Mananatili ang mga tuntunin at tala ng kasalukuyang lease.',
  'Loading renewal options…': 'Nilo-load ang mga opsyon sa pag-renew…',
  'Renewal status could not be checked.': 'Hindi masuri ang status ng pag-renew.',
  'Check renewal status': 'Suriin ang status ng pag-renew',
  'Current lease': 'Kasalukuyang lease',
  'Requested start': 'Hinihiling na pagsisimula',
  'Proposed end date (inclusive)': 'Iminungkahing huling araw ng lease',
  'View renewal quote': 'Tingnan ang tantiya ng bagong lease',
  'Checking the current lease terms…': 'Sinusuri ang kasalukuyang mga tuntunin ng lease…',
  'Renewal estimate': 'Tantiya para sa bagong lease',
  'Message to owner (optional)': 'Mensahe sa may-ari (opsyonal)',
  'Request lease renewal': 'Humiling ng pag-renew ng lease',
  'Send the same request again': 'Ipadala muli ang parehong kahilingan',
  'Submitting renewal…': 'Ipinapadala ang kahilingan sa pag-renew…',
  'Renewal request recorded. Check its current status below.': 'Naitala ang kahilingan. Tingnan ang kasalukuyang status sa ibaba.',
  'Review renewal application': 'Suriin ang aplikasyon sa pag-renew',
  'View renewal record': 'Tingnan ang tala ng pag-renew',
  'Recent renewal requests': 'Mga kamakailang kahilingan sa pag-renew',
  'The owner reviews the request before the new dates are reserved.': 'Susuriin muna ng may-ari ang kahilingan bago maireserba ang mga bagong petsa.',
  'Your tenant can request an adjoining term while an eligible lease is active.': 'Maaaring humiling ang nangungupahan ng kasunod na panahon habang aktibo at kwalipikado ang lease.',
  'Renewal requests open during an eligible active lease. Check any recorded requests below.': 'Maaaring humiling ng pag-renew habang aktibo at kwalipikado ang lease. Tingnan ang mga naitalang kahilingan sa ibaba.',
  'The current lease terms could not be quoted. Review the dates and try again.': 'Hindi makuha ang tantiya para sa kasalukuyang mga tuntunin. Suriin ang mga petsa at subukang muli.',
  'The request could not be confirmed. Check the latest renewal status before sending the same request again.': 'Hindi makumpirma ang kahilingan. Suriin ang pinakabagong status bago ipadala muli ang parehong kahilingan.',
  'The request was declined by the server. Refresh the quote and check the current requirements.': 'Tinanggihan ng system ang kahilingan. Kumuha ng bagong tantiya at suriin ang mga kasalukuyang kinakailangan.',
}

const isId = value => typeof value === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value)
const knownDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)

async function runRpc(name, args, signal) {
  const { data, error } = await supabase.rpc(name, args).abortSignal(signal)
  if (error) throw error
  return data
}

export default function LeaseRenewal({ booking, owner }) {
  const { user } = useAuth()
  if (!user || booking.lease_snapshot?.pricing_version !== 'calendar_month_v1') return null
  return <RenewalWorkspace key={`${booking.id}-${user.id}`} booking={booking} owner={owner} userId={user.id} />
}

function RenewalWorkspace({ booking, owner, userId }) {
  const { locale, t } = useLocale()
  const endInput = useId()
  const noteInput = useId()
  const request = useRef(null)
  const active = useRef(null)
  const [details, setDetails] = useState(null)
  const [end, setEnd] = useState('')
  const [note, setNote] = useState('')
  const [answers, setAnswers] = useState({})
  const [quote, setQuote] = useState(null)
  const [busy, setBusy] = useState('read')
  const [error, setError] = useState('')
  const [uncertain, setUncertain] = useState(false)
  const [checkedEmpty, setCheckedEmpty] = useState(false)
  const [saved, setSaved] = useState(false)
  const screening = useRentalScreening(booking.listing_id, owner ? null : userId)
  const copy = message => locale === 'fil' ? filipino[message] ?? rentalText(locale, message) : message

  useEffect(() => {
    check()
    return () => {
      active.current?.abort()
      active.current = null
    }
  }, [booking.id])

  async function operate(kind, task) {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    const timer = setTimeout(() => controller.abort(), 15000)
    const isCurrent = () => active.current === controller
    setBusy(kind)
    setError('')
    try { await task(controller.signal, isCurrent) }
    finally {
      clearTimeout(timer)
      if (isCurrent()) {
        active.current = null
        setBusy('')
      }
    }
  }

  async function readDetails(signal) {
    const result = await runRpc('lease_renewal_details', { p_booking: booking.id }, signal)
    if (result?.listing_id !== booking.listing_id || !knownDate(result.start_date) || typeof result.can_request !== 'boolean' || !Array.isArray(result.successors)) throw Error('Unavailable')
    return result
  }

  function confirmRecorded(result, expectedId) {
    if (!request.current) return false
    const match = result.successors.find(item => isId(item.id) && item.request_id === request.current.p_request
      && item.end_date === request.current.p_end && (expectedId === undefined || item.id === expectedId))
    if (!match) return false
    request.current = null
    setUncertain(false)
    setCheckedEmpty(false)
    setSaved(true)
    return true
  }

  function check() {
    return operate('read', async (signal, current) => {
      try {
        const result = await readDetails(signal)
        if (!current()) return
        setDetails(result)
        if (request.current && !confirmRecorded(result)) setCheckedEmpty(result.can_request)
      } catch {
        if (current()) {
          setDetails(null)
          setCheckedEmpty(false)
          setError('Renewal status could not be checked.')
        }
      }
    })
  }

  function estimate(event) {
    event.preventDefault()
    if (!details?.can_request || !knownDate(end) || request.current) return
    return operate('quote', async (signal, current) => {
      try {
        const next = calendarLease(await runRpc('fixed_term_lease_quote', { p_listing: booking.listing_id, p_start: details.start_date, p_end: end }, signal))
        if (!next || next.listing_id !== booking.listing_id || next.start_date !== details.start_date || next.end_date !== end) throw Error('Unavailable')
        if (current()) setQuote(next)
      } catch {
        if (current()) {
          setQuote(null)
          setError('The current lease terms could not be quoted. Review the dates and try again.')
        }
      }
    })
  }

  function submit(event) {
    event?.preventDefault()
    if (active.current || !details?.can_request || (!request.current && !quote)) return
    if (request.current && !checkedEmpty) return
    if (!request.current) {
      try {
        request.current = {
          p_booking: booking.id, p_request: crypto.randomUUID(), p_end: end, p_quote: quote,
          p_message: note.trim() || null, p_answers: buildApplicationAnswers(screening.mask, answers, screening.terms),
        }
      } catch (failure) {
        setError(failure.message)
        return
      }
    }
    setCheckedEmpty(false)
    setSaved(false)
    return operate('submit', async (signal, current) => {
      let id
      try {
        id = await runRpc('request_lease_renewal', request.current, signal)
        if (!isId(id)) throw Error('Unavailable')
      } catch (failure) {
        if (!current()) return
        if (['22023', '42501', '23505', '23P01', '40001', 'P0001'].includes(failure?.code)) {
          request.current = null
          setQuote(null)
          setUncertain(false)
          screening.refresh()
          setError('The request was declined by the server. Refresh the quote and check the current requirements.')
          return
        }
      }
      try {
        const result = await readDetails(signal)
        if (!current()) return
        setDetails(result)
        if (confirmRecorded(result, id)) return
      } catch { /* A status check can confirm an interrupted request. */ }
      if (current()) {
        setUncertain(true)
        setError('The request could not be confirmed. Check the latest renewal status before sending the same request again.')
      }
    })
  }

  const showForm = details?.can_request && !uncertain && !saved
  return (
    <section className="rental-section" aria-labelledby="lease-renewal">
      <h2 id="lease-renewal">{copy('Lease renewal')}</h2>
      <p className="detail__meta">{copy('A renewed term has its own agreement and separate payments. If the renter stays, both parties confirm continued occupancy for independent review. The current lease keeps its original terms and records.')}</p>
      {busy === 'read' && <p role="status">{copy('Loading renewal options…')}</p>}
      {busy === 'submit' && <p role="status">{copy('Submitting renewal…')}</p>}
      {busy === 'quote' && <p role="status">{copy('Checking the current lease terms…')}</p>}
      {error && <p role="alert" className="form-error">{copy(error)}</p>}
      {saved && <p role="status" className="form-success">{copy('Renewal request recorded. Check its current status below.')}</p>}
      <button type="button" className="btn btn-ghost" disabled={Boolean(busy)} onClick={check}>{copy('Check renewal status')}</button>
      {uncertain && checkedEmpty && <button type="button" className="btn btn-primary" disabled={Boolean(busy)} onClick={submit}>{copy('Send the same request again')}</button>}
      {details && (
        <>
          <dl className="secure-agreement__amounts">
            <div><dt>{copy('Current lease')}</dt><dd>{formatRange(booking.start_date, booking.end_date)}</dd></div>
            <div><dt>{copy('Requested start')}</dt><dd>{formatRange(details.start_date, details.start_date)}</dd></div>
          </dl>
          {details.successors.length > 0 ? (
            <>
              <h3>{copy('Recent renewal requests')}</h3>
              <ul className="secure-agreement__schedule">
                {details.successors.map(child => (
                  <li key={child.id}>
                    <div className="secure-agreement__schedule-row">
                      <strong>{formatRange(child.start_date, child.end_date)}</strong>
                      <span className="rental-status rental-status--neutral">{copy(STATUS_LABELS[child.status] ?? 'Status unavailable')}</span>
                    </div>
                    <Link to={owner && child.status === 'pending' ? `/bookings?tab=incoming#booking-${child.id}` : `/rentals/${child.id}`}>
                      {copy(owner && child.status === 'pending' ? 'Review renewal application' : 'View renewal record')}
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          ) : !showForm && !saved && <p>{copy(owner ? 'Your tenant can request an adjoining term while an eligible lease is active.' : 'Renewal requests open during an eligible active lease. Check any recorded requests below.')}</p>}
        </>
      )}
      {showForm && (
        <>
          <form onSubmit={estimate}>
            <fieldset disabled={Boolean(busy)}>
              <legend className="sr-only">{copy('Renewal estimate')}</legend>
              <div className="field">
                <label htmlFor={endInput}>{copy('Proposed end date (inclusive)')}</label>
                <input id={endInput} type="date" min={details.start_date} required value={end} onChange={event => { setEnd(event.target.value); setQuote(null) }} />
              </div>
              <button type="submit" className="btn btn-ghost">{copy('View renewal quote')}</button>
            </fieldset>
          </form>
          {quote && (
            <form onSubmit={submit}>
              <h3>{copy('Renewal estimate')}</h3>
              <LeaseTerms lease={quote} schedule showProperty />
              {screening.loading && <p role="status">{t('loadingRequirements')}</p>}
              {screening.error && <p role="alert" className="form-error">{copy(screening.error)}{' '}<button type="button" className="btn btn-ghost" onClick={screening.refresh}>{t('tryAgain')}</button></p>}
              <fieldset disabled={Boolean(busy) || screening.mask === null}>
                <legend className="sr-only">{copy('Request lease renewal')}</legend>
                <ScreeningQuestions mask={screening.mask} terms={screening.terms} draft={answers} onChange={setAnswers} />
                <div className="field">
                  <label htmlFor={noteInput}>{copy('Message to owner (optional)')}</label>
                  <textarea id={noteInput} maxLength={1000} value={note} onChange={event => setNote(event.target.value)} />
                </div>
                <p className="detail__meta">{copy('The owner reviews the request before the new dates are reserved.')}</p>
                <button type="submit" className="btn btn-primary">{copy('Request lease renewal')}</button>
              </fieldset>
            </form>
          )}
        </>
      )}
    </section>
  )
}
