import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import ActionCenter from '../components/ActionCenter.jsx'
import Icon from '../components/Icon.jsx'
import ListingAvailabilityBlocks from '../components/ListingAvailabilityBlocks.jsx'
import LoadError from '../components/LoadError.jsx'
import PageHeading from '../components/PageHeading.jsx'
import { useAuth } from '../context/AuthContext.jsx'
import { useLocale } from '../context/LocaleContext.jsx'
import { useToast } from '../context/ToastContext.jsx'
import { formatRange } from '../lib/bookings.js'
import { formatDate, formatPrice, formatRate } from '../lib/format.js'
import { listingPricingErrors } from '../lib/listingLease.js'
import { propertyCopy } from '../lib/propertyCopy.js'
import { agreementState, managementBookings, managementListing, managementOccupancy, managementPageSize, managementRentalState } from '../lib/listingManagement.js'
import { listingManagementText } from '../lib/listingManagementCopy.js'
import { photoUrl, sortedPhotos } from '../lib/photos.js'
import { analyticsData, manilaToday, percent, reportRange } from '../lib/secureDashboard.js'
import { listingPaymentData } from '../lib/secureFinanceCenter.js'
import { supabase } from '../lib/supabaseClient.js'
import { ListingFinance, ListingPaymentSummary } from './SecureFinancePage.jsx'
import '../styles/listing-management.css'

const sections = [
  ['overview', 'Overview', 'grid'], ['rentals', 'Rentals', 'key'], ['payments', 'Payments', 'box'],
  ['calendar', 'Calendar', 'calendar'], ['settings', 'Settings', 'sliders'],
]
const rentalGroups = [
  ['current', 'Current rentals'], ['upcoming', 'Upcoming rentals'], ['pending', 'Pending applications'], ['past', 'Rental history'], ['renewals', 'Renewals'],
]
const back = '/my-listings'
const skipPaymentRead = []

function useManagementRead(loader) {
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState(null)
  useEffect(() => {
    const controller = new AbortController()
    let current = true
    const timer = setTimeout(() => controller.abort(), 15000)
    async function read() {
      try {
        const data = await loader(controller.signal)
        if (current) setResult({ loader, revision, data })
      } catch {
        if (current) setResult({ loader, revision, failed: true })
      } finally {
        clearTimeout(timer)
      }
    }
    read()
    return () => { current = false; controller.abort(); clearTimeout(timer) }
  }, [loader, revision])

  const retry = () => setRevision(value => value + 1)
  return result?.loader === loader && result.revision === revision ? { ...result, retry } : { loading: true, retry }
}

function useListingPaymentData(listingId, bookingIds) {
  const loader = useCallback(async signal => {
    if (bookingIds?.length === 0) return null
    const scope = bookingIds ? { p_listing: listingId, p_bookings: bookingIds } : { p_listing: listingId }
    const { data, error } = await supabase.rpc('listing_payment_summary', scope).abortSignal(signal)
    if (error) throw error
    return listingPaymentData(data, listingId, bookingIds)
  }, [listingId, bookingIds])
  return useManagementRead(loader)
}

export default function ListingManagementPage() {
  const { id } = useParams()
  const { user } = useAuth()
  return user && <ListingAccess key={`${user.id}/${id}`} id={id} ownerId={user.id} />
}

function ListingAccess({ id, ownerId }) {
  const { locale } = useLocale()
  const tr = text => listingManagementText(locale, text)
  const loader = useCallback(signal => managementListing(id, ownerId, signal), [id, ownerId])
  const listing = useManagementRead(loader)

  if (listing.loading) return <section className="container page" lang={locale}><p role="status">{tr('Loading listing management…')}</p></section>
  if (!listing.data) return (
    <section className="container page" lang={locale}>
      <PageHeading title={tr('Listing management unavailable')} actions={<Link className="btn btn-ghost" to={back}>{tr('Back to my listings')}</Link>} />
      {listing.failed ? <LoadError onRetry={listing.retry}>{tr('Could not load this listing.')}</LoadError> : <p>{tr('Only the listing owner can open this workspace.')}</p>}
    </section>
  )
  return <Workspace listing={listing.data} onReload={listing.retry} ownerId={ownerId} />
}

