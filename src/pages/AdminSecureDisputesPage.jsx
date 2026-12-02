import { useToast } from '../context/ToastContext.jsx'
import {useCallback,useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabaseClient.js'
import {useAuth} from '../context/AuthContext.jsx'
import { useLocale } from '../context/LocaleContext.jsx'
import { adminText } from '../lib/adminLocalization.js'
import {caseNote,reviewAvailable} from '../lib/secureDispute.js'
import {DisputeHistory} from '../components/SecureDispute.jsx'
import SecureRecoveryQueue from '../components/SecureRecoveryQueue.jsx'
import {AdminSettlementAppeals} from '../components/SettlementAppeals.jsx'
import SecureTransactionAudit from '../components/SecureTransactionAudit.jsx'
import PageHeading from '../components/PageHeading.jsx'
import AdminNavigation from '../components/AdminNavigation.jsx'
import { AdminFinancialNote, AdminQueuePagination, AdminQueuePlaceholder } from '../components/AdminQueueParts.jsx'
import Icon from '../components/Icon.jsx'
import Dialog from '../components/Dialog.jsx'
import '../styles/admin-reports.css'
export default function AdminSecureDisputesPage(){
 const {user}=useAuth();return user&&<Queue key={user.id} actor={user.id}/>
}
function Queue({actor}){
 const toast = useToast()
 const heading = useRef(null)
 const { locale } = useLocale()
 const tr = label => adminText(locale, label)
 const [page,setPage]=useState(0),[rows,setRows]=useState(null),[error,setError]=useState(''),[decision,setDecision]=useState(null),[reason,setReason]=useState(''),[busy,setBusy]=useState(false)
 const active=useRef(null),write=useRef(null)
 const load=useCallback(async()=>{
  active.current?.abort();const c=new AbortController();active.current=c;setRows(null)
  const timer=setTimeout(()=>c.abort(),15000)
  try{
   const {data,error}=await supabase.rpc('secure_dispute_queue',{p_page:page}).abortSignal(c.signal)
   if(error||!Array.isArray(data)||data.length>25)throw Error('Unavailable')
   let history=[]
   if(data.length){const h=await supabase.from('secure_dispute_cases').select('id,secure_dispute_statements(*),secure_dispute_proposals(*,secure_dispute_reviews(*),secure_termination_consents(participant_id,consented_at))').in('id',data.map(r=>r.id)).abortSignal(c.signal);if(h.error)throw h.error;history=h.data}
   if(active.current===c)setRows(data.map(r=>({...r,...history.find(h=>h.id===r.id),consent_count:history.find(h=>h.id===r.id)?.secure_dispute_proposals?.find(p=>p.id===r.proposal?.id)?.secure_termination_consents?.length||0})))
  }catch{if(active.current===c)setError('Case queue unavailable.')}
  finally{clearTimeout(timer);if(active.current===c)active.current=null}
 },[page])
 useEffect(()=>{load();return()=>{active.current?.abort();active.current=null;write.current?.abort();write.current=null}},[load])
 function choose(row,action){setError('');setReason('');setDecision({row,action,id:crypto.randomUUID()})}
 async function confirm(){
  if(write.current||!decision)return
  let note;try{note=caseNote(reason)}catch(e){setError(e.message);return}
  const c=new AbortController();write.current=c;setBusy(true);setError('');const timer=setTimeout(()=>c.abort(),15000)
  try{
   const {row,action,id}=decision,propose=['resume','refund_no_transfer','terminate_mutual'].includes(action)
   const {error}=await supabase.rpc(propose?'propose_secure_dispute_resolution':'review_secure_dispute_resolution',propose?{p_case:row.id,p_proposal:id,p_action:action,p_reason:note}:{p_case:row.id,p_proposal:row.proposal.id,p_decision:action,p_reason:note}).abortSignal(c.signal)
   if(error)throw error
   if(write.current===c){setDecision(null);toast(tr('Decision recorded.'));await load()}
  }catch{if(write.current===c){setDecision(null);setError('Decision not confirmed. Check the refreshed case.');await load()}}
  finally{clearTimeout(timer);if(write.current===c){write.current=null;setBusy(false)}}
 }
 return (
  <section lang={locale} className="container page moderation-workspace">
   <AdminNavigation />
   <div className="moderation-workspace__body">
    <PageHeading title={tr('Transaction disputes')} titleRef={heading} actions={
     <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => { setError(''); load() }}>{tr('Refresh cases')}</button>
    }><p>{tr('Review participant statements and supporting evidence. Recovery requires a second administrator and a 48-hour appeal window.')}</p></PageHeading>

    {error && !decision && error !== 'Case queue unavailable.' && <p role="alert" className="form-error">{tr(error)}</p>}
    <AdminQueuePlaceholder error={!decision && error === 'Case queue unavailable.' ? error : null}
     loading={!rows ? 'Loading cases…' : null} empty={rows?.length === 0 ? 'No cases on this page' : null}
     reload={() => { setError(''); load() }} />
    {!!rows?.length && <ul className="moderation-queue">{rows.map(row => (
     <li key={row.id} className="moderation-card">
      <div className="moderation-card__content">
       <div className="admin-record-head">
        <h2>{row.title || tr('Rental listing')}</h2>
        <span className={'admin-record-status admin-record-status--' + (row.balanced ? 'pending' : 'attention')}>
         {tr(row.balanced ? 'Source records consistent' : 'Reconciliation required')}
        </span>
       </div>
       <dl className="admin-record-facts">
        <div><dt>{tr('Pending checkout attempts')}</dt><dd>{row.pending_attempts}</dd></div>
        <div><dt>{tr('Overdue obligations')}</dt><dd>{row.overdue}</dd></div>
       </dl>
       {row.pending_references?.map(reference => <p key={reference.id} className="admin-record-meta">{tr('Pending checkout reference')} · <code>{reference.id}</code></p>)}
       <DisputeHistory row={row} />
       <details className="admin-record-details"><summary>{tr('Audit history')}<Icon name="chevronDown" size={16} /></summary><SecureTransactionAudit bookingId={row.booking_id} /></details>
       <div className="admin-record-actions">
        {row.status === 'open' && <>
         <button type="button" className="btn btn-small" disabled={busy || !row.balanced} onClick={() => choose(row, 'resume')}>{tr('Propose resuming normal workflow')}</button>
         <button type="button" className="btn btn-small" disabled={busy || !row.balanced} onClick={() => choose(row, 'refund_no_transfer')}>{tr('Propose exceptional full refund (no transfer)')}</button>
         <button type="button" className="btn btn-small" disabled={busy || !row.balanced || row.pending_attempts !== 0} onClick={() => choose(row, 'terminate_mutual')}>{tr('Propose negotiated closure')}</button>
        </>}
        {row.proposal && row.proposal.reviewer_id !== actor && <>
         <button type="button" className="btn btn-primary btn-small" disabled={busy || !reviewAvailable(row, actor)} onClick={() => choose(row, 'approved')}>{tr('Approve recovery')}</button>
         <button type="button" className="btn btn-small" disabled={busy} onClick={() => choose(row, 'reopened')}>{tr('Reopen for further investigation')}</button>
        </>}
       </div>
       {row.proposal?.reviewer_id === actor && <p className="admin-record-meta">{tr('Another administrator must review this proposal.')}</p>}
      </div>
     </li>
    ))}</ul>}
    {rows && <AdminQueuePagination page={page} canNext={rows.length >= 25 && page < 10000} busy={busy}
     onPageChange={setPage} titleRef={heading} />}
    <SecureRecoveryQueue onOpened={load} />
    <AdminSettlementAppeals />
    <AdminFinancialNote />
   </div>

   {decision && <Dialog title={tr('Record dispute decision')} busy={busy} onClose={() => setDecision(null)}>
    <p><strong>{decision.row.title || tr('Rental listing')}</strong></p>
    <p>{tr(decision.action === 'refund_no_transfer'
     ? 'Only propose a refund after investigating and verifying that no item transfer occurred. No previous releases can be reversed.'
     : decision.action === 'terminate_mutual'
      ? 'Both participants must consent. Preserve prior rental releases, refund all remaining confirmed held funds including deposit, close unpaid obligations, and record any unresolved physical return concern. This is not a legal waiver.'
      : decision.action === 'resume'
       ? 'Propose removing the active hold so ordinary verified rental actions can resume.'
       : decision.action === 'approved'
        ? 'Confirm the reviewed recovery action. All operations remain simulated.'
        : 'Return the case to investigation; preserve previous evidence and decisions.')}</p>
    <div className="field">
     <label htmlFor="dispute-admin-reason">{tr('Document findings and justification')}</label>
     <textarea id="dispute-admin-reason" maxLength={2000} value={reason} onChange={event => setReason(event.target.value)} disabled={busy} />
    </div>
    {error && <p role="alert" className="form-error">{tr(error)}</p>}
    <div className="dialog-actions">
     <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setDecision(null)}>{tr('Cancel')}</button>
     <button type="button" className="btn btn-primary" disabled={busy} onClick={confirm}>{tr('Record')}</button>
    </div>
   </Dialog>}
  </section>
 )
}
