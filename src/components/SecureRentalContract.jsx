import {useCallback,useEffect,useRef,useState} from 'react'
import {Link} from 'react-router-dom'
import {supabase} from '../lib/supabaseClient.js'
import {formatPrice,formatDate} from '../lib/format.js'
import {secureContractSummary,fundingRows} from '../lib/secureContract.js'
import Dialog from './Dialog.jsx'
import CheckoutDialog from './CheckoutDialog.jsx'
import InformationPanel from './InformationPanel.jsx'
import LeaseTerms from './LeaseTerms.jsx'
import Icon from './Icon.jsx'
import RentalDisclosure from './RentalDisclosure.jsx'
import { useLocale } from '../context/LocaleContext.jsx'
import { rentalText } from '../lib/rentalRecordCopy.js'
import RentalProgressGuide from './RentalProgressGuide.jsx'
import SecureHandover from './SecureHandover.jsx'
import LeaseContinuation from './LeaseContinuation.jsx'
import { continuationText } from '../lib/leaseContinuationCopy.js'
import {terminalTotals} from '../lib/secureSettlement.js'
import SecureReturnSettlement from './SecureReturnSettlement.jsx'
import SecureDispute from './SecureDispute.jsx'
import SettlementAppeals from './SettlementAppeals.jsx'
import SecureTransactionAudit from './SecureTransactionAudit.jsx'
import {downloadContract} from '../lib/secureContractDownload.js'
import {paymentTiming} from '../lib/secureDispute.js'
import {receiptRecords,receiptText} from '../lib/secureReceipts.js'
import ReceiptPreview from './ReceiptPreview.jsx'
import {checkoutState} from '../lib/secureCheckout.js'
import {checkoutAllowed,checkoutResult} from '../lib/checkoutSession.js'
import {completeSandboxCheckout} from '../lib/selfServiceCheckout.js'
import {calendarLease,leaseText} from '../lib/leasePresentation.js'
import {formatRange,hasSupportedStandardCharge} from '../lib/bookings.js'
import {propertyCopy} from '../lib/propertyCopy.js'
import {photoUrl,sortedPhotos} from '../lib/photos.js'
import {useManilaDay} from '../hooks/useManilaDay.js'
const selfService=__ERENTAL_SELF_SERVICE_SANDBOX__
import '../styles/availability-calendar.css'
import '../styles/secure-agreement.css'
import {agreementAcceptance,orderedAgreementSchedule} from '../lib/agreementPresentation.js'
const money=c=>formatPrice(c/100)
export default function SecureRentalContract({booking,owner}){
 const { locale } = useLocale()
 const tr = (message) => rentalText(locale, message)
 const id=booking.id
 const [state,setState]=useState(null),[error,setError]=useState(''),[notice,setNotice]=useState('')
 const [count,setCount]=useState(1),[terms,setTerms]=useState(''),[decision,setDecision]=useState(null),[busy,setBusy]=useState(false)
 const [handoverProgress,setHandoverProgress]=useState(null),[returnProgress,setReturnProgress]=useState(null),[disputeProgress,setDisputeProgress]=useState(null)
 const [receipt,setReceipt]=useState(null)
 const [checkout,setCheckout]=useState(null)
 const checkoutSessions=useRef(new Map())
 const scheduleHeading=useRef(null)
 const active=useRef(null),write=useRef(null),attempt=useRef(null)
 const feedback=useRef(null),focusFeedback=useRef(false)
 const load=useCallback(async()=>{
  active.current?.abort()
  const c=new AbortController();active.current=c
  const timer=setTimeout(()=>c.abort(),15000)
  setState(null);setReceipt(null);setHandoverProgress(null);setReturnProgress(null)
  try{
   const [a,o,t,x,d,q,h]=await Promise.all([
    supabase.from('rental_agreements').select('id,booking_id,version,terms,secure_contract,owner_accepted_at,renter_accepted_at').eq('booking_id',id).abortSignal(c.signal).maybeSingle(),
    supabase.from('secure_payment_obligations').select('id,booking_id,agreement_id,kind,installment_no,amount_centavos,due_date,secure_funding_events(obligation_id,amount_centavos,funded_at,sandbox_reference),secure_checkout_attempts(id,request_id,status,amount_centavos,currency),secure_rental_releases(obligation_id,amount_centavos,released_at),secure_terminal_allocations(obligation_id,refund_centavos,deduction_centavos)').eq('booking_id',id).order('installment_no').abortSignal(c.signal),
    supabase.from('secure_transaction_settlements').select('outcome,reason,settled_at,negotiated,continuation_id').eq('booking_id',id).maybeSingle().abortSignal(c.signal),
    supabase.from('secure_cancellation_requests').select('booking_id').eq('booking_id',id).maybeSingle().abortSignal(c.signal),
    supabase.from('secure_dispute_cases').select('id').eq('booking_id',id).neq('status','resolved').maybeSingle().abortSignal(c.signal),
    supabase.rpc('secure_transaction_reconciliation',{p_booking:id}).abortSignal(c.signal),
    supabase.from('secure_release_holds').select('booking_id').eq('booking_id',id).maybeSingle().abortSignal(c.signal)])
   if(a.error||o.error||t.error||x.error||d.error||q.error||h.error||(!a.data&&o.data?.length))throw Error('Unavailable')
   const summary=a.data?secureContractSummary(a.data,o.data):null
   for(const row of o.data||[])checkoutState(row,Boolean(fundingRows(row.secure_funding_events)?.length))
   const release=terminalTotals(o.data||[],t.data?.outcome||null,t.data?.negotiated===true)
   const receipts=a.data?receiptRecords(a.data,o.data||[],t.data):[]
   if(q.data?.balanced!==true||!['funded','released','refunded','deducted','held'].every(k=>q.data[k+'_centavos']===release[k]))throw Error('Reconciliation required.')
   if(active.current===c){
    const checked={agreement:a.data,obligations:o.data||[],summary,release,receipts,settlement:t.data,cancelling:Boolean(x.data),disputed:Boolean(d.data),held:h.data?.booking_id===id}
    setState(checked)
    return checked
   }
  }catch{if(active.current===c){setState({failed:true});setError('Rental records could not be checked. Financial records may require reconciliation. You can still open a dispute below.')}}
  finally{clearTimeout(timer);if(active.current===c)active.current=null}
 },[id])
 useEffect(()=>{load();return()=>{active.current?.abort();active.current=null;write.current?.abort();write.current=null}},[load])
 useEffect(()=>{
  if(decision || !focusFeedback.current) return
  focusFeedback.current = false
  feedback.current?.querySelector('[role="alert"], [role="status"]')?.focus()
 },[decision])
 function closeAfterWrite(){
  focusFeedback.current = true
  setDecision(null)
 }
 async function confirm(){
  if(!decision||write.current)return
  const c=new AbortController();write.current=c
  const timer=setTimeout(()=>c.abort(),15000)
  setBusy(true);setError('');setNotice('')
  try{
   const publish=decision.kind==='publish', checkout=decision.kind==='checkout'
   const args=checkout?{p_obligation:decision.obligation,p_request:decision.id}:publish?{p_booking:id,p_contract:decision.id,p_count:decision.count,p_terms:decision.terms}:{p_booking:id,p_version_id:decision.id}
   const {data,error}=await supabase.rpc(checkout?'begin_sandbox_checkout':publish?'publish_secure_contract':'accept_rental_agreement',args).abortSignal(c.signal)
   if(error||publish&&data!==decision.id||checkout&&typeof data!=='string')throw Error('Unconfirmed')
   if(write.current===c){setNotice(checkout?'Checkout request recorded. Funds are not held until server confirmation.':publish?'Agreement published. Both participants must accept it.':'Acceptance recorded.');attempt.current=null;closeAfterWrite();await load()}
  }catch{if(write.current===c){setError('Could not confirm the update. Check the refreshed agreement before retrying.');closeAfterWrite();await load()}}
  finally{clearTimeout(timer);if(write.current===c){write.current=null;setBusy(false)}}
 }
 function openCheckout(row) {
  if (write.current || !checkoutAllowed(booking, state, row, owner)) return
  const pending = row.secure_checkout_attempts?.find(item => item.status === 'pending')
  const saved = checkoutSessions.current.get(row.id)
  const cover = sortedPhotos(booking.listings?.listing_photos || [])[0]
  setCheckout(saved ?? {
   stage: 'reviewing',
   attemptId: pending?.id ?? null,
   obligation: { id: row.id, kind: row.kind, installmentNo: row.installment_no, amountCentavos: Number(row.amount_centavos), dueDate: row.due_date },
   rental: { title: state.agreement.secure_contract.listing_title || booking.listings?.title, startDate: booking.start_date, endDate: booking.end_date, version: state.agreement.version, thumbnail: cover ? photoUrl(cover.storage_path) : null },
  })
 }

 async function runCheckout(outcome) {
  if (!checkout || write.current) return
  const checking = outcome === undefined
  const session = { ...checkout }
  if (!checking && (!['reviewing', 'unsuccessful'].includes(session.stage) || session.resumeOutcome && session.resumeOutcome !== outcome)) return
  const row = state?.obligations?.find(item => item.id === session.obligation.id)
  if (!checking && (!row || !checkoutAllowed(booking, state, row, owner) || fundingRows(row.secure_funding_events).length)) {
   setCheckout({ ...session, stage: 'blocked', recovery: 'restricted' })
   return
  }

  const controller = new AbortController()
  write.current = controller
  setBusy(true)
  setError('')
  setNotice('')
  setCheckout({ ...session, stage: 'processing', checking })
  const timer = setTimeout(() => controller.abort(), 15000)
  let reason
  try {
   if (!checking) {
    if (!session.attemptId) {
     session.requestId ??= crypto.randomUUID()
     const { data, error } = await supabase.rpc('begin_sandbox_checkout', {
      p_obligation: session.obligation.id, p_request: session.requestId,
     }).abortSignal(controller.signal)
     if (error || typeof data !== 'string') {
      if (error?.code === '42501') reason = error.message === 'Participant verification required.' ? 'unverified' : 'restricted'
      throw Error('Checkout request not confirmed')
     }
     session.attemptId = data
    }
    if (controller.signal.aborted) throw Error('Checkout request interrupted')
    session.requestedOutcome = outcome
    await completeSandboxCheckout(supabase, __ERENTAL_SUPABASE_CONFIG__, session.attemptId, outcome, controller.signal)
   }
  } catch (failure) {
   reason ??= failure.reason
  } finally {
   clearTimeout(timer)
  }

  try {
   if (write.current !== controller) return
   const latest = await load()
   if (write.current !== controller) return
   const resolved = checkoutResult(latest, session)
   const currentRow = latest?.obligations.find(item => item.id === session.obligation.id)
   let next = { ...session, ...resolved, checking: false }
   if (resolved.stage === 'successful' || resolved.stage === 'unsuccessful') {
    checkoutSessions.current.delete(session.obligation.id)
    next = { ...next, attemptId: null, requestId: null, requestedOutcome: null, resumeOutcome: null }
   } else {
    if (reason || currentRow && !checkoutAllowed(booking, latest, currentRow, owner)) {
     next = { ...next, stage: 'blocked', recovery: reason || 'restricted' }
    } else if (checking && resolved.canResume) {
     next = { ...next, stage: 'reviewing', resumeOutcome: session.requestedOutcome, recovery: undefined }
    }
    checkoutSessions.current.set(session.obligation.id, next)
   }
   setCheckout(next)
  } finally {
   if (write.current === controller) {
    write.current = null
    setBusy(false)
   }
  }
 }
 function publish(e){
  e.preventDefault();setError('')
  if (invalidRentalCharge) return
  const note=terms.trim()
  const installments = applicationLease?.schedule.length ?? count
  if (booking.lease_snapshot != null && !applicationLease) { setError('Lease terms unavailable'); return }
  if(!note||note.length>4000||!Number.isInteger(installments)||installments<1||installments>12){setError('Enter terms and a valid installment count.');return}
  if(attempt.current&&(attempt.current.terms!==note||attempt.current.count!==installments)){setError('An earlier publication is unresolved. Refresh the page before preparing different terms.');return}
  if(!attempt.current)attempt.current={kind:'publish',id:crypto.randomUUID(),count:installments,terms:note}
  setDecision(attempt.current)
 }
 const a=state?.agreement,s=state?.summary,c=a?.secure_contract
 const invalidRentalCharge = !a && booking.status === 'accepted' && booking.lease_snapshot == null && !hasSupportedStandardCharge(booking)
 const applicationLease=calendarLease(booking.lease_snapshot)
 const contractLease=calendarLease(c?.lease_billing)
 const leaseLabel=message=>leaseText(locale,message)
 const today=useManilaDay()
 const actionLabel = decision?.kind === 'checkout' ? 'Proceed to checkout'
  : decision?.kind === 'publish' ? 'Publish agreement'
  : 'Accept this agreement'
 const decisionTitle = decision?.kind === 'checkout' ? 'Proceed to checkout?'
  : decision?.kind === 'publish' ? 'Publish agreement?'
  : 'Accept the digital agreement?'
 const waitingForInitialPayment = booking.status === 'accepted' && !state?.cancelling && !state?.disputed && !state?.held
 const initialFundingConfirmed = Boolean(s?.readyForHandoverReview)
 const scheduleIntroduction = s?.mutual && !state?.settlement && (initialFundingConfirmed
  ? (booking.renewal_of
    ? 'Initial funding confirmed. Review the possession and release records below.'
    : 'Initial funding confirmed. Review the handover and release records below.')
  : waitingForInitialPayment && (owner
   ? 'Waiting for the renter to complete the required initial payments.'
   : 'Agreement accepted. Review the payment schedule and available checkout actions.'))
 const CustodyRecord = booking.renewal_of ? LeaseContinuation : SecureHandover
 const nextDeposit = checkout?.stage === 'successful' && checkout.obligation.kind !== 'deposit' && state?.obligations.find(row =>
  row.kind === 'deposit' && !fundingRows(row.secure_funding_events).length && checkoutAllowed(booking, state, row, owner))

 return (
  <div className="rental-workspace">
   <RentalProgressGuide
    booking={booking}
    state={state}
    owner={owner}
    selfService={selfService}
    lifecycle={{ handover: handoverProgress, returns: returnProgress, disputes: disputeProgress, invalidRentalCharge }}
   />
   <div className="rental-workspace__feedback" ref={feedback}>
    {error && <p role="alert" tabIndex={-1} className="form-error">{leaseLabel(tr(error))}</p>}
    {notice && <p role="status" tabIndex={-1} className="form-success">{tr(notice)}</p>}
    <button type="button" className="btn" disabled={busy || !state} onClick={() => { setError(''); load() }}>
     <Icon name="refresh" size={16} />
     {tr('Refresh rental record')}
    </button>
   </div>

   {!state ? <p role="status">{tr('Checking rental agreement and payments…')}</p>
    : state.failed ? <p>{tr('Agreement and payment records unavailable.')}</p>
    : a ? (
     <>
      {state.disputed && <p className="rental-workspace__warning" role="status">{tr('Dispute active. New checkout requests and releases remain blocked.')}</p>}
      {state.held && !state.disputed && <p className="rental-workspace__warning" role="status">{tr('Release hold recorded')}</p>}
      {state.settlement?.continuation_id && <p className="rental-workspace__warning">{continuationText(locale, 'The original deposit was fully refunded in the simulation. Possession continued under the linked term.')}</p>}
      {state.settlement?.negotiated && <p className="rental-workspace__warning">{tr('Negotiated closure: prior releases remain recorded, held funding refunded, unpaid obligations closed. Closure does not prove physical return.')}</p>}
      <article className="secure-agreement rental-section" aria-labelledby="secure-agreement-heading">
       <header className="secure-agreement__header">
        <div>
         <h2 id="secure-agreement-heading">{contractLease ? leaseLabel('Digital lease agreement') : tr('Digital agreement')}</h2>
         <p>{tr('Version')} {a.version}</p>
        </div>
        <span className={`rental-status rental-status--${s.mutual ? 'success' : 'pending'}`}>
         {tr(s.mutual ? 'Accepted by both parties' : 'Awaiting acceptance')}
        </span>
       </header>
       {contractLease ? <LeaseTerms lease={contractLease} showProperty /> : <dl className="secure-agreement__amounts secure-agreement__amounts--overview">
        <RentalMetric label={tr('Rental amount')} value={money(s.rent)} />
        <RentalMetric label={tr('Security deposit')} value={money(s.deposit)} />
        <RentalMetric label={tr('Total agreement amount')} value={money(s.rent + s.deposit)} />
        <RentalMetric label={tr('Initial payment required')} value={money(s.initialDue)} />
       </dl>}
       <section className="secure-agreement__terms" aria-labelledby="secure-agreement-terms">
        <h3 id="secure-agreement-terms">{tr('Rental terms and responsibilities')}</h3>
        <p className="prewrap">{a.terms}</p>
       </section>
       {s.mutual ? (
        <RentalDisclosure label={tr('Payment and dispute policies')}>
         <AgreementPolicies policy={c} tr={tr} />
        </RentalDisclosure>
       ) : <AgreementPolicies policy={c} tr={tr} />}
       <section aria-label={tr('Agreement acknowledgments')}>
        <h3>{tr('Participant acceptance')}</h3>
        <div className="secure-agreement__participants">
         {[
          ['Owner', a.owner_accepted_at, owner, booking.owner?.display_name],
          [contractLease ? 'Tenant' : 'Renter', a.renter_accepted_at, !owner, booking.tenant?.display_name],
         ].map(([label, value, own, name]) => {
          const accepted = agreementAcceptance(value)
          return (
           <div key={label} className="secure-agreement__ack">
             <strong>{leaseLabel(tr(label))}{contractLease && name ? ` · ${name}` : ''}{own ? ` · ${tr('You')}` : ''}</strong>
            <span className={`rental-status rental-status--${accepted.timestamp ? 'success' : 'pending'}`}>{tr(accepted.label)}</span>
            {accepted.timestamp && <time dateTime={value}>{accepted.timestamp}</time>}
           </div>
          )
         })}
        </div>
        <p className="detail__meta">{tr('Accepting records your electronic acknowledgment. A certified digital signature is not issued.')}</p>
       </section>
       <div className="rental-workspace__actions">
        {booking.status === 'accepted' && !state.settlement && !state.cancelling && !(owner ? a.owner_accepted_at : a.renter_accepted_at) && (
         <button type="button" className="btn btn-primary" disabled={busy} onClick={() => setDecision({ kind: 'accept', id: a.id })}>
          {tr('Accept this agreement')}
         </button>
        )}
        {s.mutual && (
         <button type="button" className="btn" onClick={() => { try { downloadContract(a, state.obligations) } catch (e) { setError(e.message) } }}>
          {tr('Download accepted contract (printable HTML)')}
         </button>
        )}
       </div>
      </article>

      <section className="rental-section" aria-labelledby="secure-payment-schedule">
       <h2 id="secure-payment-schedule" ref={scheduleHeading} tabIndex={-1}>{tr('Payment schedule')}</h2>
       {scheduleIntroduction && <p className="detail__meta">{continuationText(locale, tr(scheduleIntroduction))}</p>}
       <ol className="secure-agreement__schedule">
        {orderedAgreementSchedule(state.obligations).map(o => {
         const billingPeriod = o.kind === 'rental' ? contractLease?.schedule[o.installment_no - 1] : null
         const status = checkoutState(o, Boolean(fundingRows(o.secure_funding_events).length))
         const released = Boolean(fundingRows(o.secure_rental_releases)?.length)
         const timing = paymentTiming(o.due_date, status === 'held', today)
         const settled = Boolean(fundingRows(o.secure_terminal_allocations)?.length)
         const pendingAttempt = o.secure_checkout_attempts?.find(a => a.status === 'pending')
         const dueStatus = {
          held: ['Held', 'neutral'],
          pending: ['Awaiting confirmation', 'pending'],
          failed: ['Payment failed', 'danger'],
          unfunded: ['Outstanding', 'neutral'],
         }
         const [statusLabel, tone] = settled ? ['Settled', 'success'] : released ? ['Released', 'success']
          : state.settlement?.outcome === 'cancelled' ? ['Closed — unfunded', 'neutral'] : dueStatus[status]
         const mayCheckout = checkoutAllowed(booking, state, o, owner)

         return (
          <li key={o.id}>
           <div className="secure-agreement__schedule-row">
            <div>
             <strong>{o.kind === 'deposit' ? tr('Security deposit') : `${tr('Rental installment')} ${o.installment_no}`}</strong>
             {billingPeriod && <p>{formatRange(billingPeriod.start_date, billingPeriod.end_date)}</p>}
             {billingPeriod && o.installment_no <= contractLease.advance_months && <p>{leaseLabel('Advance rent')}</p>}
             <p>{tr('Due')} <time dateTime={o.due_date}>{formatDate(o.due_date)}</time></p>
            </div>
            <div className="secure-agreement__schedule-amount">
             <strong>{money(Number(o.amount_centavos))}</strong>
             <span className={`rental-status rental-status--${tone}`}>{tr(statusLabel)}</span>
            </div>
           </div>
           {!state.settlement && ['overdue', 'due_today'].includes(timing) && (
            <p className="secure-agreement__timing">{tr(timing === 'overdue' ? 'Overdue' : 'Due today')}</p>
           )}
           {pendingAttempt && (
            <p className="detail__meta">
             {tr('Checkout reference')}{' '}<code>{pendingAttempt.id}</code>
             <br />{tr('Awaiting confirmation. Refresh to check the outcome.')}
            </p>
           )}
           {selfService && pendingAttempt && mayCheckout && (
            <div className="rental-workspace__actions">
             <button type="button" className="btn btn-primary" disabled={busy} onClick={() => openCheckout(o)}>{tr('Continue checkout')}</button>
            </div>
           )}
           {mayCheckout && ['failed', 'unfunded'].includes(status) && (
            <div className="rental-workspace__actions">
             <button type="button" className="btn btn-primary" disabled={busy} onClick={() => {
              if (selfService) openCheckout(o)
              else setDecision({ kind: 'checkout', id: crypto.randomUUID(), obligation: o.id, amount: Number(o.amount_centavos) })
             }}>{tr(status === 'failed' ? 'Retry payment' : 'Proceed to checkout')}</button>
            </div>
           )}
          </li>
         )
        })}
       </ol>
       <RentalDisclosure label={tr('Payment totals')}>
        <dl className="secure-agreement__amounts">
         <RentalMetric label={tr('Funds held')} value={money(state.release.held)} />
         <RentalMetric label={tr('Released to owner')} value={money(state.release.released)} />
         <RentalMetric label={tr('Deposit held')} value={money(state.release.depositHeld)} />
         <RentalMetric label={tr('Refunded')} value={money(state.release.refunded)} />
         <RentalMetric label={tr('Deposit deducted')} value={money(state.release.deducted)} />
         <RentalMetric label={tr('Remaining to pay')} value={state.settlement?.outcome === 'cancelled' ? tr('Cancelled — no amount due') : money(s.remaining)} />
        </dl>
       </RentalDisclosure>
      </section>

      {s.mutual && (
       <RentalDisclosure className="rental-section" label={tr('Transaction records and receipts')}>
        <p className="detail__meta">{tr('Each confirmed transaction has its own reference. Downloaded records are not tax invoices.')}</p>
        {state.receipts.length === 0 ? <p>{tr('No confirmed financial events.')}</p> : (
         <ul className="secure-agreement__schedule">
          {state.receipts.map(r => (
           <li key={r.reference}>
            <div className="secure-agreement__schedule-row">
             <div>
              <strong>{tr({ funding: 'Payment', release: 'Release', refund: 'Refund', deduction: 'Deduction' }[r.type])}</strong>
              <p>{formatDate(r.recorded_at)} · {r.kind === 'deposit' ? tr('Security deposit') : `${tr('Installment')} ${r.installment_no}`}</p>
              <p className="detail__meta">{r.reference}</p>
             </div>
             <strong>{money(r.amount_centavos)}</strong>
            </div>
            <button type="button" className="btn btn-small" onClick={() => { try { setReceipt({ row: r, text: receiptText(r) }) } catch (e) { setError(e.message) } }}>{tr('View receipt')}</button>
           </li>
          ))}
         </ul>
        )}
       </RentalDisclosure>
      )}
     </>
    ) : (
     <section className="rental-section" aria-labelledby="secure-agreement-heading">
      <h2 id="secure-agreement-heading">{applicationLease ? leaseLabel('Digital lease agreement') : tr('Digital agreement')}</h2>
      <p>{tr('No agreement has been published.')}</p>
      {invalidRentalCharge && <p><Link to="#rental-return-heading">{propertyCopy(locale, 'Review pre-handover cancellation')}</Link></p>}
      {owner && booking.status === 'accepted' && !invalidRentalCharge && !state.settlement && !state.cancelling && !state.disputed && (
       <form onSubmit={publish}>
        <fieldset disabled={busy}>
         <legend>{tr('Prepare digital agreement')}</legend>
         {applicationLease ? <LeaseTerms lease={applicationLease} schedule showProperty /> : <div className="field">
          <label htmlFor="secure-count">{tr('Payment plan')}</label>
          <select id="secure-count" value={count} onChange={e => setCount(Number(e.target.value))}>
           {Array.from({ length: 12 }, (_, index) => index + 1).map(n => (
            <option key={n} value={n}>{n === 1 ? tr('Full payment') : `${n} ${tr('installments')}`}</option>
           ))}
          </select>
         </div>}
         <div className="field">
          <label htmlFor="secure-terms">{tr('Rental terms and responsibilities')}</label>
          <textarea id="secure-terms" value={terms} required maxLength={4000} onChange={e => setTerms(e.target.value)} />
         </div>
         <p>{applicationLease ? leaseLabel('Owner and tenant both accept this fixed payment schedule.') : tr('Fixed booking prices and the required deposit are included automatically. The first installment and full deposit must be paid before handover. Published terms cannot be edited.')}</p>
         <p className="detail__meta">{terms.length.toLocaleString('en-PH')} / 4,000</p>
         <button type="submit" className="btn btn-primary">{tr('Review agreement before publishing')}</button>
        </fieldset>
       </form>
      )}
     </section>
    )}

   {state && !state.failed && <CustodyRecord key={id} booking={{ ...booking, status: state.settlement?.outcome || booking.status }} owner={owner} onProgress={setHandoverProgress} ready={initialFundingConfirmed && waitingForInitialPayment && !state.settlement} />}
   {state && !state.failed && <SecureReturnSettlement key={id + '-return'} booking={booking} owner={owner} settlement={state.settlement} onProgress={setReturnProgress} />}
   <SecureDispute booking={booking} closed={Boolean(state?.settlement)} onProgress={setDisputeProgress} />
   <RentalDisclosure className="rental-section" label={tr('Transaction history')}>
    <SecureTransactionAudit bookingId={id} />
   </RentalDisclosure>
   {state?.settlement && <SettlementAppeals bookingId={id} />}

   <InformationPanel title={tr('Payment information')}>
    <p>{tr('All payments, deposits, releases, refunds and settlements on eRental are simulated for academic and testing purposes. No real money is collected, transferred or refunded. No live payment gateway is connected.')}</p>
   </InformationPanel>
   {checkout && (
    <CheckoutDialog
     key={checkout.obligation.id}
     rental={checkout.rental}
     obligation={checkout.obligation}
     stage={checkout.stage}
     result={checkout.result}
     recovery={checkout.recovery}
     resumeOutcome={checkout.resumeOutcome}
     checking={checkout.checking}
     nextDeposit={Boolean(nextDeposit)}
     onClose={() => setCheckout(null)}
     onResolve={runCheckout}
     onRefresh={() => runCheckout()}
     onContinueDeposit={nextDeposit ? () => openCheckout(nextDeposit) : undefined}
     onReceipt={checkout.receipt ? () => {
      try { setReceipt({ row: { ...checkout.receipt, title: checkout.rental.title }, text: receiptText(checkout.receipt) }) }
      catch { setCheckout({ ...checkout, receiptError: true }) }
     } : undefined}
     receiptError={checkout.receiptError}
     returnFocus={() => scheduleHeading.current ?? feedback.current?.querySelector('[role="alert"]')}
    />
   )}
   {receipt && <ReceiptPreview record={receipt.row} text={receipt.text} onClose={() => setReceipt(null)} />}

   {decision && (
    <Dialog title={tr(decisionTitle)} busy={busy} onClose={() => setDecision(null)}>
     {decision.kind === 'checkout' && (
      <div className="rental-payment-confirm">
       <p>{tr('Request payment of')} <strong>{money(decision.amount)}</strong>.</p>
       <p>{tr('This is a simulated transaction. No real money will be charged. This request alone does not mark the obligation paid.')}</p>
      </div>
     )}
     {decision.kind === 'publish' && (
      <>
       <p>{tr('The payment schedule is calculated from the stored booking rate and dates. Both parties must accept the published terms.')}</p>
       <div className="secure-agreement__review">
        <strong>{tr('Payment plan')}</strong>
        {applicationLease ? <LeaseTerms lease={applicationLease} /> : <p>{decision.count === 1 ? tr('Full payment') : `${decision.count} ${tr('installments')}`}</p>}
        <p className="prewrap">{decision.terms}</p>
        <p className="detail__meta">{tr('Review the server-confirmed payment schedule before accepting.')}</p>
       </div>
      </>
     )}
     {decision.kind === 'accept' && a && s && (
      <>
       <p>{tr('I have reviewed the rental terms, amount, payment schedule and required deposit. This records my electronic acknowledgment, not a certified digital signature.')}</p>
       <div className="secure-agreement__review">
        <strong>{tr('Agreement version')} {a.version}</strong>
        {contractLease ? <LeaseTerms lease={contractLease} /> : <dl className="secure-agreement__amounts">
         <RentalMetric label={tr('Rental amount')} value={money(s.rent)} />
         <RentalMetric label={tr('Security deposit')} value={money(s.deposit)} />
         <RentalMetric label={tr('Total agreement amount')} value={money(s.rent + s.deposit)} />
         <RentalMetric label={tr('Initial payment required')} value={money(s.initialDue)} />
        </dl>}
       </div>
      </>
     )}
     <div className="rental-workspace__actions">
      <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setDecision(null)}>{tr('Cancel')}</button>
      <button type="button" className="btn btn-primary" disabled={busy} onClick={confirm}>{tr(actionLabel)}</button>
     </div>
    </Dialog>
   )}
  </div>
 )
}

function RentalMetric({ label, value }) {
 return <div><dt>{label}</dt><dd>{value}</dd></div>
}

function AgreementPolicies({ policy, tr }) {
 return (
  <div className="secure-agreement__policies">
   <section>
    <h3>{tr('Payment policy')}</h3>
    <p className="prewrap">{policy.payment_policy}</p>
   </section>
   <section>
    <h3>{tr('Dispute and settlement policy')}</h3>
    <p className="prewrap">{policy.dispute_policy}</p>
   </section>
  </div>
 )
}
