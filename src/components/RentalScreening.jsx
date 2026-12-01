import { useLocale } from '../context/LocaleContext.jsx'
import { translateKnown } from '../lib/localization.js'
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
        if (error || !Number.isInteger(mask) || mask < 0 || mask > 7) throw new Error(t('unavailable'))
        setState({ loading: false, mask, terms: data.terms ?? '', error: '' })
      }).catch(() => { if (live) setState({ loading: false, mask: null, terms: '', error: 'Rental application requirements could not be checked. Try again before submitting.' }) })
      .finally(() => clearTimeout(timer))
    return () => { live = false; controller.abort(); clearTimeout(timer) }
  }, [listingId,userId,attempt])
  return { ...state, refresh: () => setAttempt(n => n + 1) }
}

export function ScreeningOwnerEditor({ listing, userId, screening }) {
  const { locale, t } = useLocale()
  const [mask,setMask] = useState(screening.mask)
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const [saved,setSaved] = useState(false)
  const active = useRef(false)
  useEffect(() => {if(screening.mask != null)setMask(screening.mask)},[screening.mask])
  if (screening.loading) return <p role="status">{t('loadingRequirements')}</p>
  if (screening.error) return <div><p role="alert" className="form-error">{translateKnown(locale, screening.error)}</p><button type="button" className="btn btn-ghost" onClick={screening.refresh}>{t('tryAgain')}</button></div>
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
  return <section lang={locale} className="availability-calendar" aria-label={t('applicationRequirements')}>
    <h3>{t('applicationRequirements')}</h3>
    <p className="detail__meta">{t('chooseRequirements')}</p>
    <fieldset disabled={busy || mask == null}>
      <legend className="sr-only">{t('requiredApplicantInfo')}</legend>
      {SCREENING_FIELDS.map(({bit,label}) => <div className="field" key={bit}><label><input type="checkbox" checked={Boolean(mask & bit)} onChange={e=>{setSaved(false);setMask(n=>e.target.checked?n|bit:n&~bit)}} /> {translateKnown(locale, label)}</label></div>)}
    </fieldset>
    {error && <p className="form-error" role="alert">{translateKnown(locale, error)}</p>}
    {saved && <p className="form-success" role="status">{t('requirementsSaved')}</p>}
    <button type="button" className="btn btn-primary" disabled={busy || mask == null || mask===screening.mask} onClick={save}>{busy?t('saving'):t('saveRequirements')}</button>
  </section>
}

export function ScreeningQuestions({ mask, draft, onChange, terms }) {
  const { locale, t } = useLocale()
  if (!mask) return null
  const set=(key,value)=>onChange({...draft,[key]:value})
  return <fieldset lang={locale} className="form-controls">
    <legend>{t('requiredApplicationInfo')}</legend>
    {(mask & 1) !== 0 && <div className="field"><label htmlFor="application-purpose">{t('rentalPurpose')}</label><select id="application-purpose" required value={draft.purpose||''} onChange={e=>set('purpose',e.target.value)}><option value="">{t('selectPurpose')}</option>{Object.entries(PURPOSES).map(([value,label])=><option value={value} key={value}>{translateKnown(locale, label)}</option>)}</select></div>}
    {(mask & 2) !== 0 && <div className="field"><label htmlFor="application-people">{t('numberUsersOccupants')}</label><input id="application-people" type="number" min="1" max="9999" step="1" required value={draft.people_count||''} onChange={e=>set('people_count',e.target.value)}/></div>}
    {(mask & 4) !== 0 && <div className="field"><p className="prewrap">{terms || t('noExtraRules')}</p><label><input type="checkbox" required checked={draft.rules_acknowledged===true} onChange={e=>set('rules_acknowledged',e.target.checked)}/> {t('acknowledgeRules')}</label></div>}
  </fieldset>
}

export function ScreeningSummary({ booking }) {
  const { locale, t } = useLocale()
  const mask=booking.application_requirement_mask
  const answers=booking.application_answers || {}
  if (!mask) return null
  return <section lang={locale} className="booking-card__note" aria-label={t('submittedAnswers')}>
    <h4>{t('applicationAnswers')}</h4>
    {(mask & 1) !== 0 && <p>{t('purpose')}: {PURPOSES[answers.purpose] ? translateKnown(locale, PURPOSES[answers.purpose]) : t('unavailable')}</p>}
    {(mask & 2) !== 0 && <p>{t('numberUsers')}: {answers.people_count}</p>}
    {(mask & 4) !== 0 && <><p>{t('rulesAcknowledged')}: {answers.rules_acknowledged===true?t('yes'):t('notRecorded')}</p>{booking.application_terms && <p className="prewrap">{booking.application_terms}</p>}</>}
  </section>
}
