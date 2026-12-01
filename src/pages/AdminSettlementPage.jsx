import {useCallback,useEffect,useRef,useState} from 'react'
import {useAuth} from '../context/AuthContext.jsx'
import {supabase} from '../lib/supabaseClient.js'
import {formatPrice,formatDate} from '../lib/format.js'
import {CONDITIONS} from '../lib/rentalAgreement.js'
import {RETURN_BUCKET,deductionAmount} from '../lib/secureSettlement.js'
import {reviewReason} from '../lib/secureRelease.js'
import AdminNavigation from '../components/AdminNavigation.jsx'
import PageHeading from '../components/PageHeading.jsx'
import Dialog from '../components/Dialog.jsx'
import PrivateHandoverPhoto from '../components/PrivateHandoverPhoto.jsx'
import '../styles/admin-reports.css'
const money=n=>formatPrice(Number(n)/100)
export default function AdminSettlementPage(){
 const {user}=useAuth();return user&&<Queue key={user.id}/>
}
function Queue(){
 const [page,setPage]=useState(0),[state,setState]=useState(null),[decision,setDecision]=useState(null),[amount,setAmount]=useState('0'),[reason,setReason]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[feedback,setFeedback]=useState('')
 const active=useRef(null),write=useRef(null)
 const load=useCallback(async()=>{
  active.current?.abort();const c=new AbortController();active.current=c;setState(null)
  const timer=setTimeout(()=>c.abort(),15000)
  try{const {data,error}=await supabase.rpc('secure_settlement_queue',{p_page:page}).abortSignal(c.signal);if(error||!Array.isArray(data)||data.length>25)throw Error('Unavailable');if(active.current===c)setState({rows:data})}
  catch{if(active.current===c)setState({failed:true})}
  finally{clearTimeout(timer);if(active.current===c)active.current=null}
 },[page])
 useEffect(()=>{load();return()=>{active.current?.abort();active.current=null;write.current?.abort();write.current=null}},[load])
 function choose(row,outcome){setDecision({row,outcome});setAmount('0');setReason('');setError('')}
 async function confirm(){
  if(!decision||write.current)return
  let note,deduction
  try{note=reviewReason(reason);deduction=decision.outcome==='cancelled'?0:deductionAmount(amount,decision.row.return_record)}catch(e){setError(e.message);return}
  const c=new AbortController();write.current=c;setBusy(true);setError('');setFeedback('');const timer=setTimeout(()=>c.abort(),15000)
  try{
   const {error}=await supabase.rpc('finalize_secure_transaction',{p_booking:decision.row.booking_id,p_outcome:decision.outcome,p_deduction:deduction,p_reason:note}).abortSignal(c.signal)
   if(error)throw error
   if(write.current===c){setDecision(null);setFeedback('Simulated settlement recorded. No real money transferred.');await load()}
  }catch{if(write.current===c){setDecision(null);setError('Settlement not confirmed. Check the queue and outstanding payment or evidence requirements.');await load()}}
  finally{clearTimeout(timer);if(write.current===c){write.current=null;setBusy(false)}}
 }
 return <section className="container page moderation-workspace"><AdminNavigation/><div className="moderation-workspace__body"><PageHeading title="Return and refund review"><p>Review return evidence or mutual pre-handover cancellation. All settlement entries are simulated.</p></PageHeading>
  <button type="button" className="btn btn-ghost" disabled={busy||!state} onClick={load}>Refresh queue</button>
  {feedback&&<p role="status" className="form-success">{feedback}</p>}{error&&!decision&&<p role="alert" className="form-error">{error}</p>}
  {!state?<p role="status">Loading cases…</p>:state.failed?<p role="alert">Queue unavailable.</p>:<>
   <p role="status">Page {page+1}</p>{!state.rows.length?<p>No cases on this page.</p>:<ul className="moderation-queue">{state.rows.map(row=><li key={row.booking_id} className="moderation-card"><div className="moderation-card__content">
    <h3>{row.title||'Rental listing'}</h3><p>Rental end: {formatDate(row.end_date)}</p><p>Funded: {money(row.funded)} · Rent released: {money(row.released)} · Held before settlement: {money(row.funded-row.released)}</p>
    {row.pending_attempts>0&&<p>Unresolved checkout attempts: {row.pending_attempts}. Reconciliation required.</p>}
    {row.hold_reason&&<p>Release hold: {row.hold_reason}</p>}
    {row.return_record&&<>{row.original_handover&&<section><h4>Original handover</h4><p>{CONDITIONS[row.original_handover.condition]||row.original_handover.condition} · {row.original_handover.notes}</p><PrivateHandoverPhoto path={row.original_handover.photo_path}/></section>}<h4>Return evidence</h4><p>Return condition: {CONDITIONS[row.return_record.condition]||row.return_record.condition}</p><p>{row.return_record.notes}</p><PrivateHandoverPhoto path={row.return_record.photo_path} bucket={RETURN_BUCKET} alt="Submitted condition of the returned item"/>
     <p>Proposed deduction: {money(row.return_record.claim_centavos)} · {row.return_record.claim_reason||'No damage claim'}</p><p>Renter: {row.return_record.renter_response} · {row.return_record.response_note||'No additional note'}</p><p>All rental obligations must have been funded and released. A disputed claim permits only full deposit refund.</p>
     <button className="btn btn-primary" type="button" disabled={busy||row.pending_attempts>0} onClick={()=>choose(row,'completed')}>Review return settlement</button></>}
    {row.cancellation?.confirmed_at&&<><p>Mutual no-transfer cancellation: {row.cancellation.reason}</p><button className="btn btn-primary" type="button" disabled={busy||row.pending_attempts>0} onClick={()=>choose(row,'cancelled')}>Review full refund and cancellation</button></>}
   </div></li>)}</ul>}
   <button className="btn btn-ghost" type="button" disabled={busy||page===0} onClick={()=>setPage(n=>n-1)}>Previous page</button><button className="btn btn-ghost" type="button" disabled={busy||state.rows.length<25||page===10000} onClick={()=>setPage(n=>n+1)}>Next page</button>
  </>}
  {decision&&<Dialog title="Confirm final sandbox settlement" busy={busy} onClose={()=>setDecision(null)}><p>{decision.outcome==='cancelled'?'Refund all funded obligations, provided no handover or payout occurred.':'Complete the rental and settle the held deposit. Existing rental releases remain unchanged.'}</p>
   {decision.outcome==='completed'&&<div className="field"><label htmlFor="settlement-deduction">Approved deduction (PHP, zero for full refund)</label><input id="settlement-deduction" type="number" min="0" max={decision.row.return_record.renter_response==='accept'?Number(decision.row.return_record.claim_centavos)/100:0} step=".01" value={amount} disabled={busy||decision.row.return_record.renter_response!=='accept'} onChange={e=>setAmount(e.target.value)}/></div>}
   <div className="field"><label htmlFor="settlement-reason">Administrative decision reason</label><textarea id="settlement-reason" value={reason} maxLength={1000} disabled={busy} onChange={e=>setReason(e.target.value)}/></div>{error&&<p role="alert" className="form-error">{error}</p>}
   <button className="btn btn-ghost" type="button" disabled={busy} onClick={()=>setDecision(null)}>Cancel</button><button className="btn btn-primary" type="button" disabled={busy} onClick={confirm}>Finalize simulated settlement</button>
  </Dialog>}
 </div></section>
}
