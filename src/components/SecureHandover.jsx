import {useCallback,useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabaseClient.js'
import {CONDITIONS} from '../lib/rentalAgreement.js'
import {HANDOVER_BUCKET,HANDOVER_CODE,validateHandoverPhoto,handoverStatus,handoverPath,handoverEligibilityNotice} from '../lib/secureHandover.js'
import {formatDate} from '../lib/format.js'
import {useHandoverEligibility} from '../hooks/useHandoverEligibility.js'
import Dialog from './Dialog.jsx'
import {evidenceState,reviewReason} from '../lib/secureRelease.js'
import PrivateHandoverPhoto from './PrivateHandoverPhoto.jsx'
import EvidenceDraftPreview from './EvidenceDraftPreview.jsx'
import {useLocale} from '../context/LocaleContext.jsx'
import {rentalText} from '../lib/rentalRecordCopy.js'
import RentalDisclosure from './RentalDisclosure.jsx'
import RentalInspection, { RentalEvidenceProvenance } from './RentalInspection.jsx'
import '../styles/secure-agreement.css'
const labels={not_submitted:'No evidence submitted',awaiting_renter:'Awaiting renter acknowledgment',awaiting_owner:'Awaiting owner code confirmation',awaiting_admin:'Awaiting administrator review'}
export default function SecureHandover({booking,owner,ready,onProgress}){
 const {locale}=useLocale()
 const tr=message=>rentalText(locale,message)
 const id=booking.id
 const [eligibility,refreshEligibility]=useHandoverEligibility(id)
 const [state,setState]=useState(null),[error,setError]=useState(''),[notice,setNotice]=useState('')
 const [holdReason,setHoldReason]=useState('')
 const [file,setFile]=useState(null),[condition,setCondition]=useState('good'),[notes,setNotes]=useState('')
 const [code,setCode]=useState(''),[issued,setIssued]=useState(null),[decision,setDecision]=useState(null),[busy,setBusy]=useState(false)
 const active=useRef(null),write=useRef(null),upload=useRef(null),mounted=useRef(true),heading=useRef(null)
 const load=useCallback(async()=>{
  active.current?.abort();const c=new AbortController();active.current=c
  setState(null);const timer=setTimeout(()=>c.abort(),15000)
  try{
   const [e,h]=await Promise.all([
    supabase.from('secure_handover_evidence').select('id,booking_id,photo_path,condition,notes,submitted_at,renter_ack_at,owner_confirmed_at,review_status,secure_handover_decisions(decision,reason,decided_at)').eq('booking_id',id).eq('method','physical').order('submitted_at',{ascending:false}).abortSignal(c.signal),
    supabase.from('secure_release_holds').select('reason,requested_at').eq('booking_id',id).abortSignal(c.signal).maybeSingle()])
   if(e.error||h.error)throw Error('Unavailable')
   const {current,rejected}=evidenceState(e.data)
   handoverStatus(current)
   if(active.current===c){setState({row:current,rejected,hold:h.data});if(current?.owner_confirmed_at)setIssued(null)}
  }catch{if(active.current===c){setState({failed:true});setError('Handover evidence could not be checked.')}}
  finally{clearTimeout(timer);if(active.current===c)active.current=null}
 },[id])
 useEffect(()=>{mounted.current=true;load();return()=>{mounted.current=false;active.current?.abort();active.current=null;write.current?.abort();write.current=null}},[load])
 async function rpc(name,args,signal){
  const {data,error}=await supabase.rpc(name,args).abortSignal(signal);if(error)throw error;return data
 }
 async function run(){
  if(write.current||!decision)return
  const c=new AbortController();write.current=c
  setBusy(true);setError('');setNotice('')
  let timer,storageTimer
  try{
   if(decision.kind!=='hold'){
    const fresh=await refreshEligibility()
    if(write.current!==c)return
    if(!ready||fresh?.action!==decision.kind||(decision.evidenceId&&fresh.evidence_id!==decision.evidenceId)){
     setDecision(null)
     setError('Handover eligibility changed. Review the latest status before trying again.')
     return
    }
   }
   if(decision.kind==='hold'){
    timer=setTimeout(()=>c.abort(),15000)
    await rpc('freeze_secure_release',{p_booking:id,p_reason:decision.reason},c.signal)
    setNotice('Remaining releases frozen. No prior release is reversed.')
   }else if(decision.kind==='submit'){
    const draft=decision.draft
    draft.attempted=true
    try{await Promise.race([supabase.storage.from(HANDOVER_BUCKET).upload(handoverPath(id,draft.id),draft.file,{contentType:'image/jpeg',cacheControl:'0',upsert:false}),new Promise((_,reject)=>{storageTimer=setTimeout(()=>reject(Error('timeout')),15000)})])}catch{/* RPC verifies stable private object path. */}
    if(!mounted.current)return
    timer=setTimeout(()=>c.abort(),15000)
    const result=await rpc('submit_secure_handover',{p_booking:id,p_evidence:draft.id,p_condition:draft.condition,p_notes:draft.notes},c.signal)
    if(result!==draft.id)throw Error('Unconfirmed')
    upload.current=null;setNotice('Evidence submitted. Renter must acknowledge actual receipt.')
   }else if(decision.kind==='issue'){
    setIssued(null);timer=setTimeout(()=>c.abort(),15000)
    const result=await rpc('issue_secure_handover_code',{p_booking:id,p_evidence:decision.evidenceId},c.signal)
    if(typeof result!=='string'||!HANDOVER_CODE.test(result))throw Error('Unconfirmed')
    if(mounted.current)setIssued(result)
    setNotice('Receipt acknowledgment recorded. Share the code only with the owner after receiving the item.')
   }else{
    timer=setTimeout(()=>c.abort(),15000)
    await rpc('confirm_secure_handover',{p_booking:id,p_evidence:decision.evidenceId,p_code:decision.code},c.signal)
    setCode('');setNotice('Both acknowledgments recorded. Awaiting admin review; no payout has occurred.')
   }
   if(mounted.current){setDecision(null);await Promise.all([load(),refreshEligibility()])}
  }catch{if(mounted.current){setDecision(null);setError('Operation not confirmed. Check the refreshed record before retrying. An expired code can be replaced by the renter.');await Promise.all([load(),refreshEligibility()])}}
  finally{clearTimeout(timer);clearTimeout(storageTimer);if(write.current===c){write.current=null;setBusy(false)}}
 }
 async function prepare(e){
  e.preventDefault();if(busy||write.current||!canUse('submit'))return
  setError('')
  try{
   await validateHandoverPhoto(file)
   const note=notes.trim();if(!note||note.length>2000)throw Error('Enter condition notes.')
   if(upload.current&&(upload.current.file!==file||upload.current.notes!==note||upload.current.condition!==condition)){
    if(upload.current.attempted)throw Error('Restore the unresolved upload draft or reload before creating a different submission.')
    upload.current=null
   }
   if(!upload.current)upload.current={id:crypto.randomUUID(),file,notes:note,condition}
   setDecision({kind:'submit',draft:upload.current})
  }catch(e){setError(e.message)}
 }
 useEffect(()=>{onProgress?.(state&&{...state,eligibility})},[state,eligibility,onProgress])
 const row=state?.row
 const review=handoverReview(row)
 const availability=handoverEligibilityNotice(eligibility)
 const closed=booking.status!=='accepted'||row?.owner_confirmed_at
 const canUse=action=>ready&&!closed&&eligibility?.action===action
   && (action==='submit'?!row:eligibility.evidence_id===row?.id)
 return <section className="rental-section" aria-labelledby="rental-handover-heading">
  <header className="rental-section__heading">
   <h2 id="rental-handover-heading" tabIndex={-1} ref={heading}>{tr('Handover verification')}</h2>
   <button type="button" className="btn btn-ghost" disabled={busy||!state} onClick={()=>{setError('');load();refreshEligibility()}}>{tr('Refresh handover')}</button>
  </header>
  {error&&<p role="alert" className="form-error">{tr(error)}</p>}{notice&&<p role="status" className="form-success">{tr(notice)}</p>}
  {!state?<p role="status">{tr('Checking handover…')}</p>:state.failed?<p>{tr('Evidence unavailable.')}</p>:<>
   <div className="secure-agreement__review">
    <h3>{tr(row?.review_status==='approved'?'Handover approved':labels[handoverStatus(row)])}</h3>
    {!closed&&availability?<p role="status">{tr(availability.detail)}{availability.date&&<> <time dateTime={availability.date}>{formatDate(availability.date)}</time> ({tr('Philippine time')}).</>}</p>
      :!closed&&<p>{tr(owner?'Only confirm transfer after physically handing the item to the renter.':'Only acknowledge receipt after physically receiving and inspecting the item.')}</p>}
    <p className="detail__meta">{tr('Rental releases require administrator approval. Deposits remain held.')}</p>
   </div>
   <RentalDisclosure label={tr('How handover works')}>
    <ol>
     <li>{tr('Owner documents the item and its condition.')}</li>
     <li>{tr('Renter inspects the actual item and acknowledges receipt.')}</li>
     <li>{tr("Owner enters the renter's single-use code.")}</li>
     <li>{tr('Administrator reviews the evidence and decides on release.')}</li>
    </ol>
   </RentalDisclosure>
   {row?<><p>Condition: {CONDITIONS[row.condition]||row.condition}</p><p className="prewrap">{row.notes}</p>
    <PrivateHandoverPhoto key={row.id} path={row.photo_path}/>
    <RentalEvidenceProvenance reference={row.id} records={[
     ['submitted','owner',row.submitted_at],['renterAck','renter',row.renter_ack_at],
     ['ownerAck','owner',row.owner_confirmed_at],['reviewed','reviewer',review?.decided_at],
    ]}/>
    {canUse('issue')&&<button type="button" className="btn btn-primary" disabled={busy} onClick={()=>setDecision({kind:'issue',evidenceId:row.id})}>{tr(row.renter_ack_at?'Replace expired or lost code':'Acknowledge receipt and get code')}</button>}
    {canUse('confirm')&&<form onSubmit={e=>{e.preventDefault();if(!HANDOVER_CODE.test(code.trim())){setError('Enter the complete handover code.');return}setDecision({kind:'confirm',code:code.trim(),evidenceId:row.id})}}>
     <div className="field"><label htmlFor="handover-code">Renter's single-use code</label><input id="handover-code" autoComplete="off" spellCheck={false} autoCapitalize="none" aria-describedby="handover-code-help" value={code} maxLength={36} required disabled={busy} onChange={e=>setCode(e.target.value)}/><p id="handover-code-help" className="detail__meta">Paste the entire code provided by the renter after receipt. Do not request it before handing over the item.</p></div>
     <button className="btn btn-primary" type="submit" disabled={busy}>{tr('Confirm item transfer')}</button></form>}
    {canUse('issue')&&issued&&<div className="booking-card__note"><p>{tr('Code valid for ten minutes from issuance. Share only with the owner, in person after receiving the item. Replacing it invalidates the previous code.')}</p><p style={{overflowWrap:'anywhere'}}><strong>{issued}</strong></p><button className="btn btn-ghost" type="button" onClick={()=>setIssued(null)}>{tr('Hide code')}</button></div>}
    {row.review_status==='approved'&&<p>Review reason: {review?.reason||'Unavailable'}</p>}
    {row.owner_confirmed_at&&<p>{row.review_status==='approved'?'Handover approved; first rental payment recorded as released.':'Evidence is queued for admin review. Rental funds remain held.'}</p>}
   </>:canUse('submit')&&<form onSubmit={prepare}>
    <fieldset disabled={busy}><legend>{tr('Record item handover')}</legend><RentalInspection booking={booking} stage="handover"/><div className="field"><label htmlFor="handover-photo">{tr('Item photograph (JPEG)')}</label><input id="handover-photo" type="file" accept="image/jpeg" required={!file} aria-describedby="handover-photo-help" onChange={e=>setFile(e.target.files?.[0]||null)}/><p className="detail__meta" id="handover-photo-help">{tr('Use one private JPEG photograph of the actual item and its condition (up to 5 MB). Avoid faces, identity documents, addresses and other unrelated personal information.')}</p></div><EvidenceDraftPreview file={file}/>
    <div className="field"><label htmlFor="handover-condition">Item condition</label><select id="handover-condition" value={condition} onChange={e=>setCondition(e.target.value)}>{Object.entries(CONDITIONS).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></div>
    <div className="field"><label htmlFor="handover-notes">{tr('Condition and accessories')}</label><textarea id="handover-notes" value={notes} required maxLength={2000} onChange={e=>setNotes(e.target.value)}/></div><p className="detail__meta">{notes.length} / 2,000 characters</p><button type="submit" className="btn btn-primary">{tr('Review evidence submission')}</button></fieldset></form>}
   {state.rejected.length>0&&<RentalDisclosure label={`${tr('Rejected evidence history')} (${state.rejected.length})`}><div className="rental-workspace__history">{state.rejected.map(h=><article key={h.id}><p>{h.condition} · {h.notes}</p><p>Decision reason: {handoverReview(h)?.reason||'Unavailable'}</p><RentalEvidenceProvenance reference={h.id} records={[
    ['submitted','owner',h.submitted_at],['renterAck','renter',h.renter_ack_at],
    ['ownerAck','owner',h.owner_confirmed_at],['reviewed','reviewer',handoverReview(h)?.decided_at],
   ]}/><PrivateHandoverPhoto path={h.photo_path}/></article>)}</div></RentalDisclosure>}
   {state.hold?<p className="rental-workspace__warning" role="status">{tr('Release hold recorded')}: {state.hold.reason}. {tr(booking.status==='completed'||booking.status==='cancelled'?'Transaction settled.':'Remaining releases stay frozen pending resolution.')}</p>:booking.status==='accepted'&&<RentalDisclosure label={tr('Report a transaction problem')}><form onSubmit={e=>{e.preventDefault();try{setDecision({kind:'hold',reason:reviewReason(holdReason)})}catch(e){setError(e.message)}}}><fieldset disabled={busy}><div className="field"><label htmlFor="release-hold">{tr('Reason to freeze remaining releases')}</label><textarea id="release-hold" required maxLength={1000} value={holdReason} onChange={e=>setHoldReason(e.target.value)}/></div><button type="submit" className="btn btn-ghost">{tr('Request release hold')}</button></fieldset></form></RentalDisclosure>}
  </>}
  {decision&&<Dialog title={tr('Confirm handover action')} busy={busy} onClose={()=>setDecision(null)} returnFocus={()=>heading.current}>
   <p>{decision.kind==='hold'?'Freeze all future releases for this rental. Existing releases are not reversed. Open a formal dispute below to request resolution.':decision.kind==='submit'?'Submit this immutable evidence version. Rejected versions remain in the history.':decision.kind==='issue'?'I have received and inspected the item and acknowledge the submitted condition. Only confirm if the item is actually in your possession.':'I confirm that the item was handed to the renter. Redeem their code and submit both acknowledgments for review.'}</p>
   {decision.kind==='submit'&&<div className="secure-agreement__review"><strong>Evidence to submit</strong><p>Condition: {CONDITIONS[decision.draft.condition]}</p><p className="prewrap">{decision.draft.notes}</p><EvidenceDraftPreview file={decision.draft.file}/></div>}
   <button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>setDecision(null)}>Cancel</button><button type="button" className="btn btn-primary" disabled={busy} onClick={run}>Confirm</button>
  </Dialog>}
 </section>
}

function handoverReview(row) {
 const review = row?.secure_handover_decisions
 return Array.isArray(review) ? review[0] : review
}
