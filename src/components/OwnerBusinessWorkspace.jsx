import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useLocale } from '../context/LocaleContext.jsx'
import { formatRange, STATUS_LABELS } from '../lib/bookings.js'
import { ownerBusinessText, portfolioRange } from '../lib/ownerBusiness.js'
import { manilaToday } from '../lib/secureDashboard.js'
import { supabase } from '../lib/supabaseClient.js'
import LoadError from './LoadError.jsx'
import '../styles/owner-business-workspace.css'

const PAGE_SIZE = 50
const LISTING_OPTIONS_SIZE = 48
const blockLabel = {
  maintenance: 'Maintenance', renovation: 'Renovation', personal: 'Personal use',
  closure: 'Temporary closure', other: 'Other block',
}

function useWorkspaceResource(load, unavailable) {
  const [state, setState] = useState(null)
  const [revision, setRevision] = useState(0)
  const last = useRef(null)
  useEffect(() => {
    const controller = new AbortController()
    last.current = controller
    const timer = setTimeout(() => controller.abort(), 15000)
    load(controller.signal)
      .then(data => { if (last.current === controller) setState({ load, revision, data }) })
      .catch(() => { if (last.current === controller) setState({ load, revision, error: unavailable }) })
      .finally(() => clearTimeout(timer))
    return () => { last.current = null; controller.abort(); clearTimeout(timer) }
  }, [load, revision, unavailable])
  return { state: state?.load === load && state.revision === revision ? state : null, retry: () => setRevision(n => n + 1) }
}

function Paging({ page, hasMore, onPage, tr }) {
  if (page === 0 && !hasMore) return null
  return <nav className="owner-business__pagination" aria-label={tr('Page')}>
    <button type="button" className="btn btn-ghost" disabled={page === 0} onClick={() => onPage(page - 1)}>{tr('Previous')}</button>
    <span>{tr('Page')} {page + 1}</span>
    <button type="button" className="btn btn-ghost" disabled={!hasMore} onClick={() => onPage(page + 1)}>{tr('Next')}</button>
  </nav>
}

export function OwnerDrafts({ ownerId }) {
  const { locale } = useLocale()
  const tr = text => ownerBusinessText(locale, text)
  const [page, setPage] = useState(0)
  const load = useCallback(async signal => {
    const offset = page * PAGE_SIZE
    const { data, error } = await supabase.from('owner_listing_drafts')
      .select('id,form,updated_at').eq('owner_id', ownerId).is('published_id', null)
      .order('updated_at', { ascending: false }).order('id').range(offset, offset + PAGE_SIZE).abortSignal(signal)
    if (error || !Array.isArray(data)) throw Error('Unavailable')
    return data
  }, [ownerId, page])
  const rows = useWorkspaceResource(load, 'Couldn’t load private drafts.')
  const date = new Intl.DateTimeFormat(locale === 'fil' ? 'fil-PH' : 'en-PH', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila',
  })
  return <section className="owner-business" aria-labelledby="owner-drafts-title">
    <h2 id="owner-drafts-title">{tr('Private drafts')}</h2>
    <p>{tr('Save a draft while creating a listing or duplicate one from your published listings.')}</p>
    {!rows.state && <p role="status">{tr('Loading drafts…')}</p>}
    {rows.state?.error && <LoadError onRetry={rows.retry}>{tr(rows.state.error)}</LoadError>}
    {rows.state?.data && (rows.state.data.length ? (
      <ul className="owner-business__rows">
        {rows.state.data.slice(0, PAGE_SIZE).map(draft => <li key={draft.id}>
          <div><strong>{draft.form?.title?.trim() || tr('Untitled draft')}</strong>
            <p className="detail__meta">{tr('Last saved')} · {date.format(new Date(draft.updated_at))}</p></div>
          <Link className="btn" to={'/list?draft=' + draft.id}>{tr('Resume draft')}</Link>
        </li>)}
      </ul>
    ) : <div><p>{tr('No saved drafts yet.')}</p><Link className="btn" to="/list">{tr('Create a listing')}</Link></div>)}
    {rows.state?.data && <Paging page={page} hasMore={rows.state.data.length > PAGE_SIZE} onPage={setPage} tr={tr} />}
  </section>
}

