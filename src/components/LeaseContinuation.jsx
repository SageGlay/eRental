import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useLocale } from '../context/LocaleContext.jsx'
import { agreementAcceptance } from '../lib/agreementPresentation.js'
import { continuationText } from '../lib/leaseContinuationCopy.js'
import { formatPrice } from '../lib/format.js'
import { supabase } from '../lib/supabaseClient.js'
import { manilaToday } from '../lib/businessDate.js'
import { useManilaDay } from '../hooks/useManilaDay.js'
import SecureHandover from './SecureHandover.jsx'

const unavailable = 'Continued occupancy could not be checked. Refresh the record to retry.'
const unconfirmed = 'The update could not be confirmed. Check the refreshed record before retrying.'

async function rpc(name, args, controller) {
  const timeout = setTimeout(() => controller.abort(), 15000)
  try {
    const { data, error } = await supabase.rpc(name, args).abortSignal(controller.signal)
    if (error) throw error
    return data
  } finally {
    clearTimeout(timeout)
  }
}

export default function LeaseContinuation({ booking, owner, ready, onProgress }) {
  const { locale } = useLocale()
  const tr = message => continuationText(locale, message)
  const businessDay = useManilaDay()
  const [record, setRecord] = useState(null)
  const [checked, setChecked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const read = useRef(null)
  const write = useRef(null)
  const requestId = useRef(null)

  const load = useCallback(async () => {
    read.current?.abort()
    const controller = new AbortController()
    read.current = controller
    const checkedOn = manilaToday()
    try {
      const data = await rpc('lease_continuation_status', { p_booking: booking.id }, controller)
      if (!data || !['physical', 'continued_occupancy'].includes(data.method)
          || !Number.isSafeInteger(data.deposit_centavos) || data.deposit_centavos < 0) throw Error('Unavailable')
      if (read.current !== controller) return
      setRecord({ ...data, checkedOn })
      if (data.method === 'continued_occupancy') {
        onProgress?.({ method: data.method, row: data.evidence, hold: data.hold })
      }
      return data
    } catch {
      if (read.current !== controller) return
      setRecord({ failed: true })
      onProgress?.({ failed: true })
      setError(current => current || unavailable)
    } finally {
      if (read.current === controller) read.current = null
    }
  }, [booking.id, onProgress])

  useEffect(() => {
    load()
  }, [businessDay, load])
  useEffect(() => {
    return () => {
      read.current?.abort()
      write.current?.abort()
      read.current = null
      write.current = null
    }
  }, [load])

  const evidence = record?.evidence
  const canConfirm = booking.status === 'accepted' && record?.checkedOn === businessDay && record.eligible
    && (owner ? !evidence : evidence?.review_status === 'pending' && !evidence.renter_ack_at)

  async function acknowledge(event) {
    event.preventDefault()
    if (!canConfirm || !checked || write.current) return
    if (record.checkedOn !== manilaToday()) {
      await load()
      return
    }
    const id = owner ? requestId.current ?? crypto.randomUUID() : evidence.id
    requestId.current = id
    const controller = new AbortController()
    write.current = controller
    setBusy(true)
    setError('')
    try {
      if (await rpc('acknowledge_lease_continuation', { p_booking: booking.id, p_evidence: id }, controller) !== id) {
        throw Error('Unconfirmed')
      }
      if (write.current === controller) {
        requestId.current = null
        setChecked(false)
      }
    } catch {
      if (write.current === controller) setError(unconfirmed)
    } finally {
      if (write.current === controller) {
        const current = await load()
        if (write.current === controller) {
          if (current?.evidence?.id === id && (owner || current.evidence.renter_ack_at)) {
            setError('')
            setChecked(false)
            requestId.current = null
          }
          write.current = null
          setBusy(false)
        }
      }
    }
  }

  if (record?.method === 'physical') return <SecureHandover booking={booking} owner={owner} ready={ready} onProgress={onProgress} />

  return <section className="rental-section" aria-labelledby="rental-handover-heading">
    <header className="rental-section__heading">
      <h2 id="rental-handover-heading">{tr('Continued occupancy')}</h2>
      <button className="btn btn-ghost" type="button" disabled={busy || !record} onClick={() => { setError(''); load() }}>
        {tr('Refresh occupancy record')}
      </button>
    </header>
    {error && <p role="alert" className="form-error">{tr(error)}</p>}
    {!record && <p role="status">{tr('Checking continued occupancy…')}</p>}
    {record?.method === 'continued_occupancy' && <>
      <p>{tr('Use this process only if the renter has remained in possession from the previous term. Both parties must confirm before an administrator can review it.')}</p>
      <p><Link to={'/rentals/' + booking.renewal_of}>{tr('Original lease record')}</Link></p>
      <p>{tr('Original simulated deposit for full refund after review')} · <strong>{formatPrice(record.deposit_centavos / 100)}</strong></p>
      <p>{tr('The renewed term has a separate deposit. Neither deposit is used to pay the other.')}</p>
      {evidence && <dl className="admin-record-facts">
        <div><dt>{tr('Owner confirmation')}</dt><dd>{agreementAcceptance(evidence.submitted_at).timestamp}</dd></div>
        {evidence.renter_ack_at && <div><dt>{tr('Renter confirmation')}</dt><dd>{agreementAcceptance(evidence.renter_ack_at).timestamp}</dd></div>}
      </dl>}
      {evidence?.review_status === 'approved'
        ? <p role="status">{tr('Continued occupancy approved. The prior term has a separate settlement.')}</p>
        : <>
          {!record.eligible && booking.status === 'accepted' &&
            <p>{tr('The prior term must be reconciled, the new term must have started and been funded, and both records must be clear of holds and open disputes.')}</p>}
          {evidence?.renter_ack_at
            ? <p role="status">{tr('Both confirmations are recorded. An independent administrator will review the transition and separate payments.')}</p>
            : evidence && owner
              ? <p role="status">{tr('Waiting for the renter to confirm continued occupancy.')}</p>
              : !evidence && !owner && <p role="status">{tr('Waiting for the owner to start the occupancy confirmation.')}</p>}
          {canConfirm && <form onSubmit={acknowledge}>
            <div className="field">
            <label>
              <input type="checkbox" required checked={checked} disabled={busy} onChange={event => setChecked(event.target.checked)} />
              {' '}{tr('I confirm the renter remained in possession and agree to a full simulated refund of the original deposit after review.')}
            </label>
            </div>
            <button className="btn btn-primary" type="submit" disabled={busy || !checked}>
              {tr(owner ? 'Record owner confirmation' : 'Record renter confirmation')}
            </button>
          </form>}
        </>}
    </>}
  </section>
}