function ListingCover({ listing, tr }) {
  const cover = sortedPhotos(listing.listing_photos || [])[0]
  const url = cover ? photoUrl(cover.storage_path) : null
  const [failedUrl, setFailedUrl] = useState(null)
  return (
    <div className="managed-listing__cover">
      {url && url !== failedUrl ? <img src={url} alt="" decoding="async" onError={() => setFailedUrl(url)} />
        : <span><Icon name="image" size={28} /><span>{tr('No photo')}</span></span>}
    </div>
  )
}

function availabilityLabel(listing) {
  if (listing.removed_by_admin) return 'Removed by administrator'
  if (listing.status === 'available') return 'Accepting requests'
  return listing.status === 'unavailable' ? 'Requests paused' : 'Unavailable'
}

function Workspace({ listing, ownerId, onReload }) {
  const { locale, t } = useLocale()
  const tr = text => listingManagementText(locale, text)
  const [params] = useSearchParams()
  const [actionRevision, setActionRevision] = useState(0)
  const section = sections.find(([value]) => value === params.get('section'))?.[0] || 'overview'
  const today = manilaToday()
  const id = listing.id
  const loader = useCallback(signal => Promise.all(['current', 'upcoming', 'pending']
    .map(group => managementBookings(id, ownerId, group, today, 0, signal))), [id, ownerId, today])
  const activity = useManagementRead(loader)
  const payment = useListingPaymentData(id, ['overview', 'payments'].includes(section) ? undefined : skipPaymentRead)
  const fixed = listing.rental_arrangement === 'fixed_term'
  const editable = !listing.removed_by_admin && ['available', 'unavailable'].includes(listing.status)

  return (
    <section className="container page managed-listing" lang={locale}>
      <Link className="managed-listing__back" to={back}><Icon name="arrowLeft" size={16} />{tr('Back to my listings')}</Link>
      <div className="managed-listing__header">
        <ListingCover listing={listing} tr={tr} />
        <PageHeading title={listing.title} eyebrow={listing.categories?.name} actions={editable && (
          <>
            <Link className="btn btn-primary" to={`/listings/${id}/edit`}>{tr('Edit listing')}</Link>
            <Link className="btn btn-ghost" to={`/listings/${id}`}>{tr('View public listing')}</Link>
          </>
        )}>
          <p>{listing.location_text} · <strong>{formatRate(listing.price, t(listing.price_period) || listing.price_period)}</strong></p>
          <div className="managed-listing__status-list">
            <span className="managed-listing__status" data-tone={availabilityLabel(listing) === 'Accepting requests' ? 'good' : 'neutral'}>{tr(availabilityLabel(listing))}</span>
            <span className="managed-listing__status" data-tone="info">{tr(activity.loading ? 'Checking occupancy…' : managementOccupancy(activity.data?.[0], today))}</span>
            <span className="managed-listing__status">{tr(fixed ? 'Fixed-term lease' : 'Standard rental')}</span>
          </div>
        </PageHeading>
      </div>

      <nav className="managed-listing__nav" aria-label={tr('Listing workspace')}>
        {sections.map(([value, label, icon]) => (
          <Link key={value} to={`?section=${value}`} className="btn btn-ghost" aria-current={value === section ? 'page' : undefined}>
            <Icon name={icon} size={17} />{tr(label)}
          </Link>
        ))}
      </nav>

      {section !== 'settings' && <ActionCenter role="owner" listingId={id} surface={section} refreshKey={actionRevision} />}
      {section === 'overview' && <Overview listing={listing} activity={activity} payment={payment} today={today} tr={tr} />}
      {section === 'rentals' && <RentalViews listingId={id} ownerId={ownerId} today={today} fixed={fixed} tr={tr} />}
      {section === 'payments' && <ListingFinance listingId={id} payment={payment} />}
      {section === 'calendar' && <Calendar listing={listing} ownerId={ownerId} editable={editable} today={today} tr={tr}
        onBlocksChanged={() => setActionRevision(revision => revision + 1)} />}
      {section === 'settings' && <Settings listing={listing} ownerId={ownerId} editable={editable} fixed={fixed} onReload={onReload} tr={tr} />}
    </section>
  )
}

