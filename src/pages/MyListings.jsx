import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabaseClient.js'
import { useAuth } from '../context/AuthContext.jsx'
import { useLocale } from '../context/LocaleContext.jsx'
import { formatRange } from '../lib/bookings.js'
import { listingPricingErrors } from '../lib/listingLease.js'
import { propertyCopy } from '../lib/propertyCopy.js'
import { formatRate } from '../lib/format.js'
import { photoUrl, sortedPhotos } from '../lib/photos.js'
import { ownerInventoryCopy } from '../lib/ownerInventoryCopy.js'
import { actionCenterText } from '../lib/actionCenter.js'
import { ownerBusinessText, inventoryCsv, MAX_INVENTORY_EXPORT } from '../lib/ownerBusiness.js'
import { OwnerDrafts, OwnerSchedule } from '../components/OwnerBusinessWorkspace.jsx'
import { downloadText, manilaToday } from '../lib/secureDashboard.js'
import EmptyState from '../components/EmptyState.jsx'
import LoadError from '../components/LoadError.jsx'
import PageHeading from '../components/PageHeading.jsx'
import Icon from '../components/Icon.jsx'
import Dialog from '../components/Dialog.jsx'
import '../styles/owner-management.css'

const VIEW_KEY = 'erental-owner-inventory-view'
const PAGE_SIZE = 48
const workspaceViews = [
  ['inventory', 'Published listings'], ['drafts', 'Private drafts'],
  ['calendar', 'Owner calendar'], ['history', 'Rental history'],
]
const FIELDS = [
  'id,title,price,price_period,status,location_text,rental_arrangement,categories(name,slug),listing_photos(storage_path,sort_order)',
  'open_rentals:bookings!bookings_listing_id_fkey(id)',
  'nearest_rental:bookings!bookings_listing_id_fkey(id,start_date,end_date)',
].join(',')

const propertyGroups = [
  ['residential-properties', 'Residential properties'],
  ['commercial-properties', 'Commercial properties'],
  ['land-lots', 'Land and lots'],
]
const categoryOptions = [['all', 'All categories'], ...propertyGroups, ['other', 'Equipment and other items']]
const availabilityOptions = [['all', 'All listings'], ['available', 'Available'], ['unavailable', 'Unavailable']]
const arrangementOptions = [['all', 'All arrangements'], ['standard', 'Standard rental'], ['fixed_term', 'Fixed-term lease']]
const reservationOptions = [
  ['all', 'All reservations'], ['current', 'Reserved today'], ['upcoming', 'Upcoming reservation'],
  ['open', 'Prior rental still open'], ['clear', 'No confirmed reservation'],
]

function preferredView() {
  try {
    return localStorage.getItem(VIEW_KEY) === 'table' ? 'table' : 'cards'
  } catch {
    return 'cards'
  }
}

function propertyGroup(listing) {
  const slug = listing.categories?.slug
  return propertyGroups.some(([value]) => value === slug) ? slug : 'other'
}

function arrangementFor(listing) {
  return listing.rental_arrangement === 'fixed_term' ? 'fixed_term' : 'standard'
}

function reservationFor(listing, today) {
  if (!Array.isArray(listing.nearest_rental) || !Array.isArray(listing.open_rentals)) return { kind: 'unknown' }
  const next = listing.nearest_rental[0]
  if (!next) return { kind: listing.open_rentals.length ? 'open' : 'clear' }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(next.start_date) || !/^\d{4}-\d{2}-\d{2}$/.test(next.end_date) || next.end_date < today) return { kind: 'unknown' }
  return { kind: next.start_date > today ? 'upcoming' : 'current', booking: next }
}

function ListingThumbnail({ listing, fallback }) {
  const cover = sortedPhotos(listing.listing_photos || [])[0]
  const url = cover ? photoUrl(cover.storage_path) : null
  const [failedUrl, setFailedUrl] = useState(null)
  return (
    <div className="owner-inventory__photo">
      {url && url !== failedUrl ? (
        <img src={url} alt="" loading="lazy" decoding="async" onError={() => setFailedUrl(url)} />
      ) : (
        <span className="owner-inventory__image-fallback">
          <Icon name="image" size={24} />
          {fallback}
        </span>
      )}
    </div>
  )
}

