import {continuationText} from '../lib/leaseContinuationCopy.js'
import { useToast } from '../context/ToastContext.jsx'
import {useCallback,useEffect,useRef,useState} from 'react'
import {useAuth} from '../context/AuthContext.jsx'
import { useLocale } from '../context/LocaleContext.jsx'
import { adminText } from '../lib/adminLocalization.js'
import {supabase} from '../lib/supabaseClient.js'
import {formatPrice,formatDate} from '../lib/format.js'
import {CONDITIONS} from '../lib/rentalAgreement.js'
import {RETURN_BUCKET,deductionAmount,settlementBlocker,settlementFailure} from '../lib/secureSettlement.js'
import {manilaToday} from '../lib/businessDate.js'
import {useManilaDay} from '../hooks/useManilaDay.js'
import {reviewReason} from '../lib/secureRelease.js'
import AdminNavigation from '../components/AdminNavigation.jsx'
import { AdminFinancialNote, AdminQueuePagination, AdminQueuePlaceholder } from '../components/AdminQueueParts.jsx'
import Icon from '../components/Icon.jsx'
import PageHeading from '../components/PageHeading.jsx'
import Dialog from '../components/Dialog.jsx'
import PrivateHandoverPhoto from '../components/PrivateHandoverPhoto.jsx'
import '../styles/admin-reports.css'
const money=n=>formatPrice(Number(n)/100)
export default function AdminSettlementPage(){
 const {user}=useAuth();return user&&<Queue key={user.id}/>
}
function Queue(){
 const toast = useToast()
 const day = useManilaDay()
 const heading = useRef(null)
 const { locale } = useLocale()
 const tr = label => adminText(locale, label)
 const [page,setPage]=useState(0),[state,setState]=useState(null),[decision,setDecision]=useState(null),[amount,setAmount]=useState('0'),[reason,setReason]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('')
 const active=useRef(null),write=useRef(null)
 const load=useCallback(async()=>{
  active.current?.abort();const c=new AbortController();active.current=c;setState(null)
  const timer=setTimeout(()=>c.abort(),15000)
  try{const {data,error}=await supabase.rpc('secure_settlement_queue',{p_page:page}).abortSignal(c.signal);if(error||!Array.isArray(data)||data.length>25)throw Error('Unavailable');if(active.current===c)setState({rows:data})}
  catch{if(active.current===c)setState({failed:true})}
  finally{clearTimeout(timer);if(active.current===c)active.current=null}
 },[page])
 useEffect(()=>{load();return()=>{active.current?.abort();active.current=null;write.current?.abort();write.current=null}},[load])
 function choose(row,outcome){if(settlementBlocker(row,outcome,manilaToday()))return;setDecision({row,outcome});setAmount('0');setReason('');setError('')}
 async function confirm(){
  if(!decision||write.current)return
  const blocker=settlementBlocker(decision.row,decision.outcome,manilaToday())
  if(blocker){setError(blocker);return}
  let note,deduction
  try{note=reviewReason(reason);deduction=decision.outcome==='cancelled'?0:deductionAmount(amount,decision.row.return_record)}catch(e){setError(e.message);return}
  const c=new AbortController();write.current=c;setBusy(true);setError('');const timer=setTimeout(()=>c.abort(),15000)
  try{
   const {error}=await supabase.rpc('finalize_secure_transaction',{p_booking:decision.row.booking_id,p_outcome:decision.outcome,p_deduction:deduction,p_reason:note}).abortSignal(c.signal)
   if(error)throw error
   if(write.current===c){setDecision(null);toast(tr('Settlement recorded.'));await load()}
  }catch(failure){if(write.current===c){setDecision(null);setError(settlementFailure(failure));await load()}}
  finally{clearTimeout(timer);if(write.current===c){write.current=null;setBusy(false)}}
 }
 return (
  <section lang={locale} className="container page moderation-workspace">
   <AdminNavigation />
   <div className="moderation-workspace__body">
    <PageHeading title={tr('Return and refund review')} titleRef={heading} actions={
     <button type="button" className="btn btn-ghost" disabled={busy || !state} onClick={load}>{tr('Refresh queue')}</button>
    }><p>{tr('Review return evidence to settle a rental or complete a mutual cancellation before handover.')}</p></PageHeading>

    {error && !decision && <p role="alert" className="form-error">{tr(error)}</p>}
    <AdminQueuePlaceholder
     error={state?.failed ? 'Queue unavailable.' : null} loading={!state ? 'Loading cases…' : null}
     empty={state?.rows?.length === 0 ? 'No cases on this page' : null} reload={load}
    />
    <p className="admin-record-meta">{tr('Only administrators who are not rental participants can settle a rental. The server checks all requirements before recording a decision.')}</p>
    {!!state?.rows?.length && <ul className="moderation-queue">{state.rows.map(row => {
     const returnBlock=row.return_record ? settlementBlocker(row,'completed',day) : null
     const cancelBlock=row.cancellation?.confirmed_at ? settlementBlocker(row,'cancelled',day) : null
     const status=row.pending_attempts>0?'Reconciliation required':row.return_record?returnBlock||'Ready for review':cancelBlock||'Ready for review'
     return (
     <li key={row.booking_id} className="moderation-card">
      <div className="moderation-card__content">
       <div className="admin-record-head">
        <h2>{row.title || tr('Rental listing')}</h2>
        <span className={'admin-record-status admin-record-status--' + (status !== 'Ready for review' ? 'attention' : 'pending')}>
         {tr(status)}
        </span>
       </div>
       <p className="admin-record-meta">{tr('Rental end')} · {formatDate(row.end_date)}</p>
       <dl className="admin-record-facts">
        <div><dt>{tr('Funded')}</dt><dd>{money(row.funded)}</dd></div>
        <div><dt>{tr('Rent released')}</dt><dd>{money(row.released)}</dd></div>
        <div><dt>{tr('Held before settlement')}</dt><dd>{money(row.funded - row.released)}</dd></div>
       </dl>
       {row.pending_attempts > 0 && <p className="form-error">{tr('Checkout attempts to reconcile')} · {row.pending_attempts}</p>}
       {row.hold_reason && <p className="form-error">{tr('Release on hold')} · {row.hold_reason}</p>}
       {returnBlock==='Awaiting rental end date' && <p className="admin-record-meta">{tr('Final settlement becomes available for review on the rental end date (Philippine time). Other requirements still apply.')}</p>}
       {returnBlock && !['Awaiting rental end date','Reconciliation required'].includes(returnBlock) && <p className="form-error">{tr(returnBlock)}</p>}
       {row.return_record && <>
        {row.original_handover && (
         <details className="admin-record-details">
          <summary>{row.original_handover.photo_path ? tr('Original handover') : continuationText(locale, 'Continued occupancy')}<Icon name="chevronDown" size={16} /></summary>
          {row.original_handover.photo_path ? <>
           <p>{tr(CONDITIONS[row.original_handover.condition] || row.original_handover.condition)}</p>
           {row.original_handover.notes && <p className="prewrap">{row.original_handover.notes}</p>}
           <PrivateHandoverPhoto path={row.original_handover.photo_path} />
          </> : <p>{continuationText(locale, 'Custody continued from the prior lease without a new condition inspection.')}</p>}
         </details>
        )}
        <details className="admin-record-details">
         <summary>{tr('Return evidence')}<Icon name="chevronDown" size={16} /></summary>
         <p>{tr('Return condition')} · {tr(CONDITIONS[row.return_record.condition] || row.return_record.condition)}</p>
         {row.return_record.notes && <p className="prewrap">{row.return_record.notes}</p>}
         <PrivateHandoverPhoto path={row.return_record.photo_path} bucket={RETURN_BUCKET} alt={tr('Submitted condition of the returned item')} />
         <p>{tr('Proposed deduction')} · {money(row.return_record.claim_centavos)} · {row.return_record.claim_reason || tr('No damage claim')}</p>
         <p>{tr('Renter')} · {tr(row.return_record.renter_response)} · {row.return_record.response_note || tr('No additional note')}</p>
        </details>
        <p className="admin-record-meta">{tr('All rental obligations must have been funded and released. A disputed claim permits only full deposit refund.')}</p>
       </>}
       {row.cancellation?.confirmed_at && <p>{tr('Mutual no-transfer cancellation')} · {row.cancellation.reason}</p>}
       <div className="admin-record-actions">
        {row.return_record && <button type="button" className="btn btn-primary btn-small" disabled={busy || Boolean(returnBlock)} onClick={() => choose(row, 'completed')}>{tr('Review return settlement')}</button>}
        {row.cancellation?.confirmed_at && <button type="button" className="btn btn-small" disabled={busy || Boolean(cancelBlock)} onClick={() => choose(row, 'cancelled')}>{tr('Review full refund and cancellation')}</button>}
       </div>
      </div>
     </li>
    )})}</ul>}
    {state?.rows && <AdminQueuePagination page={page} canNext={state.rows.length >= 25 && page < 10000} busy={busy}
     onPageChange={setPage} titleRef={heading} />}
    <AdminFinancialNote />
   </div>

   {decision && <Dialog title={tr('Confirm final sandbox settlement')} busy={busy} onClose={() => setDecision(null)}>
    <p><strong>{decision.row.title || tr('Rental listing')}</strong></p>
    <p>{tr(decision.outcome === 'cancelled'
     ? 'Refund all funded obligations in the sandbox, provided no handover or payout occurred.'
     : 'Complete the rental and settle the held deposit in the sandbox. Existing rental releases remain unchanged.')}</p>
    {decision.outcome === 'completed' && <div className="field">
     <label htmlFor="settlement-deduction">{tr('Approved deduction (PHP, zero for full refund)')}</label>
     <input id="settlement-deduction" type="number" min="0" max={decision.row.return_record.renter_response === 'accept' ? Number(decision.row.return_record.claim_centavos) / 100 : 0}
      step=".01" value={amount} disabled={busy || decision.row.return_record.renter_response !== 'accept'} onChange={event => setAmount(event.target.value)} />
    </div>}
    <div className="field">
     <label htmlFor="settlement-reason">{tr('Decision reason (required)')}</label>
     <textarea id="settlement-reason" value={reason} maxLength={1000} disabled={busy} onChange={event => setReason(event.target.value)} />
    </div>
    {error && <p role="alert" className="form-error">{tr(error)}</p>}
    <div className="dialog-actions">
     <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setDecision(null)}>{tr('Cancel')}</button>
     <button type="button" className="btn btn-primary" disabled={busy} onClick={confirm}>{tr('Finalize simulated settlement')}</button>
    </div>
   </Dialog>}
  </section>
 )
}