function ScheduleEntry({ row, tr }) {
  return <li>
    <div>
      <strong>{row.title}</strong>
      <p className="detail__meta">
        {formatRange(row.start_date, row.end_date)} · {tr(row.kind === 'block' ? blockLabel[row.category] : STATUS_LABELS[row.status])}
        {row.fixed_term && <> · {tr('Fixed-term lease')}</>}
        {row.renter_name && <> · {row.renter_name}</>}
      </p>
      {row.conflict && <p>{tr('Conflicts with a reservation or date block')}</p>}
    </div>
    <div className="owner-business__row-actions">
      {row.kind === 'rental' && <Link className="btn btn-ghost" to={'/rentals/' + row.id}>{tr('Rental record')}</Link>}
      {row.can_manage && <Link className="btn" to={'/listings/' + row.listing_id + '/manage?section=calendar'}>{tr('Manage dates')}</Link>}
    </div>
  </li>
}

function defaultRange(view) {
  const today = manilaToday()
  const day = new Date(today + 'T00:00:00Z')
  return view === 'history' ? { p_start: today.slice(0, 7) + '-01', p_end: today } : {
    p_start: today,
    p_end: new Date(day.getTime() + 29 * 86400000).toISOString().slice(0, 10),
  }
}

export function OwnerSchedule({ view }) {
  const { locale } = useLocale()
  const tr = text => ownerBusinessText(locale, text)
  const [request, setRequest] = useState(() => ({ ...defaultRange(view), p_listing: null, p_view: view, p_page: 0 }))
  const [start, setStart] = useState(request.p_start)
  const [end, setEnd] = useState(request.p_end)
  const [listing, setListing] = useState(null)
  const [appliedListing, setAppliedListing] = useState(null)
  const [listingSearch, setListingSearch] = useState('')
  const [filter, setFilter] = useState({ query: '', cursors: [null] })
  const [error, setError] = useState('')
  const heading = useRef(null)
  const selector = useRef(null)
  const loadOptions = useCallback(async signal => {
    const cursor = filter.cursors.at(-1)
    const { data, error } = await supabase.rpc('owner_portfolio_listing_choices', {
      p_query: filter.query, p_after_title: cursor?.title ?? null, p_after_id: cursor?.id ?? null,
    }).abortSignal(signal)
    if (error || !Array.isArray(data?.rows) || data.rows.length > LISTING_OPTIONS_SIZE ||
      typeof data.has_more !== 'boolean' || (data.has_more && !data.rows.length)) {
      throw Error('Unavailable')
    }
    return data
  }, [filter])
  const choices = useWorkspaceResource(loadOptions, 'Couldn’t load listing options.')
  const optionRows = choices.state?.data?.rows ?? []
  const chosen = listing && (optionRows.find(item => item.id === listing.id) ?? listing)
  const options = chosen && !optionRows.some(item => item.id === chosen.id) ? [chosen, ...optionRows] : optionRows
  const canGoBack = filter.cursors.length > 1
  const canGoForward = choices.state?.data?.has_more === true
  const load = useCallback(async signal => {
    const { data, error } = await supabase.rpc('owner_portfolio_schedule', request).abortSignal(signal)
    if (error || !Array.isArray(data?.rows) || data.rows.length > PAGE_SIZE || typeof data.has_more !== 'boolean') {
      throw Error('Unavailable')
    }
    return data
  }, [request])
  const data = useWorkspaceResource(load, 'Couldn’t load these records.')

  function searchListings(event) {
    event.preventDefault()
    setFilter({ query: listingSearch.trim(), cursors: [null] })
  }

  function pageListingOptions(direction) {
    setFilter(previous => ({ ...previous, cursors: direction === 'next'
      ? [...previous.cursors, optionRows.at(-1)] : previous.cursors.slice(0, -1) }))
    selector.current?.focus()
  }

  function apply(event) {
    event.preventDefault()
    try {
      const range = portfolioRange(start, end)
      setError('')
      setAppliedListing(chosen)
      setRequest({ ...range, p_listing: chosen?.id ?? null, p_view: view, p_page: 0 })
    } catch (problem) { setError(problem.message) }
  }

  return <section className="owner-business" aria-labelledby="owner-schedule-title">
    <h2 id="owner-schedule-title" ref={heading} tabIndex={-1}>{tr(view === 'history' ? 'Rental history' : 'Owner calendar')}</h2>
    <p>{tr(view === 'history'
      ? 'See rental records for your listings. Personal contact details are managed within the rental and messaging flows.'
      : 'Dates use Philippine time. Pending requests do not reserve dates.')}</p>
    <form className="owner-business__listing-search" onSubmit={searchListings}>
      <div className="field"><label htmlFor="workspace-listing-search">{tr('Search listings by title')}</label>
        <input id="workspace-listing-search" type="search" maxLength={120}
          value={listingSearch} onChange={event => setListingSearch(event.target.value)} /></div>
      <button type="submit" className="btn btn-ghost">{tr('Search listings')}</button>
    </form>
    {!choices.state && <p role="status">{tr('Loading listing options…')}</p>}
    {choices.state?.error && <LoadError onRetry={choices.retry}>{tr(choices.state.error)}</LoadError>}
    {choices.state?.data && !optionRows.length && <p role="status">
      {tr(filter.query ? 'No listings match this search.' : 'No eligible listings.')}
    </p>}
    <form className="owner-business__filters" onSubmit={apply}>
      <div className="field"><label htmlFor="workspace-start">{tr('Start date')}</label>
        <input id="workspace-start" type="date" value={start} onChange={event => setStart(event.target.value)} required /></div>
      <div className="field"><label htmlFor="workspace-end">{tr('End date')}</label>
        <input id="workspace-end" type="date" value={end} onChange={event => setEnd(event.target.value)} required /></div>
      <div className="field"><label htmlFor="workspace-listing">{tr('Listing')}</label>
        <select id="workspace-listing" ref={selector} value={chosen?.id ?? ''}
          onChange={event => setListing(options.find(item => item.id === event.target.value) ?? null)}>
          <option value="">{tr('All listings')}</option>
          {options.map(item => {
            const duplicated = options.some(other => other.id !== item.id && other.title === item.title)
            return <option value={item.id} key={item.id}>
              {item.title}{duplicated && ' · ' + item.id.slice(-8)}{!item.can_manage && ' · ' + tr('Former listing')}
            </option>
          })}
        </select></div>
      <button type="submit" className="btn btn-primary">{tr('Apply dates')}</button>
    </form>
    {(canGoBack || canGoForward) && <nav className="owner-business__pagination" aria-label={tr('Listing options pages')}>
      <button type="button" className="btn btn-ghost" disabled={!canGoBack}
        onClick={() => pageListingOptions('previous')}>{tr('Previous listing options')}</button>
      <span>{tr('Page')} {filter.cursors.length}</span>
      <button type="button" className="btn btn-ghost" disabled={!canGoForward}
        onClick={() => pageListingOptions('next')}>{tr('Next listing options')}</button>
    </nav>}
    {appliedListing?.can_manage && view === 'calendar' && <div>
      <Link className="btn" to={'/listings/' + appliedListing.id + '/manage?section=calendar'}>{tr('Manage dates')}</Link>
    </div>}
    {error && <p role="alert" className="form-error">{tr(error)}</p>}
    {!data.state && <p role="status">{tr('Loading schedule…')}</p>}
    {data.state?.error && <LoadError onRetry={data.retry}>{tr(data.state.error)}</LoadError>}
    {data.state?.data && <>
      {data.state.data.rows.length ? <ul className="owner-business__rows">
        {data.state.data.rows.map(row => <ScheduleEntry key={row.kind + row.id} row={row} tr={tr} />)}
      </ul> : <p>{tr('No entries in these dates.')}</p>}
      <Paging page={request.p_page} hasMore={data.state.data.has_more} onPage={page => {
        setRequest(previous => ({ ...previous, p_page: page }))
        heading.current?.focus()
      }} tr={tr} />
    </>}
  </section>
}
