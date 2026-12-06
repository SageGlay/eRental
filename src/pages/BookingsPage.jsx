import { useLocale } from '../context/LocaleContext.jsx'
import { translateKnown } from '../lib/localization.js'
import { propertyCopy } from '../lib/propertyCopy.js'
import { useManilaDay } from '../hooks/useManilaDay.js'
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabaseClient.js'
import { useAuth } from '../context/AuthContext.jsx'
import { formatPrice, formatRate } from '../lib/format.js'
import {
  STATUS_LABELS,
  estimateAmounts,
  formatRange,
  hasSupportedStandardCharge,
  setBookingStatus,
  simulateBookingPayment,
  today,
} from '../lib/bookings.js'
import { StarRating } from '../components/Stars.jsx'
import ReviewForm from '../components/ReviewForm.jsx'
import { ScreeningSummary } from '../components/RentalScreening.jsx'
import OwnerRentalSchedule from '../components/OwnerRentalSchedule.jsx'
import ApplicationHistory from '../components/ApplicationHistory.jsx'
import { RenterEvaluation, ApplicantReputation } from '../components/RenterEvaluation.jsx'
import { startConversation } from '../lib/messages.js'
import EmptyState from '../components/EmptyState.jsx'
import LoadError from '../components/LoadError.jsx'
import Dialog from '../components/Dialog.jsx'
import PageHeading from '../components/PageHeading.jsx'
import InformationPanel from '../components/InformationPanel.jsx'
import LeaseTerms from '../components/LeaseTerms.jsx'
import { calendarLease, leaseText } from '../lib/leasePresentation.js'
import Icon from '../components/Icon.jsx'
import '../styles/bookings.css'

const SELECT =
  'id, status, secure_payment_required, lease_snapshot, renewal_of, start_date, end_date, message, owner_response, price, price_period, deposit, application_requirement_mask, application_answers, application_terms, simulated_payments(kind, amount, status), reviews(rating, comment), listings(id, title), renter:profiles!bookings_renter_id_fkey(display_name)'
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i
const STATUSES = Object.keys(STATUS_LABELS)
const CONFIRMATION = {
  accepted: {
    title: 'Accept this rental request?',
    action: 'Accept',
    description:
      'This confirms the requested dates for your listing. Secure bookings require a mutually accepted digital contract and verified online funding before handover.',
  },
  rejected: {
    title: 'Decline this request?',
    action: 'Decline',
    description:
      'The renter will see that their request was declined. This does not create a confirmed booking.',
  },
  cancelled: {
    title: 'Cancel this rental request?',
    action: 'Cancel request',
    description:
      'This request will be marked as cancelled. You will need to send a new request if you want to rent it later.',
  },
  completed: {
    title: 'Mark this rental completed?',
    action: 'Mark completed',
    description:
      'The rental will move to your history. The renter can then leave a review.',
  },
}

function useBookings(column, userId, listingId, selectedId) {
  const [state, setState] = useState({ rows: [], loading: true, error: null })
  const active = useRef(null)
  const load = useCallback(async () => {
    active.current?.abort()
    const controller = new AbortController()
    active.current = controller
    const timeout = setTimeout(() => controller.abort(), 15_000)
    try {
      function scopedBookings() {
        const query = supabase.from('bookings').select(SELECT).eq(column, userId)
        return listingId ? query.eq('listing_id', listingId) : query
      }
      const { data, error } = await scopedBookings()
        .order('created_at', { ascending: false })
        .abortSignal(controller.signal)
      if (error) throw error
      if (active.current !== controller) return false
      const rows = data ?? []
      if (selectedId && !rows.some(row => row.id === selectedId)) {
        const selected = await scopedBookings().eq('id', selectedId).limit(1).abortSignal(controller.signal)
        if (selected.error) throw selected.error
        if (active.current !== controller) return false
        if (selected.data?.length) rows.push(selected.data[0])
      }
      setState({ rows, loading: false, error: null })
      return true
    } catch {
      if (active.current === controller) {
        setState({
          rows: [],
          loading: false,
          error: 'Check your connection and try again.',
        })
      }
      return false
    } finally {
      clearTimeout(timeout)
    }
  }, [column, userId, listingId, selectedId])
  useEffect(() => {
    load()
    return () => {
      active.current?.abort()
      active.current = null
    }
  }, [load])
  return { ...state, reload: load }
}

