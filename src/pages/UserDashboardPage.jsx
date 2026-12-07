import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext.jsx'
import { useLocale } from '../context/LocaleContext.jsx'
import { supabase } from '../lib/supabaseClient.js'
import { formatPrice, formatDate } from '../lib/format.js'
import { formatRange, STATUS_LABELS } from '../lib/bookings.js'
import { dashboardData, percent } from '../lib/secureDashboard.js'
import { notificationDisplay } from '../lib/notifications.js'
import { notificationEventCopy } from '../lib/notificationCopy.js'
import { translateKnown } from '../lib/localization.js'
import { accountText } from '../lib/accountLocale.js'
import PageHeading from '../components/PageHeading.jsx'
import ActionCenter from '../components/ActionCenter.jsx'
import LoadError from '../components/LoadError.jsx'
import InformationPanel from '../components/InformationPanel.jsx'
import Icon from '../components/Icon.jsx'
import '../styles/user-dashboard.css'

const money = amount => amount === null ? 'Needs reconciliation' : formatPrice(amount / 100)
const filters = [
  ['recent', 'Recent activity'],
  ['applications', 'Applications'],
  ['active', 'Active rentals'],
  ['upcoming', 'Upcoming rentals'],
  ['verification', 'Verification pending'],
  ['disputes', 'Disputes and holds'],
  ['history', 'Completed and cancelled'],
]

