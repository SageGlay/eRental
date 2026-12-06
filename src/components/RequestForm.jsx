import { useLocale } from '../context/LocaleContext.jsx'
import { translateKnown } from '../lib/localization.js'
import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabaseClient.js'
import { useAuth } from '../context/AuthContext.jsx'
import { formatRange, friendlyBookingError } from '../lib/bookings.js'
import { manilaToday } from '../lib/businessDate.js'
import { useListingAvailability } from '../hooks/useListingAvailability.js'
import { useManilaDay } from '../hooks/useManilaDay.js'
import AvailabilityCalendar from './AvailabilityCalendar.jsx'
import { useRentalScreening, ScreeningOwnerEditor, ScreeningQuestions } from './RentalScreening.jsx'
import { buildApplicationAnswers } from '../lib/rentalScreening.js'
import { formatDate, formatPrice } from '../lib/format.js'
import { isFixedTerm, isLeaseDay, isLeaseQuote, leaseDateBounds } from '../lib/listingLease.js'
import { propertyCopy } from '../lib/propertyCopy.js'
import { discoveryDatesFromUrl } from '../lib/discoveryFilters.js'
import '../styles/property-listing.css'

function LeaseEstimate({ quote, copy }) {
  return (
    <section className="lease-estimate" aria-label={copy('Lease payment estimate')}>
      <h3>{copy('Lease payment estimate')}</h3>
      <dl>
        <div><dt>{copy('Total contractual rent')}</dt><dd>{formatPrice(quote.rental_centavos / 100)}</dd></div>
        <div><dt>{copy('Security deposit')}</dt><dd>{formatPrice(quote.deposit_centavos / 100)}</dd></div>
        <div className="lease-estimate__initial"><dt>{copy('Initial payment')}</dt><dd>{formatPrice(quote.initial_centavos / 100)}</dd></div>
      </dl>
      <p className="detail__meta">{copy('Estimated rent follows the monthly billing dates. Advance rent is included in the total.')}</p>
      <details>
        <summary>{copy('Monthly payment schedule')}</summary>
        <ol className="lease-estimate__schedule">
          {quote.schedule.map(period => (
            <li key={period.due_date}>
              <div><time dateTime={period.due_date}>{formatDate(period.due_date)}</time>
                <small>{formatRange(period.start_date, period.end_date)}{period.prorated && ` · ${copy('Prorated period')}`}</small>
              </div>
              <strong>{formatPrice(period.amount_centavos / 100)}</strong>
            </li>
          ))}
        </ol>
      </details>
    </section>
  )
}

function hasStandardQuote(value, listingId, start, end) {
  return value?.listing_id === listingId && value.start_date === start && value.end_date === end && value.currency === 'PHP' &&
    [value.rental_centavos, value.deposit_centavos, value.total_centavos].every(amount => Number.isSafeInteger(amount) && amount >= 0) &&
    value.rental_centavos > 0 && value.rental_centavos + value.deposit_centavos === value.total_centavos
}

function StandardQuote({ quote, copy }) {
  return <section className="lease-estimate" aria-label={copy('Current rental quote')}>
    <h3>{copy('Current rental quote')}</h3>
    <dl>
      <div><dt>{copy('Total contractual rent')}</dt><dd>{formatPrice(quote.rental_centavos / 100)}</dd></div>
      <div><dt>{copy('Security deposit')}</dt><dd>{formatPrice(quote.deposit_centavos / 100)}</dd></div>
      <div className="lease-estimate__initial"><dt>{copy('Total simulated charges')}</dt><dd>{formatPrice(quote.total_centavos / 100)}</dd></div>
    </dl>
    <p className="detail__meta">{copy('Calculated at the current rate. Review the signed agreement before simulated funding.')}</p>
  </section>
}