const monthName = new Intl.DateTimeFormat('en-PH', {
  month: 'short',
  timeZone: 'UTC',
})
const weekdayName = new Intl.DateTimeFormat('en-PH', {
  weekday: 'short',
  timeZone: 'UTC',
})

function BookingDate({ date }) {
  const start = new Date(date)
  return (
    <div className="booking-date" aria-hidden="true">
      <span>{monthName.format(start)}</span>
      <strong>{start.getUTCDate()}</strong>
      <span>{weekdayName.format(start)}</span>
    </div>
  )
}

function PriceBreakdown({ estimate, simulated = false }) {
 const {locale}=useLocale()
 const tr=value=>translateKnown(locale,value)
  return (
    <dl className="booking-costs">
      <div>
        <dt>{tr("Rental estimate")}</dt>
        <dd>{formatPrice(estimate.rental)}</dd>
      </div>
      <div>
        <dt>{tr("Deposit")}</dt>
        <dd>{formatPrice(estimate.deposit)}</dd>
      </div>
      <div className="booking-costs__total">
        <dt>{simulated ? tr("Simulated payment total") : tr("Estimated total")}</dt>
        <dd>{formatPrice(estimate.total)}</dd>
      </div>
    </dl>
  )
}

function BookingCard({ b, role, onChange, onResult }) {
 const {locale}=useLocale()
 const tr=value=>propertyCopy(locale,value)
  const businessDay = useManilaDay()
  const [confirm, setConfirm] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [needsRefresh, setNeedsRefresh] = useState(false)
  const busyRef = useRef(false)
  const refreshRef = useRef(null)
  const { user } = useAuth()
  const navigate = useNavigate()
  const isOwner = role === 'owner'
  const payments = b.simulated_payments ?? []
  const review = Array.isArray(b.reviews) ? b.reviews[0] : b.reviews
  const paid = payments.filter((p) => p.status === 'simulated_paid')
  const refunded = payments.filter((p) => p.status === 'simulated_refunded')
  const sum = (list) => list.reduce((total, p) => total + Number(p.amount), 0)
  const lease = calendarLease(b.lease_snapshot)
  const estimate = b.lease_snapshot == null ? estimateAmounts(b) : null
  const invalidCharge = b.lease_snapshot == null && !hasSupportedStandardCharge(b)
  const datePassed = b.lease_snapshot == null && b.start_date < businessDay
  const canPay = !b.secure_payment_required && !isOwner && b.status === 'accepted' && payments.length === 0
  const actions = []
  if (b.status === 'pending') {
    if (isOwner) {
      if (!invalidCharge && !datePassed) actions.push(['Accept', 'accepted', true])
      actions.push(['Decline', 'rejected', true])
    } else actions.push(['Cancel request', 'cancelled', true])
  }
  if (b.status === 'accepted') {
    if (!b.secure_payment_required && b.start_date > businessDay)
      actions.push(['Cancel booking', 'cancelled', true])
    if (!b.secure_payment_required && isOwner && b.end_date <= businessDay)
      actions.push(['Mark completed', 'completed', true])
  }

  useEffect(() => {
    if (needsRefresh && !busy) refreshRef.current?.focus()
  }, [needsRefresh, busy, confirm])

  function begin() {
    if (busyRef.current) return false
    busyRef.current = true
    setBusy(true)
    setError('')
    return true
  }

  function finish() {
    busyRef.current = false
    setBusy(false)
  }

  async function messageOwner() {
    if (!begin()) return
    try {
      const result = await startConversation(b.listings.id, user.id)
      if (result.error) return setError(result.error)
      navigate(`/messages/${result.id}`)
    } catch (err) {
      setError(err?.message || 'We couldn’t open the conversation. Try again.')
    } finally {
      finish()
    }
  }

  async function act(status) {
    if (status === 'accepted' && b.lease_snapshot == null && b.start_date < today()) {
      return setError('The rental start date has passed.')
    }
    if (needsRefresh || !begin()) return
    const payment = status === 'simulate_payment'
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 15_000)
    try {
      const message = payment
        ? await simulateBookingPayment(b.id, controller.signal)
        : await setBookingStatus(b.id, status, controller.signal)
      if (message) return setError(message)
      setConfirm(null)
      await onChange()
      onResult(
        payment
          ? 'Payment simulation completed. No real money was charged.'
          : `Booking updated: ${STATUS_LABELS[status]}.`,
      )
    } catch {
      setNeedsRefresh(true)
      setError(
        payment
          ? 'We couldn’t confirm the payment simulation. Refresh bookings before trying again.'
          : 'We couldn’t confirm the booking update. Refresh bookings before trying again.',
      )
    } finally {
      clearTimeout(timeout)
      finish()
    }
  }

  async function refreshBooking() {
    if (!begin()) return
    try {
      if (await onChange()) {
        setNeedsRefresh(false)
        setConfirm(null)
        onResult('Bookings refreshed.')
      } else {
        setError('We couldn’t refresh this booking. Try again.')
      }
    } finally {
      finish()
    }
  }

  function ask(label, status) {
    setError('')
    setConfirm({
      ...CONFIRMATION[status],
      status,
      action: label,
      ...(status === 'cancelled' && b.status === 'accepted'
        ? {
            title: 'Cancel this booking?',
            description:
              'This confirmed booking will be cancelled. Any payment records are simulated; no real funds are transferred.',
          }
        : {}),
    })
  }

  function askPayment() {
    setError('')
    setConfirm({
      status: 'simulate_payment',
      title: 'Simulate this payment?',
      action: 'Simulate payment',
      description:
        'This creates a simulated payment record for your booking. No real money is charged or transferred, and no card details are collected.',
    })
  }

  return (
    <li className="booking booking-card" id={`booking-${b.id}`} tabIndex={-1}>
      <div className="booking-card__content">
        <header className="booking-card__heading">
          <BookingDate date={b.start_date} />
          <div className="booking-card__identity">
            <h3>
              {b.listings?.id ? (
                <Link to={`/listings/${b.listings.id}`}>
                  {b.listings.title}
                </Link>
              ) : (
                <span>{tr("Listing no longer available")}</span>
              )}
            </h3>
            <p className="booking-card__range">
              {formatRange(b.start_date, b.end_date)}
            </p>
            {lease && <p className="detail__meta">{leaseText(locale, b.renewal_of ? 'Lease renewal application' : 'Fixed-term lease')}</p>}
            {b.renewal_of && <Link to={`/rentals/${b.renewal_of}`}>{leaseText(locale, 'Original lease')}</Link>}
          </div>
          <span className={`status status--${b.status}`}>
            {tr(STATUS_LABELS[b.status])}
          </span>
        </header>
        <div className="booking-card__body">
          <div className="booking-card__terms">
            <dl className="booking-card__details">
              <div>
                <dt>{tr("Rental rate")}</dt>
                <dd>{formatRate(b.price, ['hour','day','week','month','year'].includes(b.price_period)?tr(b.price_period):b.price_period)}</dd>
              </div>
              {isOwner && (
                <div>
                  <dt>
                    <Icon name="user" size={16} />{tr("Requested by")}</dt>
                  <dd>{b.renter?.display_name || tr("Renter")}</dd>
                </div>
              )}
            </dl>
            {b.message && (
              <blockquote className="booking-card__note">
                <span>{tr("Request message")}</span>
                <p>“{b.message}”</p>
              </blockquote>
            )}
            {b.owner_response && (
              <div className="booking-card__note">
                <span>{tr("Owner’s note")}</span>
                <p>{b.owner_response}</p>
              </div>
            )}
            {(paid.length > 0 || refunded.length > 0) && (
              <div className="booking-card__payments">
                {paid.length > 0 && (
                  <span className="status status--completed">
                    {isOwner ? tr("Renter paid") : tr("Paid")} (simulated) ·{' '}
                    {formatPrice(sum(paid))}
                  </span>
                )}
                {refunded.length > 0 && (
                  <span className="status status--cancelled">
                    {tr('Refunded (simulated)')} · {formatPrice(sum(refunded))}
                  </span>
                )}
              </div>
            )}
          </div>
          <div className="booking-card__estimate">
            {lease ? <LeaseTerms lease={lease} /> : estimate
              ? <PriceBreakdown estimate={estimate} simulated={canPay} />
              : b.lease_snapshot != null && <p className="form-error">{leaseText(locale, 'Lease terms unavailable')}</p>}
          </div>
        </div>
        {b.secure_payment_required && <p className="detail__meta">{tr("Online-only secure rental. Open the rental record to manage the contract, simulated funding, verified handover and eligible return or settlement actions.")}</p>}
        {b.status === 'pending' && invalidCharge && <p className="notice">{tr(isOwner
          ? 'This request has an invalid rental price. Decline this request and ask the renter to apply again after the listing price is corrected.'
          : 'This request has an invalid rental price. Cancel this request and ask the owner to correct the listing price before applying again.')}</p>}
        {b.status === 'pending' && datePassed && !invalidCharge && <p className="notice">{tr('The rental start date has passed.')}</p>}
        {b.status === 'accepted' && b.secure_payment_required && invalidCharge && <p className="notice">{tr('The recorded price cannot be used for a secure agreement. Open the rental record to request cancellation if no handover occurred. Use the dispute section if review is needed.')}</p>}
        <ScreeningSummary booking={b} />
        <ApplicationHistory bookingId={b.id} status={b.status} />
        {isOwner && b.status === 'pending' && <ApplicantReputation key={b.id} bookingId={b.id} />}
        {isOwner && b.status === 'completed' && <RenterEvaluation key={b.id} bookingId={b.id} />}
        {b.status === 'completed' && review && (
          <div className="booking-card__review">
            <StarRating value={review.rating} />
            <p>
              {isOwner ? tr("Renter’s review") : tr("Your review")}
              {review.comment ? `: “${review.comment}”` : ''}
            </p>
          </div>
        )}
        {b.status === 'completed' && !review && !isOwner && (
          <div className="booking-card__review">
            <ReviewForm
              bookingId={b.id}
              onDone={async (message) => {
                await onChange()
                onResult(message)
              }}
            />
          </div>
        )}
        {error && !confirm && (
          <p className="form-error" role="alert">
            {tr(error)}
          </p>
        )}
      </div>
      <footer className="booking-card__footer">
        {b.listings?.id && (
          <Link className="btn btn-ghost" to={`/listings/${b.listings.id}`}>{tr("View listing")}<Icon name="arrowRight" size={16} />
          </Link>
        )}
        <div className="booking__actions">
          {["accepted","completed","cancelled"].includes(b.status) && <Link className="btn btn-ghost" to={`/rentals/${b.id}`}>{tr("Rental record")}</Link>}
          {!isOwner && b.listings?.id && (
            <button
              type="button"
              className="btn btn-ghost"
              disabled={busy}
              onClick={messageOwner}
            >
              <Icon name="message" size={16} />{tr("Message owner")}</button>
          )}
          {canPay && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || needsRefresh}
              onClick={askPayment}
            >
              {tr('Pay')} {formatPrice(estimate.total)} (simulated)
            </button>
          )}
          {actions.map(([label, status, needsConfirm]) => (
            <button
              key={status}
              type="button"
              disabled={busy || needsRefresh}
              className={
                status === 'accepted' || status === 'completed'
                  ? 'btn btn-primary'
                  : 'btn btn-ghost'
              }
              onClick={() => (needsConfirm ? ask(label, status) : act(status))}
            >
              {tr(label)}
            </button>
          ))}
          {needsRefresh && !confirm && (
            <button
              ref={refreshRef}
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={refreshBooking}
            >
              {busy ? tr("Refreshing…") : tr("Refresh bookings")}
            </button>
          )}
        </div>
      </footer>
      {confirm && (
        <Dialog
          title={tr(confirm.title)}
          busy={busy}
          onClose={() => setConfirm(null)}
        >
          <p className="booking-confirm__listing">{b.listings?.title}</p>
          <p className="detail__meta">
            {formatRange(b.start_date, b.end_date)}
          </p>
          <p>{tr(confirm.description)}</p>
          {confirm.status === 'accepted' && (
            <dl className="booking-card__details booking-confirm__details">
              <div>
                <dt>{tr("Rental rate")}</dt>
                <dd>{formatRate(b.price, ['hour','day','week','month','year'].includes(b.price_period)?tr(b.price_period):b.price_period)}</dd>
              </div>
              {b.deposit != null && (
                <div>
                  <dt>{tr("Deposit")}</dt>
                  <dd>{formatPrice(b.deposit)}</dd>
                </div>
              )}
            </dl>
          )}
          {confirm.status === 'simulate_payment' && (
            <PriceBreakdown estimate={estimate} simulated />
          )}
          {error && (
            <p className="form-error" role="alert">
              {tr(error)}
            </p>
          )}
          <div className="booking-confirm__actions">
            <button
              type="button"
              className="btn btn-ghost"
              disabled={busy}
              onClick={() => setConfirm(null)}
            >{tr("Go back")}</button>
            <button
              type="button"
              ref={needsRefresh ? refreshRef : undefined}
              className={`btn ${needsRefresh || ['accepted', 'completed', 'simulate_payment'].includes(confirm.status) ? 'btn-primary' : 'btn-danger'}`}
              disabled={busy}
              onClick={() =>
                needsRefresh ? refreshBooking() : act(confirm.status)
              }
            >
              {needsRefresh
                ? busy
                  ? tr("Refreshing…")
                  : tr("Refresh bookings")
                : busy
                  ? confirm.status === 'simulate_payment'
                    ? tr("Simulating…")
                    : tr("Updating…")
                  : tr(confirm.action)}
            </button>
          </div>
        </Dialog>
      )}
    </li>
  )
}