function nextOwnerAction(current, upcoming, pending, today) {
  if (pending.count > 0) return { to: '?section=rentals&group=pending', label: 'Review applications' }
  for (const row of [...current.rows, ...upcoming.rows]) {
    const state = managementRentalState(row, today)
    const to = `/rentals/${row.id}`
    const returnEvidence = Array.isArray(row.secure_returns) ? row.secure_returns[0] : row.secure_returns
    if (state === 'Return pending' && !returnEvidence) return { to, label: 'Review return' }
    if (state === 'Upcoming reservation' || state === 'Confirmed reservation') {
      const agreement = Array.isArray(row.rental_agreements) ? row.rental_agreements[0] : row.rental_agreements
      if (!agreement) return { to, label: 'Publish agreement' }
      if (!agreement.owner_accepted_at) return { to, label: 'Review agreement' }
    }
  }
  return null
}

function Overview({ listing, activity, payment, today, tr }) {
  const [current, upcoming, pending] = activity.data || []
  const action = activity.data ? nextOwnerAction(current, upcoming, pending, today) : null
  return (
    <>
      <section className="managed-listing__panel" aria-labelledby="manage-overview-title">
        <h2 id="manage-overview-title">{tr('Overview')}</h2>
        {activity.loading && <p role="status">{tr('Loading rentals…')}</p>}
        {activity.failed && <LoadError onRetry={activity.retry}>{tr('Could not load rental activity.')}</LoadError>}
        {activity.data && (
          <>
            <dl className="managed-listing__metrics">
              {[['Current rentals', current.count], ['Upcoming rentals', upcoming.count], ['Pending applications', pending.count]].map(([label, count]) => (
                <div key={label}><dt>{tr(label)}</dt><dd>{count}</dd></div>
              ))}
            </dl>
            {action && <Link className="btn btn-primary" to={action.to}>{tr(action.label)}</Link>}
            {[...current.rows, ...upcoming.rows].length > 0 && (
              <div className="managed-listing__activity">
                <h3>{tr('Current activity')}</h3>
                <RentalCards rows={[...current.rows.slice(0, 1), ...upcoming.rows.slice(0, 2)]} today={today} tr={tr} />
              </div>
            )}
          </>
        )}
      </section>
      <ListingPaymentSummary payment={payment} compact />
      <Performance listingId={listing.id} today={today} tr={tr} />
    </>
  )
}