export default function RequestForm({ listing }) {
  const { locale, t } = useLocale()
  const copy = message => propertyCopy(locale, message)
  const { user } = useAuth()
  const fixedTerm = isFixedTerm(listing)
  const currentDay = useManilaDay()
  const availability = useListingAvailability(listing.id, Boolean(!listing.removed_by_admin && (listing.status === 'available' || (user?.id === listing.owner_id && listing.status === 'unavailable'))))
  const [params] = useSearchParams()
  const [form, setForm] = useState(() => ({ start: '', end: '', ...discoveryDatesFromUrl(params), message: '' }))
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const submitting = useRef(false)
  const screening = useRentalScreening(listing.id, user?.id)
  const [answers, setAnswers] = useState({})
  const [estimate, setEstimate] = useState({ loading: false })
  const quoteRequest = useRef(null)
  const standardAttempt = useRef(null)
  useEffect(() => { setAnswers({}) }, [screening.mask, screening.terms])
  useEffect(() => () => { quoteRequest.current?.abort(); quoteRequest.current = null }, [])

  if (!user) return <>
    <p className="notice"><Link to="/login">{t('login')}</Link>{' '}{t('loginRequest')}</p>
    {listing.status === 'available' && !listing.removed_by_admin && (
      availability.loading ? <p role="status">{t('checkingBookedDates')}</p> :
      availability.error ? <div><p className="form-error" role="alert">{t('availabilityFailed')}</p><button type="button" className="btn btn-ghost" onClick={availability.refresh}>{t('tryAgain')}</button></div> :
      <AvailabilityCalendar ranges={availability.ranges} listingAvailable refresh={availability.refresh} publicRangeLabels asOf={currentDay} />
    )}
  </>
  if (user.id === listing.owner_id) return (
    <>
      <p className="notice">{t('ownListingNotice')}</p>
      {!listing.removed_by_admin && ['available', 'unavailable'].includes(listing.status) && <ScreeningOwnerEditor listing={listing} userId={user.id} screening={screening} />}
      {!listing.removed_by_admin && ['available', 'unavailable'].includes(listing.status) && (
        availability.loading ? <p role="status">{t('checkingBookedDates')}</p> :
          availability.error ? <div><p className="form-error" role="alert"><span lang="en">{availability.error}</span></p><button type="button" className="btn btn-ghost" onClick={availability.refresh}>{t('tryAgain')}</button></div> :
            <AvailabilityCalendar ranges={availability.ranges} listingAvailable={listing.status === 'available'} refresh={availability.refresh} publicRangeLabels asOf={currentDay} />
      )}
    </>
  )
  if (listing.status !== 'available') return <p className="notice">{t('unavailableRequest')}</p>
  if (!(Number(listing.price) > 0)) return <p className="notice">{copy('The owner must set a valid rental price before you can request this listing.')}</p>
  if (sent) return <p className="form-success" role="status">{t('requestSent')}{' '}<Link to="/bookings">{t('bookings')}</Link>.</p>

  const bounds = fixedTerm ? leaseDateBounds(form.start, listing.lease_min_months, listing.lease_max_months) : {}
  const validQuote = fixedTerm ? isLeaseQuote : hasStandardQuote
  const quote = !dateProblem(currentDay) && validQuote(estimate.data, listing.id, form.start, form.end) ? estimate.data : null
  const minimumEnd = bounds.min ?? form.start

  const set = (field) => (e) => {
    setForm({ ...form, [field]: e.target.value })
    if (field !== 'message') {
      quoteRequest.current?.abort()
      quoteRequest.current = null
      setEstimate({ loading: false })
      setError('')
    }
  }

  function dateProblem(asOf) {
    if (!isLeaseDay(form.start) || !isLeaseDay(form.end)) return 'Please choose a start and end date.'
    if (form.start < asOf) return 'The start date has passed in the Philippines. Choose a new date.'
    if (form.end < form.start) return 'The end date can’t be before the start date.'
    if (fixedTerm && bounds.min && bounds.max && (form.end < bounds.min || form.end > bounds.max)) return 'Choose dates within the listing’s lease term.'
    if (!fixedTerm && Date.parse(form.end) - Date.parse(form.start) > 365 * 86_400_000) return 'Choose up to 366 rental days, including both dates.'
    return ''
  }

  async function checkEstimate() {
    if (estimate.loading) return
    const problem = dateProblem(manilaToday())
    setError('')
    if (problem) return setEstimate({ error: problem, loading: false })
    if (availability.ranges.some(range => form.start <= range.end_date && form.end >= range.start_date)) {
      return setEstimate({ error: 'Your dates overlap with an unavailable period.', loading: false })
    }
    quoteRequest.current?.abort()
    const controller = new AbortController()
    quoteRequest.current = controller
    const timeout = setTimeout(() => controller.abort(), 15000)
    setEstimate({ loading: true })
    try {
      const { data, error } = await supabase.rpc(fixedTerm ? 'fixed_term_lease_quote' : 'standard_rental_quote', {
        p_listing: listing.id, p_start: form.start, p_end: form.end,
      }).abortSignal(controller.signal)
      if (controller.signal.aborted) throw Error('Quote interrupted')
      if (error) {
        if (quoteRequest.current === controller && error.code === '23P01') {
          return setEstimate({ error: 'Your dates overlap with an unavailable period.', loading: false })
        }
        if (quoteRequest.current === controller && error.code === '22023' && error.message?.startsWith('Unsupported rental charge.')) {
          return setEstimate({ error: error.message, loading: false })
        }
        throw Error('Quote unavailable')
      }
      if (!validQuote(data, listing.id, form.start, form.end)) throw Error('Quote unavailable')
      if (quoteRequest.current === controller) setEstimate({ data, loading: false })
    } catch {
      if (quoteRequest.current === controller) setEstimate({ error: fixedTerm ? 'We couldn’t check the lease estimate. Try again.' : 'We couldn’t confirm the quote. Try again.', loading: false })
    } finally {
      clearTimeout(timeout)
    }
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (submitting.current || availability.loading || availability.error || screening.loading || screening.error || screening.mask == null) return
    setError('')
    const problem = dateProblem(manilaToday())
    if (problem) {
      setEstimate({ loading: false })
      return setError(problem)
    }
    if (!quote) return setError(fixedTerm ? 'Check the estimate for these dates before applying.' : 'Check the current quote for these dates before sending your request.')
    if (form.message.trim().length > 1000) return setError('Messages can be up to 1,000 characters.')
    let applicationAnswers
    try { applicationAnswers = buildApplicationAnswers(screening.mask, answers, screening.terms) } catch (err) { return setError(err.message) }
    submitting.current = true
    setBusy(true)
    let timer
    try {
      const args = {
        p_listing: listing.id, p_start: form.start, p_end: form.end, p_quote: quote,
        p_message: form.message.trim() || null, p_answers: applicationAnswers,
      }
      const intent = JSON.stringify([user.id, args])
      const retry = !fixedTerm && standardAttempt.current?.intent === intent
      // An exact standard retry reconciles the prior request on the server, even if
      // the owner has since accepted it and the dates now show as reserved.
      if (!retry) {
        const booked = await availability.refresh()
        if (!booked) return
        if (booked.some((b) => form.start <= b.end_date && form.end >= b.start_date)) {
          setEstimate({ loading: false })
          return setError('Your dates overlap with an unavailable period.')
        }
      }
      const refreshedProblem = dateProblem(manilaToday())
      if (refreshedProblem) {
        setEstimate({ loading: false })
        return setError(refreshedProblem)
      }
      if (!fixedTerm) {
        if (!retry) standardAttempt.current = { intent, id: crypto.randomUUID() }
        args.p_request = standardAttempt.current.id
      }
      const controller = new AbortController()
      timer = setTimeout(() => controller.abort(), 15000)
      const result = await supabase.rpc(fixedTerm ? 'request_fixed_term_lease' : 'request_standard_rental', args).abortSignal(controller.signal)
      if (result.error) {
        if (controller.signal.aborted || !result.status || result.status === 408 || result.status >= 500) throw Error('Request not confirmed')
        standardAttempt.current = null
        setEstimate({ loading: false })
        if (!fixedTerm && result.error.code === '40001') return setError('The rental quote changed. Check the current quote before trying again.')
        if (result.error.code === '23P01') return setError('Your dates overlap with an unavailable period.')
        if (result.error.message === 'The rental start date has passed.') return setError('The start date has passed in the Philippines. Choose a new date.')
        return setError(friendlyBookingError(result.error))
      }
      if (typeof result.data !== 'string') throw Error('Application confirmation unavailable')
      standardAttempt.current = null
      setSent(true)
    } catch {
      setError('We couldn’t confirm your request was sent. Check Bookings before trying again.')
    } finally {
      clearTimeout(timer)
      submitting.current = false
      setBusy(false)
    }
  }

  return (
    <form lang={locale} className="request-form" onSubmit={handleSubmit} noValidate aria-busy={busy || availability.loading}>
      <h2>{fixedTerm ? copy('Apply for lease') : screening.mask ? t('applyRent') : t('requestRent')}</h2>
      {screening.loading && <p role="status">{t('checkingRequirements')}</p>}
      {screening.error && <div><p className="form-error" role="alert">{translateKnown(locale, screening.error)}</p><button type="button" className="btn btn-ghost" onClick={screening.refresh}>{t('tryAgain')}</button></div>}
      {availability.loading && <p role="status">{t('checkingBookedDates')}</p>}
      {availability.error && (
        <div>
          <p className="form-error" role="alert"><span lang="en">{availability.error}</span></p>
          <button type="button" className="btn btn-ghost" onClick={availability.refresh}>{t('tryAgain')}</button>
        </div>
      )}
      {!availability.loading && !availability.error && <AvailabilityCalendar ranges={availability.ranges} listingAvailable refresh={availability.refresh} busy={busy} publicRangeLabels asOf={currentDay} />}
      {availability.ranges.length > 0 && (
        <>
          <p className="detail__meta">{copy('Unavailable dates')}</p>
          <ul className="booked-list">{availability.ranges.map((b) => <li key={b.start_date + b.end_date}>{formatRange(b.start_date, b.end_date)}</li>)}</ul>
        </>
      )}
      <fieldset className="form-controls" disabled={busy}>
        <legend className="sr-only">{t('rentalDatesMessage')}</legend>
        <div className="field-row field-row--even">
          <div className="field">
            <label htmlFor="start">{fixedTerm ? copy('Lease start') : t('dateFrom')}</label>
            <input id="start" type="date" min={currentDay} value={form.start} onChange={set('start')} />
          </div>
          <div className="field">
            <label htmlFor="end">{fixedTerm ? copy('Last day of the lease') : t('dateUntil')}</label>
            <input id="end" type="date" min={minimumEnd > currentDay ? minimumEnd : currentDay} max={bounds.max} value={form.end} onChange={set('end')} />
          </div>
        </div>
        {(fixedTerm || (form.start && form.end)) && (
          <div className="lease-estimate-controls">
            {quote && (fixedTerm ? <LeaseEstimate quote={quote} copy={copy} /> : <StandardQuote quote={quote} copy={copy} />)}
            {estimate.loading && <p role="status">{copy('Calculating estimate…')}</p>}
            {estimate.error && <p className="form-error" role="alert">{copy(estimate.error)}</p>}
            {!quote && <button type="button" className="btn btn-ghost" onClick={checkEstimate} disabled={estimate.loading || availability.loading || Boolean(availability.error)}>{copy(fixedTerm ? 'Calculate estimate' : 'Check current quote')}</button>}
          </div>
        )}
        {form.start && form.start < currentDay && !error && <p role="status">{copy('The start date has passed in the Philippines. Choose a new date.')}</p>}
        {!fixedTerm && !quote && <p className="detail__meta">{copy('Check the current quote for these dates before sending your request.')}</p>}
        <ScreeningQuestions mask={screening.mask} draft={answers} onChange={setAnswers} terms={screening.terms} />
        <div className="field">
          <label htmlFor="message">{t('ownerMessageOptional')}</label>
          <textarea className="resize-none" id="message" maxLength={1000} value={form.message} onChange={set('message')} aria-describedby={fixedTerm ? 'lease-use-hint' : undefined} />
          {fixedTerm && <p className="field__hint" id="lease-use-hint">{copy('Tell the owner how you plan to use the property.')}</p>}
        </div>
      </fieldset>
      {error && <p className="form-error" role="alert">{copy(error)}</p>}
      <button type="submit" className="btn btn-primary btn-block" disabled={busy || availability.loading || Boolean(availability.error) || screening.loading || Boolean(screening.error) || screening.mask == null || !quote}>{busy ? t('sending') : fixedTerm || screening.mask ? t('submitApplication') : t('sendRequest')}</button>
      <p className="detail__meta">{t('requestNotice')}</p>
    </form>
  )
}
