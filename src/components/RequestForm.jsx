import { useLocale } from '../context/LocaleContext.jsx'
import { translateKnown } from '../lib/localization.js'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabaseClient.js'
import { useAuth } from '../context/AuthContext.jsx'
import { formatRange, friendlyBookingError, today } from '../lib/bookings.js'
import { useListingAvailability } from '../hooks/useListingAvailability.js'
import AvailabilityCalendar from './AvailabilityCalendar.jsx'
import { useRentalScreening, ScreeningOwnerEditor, ScreeningQuestions } from './RentalScreening.jsx'
import { buildApplicationAnswers } from '../lib/rentalScreening.js'

export default function RequestForm({ listing }) {
  const { locale, t } = useLocale()
  const { user } = useAuth()
  const availability = useListingAvailability(listing.id, Boolean(!listing.removed_by_admin && (listing.status === 'available' || (user?.id === listing.owner_id && listing.status === 'unavailable'))))
  const [form, setForm] = useState({ start: '', end: '', message: '' })
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const submitting = useRef(false)
  const screening = useRentalScreening(listing.id, user?.id)
  const [answers, setAnswers] = useState({})
  useEffect(() => { setAnswers({}) }, [screening.mask, screening.terms])

  if (!user) return <>
    <p className="notice"><Link to="/login">{t('login')}</Link>{' '}{t('loginRequest')}</p>
    {listing.status === 'available' && !listing.removed_by_admin && (
      availability.loading ? <p role="status">{t('checkingBookedDates')}</p> :
      availability.error ? <div><p className="form-error" role="alert">{t('availabilityFailed')}</p><button type="button" className="btn btn-ghost" onClick={availability.refresh}>{t('tryAgain')}</button></div> :
      <AvailabilityCalendar ranges={availability.ranges} listingAvailable refresh={availability.refresh} />
    )}
  </>
  if (user.id === listing.owner_id) return (
    <>
      <p className="notice">{t('ownListingNotice')}</p>
      {!listing.removed_by_admin && ['available', 'unavailable'].includes(listing.status) && <ScreeningOwnerEditor listing={listing} userId={user.id} screening={screening} />}
      {!listing.removed_by_admin && ['available', 'unavailable'].includes(listing.status) && (
        availability.loading ? <p role="status">{t('checkingBookedDates')}</p> :
          availability.error ? <div><p className="form-error" role="alert"><span lang="en">{availability.error}</span></p><button type="button" className="btn btn-ghost" onClick={availability.refresh}>{t('tryAgain')}</button></div> :
            <AvailabilityCalendar ranges={availability.ranges} listingAvailable={listing.status === 'available'} refresh={availability.refresh} />
      )}
    </>
  )
  if (listing.status !== 'available') return <p className="notice">{t('unavailableRequest')}</p>
  if (sent) return <p className="form-success" role="status">{t('requestSent')}{' '}<Link to="/bookings">{t('bookings')}</Link>.</p>

  const set = (field) => (e) => setForm({ ...form, [field]: e.target.value })

  async function handleSubmit(e) {
    e.preventDefault()
    if (submitting.current || availability.loading || availability.error || screening.loading || screening.error || screening.mask == null) return
    setError('')
    if (!form.start || !form.end) return setError('Please choose a start and end date.')
    if (form.start < today()) return setError('The start date can’t be in the past.')
    if (form.end < form.start) return setError('The end date can’t be before the start date.')
    if (form.message.trim().length > 1000) return setError('Messages can be up to 1,000 characters.')
    let applicationAnswers
    try { applicationAnswers = buildApplicationAnswers(screening.mask, answers, screening.terms) } catch (err) { return setError(err.message) }
    submitting.current = true
    setBusy(true)
    try {
      // Recheck at submission time; the displayed ranges may be out of date.
      // Database constraints remain the final authority for concurrent requests.
      const booked = await availability.refresh()
      if (!booked) return
      if (booked.some((b) => form.start <= b.end_date && form.end >= b.start_date)) return setError('Those dates overlap with an existing booking.')
      const { error: insertError } = await supabase.from('bookings').insert({
        listing_id: listing.id, renter_id: user.id, start_date: form.start, end_date: form.end, message: form.message.trim() || null, application_answers: applicationAnswers,
      })
      if (insertError) return setError(friendlyBookingError(insertError))
      setSent(true)
    } catch {
      setError('We couldn’t confirm your request was sent. Check Bookings before trying again.')
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }

  return (
    <form lang={locale} className="request-form" onSubmit={handleSubmit} noValidate aria-busy={busy || availability.loading}>
      <h2>{screening.mask ? t('applyRent') : t('requestRent')}</h2>
      {screening.loading && <p role="status">{t('checkingRequirements')}</p>}
      {screening.error && <div><p className="form-error" role="alert">{translateKnown(locale, screening.error)}</p><button type="button" className="btn btn-ghost" onClick={screening.refresh}>{t('tryAgain')}</button></div>}
      {availability.loading && <p role="status">{t('checkingBookedDates')}</p>}
      {availability.error && (
        <div>
          <p className="form-error" role="alert"><span lang="en">{availability.error}</span></p>
          <button type="button" className="btn btn-ghost" onClick={availability.refresh}>{t('tryAgain')}</button>
        </div>
      )}
      {!availability.loading && !availability.error && <AvailabilityCalendar ranges={availability.ranges} listingAvailable refresh={availability.refresh} busy={busy} />}
      {availability.ranges.length > 0 && (
        <>
          <p className="detail__meta">{t('alreadyBooked')}</p>
          <ul className="booked-list">{availability.ranges.map((b) => <li key={b.start_date + b.end_date}>{formatRange(b.start_date, b.end_date)}</li>)}</ul>
        </>
      )}
      <fieldset className="form-controls" disabled={busy}>
        <legend className="sr-only">{t('rentalDatesMessage')}</legend>
        <div className="field-row field-row--even">
          <div className="field">
            <label htmlFor="start">{t('dateFrom')}</label>
            <input id="start" type="date" min={today()} value={form.start} onChange={set('start')} />
          </div>
          <div className="field">
            <label htmlFor="end">{t('dateUntil')}</label>
            <input id="end" type="date" min={form.start || today()} value={form.end} onChange={set('end')} />
          </div>
        </div>
        <ScreeningQuestions mask={screening.mask} draft={answers} onChange={setAnswers} terms={screening.terms} />
        <div className="field">
          <label htmlFor="message">{t('ownerMessageOptional')}</label>
          <textarea className="resize-none" id="message" maxLength={1000} value={form.message} onChange={set('message')} />
        </div>
      </fieldset>
      {error && <p className="form-error" role="alert">{translateKnown(locale, error)}</p>}
      <button type="submit" className="btn btn-primary btn-block" disabled={busy || availability.loading || Boolean(availability.error) || screening.loading || Boolean(screening.error) || screening.mask == null}>{busy ? t('sending') : screening.mask ? t('submitApplication') : t('sendRequest')}</button>
      <p className="detail__meta">{t('requestNotice')}</p>
    </form>
  )
}
