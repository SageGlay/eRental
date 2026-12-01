import {useCallback,useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabaseClient.js'
import {CASE_CATEGORIES,caseNote} from '../lib/secureDispute.js'
import Dialog from './Dialog.jsx'
export default function SecureRecoveryQueue({onOpened}){
 const [rows,setRows]=useState(null),[page,setPage]=useState(0),[error,setError]=useState(''),[chosen,setChosen]=useState(null),[note,setNote]=useState(''),[category,setCategory]=useState('other'),[busy,setBusy]=useState(false)
 const active=useRef(null),write=useRef(null)
 const load=useCallback(async()=>{
  active.current?.abort();const c=new AbortController();active.current=c;setRows(null)
  const timer=setTimeout(()=>c.abort(),15000)
  try{const {data,error}=await supabase.rpc('secure_recovery_queue',{p_page:page}).abortSignal(c.signal);if(error||!Array.isArray(data)||data.length>25)throw Error('Unavailable');if(active.current===c)setRows(data)}
  catch{if(active.current===c)setError('Recovery queue unavailable.')}
  finally{clearTimeout(timer);if(active.current===c)active.current=null}
 },[page])
 useEffect(()=>{load();return()=>{active.current?.abort();active.current=null;write.current?.abort();write.current=null}},[load])
 async function open(){
  if(!chosen||write.current)return
  let text;try{text=caseNote(note)}catch(e){setError(e.message);return}
  const c=new AbortController();write.current=c;setBusy(true);setError('');const timer=setTimeout(()=>c.abort(),15000)
  try{
   const {error}=await supabase.rpc('open_secure_admin_case',{p_booking:chosen.booking_id,p_case:chosen.caseId,p_category:category,p_note:text}).abortSignal(c.signal)
   if(error)throw error
   if(write.current===c){setChosen(null);await load();onOpened?.()}
  }catch{if(write.current===c){setError('Case creation not confirmed. Refresh both queues before retrying.');setChosen(null);await load();onOpened?.()}}
  finally{clearTimeout(timer);if(write.current===c){write.current=null;setBusy(false)}}
 }
 return <section aria-label="Recovery triage"><h2>Transactions needing investigation</h2><p>These signals do not establish fault. Uncertain checkout references require a trusted sandbox operator to reconcile them; no administrator can mark them funded.</p><button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>{setError('');load()}}>Refresh recovery queue</button>{error&&!chosen&&<p role="alert">{error}</p>}
 {rows&&<><p>Page {page+1}</p>{!rows.length?<p>No flagged transactions on this page.</p>:<ul className="moderation-queue">{rows.map(r=><li key={r.booking_id} className="moderation-card"><div className="moderation-card__content"><h3>{r.title||'Rental listing'}</h3><p>{r.held?'Release hold · ':''}{r.cancellation_requested?'Cancellation requested · ':''}{r.handover_unverified?'Handover unverified · ':''}{r.return_unverified?'Return unverified · ':''}{r.overdue} overdue · {r.failed} failed · {r.balanced?'Source records consistent':'Reconciliation required'}</p>{r.stale_attempts.map(a=><p key={a.id} style={{overflowWrap:'anywhere'}}>Pending checkout reference: {a.id}</p>)}<button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>{setChosen({...r,caseId:crypto.randomUUID()});setNote('');setCategory(r.return_unverified?'nonreturn':r.overdue?'overdue_installment':r.stale_attempts.length||r.failed?'failed_checkout':r.handover_unverified?'handover':'other');setError('')}}>Open investigation</button></div></li>)}</ul>}
 <button type="button" className="btn btn-ghost" disabled={busy||page===0} onClick={()=>setPage(n=>n-1)}>Previous</button><button type="button" className="btn btn-ghost" disabled={busy||rows.length<25||page===10000} onClick={()=>setPage(n=>n+1)}>Next</button></>}
 {chosen&&<Dialog title="Open administrative investigation" busy={busy} onClose={()=>setChosen(null)}><p>Opening this case freezes remaining releases and new checkout attempts; both participants will be notified.</p><div className="field"><label htmlFor="recovery-category">Case category</label><select id="recovery-category" value={category} onChange={e=>setCategory(e.target.value)} disabled={busy}>{Object.entries(CASE_CATEGORIES).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></div><div className="field"><label htmlFor="recovery-note">Reason for investigation</label><textarea id="recovery-note" value={note} onChange={e=>setNote(e.target.value)} maxLength={2000} disabled={busy}/></div>{error&&<p role="alert">{error}</p>}<button className="btn btn-ghost" type="button" disabled={busy} onClick={()=>setChosen(null)}>Cancel</button><button className="btn btn-primary" type="button" disabled={busy} onClick={open}>Open case</button></Dialog>}
 </section>
}