function Performance({ listingId, today, tr }) {
  const [start, setStart] = useState(today.slice(0, 7) + '-01')
  const [end, setEnd] = useState(today)
  const [filters, setFilters] = useState(() => reportRange(today.slice(0, 7) + '-01', today, today))
  const [error, setError] = useState('')
  const loader = useCallback(async signal => {
    const { data, error } = await supabase.rpc('secure_owner_analytics', { ...filters, p_listing: listingId }).abortSignal(signal)
    if (error) throw error
    const report = analyticsData(data, filters.p_start, filters.p_end)
    if (report.listings.length !== 1 || report.listings[0].listing_id !== listingId) throw Error('Listing report scope differs')
    return report
  }, [filters, listingId])
  const report = useManagementRead(loader)
  const stats = report.data?.total
  const utilization = stats && percent(stats.reserved_days, stats.capacity_days)

  function apply(event) {
    event.preventDefault()
    setError('')
    try { setFilters(reportRange(start, end, today)) } catch (failure) { setError(tr(failure.message)) }
  }

  return (
    <section className="managed-listing__panel" aria-labelledby="listing-performance-title">
      <h2 id="listing-performance-title">{tr('Listing performance')}</h2>
      <form className="managed-listing__report-filter" onSubmit={apply}>
        <div className="field"><label htmlFor="managed-report-start">{tr('From (Philippine date)')}</label>
          <input id="managed-report-start" type="date" value={start} max={today} required onChange={event => setStart(event.target.value)} /></div>
        <div className="field"><label htmlFor="managed-report-end">{tr('Through (inclusive)')}</label>
          <input id="managed-report-end" type="date" value={end} min={start} max={today} required onChange={event => setEnd(event.target.value)} /></div>
        <button type="submit" className="btn">{tr('Apply date range')}</button>
      </form>
      {error && <p className="form-error" role="alert">{error}</p>}
      {report.loading && <p role="status">{tr('Loading listing performance…')}</p>}
      {report.failed && <LoadError onRetry={report.retry}>{tr('Could not load listing performance.')}</LoadError>}
      {stats && <>
        <p className="detail__meta">{formatRange(report.data.start, report.data.end)}</p>
        <dl className="managed-listing__metrics">
          <div><dt>{tr('Applications received')}</dt><dd>{stats.applications}</dd></div>
          <div><dt>{tr('Confirmed reservation utilization')}</dt><dd>{utilization === null ? tr('Unavailable') : `${utilization}%`}</dd></div>
          {report.data.balanced && <>
            <div><dt>{tr('Rent funded in period')}</dt><dd>{formatPrice(stats.collected / 100)}</dd></div>
            <div><dt>{tr('Rent released in period')}</dt><dd>{formatPrice(stats.released / 100)}</dd></div>
          </>}
        </dl>
        <p className="detail__meta">{tr('Reserved days')}: {stats.reserved_days} · {tr('Eligible days')}: {stats.capacity_days}. {tr('The denominator includes owner-blocked dates and starts at listing creation.')}</p>
        {!report.data.balanced && <p className="form-error" role="alert">{tr('Financial amounts are withheld pending reconciliation.')}</p>}
      </>}
    </section>
  )
}

function RentalViews({ listingId, ownerId, today, fixed, tr }) {
  const [params, setParams] = useSearchParams()
  const groups = fixed ? rentalGroups : rentalGroups.filter(([value]) => value !== 'renewals')
  const group = groups.find(([value]) => params.get('group') === value)?.[0] || 'current'
  return (
    <section className="managed-listing__panel">
      <h2>{tr('Rentals')}</h2>
      <div className="managed-listing__filters" role="group" aria-label={tr('Rental views')}>
        {groups.map(([value, text]) => (
          <button key={value} type="button" className="btn btn-ghost" aria-pressed={group === value} onClick={() => setParams({ section: 'rentals', group: value })}>
            {tr(text)}
          </button>
        ))}
      </div>
      <RentalResults key={group} group={group} listingId={listingId} ownerId={ownerId} today={today} tr={tr} />
    </section>
  )
}

