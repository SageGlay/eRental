import { useEffect, useId, useRef, useState } from 'react'
import { useLocale } from '../context/LocaleContext.jsx'
import { formatRange } from '../lib/bookings.js'
import { amendmentDate, amendmentError, amendmentQuote } from '../lib/rentalAmendments.js'
import { rentalText } from '../lib/rentalRecordCopy.js'
import { supabase } from '../lib/supabaseClient.js'
import LeaseTerms from './LeaseTerms.jsx'

const filipino = {
  'Rental amendments': 'Mga pagbabago sa renta',
  'Both participants must agree to the exact dates and simulated charges. Date changes are available before an agreement, payment or handover is recorded.': 'Dapat magkasundo ang dalawang kalahok sa eksaktong petsa at kunwaring singil. Maaaring baguhin ang mga petsa bago maitala ang kasunduan, bayad o pag-abot.',
  'Loading amendment history…': 'Nilo-load ang talaan ng mga pagbabago…',
  'Checking the revised quote…': 'Sinusuri ang bagong pagkalkula…',
  'Recording the amendment update…': 'Itinatala ang pagbabago sa renta…',
  'Check amendment status': 'Suriin ang status ng pagbabago',
  'Amendment history could not be checked.': 'Hindi masuri ang talaan ng mga pagbabago.',
  'The rental changed. Check its current terms and try again.': 'Nagbago ang renta. Suriin ang kasalukuyang mga tuntunin at subukang muli.',
  'Those dates are no longer available.': 'Hindi na libre ang mga petsang iyon.',
  'The revised dates or quote need to be checked.': 'Kailangang suriin ang mga bagong petsa o pagkalkula.',
  'This change is no longer available for the rental.': 'Hindi na magagawa ang pagbabagong ito sa renta.',
  'Check the current amendment before starting another.': 'Suriin muna ang kasalukuyang pagbabago bago magsimula ng isa pa.',
  'The update could not be confirmed. Check the latest status before retrying.': 'Hindi makumpirma ang pagbabago. Suriin ang pinakabagong status bago subukang muli.',
  'The quote could not be loaded. Try again.': 'Hindi makuha ang pagkalkula. Subukang muli.',
  'The amendment update was recorded.': 'Naitala ang pagbabago sa renta.',
  'No amendment proposals yet.': 'Wala pang mungkahing pagbabago.',
  'Date changes are unavailable at this stage.': 'Hindi maaaring baguhin ang mga petsa sa yugtong ito.',
  'Choose revised dates': 'Pumili ng bagong mga petsa',
  'Proposed start date': 'Iminungkahing unang araw',
  'Proposed end date (inclusive)': 'Iminungkahing huling araw',
  'Review revised quote': 'Suriin ang bagong pagkalkula',
  'Exact revised quote': 'Eksaktong bagong pagkalkula',
  'Original terms': 'Orihinal na mga tuntunin',
  'Revised terms': 'Bagong mga tuntunin',
  'Rental charge': 'Singil sa renta',
  'Security deposit': 'Deposito',
  'Total simulated charges': 'Kabuuang kunwaring singil',
  'Propose and consent to these dates': 'Imungkahi at sang-ayunan ang mga petsang ito',
  'Proposed by you': 'Ikaw ang nagmungkahi',
  'Proposed by the other participant': 'Iminungkahi ng kabilang kalahok',
  'Awaiting a decision': 'Naghihintay ng pasya',
  'Applied': 'Naipatupad',
  'Rejected': 'Tinanggihan',
  'Withdrawn': 'Binawi',
  'Expired': 'Nag-expire',
  'Unavailable': 'Hindi magagamit',
  'Proposed on': 'Iminungkahi noong',
  'Expires on': 'Mag-e-expire sa',
  'Decision recorded on': 'Naitala ang pasya noong',
  'Accept revised dates and charges': 'Tanggapin ang bagong mga petsa at singil',
  'Reject proposal': 'Tanggihan ang mungkahi',
  'Withdraw proposal': 'Bawiin ang mungkahi',
  'Load older proposals': 'I-load ang mga naunang mungkahi',
}

const statusText = {
  pending: 'Awaiting a decision', accepted: 'Applied', rejected: 'Rejected',
  withdrawn: 'Withdrawn', expired: 'Expired', unavailable: 'Unavailable',
}
const peso = new Intl.NumberFormat('en-PH', {
  style: 'currency', currency: 'PHP', minimumFractionDigits: 2, maximumFractionDigits: 2,
})

