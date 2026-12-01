import {useCallback,useEffect,useRef,useState} from 'react'
import {useAuth} from '../context/AuthContext.jsx'
import {supabase} from '../lib/supabaseClient.js'
import {CASE_CATEGORIES,DISPUTE_BUCKET,caseNote} from '../lib/secureDispute.js'
import {validateHandoverPhoto,handoverPath} from '../lib/secureHandover.js'
import PrivateHandoverPhoto from './PrivateHandoverPhoto.jsx'
export function DisputeHistory({row}){
 const statements=row.secure_dispute_statements||[],proposals=row.secure_dispute_proposals||[]
 return <div><p><strong>{CASE_CATEGORIES[row.category]||row.category}</strong> · {row.status}</p>
 {statements.map(s=><article key={s.id}><p>{s.kind} · {new Date(s.created_at).toLocaleString('en-PH',{timeZone:'Asia/Manila'})}</p><p className="prewrap">{s.note}</p>{s.photo_path&&<PrivateHandoverPhoto path={s.photo_path} bucket={DISPUTE_BUCKET} alt="Private dispute evidence"/>}</article>)}
 {proposals.map(p=>{const r=Array.isArray(p.secure_dispute_reviews)?p.secure_dispute_reviews[0]:p.secure_dispute_reviews;return <article key={p.id}><p><strong>{p.action==='resume'?'Resume normal rental workflow':p.action==='terminate_mutual'?'Negotiated closure — refund remaining held funds':'Refund all held funds — no transfer'}</strong></p><p>{p.reason}</p>{p.action==='terminate_mutual'&&<p>Participant consents: {p.secure_termination_consents?.length||0}/2. Earlier releases remain unchanged; unfunded obligations close; all unreleased funding refunded. No legal waiver or claim of physical return.</p>}<p>Review no earlier than {new Date(p.review_after).toLocaleString('en-PH',{timeZone:'Asia/Manila'})}</p>{r&&<p>Second review: {r.decision} — {r.reason}</p>}</article>})}
 </div>
}
export default function SecureDispute({booking,closed,onProgress}){
 const {user}=useAuth()
 const [rows,setRows]=useState(null),[error,setError]=useState(''),[note,setNote]=useState(''),[category,setCategory]=useState('other'),[file,setFile]=useState(null),[busy,setBusy]=useState(false)
 const active=useRef(null),write=useRef(null),draft=useRef(null)
 const load=useCallback(async()=>{
  active.current?.abort();const c=new AbortController();active.current=c;setRows(null)
  const timer=setTimeout(()=>c.abort(),15000)
  try{const {data,error}=await supabase.from('secure_dispute_cases').select('*,secure_dispute_statements(*),secure_dispute_proposals(*,secure_dispute_reviews(*),secure_termination_consents(participant_id,consented_at))').eq('booking_id',booking.id).order('opened_at',{ascending:false}).abortSignal(c.signal)
   if(error||!Array.isArray(data))throw Error('Unavailable')
   if(active.current===c)setRows(data)
  }catch{if(active.current===c)setError('Dispute history unavailable. Refresh to retry.')}
  finally{clearTimeout(timer);if(active.current===c)active.current=null}
 },[booking.id])
 useEffect(()=>{load();return()=>{active.current?.abort();active.current=null;write.current?.abort();write.current=null}},[load])
 useEffect(()=>{onProgress?.(rows)},[rows,onProgress])
 const current=rows?.find(r=>r.status!=='resolved')
 const proposal=current?.status==='proposed'?current.secure_dispute_proposals?.find(p=>p.action==='terminate_mutual'&&!p.secure_dispute_reviews?.length&&!p.secure_dispute_reviews?.decision):null
 async function consent(){
  if(write.current||!proposal)return
  const c=new AbortController();write.current=c;setBusy(true);setError('');const timer=setTimeout(()=>c.abort(),15000)
  try{const {error}=await supabase.rpc('consent_secure_termination',{p_proposal:proposal.id}).abortSignal(c.signal);if(error)throw error;if(write.current===c)await load()}catch{if(write.current===c){setError('Consent not confirmed. Refresh the case before retrying.');await load()}}finally{clearTimeout(timer);if(write.current===c){write.current=null;setBusy(false)}}
 }
 async function submit(e){
  e.preventDefault();if(write.current)return
  const c=new AbortController();write.current=c;setBusy(true);setError('')
  let timer,storageTimer
  try{
   const text=caseNote(note),kind=current?.status==='proposed'||current?.status==='appealed'?'appeal':'statement'
   if(file&&!current)throw Error('Open the case first, then attach evidence.')
   if(file)await validateHandoverPhoto(file)
   const identity=current?.id||booking.id
   if(draft.current&&(draft.current.identity!==identity||draft.current.text!==text||draft.current.file!==file||draft.current.category!==category))throw Error('Previous request unresolved. Reload before changing your statement.')
   if(!draft.current)draft.current={id:crypto.randomUUID(),identity,text,file,category}
   const d=draft.current
   if(file){try{await Promise.race([supabase.storage.from(DISPUTE_BUCKET).upload(handoverPath(current.id,d.id),file,{contentType:'image/jpeg',upsert:false}),new Promise((_,reject)=>{storageTimer=setTimeout(()=>reject(Error('timeout')),15000)})])}catch{/* Stable path checked by RPC. */}}
   if(write.current!==c)return
   timer=setTimeout(()=>c.abort(),15000)
   const {error}=await supabase.rpc(current?'add_secure_dispute_statement':'open_secure_dispute',current?{p_case:current.id,p_statement:d.id,p_kind:kind,p_note:text,p_photo:Boolean(file)}:{p_booking:booking.id,p_case:d.id,p_category:category,p_note:text}).abortSignal(c.signal)
   if(error)throw error
   if(write.current===c){draft.current=null;setNote('');setFile(null);await load()}
  }catch(e){if(write.current===c){setError('Statement not confirmed. '+(e.message||'Refresh before retrying.'));await load()}}
  finally{clearTimeout(timer);clearTimeout(storageTimer);if(write.current===c){write.current=null;setBusy(false)}}
 }
 return <section className="availability-calendar" aria-label="Transaction disputes"><h2>Transaction disputes</h2><p>Opening a case freezes remaining rental releases and new checkout attempts. Previous releases are not reversed. Any new evidence after a proposed decision requires renewed review.</p>
  {error&&<p role="alert" className="form-error">{error}</p>}<button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>{setError('');load()}}>Refresh disputes</button>
  {rows&&rows.map(row=><article key={row.id}><DisputeHistory row={row}/></article>)}
  {proposal&&!closed&&!proposal.secure_termination_consents?.some(x=>x.participant_id===user?.id)&&<div><p>By consenting, you agree to close this simulated rental, preserve prior releases and refund all remaining held funds (including deposit). This does not establish return of the item or waive external rights. You can submit an appeal before approval.</p><button type="button" className="btn btn-ghost" disabled={busy} onClick={consent}>Consent to this negotiated closure</button></div>}
  {rows&&!closed&&booking.status==='accepted'&&<form onSubmit={submit}><fieldset disabled={busy}><legend>{current?current.status==='proposed'||current.status==='appealed'?'Appeal or submit additional evidence':'Add supporting evidence':'Open a dispute'}</legend>
   {!current&&<div className="field"><label htmlFor="dispute-category">Problem</label><select id="dispute-category" value={category} onChange={e=>setCategory(e.target.value)}>{Object.entries(CASE_CATEGORIES).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></div>}
   <div className="field"><label htmlFor="dispute-note">Statement (required)</label><textarea id="dispute-note" value={note} onChange={e=>setNote(e.target.value)} maxLength={2000} required/></div>
   {current&&<div className="field"><label htmlFor="dispute-photo">Optional private JPEG, up to 5 MB</label><input key={file?'selected':'empty'} id="dispute-photo" type="file" accept="image/jpeg" onChange={e=>setFile(e.target.files?.[0]||null)}/>{file&&<p>{file.name}</p>}</div>}
   <button className="btn btn-primary" type="submit">{busy?'Recording…':current?'Submit statement':'Open case and freeze releases'}</button></fieldset></form>}
 </section>
}