function RentalResults({ group, listingId, ownerId, today, tr }) {
  const [page, setPage] = useState(0)
  const heading = useRef(null)
  const loader = useCallback(signal => managementBookings(listingId, ownerId, group, today, page, signal), [listingId, ownerId, group, today, page])
  const records = useManagementRead(loader)
  const bookingIds = useMemo(() => (records.data?.rows || [])
    .filter(row => row.status === 'accepted' && row.secure_payment_required && row.lease_snapshot && agreementState(row) === 'Agreement accepted')
    .map(row => row.id), [records.data])
  const payment = useListingPaymentData(listingId, bookingIds)

  function nextPage(offset) {
    heading.current?.focus()
    setPage(value => value + offset)
  }

  return (
    <>
      <h3 ref={heading} tabIndex={-1}>{tr(rentalGroups.find(([value]) => value === group)[1])}</h3>
      {records.loading && <p role="status">{tr('Loading rentals…')}</p>}
      {records.failed && <LoadError onRetry={records.retry}>{tr('Could not load rental activity.')}</LoadError>}
      {records.data && (
        <>
          {bookingIds.length > 0 && <>
            {payment.loading && <p role="status">{tr('Loading tenant payments…')}</p>}
            {payment.failed && <LoadError onRetry={payment.retry}>{tr('Could not load tenant payments.')}</LoadError>}
            {payment.data && !payment.data.balanced && <p role="alert" className="form-error">{tr('Tenant payment details are withheld pending reconciliation.')}</p>}
          </>}
          <RentalCards rows={records.data.rows} payments={payment.data?.rentals} today={today} tr={tr} />
          {(page > 0 || records.data.count > managementPageSize) && <nav className="managed-listing__filters" aria-label={tr('Rental pages')}>
            <button type="button" className="btn btn-ghost" onClick={() => nextPage(-1)} disabled={page === 0}>{tr('Previous')}</button>
            <span>{page + 1} / {Math.max(1, Math.ceil(records.data.count / managementPageSize))}</span>
            <button type="button" className="btn btn-ghost" onClick={() => nextPage(1)} disabled={(page + 1) * managementPageSize >= records.data.count}>{tr('Next')}</button>
          </nav>}
        </>
      )}
    </>
  )
}

function RentalCards({ rows, payments, today, tr }) {
  if (!rows.length) return <p>{tr('No records in this view.')}</p>
  const paymentsByBooking = new Map(payments?.map(payment => [payment.booking_id, payment]))
  return <ul className="managed-listing__rentals">{rows.map(row => {
    const agreement = agreementState(row)
    const recordLink = row.status === 'pending' ? `/bookings?tab=incoming&status=pending#booking-${row.id}` : `/rentals/${row.id}`
    const payment = paymentsByBooking.get(row.id)
    return (
      <li key={row.id}>
        <div><strong>{row.renter?.display_name || tr(row.lease_snapshot ? 'Tenant' : 'Renter')}</strong>
          <p>{formatRange(row.start_date, row.end_date)}{row.lease_snapshot?.monthly_centavos ? ` · ${formatRate(row.lease_snapshot.monthly_centavos / 100, tr('month'))}` : ''}</p>
          {row.renewal_of && <Link to={`/rentals/${row.renewal_of}`}>{tr('Original lease')}</Link>}</div>
        <div><span className="managed-listing__status" data-tone="info">{tr(managementRentalState(row, today))}</span>
          {agreement && <p className="detail__meta">{tr(agreement)}</p>}
          {payment && (payment.next_due_date ? <>
            <p>{tr('Next payment')} <strong>{formatPrice(payment.next_due_centavos / 100)}</strong> · <time dateTime={payment.next_due_date}>{formatDate(payment.next_due_date)}</time></p>
            <p>{tr('Outstanding payments')} <strong>{formatPrice(payment.outstanding_centavos / 100)}</strong></p>
          </> : <p>{tr('No outstanding payments')}</p>)}</div>
        <Link className="btn btn-ghost" to={recordLink}>{tr(row.status === 'pending' ? 'Review application' : 'Rental record')}</Link>
      </li>
    )
  })}</ul>
}

