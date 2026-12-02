import { useToast } from '../context/ToastContext.jsx'
import {useCallback,useEffect,useRef,useState} from 'react'
import {useLocale} from '../context/LocaleContext.jsx'
import {adminText} from '../lib/adminLocalization.js'
import Icon from '../components/Icon.jsx'
import {AdminFinancialNote,AdminQueuePagination,AdminQueuePlaceholder} from '../components/AdminQueueParts.jsx'
import {useAuth} from '../context/AuthContext.jsx'
import {supabase} from '../lib/supabaseClient.js'
import {CONDITIONS} from '../lib/rentalAgreement.js'
import Dialog from '../components/Dialog.jsx'
import {reviewReason} from '../lib/secureRelease.js'
import {formatPrice,formatDate} from '../lib/format.js'
import AdminNavigation from '../components/AdminNavigation.jsx'
import PageHeading from '../components/PageHeading.jsx'
import PrivateHandoverPhoto from '../components/PrivateHandoverPhoto.jsx'
import '../styles/admin-reports.css'
export default function AdminHandoverPage(){
 const {user}=useAuth()
 return user&&<Queue key={user.id}/>
}
function Queue(){
 const toast = useToast()
 const {locale}=useLocale(), tr=label=>adminText(locale,label)
 const heading=useRef(null)
 const [page,setPage]=useState(0),[state,setState]=useState(null)
 const [decision,setDecision]=useState(null),[reason,setReason]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('')
 const active=useRef(null),write=useRef(null)
 const load=useCallback(async()=>{
  active.current?.abort();const c=new AbortController();active.current=c;setState(null)
  const timer=setTimeout(()=>c.abort(),15000)
  try{
   const {data,error}=await supabase.rpc('secure_handover_queue',{p_page:page}).abortSignal(c.signal)
   if(error||!Array.isArray(data)||data.length>25)throw Error('Unavailable')
   if(active.current===c)setState({rows:data})
  }catch{if(active.current===c)setState({failed:true})}
  finally{clearTimeout(timer);if(active.current===c)active.current=null}
 },[page])
 useEffect(()=>{load();return()=>{active.current?.abort();active.current=null;write.current?.abort();write.current=null}},[load])
 function choose(h,kind,o=null){setReason('');setError('');setDecision({h,kind,o})}
 async function confirm(){
  if(!decision||write.current)return
  let note;try{note=reviewReason(reason)}catch(e){setError(e.message);return}
  const c=new AbortController();write.current=c;setBusy(true);setError('');const timer=setTimeout(()=>c.abort(),15000)
  try{
   const {h,kind,o}=decision
   const {error}=await supabase.rpc(kind==='release'?'release_secure_installment':'review_secure_handover',kind==='release'?{p_booking:h.booking_id,p_obligation:o.id,p_evidence:h.id,p_reason:note}:{p_booking:h.booking_id,p_evidence:h.id,p_decision:kind,p_reason:note}).abortSignal(c.signal)
   if(error)throw error
   if(write.current===c){setDecision(null);toast(tr('Decision recorded.'));await load();heading.current?.focus()}
  }catch{if(write.current===c){setDecision(null);setError('Decision not confirmed. Check the refreshed queue before retrying.');await load()}}
  finally{clearTimeout(timer);if(write.current===c){write.current=null;setBusy(false)}}
 }
  return (
    <section lang={locale} className="container page moderation-workspace">
      <AdminNavigation />
      <div className="moderation-workspace__body">
        <PageHeading title={tr('Handover verification')} titleRef={heading} actions={
          <button className="btn btn-small" type="button" disabled={!state || busy} onClick={load}>{tr('Refresh queue')}</button>
        }>
          <p>{tr('Review condition evidence and eligible rental releases. Deposits remain held.')}</p>
        </PageHeading>
        {error && !decision && <p role="alert" className="form-error">{tr(error)}</p>}
        <AdminQueuePlaceholder
          loading={!state && 'Loading evidence…'}
          error={state?.failed && 'Evidence queue unavailable. Check your access and refresh.'}
          empty={state?.rows?.length === 0 && 'No submissions on this page'}
          reload={load}
        />

        {state?.rows?.length > 0 && (
          <ul className="moderation-queue">
            {state.rows.map(item => {
              const initial = item.due_releases.find(row => row.installment_no === 1)
              const next = item.due_releases[0]
              const approved = item.review_status === 'approved'
              return (
                <li key={item.id} className="moderation-card">
                  <div className="moderation-card__content">
                    <div className="admin-record-head">
                      <h2>{item.title || tr('Rental listing')}</h2>
                      <span className={'admin-record-status admin-record-status--' + (approved ? 'confirmed' : 'pending')}>
                        {tr(approved ? 'Approved handover' : 'Awaiting review')}
                      </span>
                    </div>
                    <p className="admin-record-meta">{formatDate(item.start_date)} – {formatDate(item.end_date)}</p>
                    <dl className="admin-record-facts">
                      <div><dt>{tr('Condition')}</dt><dd>{tr(CONDITIONS[item.condition] || item.condition)}</dd></div>
                      <div><dt>{tr('Renter acknowledgment')}</dt><dd>{new Date(item.renter_ack_at).toLocaleString('en-PH', { timeZone: 'Asia/Manila' })}</dd></div>
                      <div><dt>{tr('Owner confirmation')}</dt><dd>{new Date(item.owner_confirmed_at).toLocaleString('en-PH', { timeZone: 'Asia/Manila' })}</dd></div>
                    </dl>
                    <details className="admin-record-details">
                      <summary>{tr('Handover evidence')}<Icon name="chevronDown" size={16} /></summary>
                      {item.notes && <p className="prewrap">{item.notes}</p>}
                      <PrivateHandoverPhoto path={item.photo_path} />
                    </details>

                    {item.frozen && <p className="form-error" role="status">{tr('Release on hold')} · {item.hold_reason}</p>}
                    {item.review_status === 'pending' && (
                      <>
                        <p className="admin-record-meta">
                          {tr('Initial rental release')} · {initial ? formatPrice(initial.amount_centavos / 100) : tr('Requires reconciliation')}
                        </p>
                        <div className="admin-record-actions">
                          <button
                            type="button" className="btn btn-primary btn-small"
                            disabled={busy || item.frozen || !initial} onClick={() => choose(item, 'approved')}
                          >{tr('Approve and record initial release')}</button>
                          <button type="button" className="btn btn-small" disabled={busy} onClick={() => choose(item, 'rejected')}>
                            {tr('Reject evidence')}
                          </button>
                        </div>
                      </>
                    )}
                    {approved && !item.frozen && next && (
                      <>
                        <p className="admin-record-meta">
                          {tr('Next eligible funded installment')} · {formatPrice(next.amount_centavos / 100)} · {tr('Due')} {formatDate(next.due_date)}
                        </p>
                        <div className="admin-record-actions">
                          <button type="button" className="btn btn-primary btn-small" disabled={busy} onClick={() => choose(item, 'release', next)}>
                            {tr('Record installment release')}
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
        {state?.rows && (
          <AdminQueuePagination
            page={page} canNext={state.rows.length >= 25 && page < 10000} busy={busy}
            onPageChange={setPage} titleRef={heading}
          />
        )}
        <AdminFinancialNote />
      </div>

      {decision && (
        <Dialog title={tr('Confirm administrative decision')} busy={busy} onClose={() => setDecision(null)}>
          <p><strong>{decision.h.title || tr('Rental listing')}</strong></p>
          <p>
            {tr(decision.kind === 'approved'
              ? 'Approve evidence and record the initial rental release in the sandbox. The deposit remains held.'
              : decision.kind === 'rejected'
                ? 'Reject this evidence version without releasing funds. Both participants must acknowledge any new submission.'
                : 'Record the selected due installment release in the sandbox')}
            {decision.kind === 'release' && <> · {formatPrice(decision.o.amount_centavos / 100)}</>}
          </p>
          <div className="field">
            <label htmlFor="handover-review-reason">{tr('Decision reason (required)')}</label>
            <textarea id="handover-review-reason" maxLength={1000} value={reason} disabled={busy} onChange={event => setReason(event.target.value)} />
          </div>
          {error && <p role="alert" className="form-error">{tr(error)}</p>}
          <div className="dialog-actions">
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setDecision(null)}>{tr('Cancel')}</button>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={confirm}>{tr('Record decision')}</button>
          </div>
        </Dialog>
      )}
    </section>
  )
}