function Section({ title, rows, role, onChange, onResult }) {
  if (rows.length === 0) return null
  return (
    <div className="bookings-section">
      <h2>
        {title} <span className="bookings-section__count">{rows.length}</span>
      </h2>
      <ul className="bookings">
        {rows.map((b) => (
          <BookingCard
            key={b.id}
            b={b}
            role={role}
            onChange={onChange}
            onResult={onResult}
          />
        ))}
      </ul>
    </div>
  )
}

function Panel({ role, userId, listingId, selectedId, status, onStatusChange }) {
 const {locale}=useLocale()
 const tr=value=>translateKnown(locale,value)
  const isOwner = role === 'owner'
  const [notice, setNotice] = useState('')
  const listHeading = useRef(null)
  const { rows, loading, error, reload } = useBookings(
    isOwner ? 'owner_id' : 'renter_id',
    userId,
    listingId,
    selectedId,
  )
  function showResult(message) {
    setNotice(message)
    requestAnimationFrame(() => listHeading.current?.focus())
  }
  const result = notice && (
    <p className="form-success" role="status">
      {tr(notice)}
    </p>
  )
  if (loading)
    return (
      <div className="bookings-loading" role="status" aria-busy="true">
        <Icon name="calendar" size={28} />
        <p>{tr("Loading your bookings…")}</p>
      </div>
    )
  if (error)
    return (
      <div>
        {result}
        <LoadError onRetry={reload}>
          {tr('We couldn’t load your bookings.')} {tr(error)}
        </LoadError>
      </div>
    )
  if (rows.length === 0) {
    return (
      <EmptyState
        icon={<Icon name="calendar" size={32} />}
        title={tr("No requests yet")}
        action={
          isOwner ? (
            <Link className="btn btn-primary" to="/my-listings">{tr("My listings")}</Link>
          ) : (
            <Link className="btn btn-primary" to="/listings">{tr("Browse rentals")}</Link>
          )
        }
      >
        {isOwner
          ? tr("When renters request your listings, they will show up here.")
          : tr("Requests you send to owners will show up here with their status.")}
      </EmptyState>
    )
  }
  const filtered = status ? rows.filter((b) => b.status === status) : rows
  const confirmed = filtered
    .filter((b) => b.status === 'accepted')
    .sort((a, b) => a.start_date.localeCompare(b.start_date))
  return (
    <>
      <div className="bookings-toolbar">
        <div>
          <h2 ref={listHeading} tabIndex={-1}>
            {isOwner ? tr("Your incoming requests") : tr("Your rental activity")}
          </h2>
          <p>
            {rows.length} {rows.length === 1 ? 'booking' : 'bookings'} ·{' '}
            {rows.filter((b) => b.status === 'pending').length} pending
          </p>
        </div>
        <div className="field">
          <label htmlFor="booking-status">{tr("Filter bookings")}</label>
          <select
            id="booking-status"
            value={status}
            onChange={(e) => onStatusChange(e.target.value)}
          >
            <option value="">{tr("All statuses")}</option>
            {STATUSES.map((value) => (
              <option value={value} key={value}>
                {tr(STATUS_LABELS[value])}
              </option>
            ))}
          </select>
        </div>
      </div>
      {result}
      {isOwner && <OwnerRentalSchedule rows={rows} />}
      {filtered.length === 0 ? (
        <EmptyState
          icon={<Icon name="calendar" size={32} />}
          title={tr("No bookings with this status")}
          action={
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onStatusChange('')}
            >{tr("Show all bookings")}</button>
          }
        >{tr("Choose another status to see your other rental activity.")}</EmptyState>
      ) : !isOwner ? (
        <ul className="bookings">
          {filtered.map((b) => (
            <BookingCard
              key={b.id}
              b={b}
              role="renter"
              onChange={reload}
              onResult={showResult}
            />
          ))}
        </ul>
      ) : (
        <>
          <Section
            title={tr("Pending requests")}
            rows={filtered.filter((b) => b.status === 'pending')}
            role="owner"
            onChange={reload}
            onResult={showResult}
          />
          <Section
            title={tr("Confirmed bookings (schedule)")}
            rows={confirmed}
            role="owner"
            onChange={reload}
            onResult={showResult}
          />
          <Section
            title={tr("History")}
            rows={filtered.filter(
              (b) => !['pending', 'accepted'].includes(b.status),
            )}
            role="owner"
            onChange={reload}
            onResult={showResult}
          />
        </>
      )}
    </>
  )
}