function Calendar({ listing, ownerId, editable, today, tr, onBlocksChanged }) {
  const id = listing.id
  const loader = useCallback(signal => managementBookings(id, ownerId, 'calendar', today, 0, signal), [id, ownerId, today])
  const calendar = useManagementRead(loader)
  const reservations = calendar.data?.rows.flatMap(row => {
    const status = managementRentalState(row, today)
    if (status === 'Return pending') return [{ ...row, kind: 'return_pending' }]
    if (row.end_date < today) return []
    return [{ ...row, kind: ['Occupied', 'In rental'].includes(status) ? 'occupied' : undefined }]
  })
  return (
    <section className="managed-listing__panel">
      {reservations ? <ListingAvailabilityBlocks listingId={id} reservations={reservations}
        listingAvailable={editable && listing.status === 'available'} editable={editable} onBlocksChanged={onBlocksChanged} /> : <>
        <h2>{tr('Calendar')}</h2>
        {calendar.loading && <p role="status">{tr('Loading calendar…')}</p>}
        {calendar.failed && <LoadError onRetry={calendar.retry}>{tr('Could not load the calendar. Open Bookings for rental records.')}</LoadError>}
      </>}
    </section>
  )
}

function Settings({ listing, ownerId, editable, fixed, onReload, tr }) {
  const toast = useToast()
  const { locale } = useLocale()
  const active = useRef(null)
  const [busy, setBusy] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const [problem, setProblem] = useState('')
  useEffect(() => () => { active.current?.abort(); active.current = null }, [])
  const available = listing.status === 'available'

  async function changeAvailability() {
    if (active.current || uncertain || !editable) return
    const controller = new AbortController()
    active.current = controller
    const timer = setTimeout(() => controller.abort(), 15000)
    const status = available ? 'unavailable' : 'available'
    setBusy(true)
    setProblem('')
    try {
      const { data, error } = await supabase.from('listings').update({ status }).eq('id', listing.id)
        .eq('owner_id', ownerId).eq('status', listing.status).select('id,status').maybeSingle().abortSignal(controller.signal)
      if (active.current === controller && listingPricingErrors.includes(error?.message)) {
        setProblem(error.message)
        return
      }
      if (error || data?.id !== listing.id || data.status !== status) throw Error('Availability unconfirmed')
      if (active.current === controller) { toast(tr('Availability updated.')); onReload() }
    } catch {
      if (active.current === controller) setUncertain(true)
    } finally {
      clearTimeout(timer)
      if (active.current === controller) { active.current = null; setBusy(false) }
    }
  }

  return (
    <section className="managed-listing__panel managed-listing__settings">
      <h2>{tr('Settings')}</h2>
      <div>
        <h3>{tr('Listing details and photos')}</h3>
        <p>{tr('Edit listing details, photos, rates, terms and viewing preferences.')}</p>
        {editable && <Link className="btn" to={`/listings/${listing.id}/edit`}>{tr('Edit listing')}</Link>}
        {fixed && <dl className="managed-listing__metrics">
          <div><dt>{tr('Lease duration')}</dt><dd>{listing.lease_min_months}–{listing.lease_max_months} {tr('Months')}</dd></div>
          <div><dt>{tr('Advance rent months')}</dt><dd>{listing.lease_advance_months}</dd></div>
          <div><dt>{tr('Security deposit')}</dt><dd>{formatPrice(listing.deposit || 0)}</dd></div>
          <div><dt>{tr('Viewings')}</dt><dd>{tr({ optional: 'Optional', encouraged: 'Encouraged', off: 'Off' }[listing.viewing_preference] || 'Unavailable')}</dd></div>
        </dl>}
      </div>
      <div>
        <h3>{tr('Listing availability')}</h3>
        <p>{tr('This setting controls new requests. Confirmed rentals keep their dates.')}</p>
        {editable && <button type="button" className="btn" disabled={busy || uncertain} onClick={changeAvailability}>
          {tr(available ? 'Pause new requests' : 'Allow new requests')}
        </button>}
        {problem && <p className="form-error" role="alert">{propertyCopy(locale, problem)}</p>}
        {uncertain && <><p className="form-error" role="alert">{tr('Availability could not be confirmed. Refresh before trying again.')}</p>
          <button type="button" className="btn btn-ghost" onClick={onReload}>{tr('Refresh listing')}</button></>}
      </div>
    </section>
  )
}
