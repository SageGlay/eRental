import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabaseClient.js'
import { SCREENING_FIELDS, PURPOSES } from '../lib/rentalScreening.js'

export function useRentalScreening(listingId, userId) {
  const [state, setState] = useState({ loading: true, mask: null, terms: '', error: '' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!userId) return
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 15000)
    let live = true
    setState({ loading: true, mask: null, terms: '', error: '' })
    Promise.resolve(supabase.from('listings').select('application_requirement_mask,terms').eq('id', listingId).abortSignal(controller.signal).single())
      .then(({data,error}) => {
        if (!live) return
        const mask = data?.application_requirement_mask
        if (error || !Number.isInteger(mask) || mask < 0 || mask > 7) throw new Error('Unavailable')
        setState({ loading: false, mask, terms: data.terms ?? '', error: '' })
      }).catch(() => { if (live) setState({ loading: false, mask: null, terms: '', error: 'Rental application requirements could not be checked. Try again before submitting.' }) })
      .finally(() => clearTimeout(timer))
    return () => { live = false; controller.abort(); clearTimeout(timer) }
  }, [listingId,userId,attempt])
  return { ...state, refresh: () => setAttempt(n => n + 1) }
}

export function ScreeningOwnerEditor({ listing, userId, screening }) {
  const [mask,setMask] = useState(screening.mask)
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const [saved,setSaved] = useState(false)
  const active = useRef(false)
  useEffect(() => {if(screening.mask != null)setMask(screening.mask)},[screening.mask])
  if (screening.loading) return <p role="status">Loading application requirements…</p>
  if (screening.error) return <div><p role="alert" className="form-error">{screening.error}</p><button type="button" className="btn btn-ghost" onClick={screening.refresh}>Try again</button></div>
  async function save() {
    if (active.current || mask == null) return
    active.current = true;setBusy(true);setSaved(false);setError('')
    const controller = new AbortController()
    const timer = setTimeout(()=>controller.abort(),15000)
    try {
      const {data,error} = await supabase.from('listings').update({application_requirement_mask:mask})
        .eq('id',listing.id).eq('owner_id',userId).eq('application_requirement_mask',screening.mask)
        .select('application_requirement_mask').abortSignal(controller.signal).maybeSingle()
      if (error || data?.application_requirement_mask !== mask) throw new Error('Unconfirmed')
      setSaved(true)
    } catch { setError('Could not confirm the requirements were saved. Reload to check before retrying.'); }
    finally { clearTimeout(timer);active.current=false;setBusy(false);screening.refresh() }
  }
  return <section className="availability-calendar" aria-label="Rental application requirements">
    <h3>Rental application requirements</h3>
    <p className="detail__meta">Choose only what is needed. Existing requests retain their original answers.</p>
    <fieldset disabled={busy || mask == null}>
      <legend className="sr-only">Required applicant information</legend>
      {SCREENING_FIELDS.map(({bit,label}) => <div className="field" key={bit}><label><input type="checkbox" checked={Boolean(mask & bit)} onChange={e=>{setSaved(false);setMask(n=>e.target.checked?n|bit:n&~bit)}} /> {label}</label></div>)}
    </fieldset>
    {error && <p className="form-error" role="alert">{error}</p>}
    {saved && <p className="form-success" role="status">Requirements saved.</p>}
    <button type="button" className="btn btn-primary" disabled={busy || mask == null || mask===screening.mask} onClick={save}>{busy?'Saving…':'Save requirements'}</button>
  </section>
}

export function ScreeningQuestions({ mask, draft, onChange, terms }) {
  if (!mask) return null
  const set=(key,value)=>onChange({...draft,[key]:value})
  return <fieldset className="form-controls">
    <legend>Required application information</legend>
    {(mask & 1) !== 0 && <div className="field"><label htmlFor="application-purpose">Rental purpose</label><select id="application-purpose" required value={draft.purpose||''} onChange={e=>set('purpose',e.target.value)}><option value="">Select a purpose</option>{Object.entries(PURPOSES).map(([value,label])=><option value={value} key={value}>{label}</option>)}</select></div>}
    {(mask & 2) !== 0 && <div className="field"><label htmlFor="application-people">Number of users or occupants</label><input id="application-people" type="number" min="1" max="9999" step="1" required value={draft.people_count||''} onChange={e=>set('people_count',e.target.value)}/></div>}
    {(mask & 4) !== 0 && <div className="field"><p className="prewrap">{terms || 'No additional rules were supplied. Review the rental listing and dates before proceeding.'}</p><label><input type="checkbox" required checked={draft.rules_acknowledged===true} onChange={e=>set('rules_acknowledged',e.target.checked)}/> I acknowledge the rental rules shown above.</label></div>}
  </fieldset>
}

export function ScreeningSummary({ booking }) {
  const mask=booking.application_requirement_mask
  const answers=booking.application_answers || {}
  if (!mask) return null
  return <section className="booking-card__note" aria-label="Submitted application answers">
    <h4>Application answers</h4>
    {(mask & 1) !== 0 && <p>Purpose: {PURPOSES[answers.purpose] || 'Unavailable'}</p>}
    {(mask & 2) !== 0 && <p>Number of users: {answers.people_count}</p>}
    {(mask & 4) !== 0 && <><p>Rental rules acknowledged: {answers.rules_acknowledged===true?'Yes':'Not recorded'}</p>{booking.application_terms && <p className="prewrap">{booking.application_terms}</p>}</>}
  </section>
}