const railQuery = '(min-width: 980px)'
function observeRail(callback) {
  const media = window.matchMedia(railQuery)
  media.addEventListener('change', callback)
  return () => media.removeEventListener('change', callback)
}
const hasRail = () => window.matchMedia(railQuery).matches

export default function BookingsPage() {
 const {locale}=useLocale()
 const tr=value=>translateKnown(locale,value)
  const { user } = useAuth()
  const [params, setParams] = useSearchParams()
  const { hash } = useLocation()
  const tab = params.get('tab') === 'incoming' ? 'incoming' : 'mine'
  const status = STATUSES.includes(params.get('status'))
    ? params.get('status')
    : ''
  const requestedListing = params.get('listing')
  const listingId = tab === 'incoming' && uuid.test(requestedListing ?? '') ? requestedListing : null
  const bookingAnchor = hash.startsWith('#booking-') ? hash.slice(9) : ''
  const selectedId = uuid.test(bookingAnchor) ? bookingAnchor.toLowerCase() : null
  const tabsRef = useRef([])
  const vertical = useSyncExternalStore(observeRail, hasRail)

  function changeTab(next) {
    setParams(next === 'incoming' ? { tab: 'incoming' } : {})
  }

  function tabKey(e, index) {
    const arrows = vertical
      ? ['ArrowUp', 'ArrowDown']
      : ['ArrowLeft', 'ArrowRight']
    if (![...arrows, 'Home', 'End'].includes(e.key)) return
    e.preventDefault()
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? 1 : 1 - index
    changeTab(next ? 'incoming' : 'mine')
    tabsRef.current[next]?.focus()
  }

  function changeStatus(value) {
    const next = new URLSearchParams(params)
    if (value) next.set('status', value)
    else next.delete('status')
    setParams(next)
  }

  return (
    <section lang={locale} className="container page bookings-page">
      <PageHeading title={tr("Bookings")} actions={listingId && (
        <Link className="btn btn-ghost" to={`/listings/${listingId}/manage`}>{leaseText(locale, 'Back to listing management')}</Link>
      )}>
        <p>{tr("Manage the rentals you request and the items you rent out.")}</p>
      </PageHeading>
      <div className="bookings-workspace">
        <div className="bookings-navigation">
          <div
            className="bookings-tabs"
            role="tablist"
            aria-label={tr("Booking views")}
            aria-orientation={vertical ? 'vertical' : 'horizontal'}
          >
            {[
              ['mine', tr("My requests"), 'key'],
              ['incoming', tr("Requests for my listings"), 'home'],
            ].map(([value, label, icon], index) => (
              <button
                key={value}
                ref={(el) => {
                  tabsRef.current[index] = el
                }}
                id={`booking-tab-${value}`}
                type="button"
                role="tab"
                aria-selected={tab === value}
                tabIndex={tab === value ? 0 : -1}
                aria-controls="booking-panel"
                onKeyDown={(e) => tabKey(e, index)}
                onClick={() => changeTab(value)}
              >
                <Icon name={icon} size={18} />
                {label}
              </button>
            ))}
          </div>
        </div>
        <div
          id="booking-panel"
          role="tabpanel"
          aria-labelledby={`booking-tab-${tab}`}
        >
          <Panel
            key={`${user.id}/${tab}/${listingId ?? ''}`}
            role={tab === 'incoming' ? 'owner' : 'renter'}
            userId={user.id}
            listingId={listingId}
            selectedId={selectedId}
            status={status}
            onStatusChange={changeStatus}
          />
        </div>
      </div>
      <InformationPanel title={tr("Payment information")}>
        <p>{tr("Simulated payments only.")} {tr("No real money is charged.")}</p>
      </InformationPanel>
    </section>
  )
}
