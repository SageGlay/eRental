import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useLocale } from '../context/LocaleContext.jsx'
import { useToast } from '../context/ToastContext.jsx'
import { formatRange } from '../lib/bookings.js'
import { listingAvailabilityText } from '../lib/listingAvailabilityCopy.js'
import { manilaToday } from '../lib/secureDashboard.js'
import { supabase } from '../lib/supabaseClient.js'
import AvailabilityCalendar from './AvailabilityCalendar.jsx'
import Dialog from './Dialog.jsx'
import Icon from './Icon.jsx'
import LoadError from './LoadError.jsx'
import '../styles/listing-availability-blocks.css'

const categories = {
  maintenance: 'Maintenance', renovation: 'Renovation', personal: 'Personal use', closure: 'Temporary closure', other: 'Other',
}
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const datePattern = /^\d{4}-\d{2}-\d{2}$/
const unknown = 'The update could not be confirmed. Try again to check the same change.'

function errorText(error) {
  switch (error?.code) {
    case '23P01': return 'The block overlaps a confirmed rental. Choose dates outside that reservation.'
    case '40001': return 'Availability changed while this request was being processed. Check the calendar and try again.'
    case '42501': return 'Only an eligible listing owner can manage these dates.'
    case '22023': return 'Enter a valid date range and reason.'
    default: return unknown
  }
}

export default function ListingAvailabilityBlocks(props) {
  return <ListingAvailability key={props.listingId} {...props} />
}