function QuoteSummary({ quote, tr, schedule = false }) {
  return (
    <>
      <p>{formatRange(quote.start_date, quote.end_date)}</p>
      {quote.pricing_version === 'calendar_month_v1' ? <LeaseTerms lease={quote} schedule={schedule} /> : (
        <dl className="secure-agreement__amounts">
          {[
            ['Rental charge', quote.rental_centavos],
            ['Security deposit', quote.deposit_centavos],
            ['Total simulated charges', quote.total_centavos],
          ].map(([label, centavos]) => (
            <div key={label}><dt>{tr(label)}</dt><dd>{peso.format(centavos / 100)}</dd></div>
          ))}
        </dl>
      )}
    </>
  )
}

export default function RentalAmendments({ bookingId, viewerId, onApplied }) {
  const { locale } = useLocale()
  const heading = useId()
  const startField = useId()
  const endField = useId()
  const active = useRef(null)
  const proposalAttempt = useRef(null)
  const [data, setData] = useState(null)
  const [dates, setDates] = useState(null)
  const [quote, setQuote] = useState(null)
  const [busy, setBusy] = useState('read')
  const [stale, setStale] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const tr = text => locale === 'fil' ? filipino[text] ?? rentalText(locale, text) : text

  async function operate(kind, operation) {
    if (active.current) return
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 15000)
    active.current = controller
    setBusy(kind)
    setError('')
    setNotice('')
    try {
      await operation(
        async (rpc, fields) => {
          const { data, error } = await supabase.rpc(rpc, { p_booking: bookingId, ...fields }).abortSignal(controller.signal)
          if (error) throw error
          return data
        },
        () => active.current === controller,
      )
    } finally {
      clearTimeout(timeout)
      if (active.current === controller) {
        active.current = null
        setBusy('')
      }
    }
  }

  async function read(rpc, cursor) {
    const next = await rpc('rental_amendments', cursor && { p_before: cursor.proposed_at, p_before_id: cursor.id })
    if (next?.booking_id !== bookingId || !Array.isArray(next.proposals)
        || !amendmentDate(next.start_date) || !amendmentDate(next.end_date)) throw Error('Unavailable')
    return next
  }

  function refresh() {
    return operate('read', async (rpc, current) => {
      try {
        const next = await read(rpc)
        if (!current()) return
        const recorded = next.proposals.some(row => row.id === proposalAttempt.current?.p_proposal)
        if (recorded) {
          proposalAttempt.current = null
          setQuote(null)
          setDates(null)
          setNotice('The amendment update was recorded.')
        }
        setData(next)
        setStale(false)
        if (data && (next.start_date !== data.start_date || next.end_date !== data.end_date)) onApplied?.()
      } catch {
        if (current()) {
          setStale(true)
          setError('Amendment history could not be checked.')
        }
      }
    })
  }

  useEffect(() => {
    refresh()
    return () => {
      active.current?.abort()
      active.current = null
    }
  }, [bookingId])

  const dateInput = dates ?? { start: data?.start_date ?? '', end: data?.end_date ?? '' }

  function editDate(field, value) {
    setDates({ ...dateInput, [field]: value })
    setQuote(null)
    proposalAttempt.current = null
  }

  function checkQuote(event) {
    event.preventDefault()
    return operate('quote', async (rpc, current) => {
      try {
        const next = amendmentQuote(await rpc('rental_amendment_quote', { p_start: dateInput.start, p_end: dateInput.end }))
        if (!next || next.start_date !== dateInput.start || next.end_date !== dateInput.end) throw Error('Unavailable')
        if (current()) {
          proposalAttempt.current = null
          setQuote(next)
        }
      } catch (failure) {
        if (current()) {
          setQuote(null)
          setError(amendmentError(failure) ?? 'The quote could not be loaded. Try again.')
        }
      }
    })
  }

  function save(kind, rpcName, fields) {
    return operate('save', async (rpc, current) => {
      try {
        const result = await rpc(rpcName, fields)
        if (result !== (kind === 'proposal' ? fields.p_proposal : fields.p_decision)) throw Error('Unconfirmed update')
        if (!current()) return
        if (kind === 'proposal') {
          proposalAttempt.current = null
          setQuote(null)
          setDates(null)
        }
        const next = await read(rpc)
        if (!current()) return
        setData(next)
        setStale(false)
        setNotice('The amendment update was recorded.')
        if (fields.p_decision === 'accepted') onApplied?.()
      } catch (failure) {
        if (!current()) return
        setStale(true)
        setError(amendmentError(failure) ?? 'The update could not be confirmed. Check the latest status before retrying.')
      }
    })
  }

  function propose() {
    if (!data?.can_propose || !quote || stale || active.current) return
    if (!proposalAttempt.current) {
      proposalAttempt.current = {
        p_proposal: crypto.randomUUID(), p_start: quote.start_date, p_end: quote.end_date, p_quote: quote,
      }
    }
    return save('proposal', 'propose_rental_amendment', proposalAttempt.current)
  }

  function loadOlder() {
    return operate('older', async (rpc, current) => {
      try {
        const next = await read(rpc, data.proposals.at(-1))
        if (current()) setData({ ...data, proposals: [...data.proposals, ...next.proposals], has_more: next.has_more })
      } catch {
        if (current()) setError('Amendment history could not be checked.')
      }
    })
  }

  const dateTime = new Intl.DateTimeFormat(locale === 'fil' ? 'fil-PH' : 'en-PH', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila',
  })
  const renderInstant = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) && (
    <time dateTime={value}>{dateTime.format(new Date(value))}</time>
  )
  const actionsDisabled = Boolean(busy) || stale

  return (
    <section className="rental-section" aria-labelledby={heading}>
      <h2 id={heading}>{tr('Rental amendments')}</h2>
      <p className="detail__meta">{tr('Both participants must agree to the exact dates and simulated charges. Date changes are available before an agreement, payment or handover is recorded.')}</p>
      {busy === 'read' && <p role="status">{tr('Loading amendment history…')}</p>}
      {busy === 'quote' && <p role="status">{tr('Checking the revised quote…')}</p>}
      {busy === 'save' && <p role="status">{tr('Recording the amendment update…')}</p>}
      {error && <p role="alert" className="form-error">{tr(error)}</p>}
      {notice && <p role="status" className="form-success">{tr(notice)}</p>}
      <button className="btn btn-ghost" type="button" onClick={refresh} disabled={Boolean(busy)}>{tr('Check amendment status')}</button>
      {data && (
        <>
          {data.proposals.length === 0 && <p>{tr('No amendment proposals yet.')}</p>}
          {data.proposals.map(row => {
            const original = amendmentQuote(row.original_quote)
            const proposed = amendmentQuote(row.proposed_quote)
            if (!original || !proposed) return null
            const mine = row.proposed_by === viewerId
            const decisions = mine ? [['withdrawn', 'Withdraw proposal']] : [
              ['accepted', 'Accept revised dates and charges'], ['rejected', 'Reject proposal'],
            ]
            return (
              <article key={row.id} className="rental-agreement-version">
                <h3>{formatRange(proposed.start_date, proposed.end_date)} · {tr(statusText[row.status] ?? 'Unavailable')}</h3>
                <p>{tr(mine ? 'Proposed by you' : 'Proposed by the other participant')}</p>
                <p>{tr('Proposed on')} {renderInstant(row.proposed_at)} · {tr('Expires on')} {renderInstant(row.expires_at)}</p>
                {row.decided_at && <p>{tr('Decision recorded on')} {renderInstant(row.decided_at)}</p>}
                <h4>{tr('Original terms')}</h4>
                <QuoteSummary quote={original} tr={tr} />
                <h4>{tr('Revised terms')}</h4>
                <QuoteSummary quote={proposed} tr={tr} schedule={row.status === 'pending'} />
                {['pending', 'unavailable'].includes(row.status) && (
                  <div className="rental-workspace__actions">
                    {decisions.filter(([decision]) => decision !== 'accepted' || row.status === 'pending').map(([decision, label]) => (
                      <button type="button" key={decision}
                        className={decision === 'accepted' ? 'btn btn-primary' : 'btn btn-ghost'}
                        disabled={actionsDisabled}
                        onClick={() => save('decision', 'decide_rental_amendment', { p_proposal: row.id, p_decision: decision })}
                      >{tr(label)}</button>
                    ))}
                  </div>
                )}
              </article>
            )
          })}
          {data.has_more && <button type="button" className="btn btn-ghost" disabled={Boolean(busy)} onClick={loadOlder}>{tr('Load older proposals')}</button>}
          {data.can_propose ? (
            <>
              <form onSubmit={checkQuote}>
                <fieldset disabled={actionsDisabled}>
                  <legend>{tr('Choose revised dates')}</legend>
                  <div className="field">
                    <label htmlFor={startField}>{tr('Proposed start date')}</label>
                    <input id={startField} type="date" value={dateInput.start} required onChange={event => editDate('start', event.target.value)} />
                  </div>
                  <div className="field">
                    <label htmlFor={endField}>{tr('Proposed end date (inclusive)')}</label>
                    <input id={endField} type="date" value={dateInput.end} min={dateInput.start} required onChange={event => editDate('end', event.target.value)} />
                  </div>
                  <button type="submit" className="btn btn-ghost">{tr('Review revised quote')}</button>
                </fieldset>
              </form>
              {quote && (
                <>
                  <h3>{tr('Exact revised quote')}</h3>
                  <QuoteSummary quote={quote} tr={tr} schedule />
                  <button type="button" className="btn btn-primary" disabled={actionsDisabled} onClick={propose}>{tr('Propose and consent to these dates')}</button>
                </>
              )}
            </>
          ) : !data.proposals.some(row => row.status === 'pending') && <p>{tr('Date changes are unavailable at this stage.')}</p>}
        </>
      )}
    </section>
  )
}