function RecentNotifications({ userId, refreshKey }) {
  const { locale } = useLocale()
  const t = key => accountText(locale, key)
  const [state, setState] = useState(null)
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 15000)
    let active = true
    const load = async () => {
      try {
        const { data, error } = await supabase.from('notifications')
          .select('id,event_type,entity_id,recipient_role,created_at,read_at')
          .eq('recipient_id', userId)
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .limit(3)
          .abortSignal(controller.signal)
        if (error || !Array.isArray(data)) throw error || new Error('Invalid notification response')
        if (active) setState({ revision, refreshKey, rows: data })
      } catch {
        if (active) setState({ revision, refreshKey, error: true })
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
  }, [userId, revision, refreshKey])

  const current = state?.revision === revision && state.refreshKey === refreshKey ? state : null

  return (
    <section className="dashboard-section dashboard-lane" aria-labelledby="dashboard-notifications">
      <div className="dashboard-section__head">
        <h2 id="dashboard-notifications">{t('recentNotifications')}</h2>
        <Link className="dashboard-text-link" to="/notifications">{t('moreNotifications')}</Link>
      </div>
      {!current ? <p role="status">{t('notificationsLoading')}</p>
        : current.error ? (
          <LoadError onRetry={() => setRevision(value => value + 1)}>{t('notificationsError')}</LoadError>
        ) : !current.rows.length ? <p>{t('notificationsEmpty')}</p>
          : (
            <ul className="dashboard-recent dashboard-updates">
              {current.rows.map(row => {
                const item = notificationEventCopy(locale, row.event_type, notificationDisplay(row))
                return (
                  <li key={row.id}>
                    <Icon name={item.icon} size={18} />
                    <div>
                      <strong>{item.title}</strong>
                      <p><time dateTime={row.created_at}>{formatDate(row.created_at)}</time>{!row.read_at && <> · {t('unread')}</>}</p>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
    </section>
  )
}

function BalanceDetails({ data, owner }) {
  const { locale } = useLocale()
  const tr = value => translateKnown(locale, value)
  const occupancy = percent(data.reserved, data.eligible)
  const metrics = [
    ...(owner ? [
      ['Listings accepting requests', data.available, 'Listing status, not date availability'],
      ['Unavailable listings', data.unavailable, 'Nonremoved inventory'],
      ['Reserved listings today', occupancy === null ? 'Not applicable' : occupancy + '%', accountText(locale, 'listingCoverage').replace('{reserved}', data.reserved).replace('{eligible}', data.eligible)],
      ['Rent released', money(data.released_centavos), accountText(locale, 'lifetimeRent')],
    ] : [['Total funded', money(data.funded_centavos), accountText(locale, 'lifetimeFunding')]]),
    ['Outstanding obligations', money(data.outstanding_centavos), 'Mutually accepted secure contracts only'],
    ['Overdue obligations', money(data.overdue_centavos), 'Unfunded obligations before today'],
    ['Rental funds held', money(data.rental_held_centavos), 'Awaiting eligible release or refund'],
    ['Security deposits held', money(data.deposit_held_centavos), 'Separate from rent'],
    ['Refunded funds', money(data.refunded_centavos), accountText(locale, 'lifetimeRefunds')],
    ['Deposit deductions', money(data.deducted_centavos), accountText(locale, 'lifetimeDeductions')],
    ['Handover pending', data.handover_pending, 'Confirmed secure rentals without approved handover'],
    ['Return pending', data.return_pending, 'Approved handover, rental end reached, no return response'],
    ['Disputes / release holds', data.disputes, 'Open cases or active holds'],
  ]
  return (
    <details className="dashboard-detail">
      <summary>{accountText(locale, 'paymentDetails')}</summary>
      <dl className="dashboard-balance">
        {metrics.map(([label, value, context]) => (
          <div key={label}>
            <dt>{tr(label)}</dt>
            <dd>{tr(value)}</dd>
            {context && <dd className="dashboard-balance__context">{tr(context)}</dd>}
          </div>
        ))}
      </dl>
    </details>
  )
}

export default function UserDashboardPage() {
  const { user } = useAuth()
  return user && <Dashboard key={user.id} userId={user.id} />
}

function Dashboard({ userId }) {
  const { locale } = useLocale()
  const [params, setParams] = useSearchParams()
  const t = key => accountText(locale, key)
  const tr = value => translateKnown(locale, value)
  const role = params.get('role') === 'owner' ? 'owner' : 'renter'
  const [filter, setFilter] = useState('recent')
  const [page, setPage] = useState(0)
  const [revision, setRevision] = useState(0)
  const [state, setState] = useState(null)
  const active = useRef(null)
  const activityHeading = useRef(null)

  useEffect(() => {
    const controller = new AbortController()
    active.current = controller
    const timer = setTimeout(() => controller.abort(), 15000)
    const load = async () => {
      try {
        const { data, error } = await supabase.rpc('secure_user_dashboard', {
          p_role: role, p_filter: filter, p_page: page,
        }).abortSignal(controller.signal)
        if (error) throw error
        const value = dashboardData(data, role)
        if (active.current === controller) setState({ role, filter, page, revision, value })
      } catch {
        if (active.current === controller) setState({ role, filter, page, revision, error: true })
      } finally {
        clearTimeout(timer)
      }
    }
    load()
    return () => {
      if (active.current === controller) active.current = null
      controller.abort()
      clearTimeout(timer)
    }
  }, [role, filter, page, revision])

  const current = state?.role === role && state.filter === filter && state.page === page && state.revision === revision ? state : null
  const data = current?.value
  const owner = role === 'owner'
  const changePage = next => {
    activityHeading.current?.focus()
    setState(null)
    setPage(next)
  }
  const chooseFilter = event => {
    setState(null)
    setFilter(event.target.value)
    setPage(0)
  }
  const refresh = () => setRevision(count => count + 1)
  const chooseRole = next => {
    if (next === role) return
    setState(null)
    const query = new URLSearchParams(params)
    if (next === 'owner') query.set('role', next)
    else query.delete('role')
    setParams(query, { replace: true })
    setFilter('recent')
    setPage(0)
  }

  return (
    <section lang={locale} className="container page user-dashboard">
      <PageHeading title={tr('Dashboard')} actions={
        <button type="button" className="btn btn-ghost" onClick={refresh}>
          <Icon name="refresh" size={17} /> {tr('Refresh dashboard')}
        </button>
      }>{t('dashboardIntro')}</PageHeading>

      <div className="dashboard-rail">
        <div className="dashboard-role" role="group" aria-label={tr('Rental role')}>
          <button type="button" aria-pressed={!owner} onClick={() => chooseRole('renter')}>{t('asRenter')}</button>
          <button type="button" aria-pressed={owner} onClick={() => chooseRole('owner')}>{t('asOwner')}</button>
        </div>
        <nav className="dashboard-shortcuts" aria-label={tr('Dashboard actions')}>
          <Link to={owner ? '/bookings?tab=incoming' : '/bookings'}>{owner ? tr('Review applications') : tr('My applications and rentals')}</Link>
          <Link to="/payments">{tr('Financial center')}</Link>
          {owner && <><Link to="/my-listings">{tr('Manage listings and availability')}</Link><Link to="/dashboard/analytics">{tr('Business analytics')}</Link></>}
          <Link to="/verification">{t('verification')}</Link>
        </nav>
      </div>

      {data && (
        <section className="dashboard-section" aria-labelledby="dashboard-overview">
          <div className="dashboard-section__head">
            <h2 id="dashboard-overview">{t('overview')}</h2>
            <p>{tr('As of')} {formatDate(data.as_of)}</p>
          </div>
          {!data.balanced && <p className="form-error" role="alert">{tr('Financial records require reconciliation; financial totals and schedule are withheld.')}</p>}
          <dl className="dashboard-overview">
            {[
              ['Applications pending', data.pending, owner ? 'Awaiting your decision' : 'Awaiting owner decision'],
              ['Active rentals', data.active, 'Confirmed booking dates include today'],
              ['Upcoming rentals', data.upcoming, 'Confirmed future dates'],
              ['Due in next 7 days', money(data.due_soon_centavos), 'Includes today and day 7'],
            ].map(([label, value, explanation]) => (
              <div key={label}>
                <dt>{tr(label)}</dt>
                <dd>{tr(value)}</dd>
                <dd className="dashboard-balance__context">{tr(explanation)}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      <ActionCenter id="rental-actions" key={role} role={role} refreshKey={revision} />

      <section className="dashboard-section dashboard-lane" aria-labelledby="dashboard-activity">
        <div className="dashboard-section__head">
          <h2 id="dashboard-activity" tabIndex={-1} ref={activityHeading}>{tr('Rental activity')}</h2>
          <div className="field dashboard-filter">
            <label htmlFor="dashboard-filter">{tr('Activity filter')}</label>
            <select id="dashboard-filter" value={filter} onChange={chooseFilter}>
              {filters.map(([value, label]) => <option key={value} value={value}>{tr(label)}</option>)}
            </select>
          </div>
        </div>
        {!current && <p role="status">{tr('Loading dashboard…')}</p>}
        {current?.error && <LoadError onRetry={refresh}>{tr('Dashboard could not be checked.')}</LoadError>}
        {data && <>
          {data.recent.length === 0 ? <p>{t('noActivity')}</p> : (
            <ul className="dashboard-recent">
              {data.recent.map(booking => {
                const hasRecord = ['accepted', 'completed', 'cancelled'].includes(booking.status)
                const handover = booking.handover_status
                  ? t('handover_' + booking.handover_status) || booking.handover_status
                  : tr('Not submitted')
                const returned = booking.return_response === 'dispute' ? t('returnDisputed')
                  : tr(booking.return_response === 'accept' ? 'Accepted' : booking.return_submitted ? 'Awaiting response' : 'Not submitted')
                return (
                  <li key={booking.id}>
                    <div>
                      <strong>{booking.title || tr('Rental listing')}</strong>
                      <div className="dashboard-rental-period"><p>{formatRange(booking.start_date, booking.end_date)}</p><span className="dashboard-rental-status" data-status={booking.status}>{tr(STATUS_LABELS[booking.status] || booking.status)}</span></div>
                      {booking.secure_payment_required && hasRecord && <>
                        <ul className="dashboard-rental-facts" role="list">
                          <li><strong>{tr('Contract')}:</strong> {booking.contract_accepted ? tr('Accepted') : tr('Not mutually accepted')}</li>
                          <li><strong>{tr('Handover')}:</strong> {handover}</li>
                          <li><strong>{tr('Return')}:</strong> {returned}</li>
                          {booking.settlement_outcome && <li><strong>{tr('Settled')}:</strong> {tr(STATUS_LABELS[booking.settlement_outcome] || booking.settlement_outcome)}</li>}
                        </ul>
                        {(booking.disputed || booking.frozen) && <p className="dashboard-rental-alert">{tr(booking.disputed ? 'Open dispute' : 'Release hold')}</p>}
                      </>}
                      {!booking.secure_payment_required && <p>{tr('Legacy rental')}</p>}
                    </div>
                    <Link className="btn btn-small" to={hasRecord ? '/rentals/' + booking.id : '/bookings' + (owner ? '?tab=incoming' : '') + '#booking-' + booking.id}>
                      {tr(booking.secure_payment_required && hasRecord ? 'Contract, payments & receipts' : 'View record')}
                    </Link>
                  </li>
                )
              })}
            </ul>
          )}
          <div className="dashboard-tools">
            <button type="button" className="btn btn-small" disabled={page === 0} onClick={() => changePage(page - 1)}>{tr('Previous')}</button>
            <span>{tr('Page')} {page + 1}</span>
            <button type="button" className="btn btn-small" disabled={!data.has_more || page === 10000} onClick={() => changePage(page + 1)}>{tr('Next')}</button>
          </div>
        </>}
      </section>

      {data && <>
        <details className="dashboard-detail dashboard-section">
          <summary>{t(owner ? 'rentToReceive' : 'paymentWork')}</summary>
          {!data.balanced ? <p>{tr('Schedule withheld pending reconciliation.')}</p>
            : !data.due.length ? <p>{tr('No outstanding agreed obligations.')}</p>
            : <ul className="dashboard-recent">
              {data.due.map(obligation => (
                <li key={obligation.id}>
                  <div>
                    <strong>{obligation.title || tr('Rental listing')}</strong>
                    <p>{obligation.kind === 'deposit' ? tr('Deposit') : tr('Rental payment')} · {formatDate(obligation.due_date)} · {tr(obligation.due_date < data.as_of ? 'Overdue' : obligation.due_date === data.as_of ? 'Due today' : 'Upcoming')}</p>
                  </div>
                  <div className="dashboard-payment-action">
                    <strong>{money(obligation.amount_centavos)}</strong>
                    <Link to={'/rentals/' + obligation.booking_id}>{tr('View payment record')}</Link>
                  </div>
                </li>
              ))}
            </ul>}
          {data.due.length > 0 && <p className="detail__meta">{tr('Up to eight earliest obligations; all totals include the full role scope.')}</p>}
        </details>
        <BalanceDetails data={data} owner={owner} />
        <InformationPanel title={tr('Payment information')}>
          <p>{tr('All payments, deposits, releases, refunds and settlements on eRental are simulated for academic and testing purposes. No real money is collected, transferred or refunded. No live payment gateway is connected.')}</p>
          <p>{t('metricScope')}</p>
          {data.legacy > 0 && <p>{data.legacy} {tr('legacy booking(s) included in activity, not secure financial totals.')}</p>}
          {data.unscheduled > 0 && <p>{data.unscheduled} {tr('confirmed secure rental(s) need a mutually accepted contract; unagreed amounts are not included in the payment schedule.')}</p>}
        </InformationPanel>
      </>}
      <RecentNotifications userId={userId} refreshKey={revision} />
    </section>
  )
}
