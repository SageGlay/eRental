import {useCallback,useEffect,useRef,useState} from 'react'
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
 const [page,setPage]=useState(0),[state,setState]=useState(null)
 const [decision,setDecision]=useState(null),[reason,setReason]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[feedback,setFeedback]=useState('')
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
  const c=new AbortController();write.current=c;setBusy(true);setError('');setFeedback('');const timer=setTimeout(()=>c.abort(),15000)
  try{
   const {h,kind,o}=decision
   const {error}=await supabase.rpc(kind==='release'?'release_secure_installment':'review_secure_handover',kind==='release'?{p_booking:h.booking_id,p_obligation:o.id,p_evidence:h.id,p_reason:note}:{p_booking:h.booking_id,p_evidence:h.id,p_decision:kind,p_reason:note}).abortSignal(c.signal)
   if(error)throw error
   if(write.current===c){setDecision(null);setFeedback('Sandbox decision recorded. No real money transferred.');await load()}
  }catch{if(write.current===c){setDecision(null);setError('Decision not confirmed. Check the refreshed queue before retrying.');await load()}}
  finally{clearTimeout(timer);if(write.current===c){write.current=null;setBusy(false)}}
 }
 return <section className="container page moderation-workspace"><AdminNavigation/><div className="moderation-workspace__body">
  <PageHeading title="Handover verification"><p>Review both-party evidence and record simulated rental releases. Deposit releases are not available.</p></PageHeading>
  <button className="btn btn-ghost" type="button" disabled={!state||busy} onClick={load}>Refresh queue</button>
  {feedback&&<p role="status" className="form-success">{feedback}</p>}{error&&!decision&&<p role="alert" className="form-error">{error}</p>}
  {!state?<p role="status">Loading evidence…</p>:state.failed?<p role="alert">Evidence queue unavailable. Check your access and refresh.</p>:<>
   <p role="status">Page {page+1}</p>{!state.rows.length?<p>No submissions on this page.</p>:<ul className="moderation-queue">{state.rows.map(h=><li key={h.id} className="moderation-card"><div className="moderation-card__content">
   <h3>{h.title||'Rental listing'}</h3><p>{formatDate(h.start_date)} – {formatDate(h.end_date)}</p><p>Condition: {CONDITIONS[h.condition]||h.condition}</p><p>{h.notes}</p>
   <p>Renter acknowledgment: {new Date(h.renter_ack_at).toLocaleString('en-PH',{timeZone:'Asia/Manila'})}</p><p>Owner confirmation: {new Date(h.owner_confirmed_at).toLocaleString('en-PH',{timeZone:'Asia/Manila'})}</p><PrivateHandoverPhoto path={h.photo_path}/>
   <p>{h.review_status==='approved'?'Approved handover':'Awaiting review'}</p>
   {h.frozen&&<p role="status">Release frozen: {h.hold_reason}</p>}
   {h.review_status==='pending'&&<><p>Initial rental amount: {h.due_releases.find(o=>o.installment_no===1)?formatPrice(h.due_releases.find(o=>o.installment_no===1).amount_centavos/100):'Requires reconciliation'}. Deposit stays held.</p><button type="button" className="btn btn-primary" disabled={busy||h.frozen||!h.due_releases.some(o=>o.installment_no===1)} onClick={()=>choose(h,'approved')}>Approve and record initial release</button><button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>choose(h,'rejected')}>Reject evidence</button></>}
   {h.review_status==='approved'&&!h.frozen&&h.due_releases.length>0&&<><p>Next eligible funded installment: {formatPrice(h.due_releases[0].amount_centavos/100)} · Due {formatDate(h.due_releases[0].due_date)}</p><button type="button" className="btn btn-primary" disabled={busy} onClick={()=>choose(h,'release',h.due_releases[0])}>Record installment release</button></>}</div></li>)}</ul>}
   <button type="button" className="btn btn-ghost" disabled={!page} onClick={()=>setPage(n=>n-1)}>Previous page</button><button type="button" className="btn btn-ghost" disabled={state.rows.length<25||page===10000} onClick={()=>setPage(n=>n+1)}>Next page</button>
  </>}
  {decision&&<Dialog title="Confirm administrative decision" busy={busy} onClose={()=>setDecision(null)}><p>{decision.kind==='approved'?'Approve evidence and record the initial rental release in the sandbox. The deposit remains held.':decision.kind==='rejected'?'Reject this evidence version without releasing funds. Both participants must acknowledge any new submission.':'Record the selected due installment release in the sandbox: '+formatPrice(decision.o.amount_centavos/100)}</p><div className="field"><label htmlFor="handover-review-reason">Decision reason (required)</label><textarea id="handover-review-reason" maxLength={1000} value={reason} disabled={busy} onChange={e=>setReason(e.target.value)}/></div>{error&&<p role="alert" className="form-error">{error}</p>}<button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>setDecision(null)}>Cancel</button><button type="button" className="btn btn-primary" disabled={busy} onClick={confirm}>Record decision</button></Dialog>}
 </div></section>
}