function Metric({ icon, label, value, description, locale, copy }) {
  return (
    <div className="owner-inventory__metric">
      <dt><Icon name={icon} size={18} />{label}</dt>
      <dd>{value == null
        ? <><span aria-hidden="true">—</span><span className="sr-only">{copy('Count unavailable')}</span></>
        : value.toLocaleString(locale === 'fil' ? 'fil-PH' : 'en-PH')}
        {description && <small>{description}</small>}
      </dd>
    </div>
  )
}

function SelectFilter({ id, label, options, value, onChange, copy }) {
  return (
    <div className="field owner-inventory__filter">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value} onChange={event => onChange(event.target.value)}>
        {options.map(([key, text]) => <option key={key} value={key}>{copy(text)}</option>)}
      </select>
    </div>
  )
}

function Availability({ listing, copy }) {
  const available = listing.status === 'available'
  return (
    <span className={`owner-inventory__status${available ? ' owner-inventory__status--available' : ''}`}>
      {copy(available ? 'Accepting requests' : 'Unavailable')}
    </span>
  )
}

function Reservation({ reservation, copy }) {
  const label = reservationOptions.find(([value]) => value === reservation.kind)?.[1] ?? 'Reservation status unavailable'
  return (
    <div className={`owner-inventory__reservation owner-inventory__reservation--${reservation.kind}`}>
      <span>{copy(label)}</span>
      {reservation.booking && (
        <Link to={`/rentals/${reservation.booking.id}`}>
          {formatRange(reservation.booking.start_date, reservation.booking.end_date)}
        </Link>
      )}
    </div>
  )
}

function ListingActions({ listing, copy, busy, updating, copying, onCopy, onStatus, onRemove }) {
  const manage = `/listings/${listing.id}/manage`
  const removalChecked = Array.isArray(listing.open_rentals)
  const hasOpenRental = removalChecked && listing.open_rentals.length > 0
  return (
    <div className="owner-inventory__actions">
      <Link className="btn" to={manage}>{copy('Manage listing')}</Link>
      <Link className="btn btn-ghost" to={`/listings/${listing.id}/edit`}>{copy('Edit')}</Link>
      <button type="button" className="btn btn-ghost" disabled={busy}
        onClick={() => onStatus(listing, listing.status === 'available' ? 'unavailable' : 'available')}>
        {copy(updating ? 'Updating…' : listing.status === 'available' ? 'Mark unavailable' : 'Mark available')}
      </button>
      <details className="owner-inventory__more">
        <summary className="btn btn-ghost"><Icon name="chevronDown" size={14} />{copy('More actions')}</summary>
        <div className="owner-inventory__more-links">
          <Link to={`/listings/${listing.id}`}>{copy('View public listing')}</Link>
          <Link to={`${manage}?section=calendar`}>{copy('Manage availability')}</Link>
          <Link to={`${manage}?section=rentals&group=pending`}>{copy('Review rental requests')}</Link>
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => onCopy(listing)}>
            {copy(copying ? 'Copying…' : 'Duplicate as draft')}
          </button>
          <button type="button" className="btn btn-ghost owner-inventory__remove" disabled={busy || !removalChecked || hasOpenRental} onClick={() => onRemove(listing.id)}>
            {copy('Remove')}
          </button>
          {hasOpenRental && <small>{copy('Finish open rentals before removing this listing.')}</small>}
          {!removalChecked && <small>{copy('Refresh the listings to check whether removal is available.')}</small>}
        </div>
      </details>
    </div>
  )
}

