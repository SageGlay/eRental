import {useCallback,useEffect,useRef,useState} from 'react'
import {useAuth} from '../context/AuthContext.jsx'
import {supabase} from '../lib/supabaseClient.js'
import {CASE_CATEGORIES,DISPUTE_BUCKET,caseNote} from '../lib/secureDispute.js'
import {validateHandoverPhoto,handoverPath} from '../lib/secureHandover.js'
import PrivateHandoverPhoto from './PrivateHandoverPhoto.jsx'
import RentalDisclosure from './RentalDisclosure.jsx'
import {useLocale} from '../context/LocaleContext.jsx'
import {rentalText} from '../lib/rentalRecordCopy.js'
export function DisputeHistory({row}){
 const statements=row.secure_dispute_statements||[],proposals=row.secure_dispute_proposals||[]
 return <div><p><strong>{CASE_CATEGORIES[row.category]||row.category}</strong> · {row.status}</p>
 {statements.map(s=><article key={s.id}><p>{s.kind} · {new Date(s.created_at).toLocaleString('en-PH',{timeZone:'Asia/Manila'})}</p><p className="prewrap">{s.note}</p>{s.photo_path&&<PrivateHandoverPhoto path={s.photo_path} bucket={DISPUTE_BUCKET} alt="Private dispute evidence"/>}</article>)}
 {proposals.map(p=>{const r=Array.isArray(p.secure_dispute_reviews)?p.secure_dispute_reviews[0]:p.secure_dispute_reviews;return <article key={p.id}><p><strong>{p.action==='resume'?'Resume normal rental workflow':p.action==='terminate_mutual'?'Negotiated closure — refund remaining held funds':'Refund all held funds — no transfer'}</strong></p><p>{p.reason}</p>{p.action==='terminate_mutual'&&<p>Participant consents: {p.secure_termination_consents?.length||0}/2. Earlier releases remain unchanged; unfunded obligations close; all unreleased funding refunded. No legal waiver or claim of physical return.</p>}<p>Review no earlier than {new Date(p.review_after).toLocaleString('en-PH',{timeZone:'Asia/Manila'})}</p>{r&&<p>Second review: {r.decision} — {r.reason}</p>}</article>})}
 </div>
}
export default function SecureDispute({booking,closed,onProgress}){
 const {user}=useAuth()
 const {locale}=useLocale()
 const tr=message=>rentalText(locale,message)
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
   if(draft.current&&(draft.current.text!==text||draft.current.file!==file||draft.current.category!==category)){
    setError('Retry the previous statement before editing it.')
    return
   }
   if(file){
    if(!current){setError('Open the case before attaching evidence.');return}
    try{await validateHandoverPhoto(file)}catch{setError('Choose a valid JPEG up to 5 MB.');return}
   }
   if(!draft.current)draft.current={id:crypto.randomUUID(),caseId:current?.id,text,file,category,kind}
   const d=draft.current
   if(file){try{await Promise.race([supabase.storage.from(DISPUTE_BUCKET).upload(handoverPath(d.caseId,d.id),file,{contentType:'image/jpeg',cacheControl:'0',upsert:false}),new Promise((_,reject)=>{storageTimer=setTimeout(()=>reject(Error('timeout')),15000)})])}catch{/* Stable path checked by RPC. */}}
   if(write.current!==c)return
   timer=setTimeout(()=>c.abort(),15000)
   const {error}=await supabase.rpc(d.caseId?'add_secure_dispute_statement':'open_secure_dispute',d.caseId?{p_case:d.caseId,p_statement:d.id,p_kind:d.kind,p_note:d.text,p_photo:Boolean(file)}:{p_booking:booking.id,p_case:d.id,p_category:d.category,p_note:d.text}).abortSignal(c.signal)
   if(error)throw error
   if(write.current===c){draft.current=null;setNote('');setFile(null);await load()}
  }catch(e){if(write.current===c){
   if(e.code==='P4091'){
    draft.current=null
    setError('A case is already open. Review it and submit your statement there.')
   }else{
    setError(draft.current?'Statement not confirmed. Retry with the same details.':'Enter a statement of up to 2,000 characters.')
   }
   await load()
  }}
  finally{clearTimeout(timer);clearTimeout(storageTimer);if(write.current===c){write.current=null;setBusy(false)}}
 }
 const resolved=rows?.filter(row=>row.status==='resolved')||[]
 const form=rows&&!closed&&booking.status==='accepted'&&(
  <form onSubmit={submit}>
   <fieldset disabled={busy}>
    {current&&<legend>{tr(current.status==='proposed'||current.status==='appealed'?'Appeal or submit additional evidence':'Add supporting evidence')}</legend>}
    {!current&&<div className="field"><label htmlFor="dispute-category">{tr('Problem')}</label><select id="dispute-category" value={category} onChange={e=>setCategory(e.target.value)}>{Object.entries(CASE_CATEGORIES).map(([k,v])=><option key={k} value={k}>{tr(v)}</option>)}</select></div>}
    <div className="field"><label htmlFor="dispute-note">{tr('Statement (required)')}</label><textarea id="dispute-note" value={note} onChange={e=>setNote(e.target.value)} maxLength={2000} required/></div>
    {current&&<div className="field"><label htmlFor="dispute-photo">{tr('Optional private JPEG, up to 5 MB')}</label><input key={file?'selected':'empty'} id="dispute-photo" type="file" accept="image/jpeg" onChange={e=>setFile(e.target.files?.[0]||null)}/>{file&&<p>{file.name}</p>}</div>}
    <button className="btn btn-primary" type="submit">{tr(busy?'Recording…':current?'Submit statement':'Open case and freeze releases')}</button>
   </fieldset>
  </form>
 )
 return <section className="rental-section" aria-labelledby="rental-disputes-heading">
  <header className="rental-section__heading">
   <h2 id="rental-disputes-heading">{tr('Transaction disputes')}</h2>
   <button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>{setError('');load()}}>{tr('Refresh disputes')}</button>
  </header>
  {error&&<p role="alert" className="form-error">{tr(error)}</p>}
  {!rows&&!error&&<p role="status">{tr('Checking disputes…')}</p>}
  <p>{tr('Opening a case freezes remaining releases and new checkout attempts. Previous releases remain recorded. New evidence after a proposed decision requires another review.')}</p>
  {rows&&!closed&&booking.status==='accepted'&&<RentalDisclosure label={tr('Cancellation, no-show or early end')}>
   <ul>
    <li><a href="#rental-return-heading">{tr('Pre-handover cancellation')}</a>. {tr('If the item never changed hands and both participants agree, request cancellation and wait for refund review.')}</li>
    <li>{tr('If someone missed the handover or the item has not been returned, report what happened and when. Add supporting evidence to the case after it opens.')}</li>
    <li>{tr('To request an early end after handover, explain the request in a case. Negotiated closure requires both participants to accept the same proposal and a second administrator to approve it.')}</li>
   </ul>
  </RentalDisclosure>}
  {current&&<p className="rental-workspace__warning" role="status">{tr('Dispute under review')}</p>}
  {rows?.filter(row=>row.status!=='resolved').map(row=><article className="rental-agreement-version" key={row.id}><DisputeHistory row={row}/></article>)}
  {proposal&&!closed&&!proposal.secure_termination_consents?.some(x=>x.participant_id===user?.id)&&<div className="secure-agreement__review"><p>{tr('By consenting, you agree to close this simulated rental, preserve prior releases and refund all remaining held funds (including deposit). This does not establish return of the item or waive external rights. You can submit an appeal before approval.')}</p><button type="button" className="btn btn-ghost" disabled={busy} onClick={consent}>{tr('Consent to this negotiated closure')}</button></div>}
  {current?form:form&&<RentalDisclosure label={tr('Open a dispute')}>{form}</RentalDisclosure>}
  {resolved.length>0&&<RentalDisclosure label={`${tr('Past disputes')} (${resolved.length})`}><div className="rental-workspace__history">{resolved.map(row=><article className="rental-agreement-version" key={row.id}><DisputeHistory row={row}/></article>)}</div></RentalDisclosure>}
 </section>
}
