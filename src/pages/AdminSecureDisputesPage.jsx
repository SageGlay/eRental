import {useCallback,useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabaseClient.js'
import {useAuth} from '../context/AuthContext.jsx'
import {caseNote,reviewAvailable} from '../lib/secureDispute.js'
import {DisputeHistory} from '../components/SecureDispute.jsx'
import SecureRecoveryQueue from '../components/SecureRecoveryQueue.jsx'
import {AdminSettlementAppeals} from '../components/SettlementAppeals.jsx'
import SecureTransactionAudit from '../components/SecureTransactionAudit.jsx'
import PageHeading from '../components/PageHeading.jsx'
import AdminNavigation from '../components/AdminNavigation.jsx'
import Dialog from '../components/Dialog.jsx'
import '../styles/admin-reports.css'
export default function AdminSecureDisputesPage(){
 const {user}=useAuth();return user&&<Queue key={user.id} actor={user.id}/>
}
function Queue({actor}){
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
   if(write.current===c){setDecision(null);await load()}
  }catch{if(write.current===c){setDecision(null);setError('Decision not confirmed. Check the refreshed case.');await load()}}
  finally{clearTimeout(timer);if(write.current===c){write.current=null;setBusy(false)}}
 }
 return <section className="container page moderation-workspace"><AdminNavigation/><div className="moderation-workspace__body"><PageHeading title="Transaction disputes"><p>Review participant statements and supporting evidence. Proposed recovery requires an independent second administrator and a 48-hour appeal window before approval. Reopen appealed cases; never fabricate payment or transfer confirmation.</p></PageHeading>
 <button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>{setError('');load()}}>Refresh cases</button>{error&&!decision&&<p role="alert" className="form-error">{error}</p>}
 {rows&&<><p>Page {page+1}</p>{!rows.length?<p>No open cases on this page.</p>:<ul className="moderation-queue">{rows.map(r=><li key={r.id} className="moderation-card"><div className="moderation-card__content"><h3>{r.title||'Rental listing'}</h3><DisputeHistory row={r}/><details><summary>Audit history</summary><SecureTransactionAudit bookingId={r.booking_id}/></details><p>Pending checkout attempts: {r.pending_attempts} · Overdue obligations: {r.overdue} · {r.balanced?'Source records consistent':'Reconciliation required'}</p>
 {r.pending_references?.map(a=><p key={a.id} style={{overflowWrap:'anywhere'}}>Pending checkout reference: {a.id}</p>)}
 {r.status==='open'&&<><button className="btn btn-ghost" disabled={busy||!r.balanced} onClick={()=>choose(r,'resume')}>Propose resuming normal workflow</button><button className="btn btn-ghost" disabled={busy||!r.balanced} onClick={()=>choose(r,'refund_no_transfer')}>Propose exceptional full refund (no transfer)</button><button className="btn btn-ghost" disabled={busy||!r.balanced||r.pending_attempts!==0} onClick={()=>choose(r,'terminate_mutual')}>Propose negotiated closure</button></>}
 {r.proposal&&r.proposal.reviewer_id!==actor&&<><button className="btn btn-primary" disabled={busy||!reviewAvailable(r,actor)} onClick={()=>choose(r,'approved')}>Approve recovery</button><button className="btn btn-ghost" disabled={busy} onClick={()=>choose(r,'reopened')}>Reopen for further investigation</button></>}
 {r.proposal?.reviewer_id===actor&&<p>Another administrator must review this proposal.</p>}
 </div></li>)}</ul>}
 <button type="button" className="btn btn-ghost" disabled={busy||page===0} onClick={()=>setPage(n=>n-1)}>Previous</button><button type="button" className="btn btn-ghost" disabled={busy||rows.length<25||page===10000} onClick={()=>setPage(n=>n+1)}>Next</button></>}
 <SecureRecoveryQueue onOpened={load}/><AdminSettlementAppeals/>
 {decision&&<Dialog title="Record dispute decision" busy={busy} onClose={()=>setDecision(null)}><p>{decision.action==='refund_no_transfer'?'Only propose a refund after investigating and verifying that no item transfer occurred. No previous releases can be reversed.':decision.action==='terminate_mutual'?'Both participants must consent. Preserve prior rental releases, refund all remaining confirmed held funds including deposit, close unpaid obligations, and record any unresolved physical return concern. This is not a legal waiver.':decision.action==='resume'?'Propose removing the active hold so ordinary verified rental actions can resume.':decision.action==='approved'?'Confirm the reviewed recovery action. All operations remain simulated.':'Return the case to investigation; preserve previous evidence and decisions.'}</p><div className="field"><label htmlFor="dispute-admin-reason">Document findings and justification</label><textarea id="dispute-admin-reason" maxLength={2000} value={reason} onChange={e=>setReason(e.target.value)} disabled={busy}/></div>{error&&<p role="alert" className="form-error">{error}</p>}<button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>setDecision(null)}>Cancel</button><button type="button" className="btn btn-primary" disabled={busy} onClick={confirm}>Record</button></Dialog>}
 </div></section>
}
