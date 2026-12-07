import {useEffect,useRef,useState} from 'react'
import {useAuth} from '../context/AuthContext.jsx'
import {supabase} from '../lib/supabaseClient.js'
import {caseNote} from '../lib/secureDispute.js'
import Dialog from './Dialog.jsx'
import SecureTransactionAudit from './SecureTransactionAudit.jsx'
const statusLabel={pending:'Pending independent review',upheld:'Original settlement upheld',external_review_required:'External review required'}
function useReviewRows(bookingId,page){
 const [state,setState]=useState(null),[revision,setRevision]=useState(0)
 useEffect(()=>{
  let alive=true;const c=new AbortController(),timer=setTimeout(()=>c.abort(),15000)
  setState(null)
  ;(async()=>{try{
   const q=bookingId?supabase.from('secure_settlement_appeals').select('id,applicant_id,statement,status,reason,created_at,reviewed_at').eq('booking_id',bookingId).order('created_at'):supabase.rpc('secure_settlement_appeal_queue',{p_page:page})
   const {data,error}=await q.abortSignal(c.signal)
   if(error||!Array.isArray(data)||data.length>(bookingId?2:26))throw Error('Unavailable')
   if(alive)setState({bookingId,page,rows:data})
  }catch{if(alive)setState({bookingId,page,failed:true})}finally{clearTimeout(timer)}})()
  return()=>{alive=false;clearTimeout(timer);c.abort()}
 },[bookingId,page,revision])
 return {state:state?.bookingId===bookingId&&state.page===page?state:null,refresh:()=>setRevision(n=>n+1)}
}
export default function SettlementAppeals({bookingId}){
 const {user}=useAuth()
 return user&&<Participant key={bookingId+'-'+user.id} bookingId={bookingId} actor={user.id}/>
}
function Participant({bookingId,actor}){
 const {state,refresh}=useReviewRows(bookingId,0)
 const [note,setNote]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('')
 const attempt=useRef(null),write=useRef(null)
 useEffect(()=>()=>{write.current?.abort();write.current=null},[])
 async function submit(e){
  e.preventDefault();if(write.current)return
  let text;try{text=caseNote(note)}catch(e){setError(e.message);return}
  if(attempt.current&&attempt.current.note!==text){setError('Previous request unresolved. Reload before changing the statement.');return}
  if(!attempt.current)attempt.current={id:crypto.randomUUID(),note:text}
  const c=new AbortController();write.current=c;setBusy(true);setError('');const timer=setTimeout(()=>c.abort(),15000)
  try{const {data,error}=await supabase.rpc('open_secure_settlement_appeal',{p_booking:bookingId,p_id:attempt.current.id,p_statement:text}).abortSignal(c.signal);if(error||data!==attempt.current.id)throw Error('Unconfirmed')
   if(write.current===c){attempt.current=null;setNote('');refresh()}
  }catch{if(write.current===c){setError('Request not confirmed. Refresh and check the recorded history.');refresh()}}
  finally{clearTimeout(timer);if(write.current===c){write.current=null;setBusy(false)}}
 }
 return <section className="availability-calendar" aria-label="Post-settlement reviews"><h2>Post-settlement review</h2><p>One review request per participant. A different administrator can uphold the settlement or document a concern for external review. This cannot reverse a payment or prove return of an item.</p><button type="button" className="btn btn-ghost" disabled={busy} onClick={refresh}>Refresh review history</button>{error&&<p role="alert" className="form-error">{error}</p>}
 {!state?<p role="status">Checking reviews…</p>:state.failed?<p role="alert">Review history unavailable.</p>:<>
 {state.rows.map(r=><article key={r.id}><h3>{r.applicant_id===actor?'Your request':'Other participant’s request'} · {statusLabel[r.status]}</h3><p className="prewrap">{r.statement}</p>{r.reason&&<p>Decision: {r.reason}</p>}</article>)}
 {!state.rows.some(r=>r.applicant_id===actor)&&<form onSubmit={submit}><fieldset disabled={busy}><legend>Request independent review</legend><div className="field"><label htmlFor="settlement-appeal-note">Concern and supporting record references</label><textarea id="settlement-appeal-note" required maxLength={2000} value={note} onChange={e=>setNote(e.target.value)}/></div><button className="btn btn-primary" type="submit">Record review request</button></fieldset></form>}
 </>}
 </section>
}
export function AdminSettlementAppeals(){
 const [page,setPage]=useState(0),[choice,setChoice]=useState(null),[reason,setReason]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('')
 const {state,refresh}=useReviewRows(null,page),write=useRef(null)
 useEffect(()=>()=>{write.current?.abort();write.current=null},[])
 async function confirm(){
  if(!choice||write.current)return
  let note;try{note=caseNote(reason)}catch(e){setError(e.message);return}
  const c=new AbortController();write.current=c;setBusy(true);setError('');const timer=setTimeout(()=>c.abort(),15000)
  try{const {error}=await supabase.rpc('review_secure_settlement_appeal',{p_id:choice.id,p_decision:choice.decision,p_reason:note}).abortSignal(c.signal);if(error)throw error;if(write.current===c){setChoice(null);refresh()}}
  catch{if(write.current===c){setChoice(null);setError('Decision not confirmed. Check refreshed records.');refresh()}}
  finally{clearTimeout(timer);if(write.current===c){write.current=null;setBusy(false)}}
 }
 function choose(r,decision){setError('');setReason('');setChoice({id:r.id,decision})}
 return <section className="admin-transaction-panel" aria-label="Post-settlement review queue"><div className="admin-transaction-panel__header"><div><h2>Post-settlement reviews</h2><p>Only independent administrators who did not participate in the rental or its previous settlement/dispute decisions can review these requests. No financial changes are authorized.</p></div><button className="btn" type="button" disabled={busy} onClick={refresh}>Refresh review queue</button></div>{error&&!choice&&<p role="alert">{error}</p>}
 {!state?<p className="admin-transaction-panel__empty" role="status">Checking queue…</p>:state.failed?<p role="alert">Review queue unavailable.</p>:<>
 {state.rows.length?<ul className="moderation-queue">{state.rows.slice(0,25).map(r=><li className="moderation-card" key={r.id}><div className="moderation-card__content"><div className="admin-record-head"><h3>{r.title||'Rental listing'}</h3><span className="admin-record-status admin-record-status--neutral">{r.outcome}</span></div><p className="prewrap">{r.statement}</p><details className="admin-record-details"><summary>Transaction audit</summary><SecureTransactionAudit bookingId={r.booking_id}/></details><div className="admin-record-actions"><button type="button" className="btn" disabled={busy} onClick={()=>choose(r,'upheld')}>Uphold original settlement</button><button type="button" className="btn" disabled={busy} onClick={()=>choose(r,'external_review_required')}>Document external review required</button></div></div></li>)}</ul>:<p className="admin-transaction-panel__empty">No independently reviewable requests on this page.</p>}
 <nav className="admin-queue-pagination" aria-label="Settlement review pages"><button type="button" className="btn btn-small" disabled={busy||page===0} onClick={()=>setPage(n=>n-1)}>Previous</button><span role="status">Page {page+1}</span><button type="button" className="btn btn-small" disabled={busy||state.rows.length<26||page===10000} onClick={()=>setPage(n=>n+1)}>Next</button></nav>
 </>}
 {choice&&<Dialog title="Record independent review" busy={busy} onClose={()=>setChoice(null)}><p>This records findings only. Original ledger events remain intact.</p><div className="field"><label htmlFor="settlement-review-reason">Findings and next steps</label><textarea id="settlement-review-reason" maxLength={2000} value={reason} disabled={busy} onChange={e=>setReason(e.target.value)}/></div>{error&&<p role="alert">{error}</p>}<button className="btn btn-ghost" type="button" disabled={busy} onClick={()=>setChoice(null)}>Cancel</button><button type="button" className="btn btn-primary" disabled={busy} onClick={confirm}>Record review</button></Dialog>}
 </section>
}