function ListingAvailability({ listingId, reservations = [], listingAvailable, editable = true, onBlocksChanged }) {
  const { locale } = useLocale()
  const tr = value => listingAvailabilityText(locale, value)
  const toast = useToast()
  const heading = useId()
  const sectionHeading = useRef(null)
  const reader = useRef(null)
  const writer = useRef(null)
  const [blocks, setBlocks] = useState(null)
  const [loading, setLoading] = useState(true)
  const [readFailed, setReadFailed] = useState(false)
  const [draft, setDraft] = useState(null)
  const [dialog, setDialog] = useState(null)
  const [problem, setProblem] = useState(null)
  const [busy, setBusy] = useState(false)
  const today = manilaToday()

  const refresh = useCallback(async () => {
    reader.current?.abort()
    const controller = new AbortController()
    reader.current = controller
    setReadFailed(false)
    setLoading(true)
    const timer = setTimeout(() => controller.abort(), 15000)
    try {
      const { data, count, error } = await supabase.from('listing_availability_blocks')
        .select('id,start_date,end_date,category,note', { count: 'exact' })
        .eq('listing_id', listingId).is('removed_at', null).gte('end_date', today)
        .order('start_date').order('id').abortSignal(controller.signal)
      if (error || !Array.isArray(data) || (typeof count === 'number' && data.length !== count) || data.some(row =>
        !idPattern.test(row?.id) || !datePattern.test(row.start_date) || !datePattern.test(row.end_date)
        || row.end_date < row.start_date || !Object.hasOwn(categories, row.category))) throw error || Error('Unavailable')
      if (reader.current === controller) setBlocks(data)
    } catch {
      if (reader.current === controller) {
        setReadFailed(true)
        setBlocks(null)
      }
    } finally {
      clearTimeout(timer)
      if (reader.current === controller) {
        reader.current = null
        setLoading(false)
      }
    }
  }, [listingId, today])

  useEffect(() => {
    refresh()
    return () => {
      reader.current?.abort()
      reader.current = null
    }
  }, [refresh])
  useEffect(() => () => {
    writer.current?.abort()
    writer.current = null
  }, [])

  function openDraft() {
    setDraft(current => current || { id: crypto.randomUUID(), start: '', end: '', category: 'maintenance', note: '' })
    setProblem(null)
    setDialog({ type: 'create' })
  }

  function closeDialog() {
    if (dialog?.type === 'create' && !draft?.uncertain) setDraft(null)
    setProblem(null)
    setDialog(null)
  }

  async function submit(event) {
    event.preventDefault()
    if (writer.current || !dialog || !editable) return
    const creating = dialog.type === 'create'
    if (creating && (!datePattern.test(draft.start) || !datePattern.test(draft.end) || draft.end < draft.start || (!draft.uncertain && draft.start < today))) {
      setProblem({ text: 'Enter a valid date range and reason.' })
      return
    }
    const controller = new AbortController()
    writer.current = controller
    setProblem(null)
    setBusy(true)
    const timer = setTimeout(() => controller.abort(), 15000)
    try {
      const { data, error } = creating
        ? await supabase.rpc('create_listing_availability_block', {
          p_id: draft.id, p_listing_id: listingId, p_start_date: draft.start, p_end_date: draft.end,
          p_category: draft.category, p_note: draft.note.trim() || null,
        }).abortSignal(controller.signal)
        : await supabase.rpc('remove_listing_availability_block', {
          p_listing_id: listingId, p_block_id: dialog.row.id,
        }).abortSignal(controller.signal)
      if (error || (creating && data !== draft.id)) throw error || Error('Unconfirmed')
      if (writer.current !== controller) return
      setDraft(null)
      setDialog(null)
      toast(tr(creating ? 'Date block saved.' : 'Date block removed.'))
      onBlocksChanged?.()
      await refresh()
    } catch (error) {
      if (writer.current !== controller) return
      const text = errorText(error)
      if (creating && text === unknown) setDraft(current => ({ ...current, uncertain: true }))
      if (creating && ['23P01', '22023'].includes(error?.code)) setDraft(current => ({ ...current, uncertain: false }))
      setProblem({ text, booking: error?.code === '23P01' && idPattern.test(error.details) ? error.details : null })
    } finally {
      clearTimeout(timer)
      if (writer.current === controller) {
        writer.current = null
        setBusy(false)
      }
    }
  }

  const ranges = (blocks || []).map(block => ({ ...block, kind: 'blocked' }))
  for (const booking of reservations) {
    if (!['accepted', 'pending'].includes(booking.status)) continue
    const kind = booking.status === 'pending' ? 'pending' : booking.kind || 'reserved'
    if (kind === 'return_pending' && booking.end_date < today) {
      ranges.push({ ...booking, kind, start_date: today, end_date: today,
        reservation_start_date: booking.start_date, reservation_end_date: booking.end_date })
    } else ranges.push({ ...booking, kind })
  }
  const editing = dialog?.type === 'create'
  const updateDraft = (key, value) => setDraft(current => ({ ...current, [key]: value }))

  return (
    <section lang={locale} className="listing-availability-blocks" aria-labelledby={heading}>
      <div className="listing-availability-blocks__header">
        <div>
          <h2 id={heading} tabIndex={-1} ref={sectionHeading}>{tr('Listing availability and date blocks')}</h2>
          <p className="detail__meta">{tr('Owners can block dates for maintenance or personal use. Confirmed rentals keep their reservations.')}</p>
        </div>
        {editable && <button type="button" className="btn btn-primary" onClick={openDraft} disabled={!blocks || busy}>
          <Icon name="calendar" size={16} />{tr(draft?.uncertain ? 'Resume date block' : 'Block dates')}
        </button>}
      </div>
      {!blocks && loading && <p role="status">{tr('Checking date blocks…')}</p>}
      {readFailed && <LoadError onRetry={refresh}>{tr('Date blocks could not be loaded.')}</LoadError>}
      {blocks && <>
        <AvailabilityCalendar owner asOf={today} ranges={ranges} listingAvailable={listingAvailable} refresh={refresh} busy={busy || loading} />
        <h3>{tr('Date blocks')}</h3>
        {blocks.length === 0 ? <p className="detail__meta">{tr('No date blocks are scheduled.')}</p> : (
          <ul className="listing-availability-blocks__list">{blocks.map(row => (
            <li key={row.id}>
              <div>
                <strong>{tr(categories[row.category])}</strong>
                <p>{formatRange(row.start_date, row.end_date)}</p>
                {row.note && <p className="detail__meta">{row.note}</p>}
              </div>
              {editable && <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => {
                setProblem(null)
                setDialog({ type: 'remove', row })
              }}>{tr('Remove date block')}</button>}
            </li>
          ))}</ul>
        )}
      </>}
      {editable && dialog && (
        <Dialog title={tr(editing ? 'New date block' : 'Remove this date block?')} onClose={closeDialog} busy={busy} returnFocus={() => sectionHeading.current}>
          <form className="listing-availability-blocks__form" onSubmit={submit}>
            {editing ? <>
              <p>{tr('Select a start and end date in Philippine time. Both days are included.')}</p>
              <fieldset disabled={busy || draft.uncertain}>
                <div className="listing-availability-blocks__dates">
                  <div className="field"><label htmlFor={heading + '-start'}>{tr('Start date')}</label>
                    <input id={heading + '-start'} type="date" min={today} value={draft.start} onChange={e => updateDraft('start', e.target.value)} required /></div>
                  <div className="field"><label htmlFor={heading + '-end'}>{tr('End date')}</label>
                    <input id={heading + '-end'} type="date" min={draft.start || today} value={draft.end} onChange={e => updateDraft('end', e.target.value)} required /></div>
                </div>
                <div className="field"><label htmlFor={heading + '-reason'}>{tr('Reason')}</label>
                  <select id={heading + '-reason'} value={draft.category} onChange={e => updateDraft('category', e.target.value)}>
                    {Object.entries(categories).map(([key, value]) => <option key={key} value={key}>{tr(value)}</option>)}
                  </select></div>
                <div className="field"><label htmlFor={heading + '-note'}>{tr('Private note (optional)')}</label>
                  <textarea id={heading + '-note'} maxLength={500} rows={3} value={draft.note} onChange={e => updateDraft('note', e.target.value)} aria-describedby={heading + '-privacy'} />
                  <p id={heading + '-privacy'} className="detail__meta">{tr('Your note is visible only to you.')}</p></div>
              </fieldset>
            </> : <>
              <strong>{formatRange(dialog.row.start_date, dialog.row.end_date)}</strong>
              <p>{tr('These dates can receive requests again where the listing is open and the dates are free.')}</p>
            </>}
            {problem && <p role="alert" className="form-error">
              {tr(problem.text)} {problem.booking && <Link to={'/rentals/' + problem.booking}>{tr('Open conflicting rental')}</Link>}
            </p>}
            <div className="listing-availability-blocks__actions">
              <button type="button" className="btn btn-ghost" onClick={closeDialog} disabled={busy}>{tr('Cancel')}</button>
              <button type="submit" className={editing ? 'btn btn-primary' : 'btn btn-danger'} disabled={busy}>
                {tr(editing ? draft.uncertain ? 'Check and save date block' : 'Block dates' : 'Remove date block')}
              </button>
            </div>
          </form>
        </Dialog>
      )}
    </section>
  )
}