function ListingIdentity({ listing, copy, translate, inTable = false }) {
  const Title = inTable ? 'strong' : 'h3'
  return (
    <>
      <ListingThumbnail listing={listing} fallback={translate('noPhoto')} />
      <div className="owner-inventory__identity">
        {!inTable && <span className="owner-inventory__category">{listing.categories?.name || copy('Equipment and other items')}</span>}
        <Title><Link to={`/listings/${listing.id}`}>{listing.title}</Link></Title>
        {listing.location_text && <p><Icon name="mapPin" size={14} />{listing.location_text}</p>}
        {!inTable && <span className="owner-inventory__arrangement">{copy(arrangementFor(listing) === 'fixed_term' ? 'Fixed-term lease' : 'Standard rental')}</span>}
      </div>
    </>
  )
}

function OwnerListings({ listings, view, today, copy, translate, actions }) {
  const format = listing => formatRate(listing.price, translate(listing.price_period) || listing.price_period)
  if (view === 'table') {
    return (
      <div className="owner-inventory__table-wrap" tabIndex={0} role="region" aria-label={copy('Your listings')}>
        <table className="owner-inventory__table">
          <caption className="sr-only">{copy('Your listings')}</caption>
          <thead>
            <tr>{['Listing', 'Category', 'Rental rate', 'Availability', 'Reservation', 'Actions'].map(label => <th key={label} scope="col">{copy(label)}</th>)}</tr>
          </thead>
          <tbody>
            {listings.map(listing => (
              <tr key={listing.id}>
                <th scope="row"><div className="owner-inventory__table-identity"><ListingIdentity listing={listing} copy={copy} translate={translate} inTable /></div></th>
                <td>
                  {listing.categories?.name || copy('Equipment and other items')}
                  <span className="owner-inventory__arrangement">{copy(arrangementFor(listing) === 'fixed_term' ? 'Fixed-term lease' : 'Standard rental')}</span>
                </td>
                <td className="owner-inventory__rate">{format(listing)}</td>
                <td><Availability listing={listing} copy={copy} /></td>
                <td><Reservation reservation={reservationFor(listing, today)} copy={copy} /></td>
                <td><ListingActions listing={listing} copy={copy} {...actions(listing)} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )
  }
  return (
    <ul className="owner-inventory__cards" aria-label={copy('Your listings')}>
      {listings.map(listing => (
        <li className="owner-inventory__card" key={listing.id}>
          <div className="owner-inventory__card-identity"><ListingIdentity listing={listing} copy={copy} translate={translate} /></div>
          <div className="owner-inventory__terms">
            <strong className="owner-inventory__rate">{format(listing)}</strong>
            <Availability listing={listing} copy={copy} />
            <Reservation reservation={reservationFor(listing, today)} copy={copy} />
          </div>
          <ListingActions listing={listing} copy={copy} {...actions(listing)} />
        </li>
      ))}
    </ul>
  )
}

export default function MyListings() {
  const { user } = useAuth()
  return user && <OwnerCollection key={user.id} ownerId={user.id} />
}

function OwnerCollection({ ownerId }) {
  const { locale, t } = useLocale()
  const copy = (text, title) => propertyCopy(locale, ownerBusinessText(locale, ownerInventoryCopy(locale, text, title)))
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [view, setView] = useState(preferredView)
  const [request, setRequest] = useState({ offset: 0, revision: 0 })
  const [state, setState] = useState({ listings: [], total: null, loading: true, error: false, hasMore: false, nextOffset: 0 })
  const [counts, setCounts] = useState({})
  const [countRevision, setCountRevision] = useState(0)
  const [busyId, setBusyId] = useState(null)
  const [copyingId, setCopyingId] = useState(null)
  const copyIds = useRef(new Map())
  const [confirmId, setConfirmId] = useState(null)
  const [notice, setNotice] = useState(null)
  const mutationBusy = useRef(false)
  const noticeRef = useRef(null)
  const headingRef = useRef(null)
  const today = manilaToday()
  const workspace = workspaceViews.find(([value]) => value === params.get('workspace'))?.[0] || 'inventory'
  const query = params.get('q') || ''
  const status = availabilityOptions.find(([value]) => value === params.get('status'))?.[0] ?? 'all'
  const category = categoryOptions.find(([value]) => value === params.get('category'))?.[0] ?? 'all'
  const arrangement = arrangementOptions.find(([value]) => value === params.get('arrangement'))?.[0] ?? 'all'
  const reservation = reservationOptions.find(([value]) => value === params.get('reservation'))?.[0] ?? 'all'

  useEffect(() => { if (notice) noticeRef.current?.focus() }, [notice])

  useEffect(() => {
    if (workspace !== 'inventory') return
    let active = true
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 15000)
    const { offset } = request
    setState(current => ({ ...current, loading: true, error: false }))
    async function load() {
      try {
        const { data, error, count } = await supabase.from('listings').select(FIELDS, { count: 'exact' })
          .eq('owner_id', ownerId).neq('status', 'removed')
          .eq('open_rentals.owner_id', ownerId).eq('open_rentals.status', 'accepted')
          .eq('nearest_rental.owner_id', ownerId).eq('nearest_rental.status', 'accepted')
          .gte('nearest_rental.end_date', today)
          .order('start_date', { ascending: true, referencedTable: 'nearest_rental' })
          .order('id', { ascending: true, referencedTable: 'nearest_rental' })
          .limit(1, { referencedTable: 'open_rentals' }).limit(1, { referencedTable: 'nearest_rental' })
          .order('created_at', { ascending: false }).order('id', { ascending: false })
          .range(offset, offset + PAGE_SIZE - 1).abortSignal(controller.signal)
        if (error || !Array.isArray(data)) throw new Error('Inventory unavailable')
        if (active) setState(current => {
          const combined = offset ? [...current.listings, ...data] : data
          return {
            listings: [...new Map(combined.map(item => [item.id, item])).values()],
            total: count, loading: false, error: false, nextOffset: offset + data.length,
            hasMore: data.length > 0 && (Number.isSafeInteger(count) ? offset + data.length < count : data.length === PAGE_SIZE),
          }
        })
      } catch {
        if (active) setState(current => ({ ...current, loading: false, error: true }))
      } finally { clearTimeout(timer) }
    }
    load()
    return () => { active = false; clearTimeout(timer); controller.abort() }
  }, [ownerId, request, today, workspace])

  useEffect(() => {
    if (workspace !== 'inventory') return
    let active = true
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 15000)
    const bookingCount = status => supabase.from('bookings').select('id', { count: 'exact', head: true })
      .eq('owner_id', ownerId).eq('status', status)
    const expirationPreview = new Date(Date.parse(today) + 30 * 86400000).toISOString().slice(0, 10)
    const scoped = query => query.abortSignal(controller.signal)
    setCounts({})
    Promise.allSettled([
      scoped(supabase.from('listings').select('id', { count: 'exact', head: true }).eq('owner_id', ownerId).eq('status', 'available')),
      scoped(bookingCount('accepted').lte('start_date', today).gte('end_date', today)),
      scoped(bookingCount('pending')),
      scoped(bookingCount('accepted').not('lease_snapshot', 'is', null).lte('start_date', today)
        .gte('end_date', today).lte('end_date', expirationPreview)),
    ]).then(results => {
      const [accepting, activeReservations, pending, upcomingExpirations] = results.map(result =>
        result.status === 'fulfilled' && !result.value.error && Number.isSafeInteger(result.value.count) ? result.value.count : null)
      if (active) setCounts({ accepting, activeReservations, pending, upcomingExpirations })
    }).finally(() => clearTimeout(timer))
    return () => { active = false; clearTimeout(timer); controller.abort() }
  }, [ownerId, countRevision, today, workspace])

  function reload(offset = 0) {
    setRequest(current => ({ offset, revision: current.revision + 1 }))
    if (offset === 0) setCountRevision(current => current + 1)
  }

  async function changeStatus(listing, nextStatus) {
    if (mutationBusy.current || state.loading) return
    if (nextStatus === 'removed' && (!Array.isArray(listing.open_rentals) || listing.open_rentals.length)) return
    mutationBusy.current = true
    setBusyId(listing.id)
    setNotice(null)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 15000)
    const uncertain = 'We couldn’t confirm the update to “{title}”. Check the refreshed list before trying again.'
    const refreshAfterChange = message => {
      setConfirmId(null)
      setNotice({ error: true, message, title: listing.title })
      reload()
    }
    try {
      const { data, error, status: responseStatus } = await supabase.from('listings').update({ status: nextStatus })
        .eq('id', listing.id).eq('owner_id', ownerId).eq('status', listing.status).select('id').abortSignal(controller.signal)
      if (error && (!responseStatus || responseStatus === 408 || responseStatus >= 500)) return refreshAfterChange(uncertain)
      if (!error && !data?.length) return refreshAfterChange('“{title}” changed or is no longer accessible. Check the refreshed list before trying again.')
      if (error) {
        if (nextStatus === 'available' && listingPricingErrors.includes(error.message)) {
          setNotice({ error: true, message: error.message, title: listing.title })
          return
        }
        if (nextStatus === 'removed') return refreshAfterChange(error.code === '23P01'
          ? 'Finish open rentals before removing this listing.'
          : 'We couldn’t update “{title}”. Please try again.')
        setNotice({ error: true, message: 'We couldn’t update “{title}”. Please try again.', title: listing.title })
        return
      }
      setState(current => ({
        ...current,
        total: nextStatus === 'removed' && Number.isSafeInteger(current.total) ? Math.max(0, current.total - 1) : current.total,
        nextOffset: nextStatus === 'removed' ? Math.max(0, current.nextOffset - 1) : current.nextOffset,
        listings: nextStatus === 'removed' ? current.listings.filter(item => item.id !== listing.id)
          : current.listings.map(item => item.id === listing.id ? { ...item, status: nextStatus } : item),
      }))
      setCountRevision(current => current + 1)
      setConfirmId(null)
      setNotice({ error: false, message: nextStatus === 'removed' ? '“{title}” was removed.' : `“{title}” is now ${nextStatus}.`, title: listing.title })
    } catch { refreshAfterChange(uncertain) }
    finally {
      clearTimeout(timer)
      mutationBusy.current = false
      setBusyId(null)
    }
  }

  async function copyListing(listing) {
    if (mutationBusy.current || state.loading) return
    mutationBusy.current = true
    setCopyingId(listing.id)
    setNotice(null)
    const draftId = copyIds.current.get(listing.id) || crypto.randomUUID()
    copyIds.current.set(listing.id, draftId)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 15000)
    try {
      const { data, error } = await supabase.rpc('copy_owner_listing_to_draft', {
        p_id: draftId, p_source: listing.id,
      }).abortSignal(controller.signal)
      if (error || data?.id !== draftId) throw Error('Unconfirmed')
      copyIds.current.delete(listing.id)
      navigate('/list?draft=' + draftId)
    } catch {
      setNotice({ error: true, message: 'Couldn’t confirm the draft copy. Retry to check the same copy.' })
    } finally {
      mutationBusy.current = false
      setCopyingId(null)
      clearTimeout(timer)
    }
  }

  function workspaceLink(value) {
    const next = new URLSearchParams(params)
    if (value === 'inventory') next.delete('workspace')
    else next.set('workspace', value)
    return { search: next.toString() }
  }

  function changeFilter(key, value) {
    const next = new URLSearchParams(params)
    if (!value || value === 'all') next.delete(key)
    else next.set(key, value)
    // These controls compose URL filters. Commit this synchronous, loader-free
    // navigation before the next input event can read an older params snapshot.
    setParams(next, { replace: key === 'q', flushSync: true })
  }

  function changeView(value) {
    setView(value)
    try { localStorage.setItem(VIEW_KEY, value) } catch { /* Storage can be unavailable. */ }
  }

  const { listings, total, loading, error, hasMore } = state
  const normalized = query.trim().toLowerCase()
  const visible = listings.filter(listing =>
    (status === 'all' || listing.status === status) &&
    (category === 'all' || propertyGroup(listing) === category) &&
    (arrangement === 'all' || arrangementFor(listing) === arrangement) &&
    (reservation === 'all' || reservationFor(listing, today).kind === reservation) &&
    (!normalized || listing.title.toLowerCase().includes(normalized) || listing.location_text?.toLowerCase().includes(normalized)),
  )
  const removing = listings.find(listing => listing.id === confirmId)
  const actions = listing => ({
    busy: busyId !== null || copyingId !== null || loading,
    updating: busyId === listing.id,
    copying: copyingId === listing.id,
    onCopy: copyListing,
    onStatus: changeStatus,
    onRemove: id => { setNotice(null); setConfirmId(id) },
  })
  const count = value => value.toLocaleString(locale === 'fil' ? 'fil-PH' : 'en-PH')

  return (
    <section className="container page owner-inventory" lang={locale}>
      <PageHeading title={copy('My listings')} titleRef={headingRef} actions={(
        <>
          <Link className="btn btn-ghost" to="/dashboard?role=owner#rental-actions"><Icon name="clock" />{actionCenterText(locale, 'heading')}</Link>
          <Link className="btn btn-ghost" to="/dashboard/analytics"><Icon name="grid" />{copy('Business analytics')}</Link>
          <Link className="btn btn-ghost" to="/bookings?tab=incoming"><Icon name="calendar" />{copy('Incoming requests')}</Link>
          <Link className="btn btn-primary" to="/list"><Icon name="plus" />{copy('List an item')}</Link>
        </>
      )}>
        <p>{copy('Manage your listings, rental activity, availability and payments.')}</p>
      </PageHeading>

      <nav className="owner-business__nav" aria-label={copy('Owner business workspace')}>
        {workspaceViews.map(([value, label]) => (
          <Link key={value} className={workspace === value ? 'btn btn-primary' : 'btn btn-ghost'}
            to={workspaceLink(value)} aria-current={workspace === value ? 'page' : undefined}>{copy(label)}</Link>
        ))}
      </nav>
      {workspace === 'drafts' && <OwnerDrafts ownerId={ownerId} />}
      {['calendar', 'history'].includes(workspace) && <OwnerSchedule key={workspace} view={workspace} />}
      {workspace === 'inventory' && <>
      <dl className="owner-inventory__metrics" aria-label={copy('Portfolio summary')}>
        <Metric icon="box" label={copy('Total listings')} value={total} locale={locale} copy={copy} />
        <Metric icon="check" label={copy('Accepting requests')} value={counts.accepting} locale={locale} copy={copy} />
        <Metric icon="calendar" label={copy('Active reservations')} value={counts.activeReservations} locale={locale} copy={copy} description={copy('Today in the Philippines')} />
        <Metric icon="clock" label={copy('Pending applications')} value={counts.pending} locale={locale} copy={copy} />
        {counts.upcomingExpirations > 0 && (
          <Metric icon="calendar" label={copy('Upcoming lease expirations')} value={counts.upcomingExpirations} locale={locale} copy={copy} description={copy('Within 30 days')} />
        )}
      </dl>

      <div className="owner-inventory__toolbar">
        <div className="owner-inventory__controls">
          <div className="owner-inventory__availability-filter" role="group" aria-label={copy('Show listings')}>
            {availabilityOptions.map(([value, label]) => (
              <button key={value} type="button" className="btn btn-ghost" aria-pressed={status === value} onClick={() => changeFilter('status', value)}>{copy(label)}</button>
            ))}
          </div>
          <div className="owner-inventory__view" role="group" aria-label={copy('Listing view')}>
            {[['cards', 'grid', 'Card view'], ['table', 'menu', 'Table view']].map(([value, icon, label]) => (
              <button key={value} type="button" className="btn btn-ghost" aria-pressed={view === value} onClick={() => changeView(value)}>
                <Icon name={icon} size={16} />{copy(label)}
              </button>
            ))}
          </div>
        </div>
        <div className="owner-inventory__fields">
          <div className="field owner-inventory__filter owner-inventory__search">
            <label htmlFor="owner-query">{copy('Find a listing by title or location')}</label>
            <input id="owner-query" type="search" value={query} placeholder={copy('Find by title or location')} onChange={event => changeFilter('q', event.target.value)} />
          </div>
          <SelectFilter id="owner-category" label={copy('Category')} options={categoryOptions} value={category} onChange={value => changeFilter('category', value)} copy={copy} />
          <SelectFilter id="owner-arrangement" label={copy('Rental arrangement')} options={arrangementOptions} value={arrangement} onChange={value => changeFilter('arrangement', value)} copy={copy} />
          <SelectFilter id="owner-reservation" label={copy('Reservation')} options={reservationOptions} value={reservation} onChange={value => changeFilter('reservation', value)} copy={copy} />
        </div>
      </div>

      {notice && (!removing || !notice.error) && (
        <p ref={noticeRef} tabIndex={-1} className={notice.error ? 'form-error' : 'form-success'} role={notice.error ? 'alert' : 'status'}>
          {copy(notice.message, notice.title)}
        </p>
      )}
      {loading && <p className="owner-inventory__count" role="status">{copy('Loading your listings…')}</p>}
      {error && <LoadError onRetry={() => reload(request.offset)}>{copy(request.offset ? 'Couldn’t load more listings.' : 'Couldn’t load your listings. Check your connection and try again.')}</LoadError>}
      {!loading && !error && listings.length === 0 && (
        <EmptyState icon={<Icon name="box" size={28} />} title={copy('You haven’t listed anything yet')}
          action={<Link className="btn btn-primary" to="/list">{copy('Create your first listing')}</Link>}>
          {copy('Manage listings, rentals and availability here after you publish.')}
        </EmptyState>
      )}
      {!loading && !error && listings.length > 0 && visible.length === 0 && (
        <EmptyState icon={<Icon name="search" size={28} />} title={copy('No listings match these filters')}
          action={<button type="button" className="btn" onClick={() => setParams({})}>{copy('Show all listings')}</button>}>
          {copy('Try a different search or filter.')}
        </EmptyState>
      )}
      {listings.length > 0 && (
        <div className="owner-inventory__results" aria-busy={loading}>
          <p className="owner-inventory__count" aria-live="polite">
            {copy('Matching listings')} <strong>{count(visible.length)}</strong>
            {hasMore && <> · {copy('Listings loaded')} {count(listings.length)}</>}
          </p>
          {visible.length > 0 && <>
            <button type="button" className="btn btn-ghost" disabled={loading || visible.length > MAX_INVENTORY_EXPORT} onClick={() => {
              downloadText(inventoryCsv(visible), 'erental-listings-' + today + '.csv', 'text/csv;charset=utf-8')
            }}>{copy('Download displayed listings (CSV)')}</button>
            {visible.length > MAX_INVENTORY_EXPORT && <p>{copy('Exports up to 250 displayed listings. Narrow your filters to export.')}</p>}
            <OwnerListings listings={visible} view={view} today={today} copy={copy} translate={t} actions={actions} />
          </>}
          {hasMore && (
            <div className="owner-inventory__load-more">
              <p>{copy('Search and filters apply to the listings loaded so far.')}</p>
              <button type="button" className="btn" disabled={loading || busyId !== null} onClick={() => reload(state.nextOffset)}>{copy('Load more listings')}</button>
            </div>
          )}
        </div>
      )}
      {removing && (
        <Dialog title={copy('Remove this listing?')} busy={busyId !== null} onClose={() => setConfirmId(null)} returnFocus={() => noticeRef.current || headingRef.current}>
          <p>{copy('Remove “{title}” from your collection and the marketplace. Rental records will remain in the booking history.', removing.title)}</p>
          {notice?.error && <p className="form-error" role="alert">{copy(notice.message, notice.title)}</p>}
          <div className="owner-inventory__confirm-actions">
            <button type="button" className="btn btn-ghost" disabled={busyId !== null} onClick={() => setConfirmId(null)}>{copy('Cancel')}</button>
            <button type="button" className="btn btn-danger" disabled={busyId !== null} onClick={() => changeStatus(removing, 'removed')}>
              {copy(busyId === removing.id ? 'Removing…' : 'Yes, remove')}
            </button>
          </div>
        </Dialog>
      )}
      </>}
    </section>
  )
}
