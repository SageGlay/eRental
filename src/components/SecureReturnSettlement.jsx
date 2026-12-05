import {useCallback,useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabaseClient.js'
import {formatPrice} from '../lib/format.js'
import {CONDITIONS} from '../lib/rentalAgreement.js'
import {handoverPath,validateHandoverPhoto} from '../lib/secureHandover.js'
import {RETURN_BUCKET,claimAmount} from '../lib/secureSettlement.js'
import {reviewReason} from '../lib/secureRelease.js'
import PrivateHandoverPhoto from './PrivateHandoverPhoto.jsx'
import EvidenceDraftPreview from './EvidenceDraftPreview.jsx'
import '../styles/secure-agreement.css'
import {depositProposal} from '../lib/depositProposal.js'
import Dialog from './Dialog.jsx'
import RentalDisclosure from './RentalDisclosure.jsx'
import RentalInspection, { RentalEvidenceProvenance } from './RentalInspection.jsx'
import {useLocale} from '../context/LocaleContext.jsx'
import {rentalText} from '../lib/rentalRecordCopy.js'
const money=n=>formatPrice(Number(n)/100)
export default function SecureReturnSettlement({booking,owner,settlement,onProgress}){
 const {locale}=useLocale()
 const tr=message=>rentalText(locale,message)
 const id=booking.id
 const [state,setState]=useState(null),[error,setError]=useState(''),[feedback,setFeedback]=useState('')
 const [file,setFile]=useState(null),[condition,setCondition]=useState('good'),[notes,setNotes]=useState(''),[claim,setClaim]=useState('0'),[claimReason,setClaimReason]=useState(''),[response,setResponse]=useState(''),[cancelReason,setCancelReason]=useState('')
 const [decision,setDecision]=useState(null),[busy,setBusy]=useState(false)
 const active=useRef(null),working=useRef(null),draft=useRef(null)
 const load=useCallback(async()=>{
  active.current?.abort();const c=new AbortController();active.current=c
  setState(null);const timer=setTimeout(()=>c.abort(),15000)
  try{
   const [r,x,h]=await Promise.all([
    supabase.from('secure_returns').select('*').eq('booking_id',id).maybeSingle().abortSignal(c.signal),
    supabase.from('secure_cancellation_requests').select('*').eq('booking_id',id).maybeSingle().abortSignal(c.signal),
    supabase.from('secure_handover_evidence').select('id,review_status').eq('booking_id',id).limit(1).abortSignal(c.signal)])
   if(r.error||x.error||h.error)throw Error('Unavailable')
   const approved=await supabase.from('secure_handover_evidence').select('id').eq('booking_id',id).eq('review_status','approved').maybeSingle().abortSignal(c.signal)
   if(approved.error)throw Error('Unavailable')
   if(active.current===c)setState({returnRecord:r.data,cancellation:x.data,hasHandover:Boolean(h.data?.length),approved:Boolean(approved.data)})
  }catch{if(active.current===c){setState({failed:true});setError('Return and cancellation records could not be checked.')}}
  finally{clearTimeout(timer);if(active.current===c)active.current=null}
 },[id])
 useEffect(()=>{load();return()=>{active.current?.abort();active.current=null;working.current?.abort();working.current=null}},[load])
 async function prepare(e){
  e.preventDefault();setError('')
  try{
   await validateHandoverPhoto(file)
   const amount=claimAmount(claim,condition,claimReason,Math.round(Number(booking.deposit||0)*100))
   const note=notes.trim(),reason=claimReason.trim()||null
   if(!note||note.length>2000)throw Error('Enter condition notes.')
   if(draft.current&&(draft.current.file!==file||draft.current.condition!==condition||draft.current.notes!==note||draft.current.amount!==amount||draft.current.reason!==reason))throw Error('Restore the previous draft or reload before making a different submission.')
   if(!draft.current)draft.current={id:crypto.randomUUID(),file,condition,notes:note,amount,reason}
   setDecision({kind:'return',draft:draft.current})
  }catch(e){setError(e.message)}
 }
 function choose(kind,note){
  setError('')
  try{setDecision({kind,note:kind==='accept'?null:reviewReason(note)})}catch(e){setError(e.message)}
 }
 async function confirm(){
  if(!decision||working.current)return
  const c=new AbortController();working.current=c;setBusy(true);setError('');setFeedback('')
  let timer,storageTimer
  try{
   let name,args
   if(decision.kind==='return'){
    const d=decision.draft
    try{await Promise.race([supabase.storage.from(RETURN_BUCKET).upload(handoverPath(id,d.id),d.file,{contentType:'image/jpeg',cacheControl:'0',upsert:false}),new Promise((_,reject)=>{storageTimer=setTimeout(()=>reject(Error('Timeout')),15000)})])}catch{/* Stable object path verified by RPC. */}
    if(working.current!==c)return
    name='submit_secure_return';args={p_booking:id,p_return:d.id,p_condition:d.condition,p_notes:d.notes,p_claim:d.amount,p_reason:d.reason}
   }else if(decision.kind==='cancel'){
    name='request_secure_cancellation';args={p_booking:id,p_reason:decision.note}
   }else{
    name='respond_secure_return';args={p_booking:id,p_return:state.returnRecord.id,p_response:decision.kind,p_note:decision.note}
   }
   timer=setTimeout(()=>c.abort(),15000)
   const {data,error}=await supabase.rpc(name,args).abortSignal(c.signal)
   if(error||decision.kind==='return'&&data!==decision.draft.id)throw Error('Unconfirmed')
   if(working.current===c){draft.current=null;setDecision(null);setFeedback('Recorded for review.');await load()}
  }catch{if(working.current===c){setDecision(null);setError('Update not confirmed. Check the refreshed record before retrying.');await load()}}
  finally{clearTimeout(timer);clearTimeout(storageTimer);if(working.current===c){working.current=null;setBusy(false)}}
 }
 useEffect(()=>{onProgress?.(state)},[state,onProgress])
 const r=state?.returnRecord,x=state?.cancellation,open=booking.status==='accepted'&&!settlement
 const deposit=Math.round(Number(booking.deposit||0)*100)
 const proposed=depositProposal(deposit,r?Number(r.claim_centavos):null)
 const draftProposal=decision?.kind==='return'?depositProposal(deposit,decision.draft.amount):null
 return <section className="rental-section" aria-labelledby="rental-return-heading">
  <header className="rental-section__heading">
   <h2 id="rental-return-heading">{tr('Return and settlement')}</h2>
   <button type="button" className="btn btn-ghost" disabled={busy||!state} onClick={()=>{setError('');load()}}>{tr('Refresh return records')}</button>
  </header>
  {feedback&&<p role="status" className="form-success">{tr(feedback)}</p>}{error&&<p role="alert" className="form-error">{tr(error)}</p>}
  {settlement&&<div className="secure-agreement__review"><h3>{tr(settlement.outcome==='completed'?'Rental settled and completed':'Cancellation settled')}</h3><p>{settlement.reason}</p></div>}
  {!state?<p role="status">{tr('Checking return records…')}</p>:state.failed?<p>{tr('Records unavailable.')}</p>:<>
   {r?<><h3>Return evidence</h3><p>Condition: {CONDITIONS[r.condition]||r.condition}</p><p className="prewrap">{r.notes}</p><PrivateHandoverPhoto key={r.id} path={r.photo_path} bucket={RETURN_BUCKET} alt="Submitted condition of the returned item"/>
    <RentalEvidenceProvenance reference={r.id} records={[
     ['submitted','owner',r.submitted_at],['response','renter',r.responded_at],
    ]}/>
    <DepositBreakdown proposal={proposed}/>
    {r.claim_reason&&<p className="prewrap">Deduction justification: {r.claim_reason}</p>}
    <p>Renter response: {r.renter_response==='accept'?'Accepted':r.renter_response==='dispute'?'Disputed':'Awaiting response'}{r.response_note?' — '+r.response_note:''}</p>
    {!owner&&open&&!r.renter_response&&<><button className="btn btn-primary" type="button" disabled={busy} onClick={()=>choose('accept')}>Confirm return and accept condition/claim</button><form onSubmit={e=>{e.preventDefault();choose('dispute',response)}}><div className="field"><label htmlFor="return-dispute">Dispute condition or deduction (confirm item was returned)</label><textarea id="return-dispute" value={response} required maxLength={1000} onChange={e=>setResponse(e.target.value)}/></div><button type="submit" className="btn btn-ghost" disabled={busy}>Confirm return and dispute claim</button></form></>}
    {r.renter_response&&!settlement&&<p className="rental-workspace__warning" role="status">{tr('Awaiting administrator settlement. Disputed claims cannot be deducted without agreement.')}</p>}
   </>:owner&&open&&state.approved&&!x?<form onSubmit={prepare}><fieldset disabled={busy}><legend>Document returned item</legend><RentalInspection booking={booking} stage="return"/>
    <div className="field"><label htmlFor="return-photo">Private JPEG photograph (up to 5 MB)</label><input id="return-photo" type="file" accept="image/jpeg" required aria-describedby="return-photo-help" onChange={e=>setFile(e.target.files?.[0]||null)}/><p className="detail__meta" id="return-photo-help">{tr('Use one private JPEG photograph of the actual item and its condition (up to 5 MB). Avoid faces, identity documents, addresses and other unrelated personal information.')}</p></div><EvidenceDraftPreview file={file}/>
    <div className="field"><label htmlFor="return-condition">Condition</label><select id="return-condition" value={condition} onChange={e=>setCondition(e.target.value)}>{Object.entries(CONDITIONS).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></div>
    <div className="field"><label htmlFor="return-notes">Condition and accessories</label><textarea id="return-notes" required maxLength={2000} value={notes} onChange={e=>setNotes(e.target.value)}/></div>
    <div className="field"><label htmlFor="return-claim">Proposed deduction (PHP; zero for full refund)</label><input id="return-claim" type="number" min="0" max={Number(booking.deposit||0)} step=".01" value={claim} onChange={e=>setClaim(e.target.value)} required/></div>
    <div className="field"><label htmlFor="return-claim-reason">Damage claim justification</label><textarea id="return-claim-reason" maxLength={1000} value={claimReason} onChange={e=>setClaimReason(e.target.value)}/></div>
    <p className="detail__meta">A deduction requires damage evidence and a justification. The renter must acknowledge the return; a disputed claim cannot be deducted without agreement.</p><button className="btn btn-primary" type="submit">Review return submission</button></fieldset></form>:!settlement&&<p>{tr(state.approved?'Waiting for the owner to record the returned item.':'Return verification requires an approved handover.')}</p>}
   {x?<div className="secure-agreement__review"><h3>{tr('Pre-handover cancellation')}</h3><p>{x.reason}</p><p role="status">{tr(x.confirmed_at?'Both participants confirmed no transfer. Awaiting administrative refund review.':'Awaiting the other participant’s confirmation.')}</p>{open&&!x.confirmed_at&&x.requested_by!==(owner?booking.owner_id:booking.renter_id)&&<button className="btn btn-primary" type="button" disabled={busy} onClick={()=>choose('cancel','I confirm that no item transfer occurred.')}>{tr('Confirm no transfer and request refund')}</button>}</div>:open&&!state.hasHandover&&<RentalDisclosure label={tr('Request pre-handover cancellation')}><form onSubmit={e=>{e.preventDefault();choose('cancel',cancelReason)}}><fieldset disabled={busy}><p>{tr('Only use this if no item transfer occurred. Both parties must confirm. Remaining releases and new checkout requests will be blocked.')}</p><div className="field"><label htmlFor="cancel-reason">{tr('Cancellation reason')}</label><textarea id="cancel-reason" required maxLength={1000} value={cancelReason} onChange={e=>setCancelReason(e.target.value)}/></div><button type="submit" className="btn btn-ghost">{tr('Request cancellation review')}</button></fieldset></form></RentalDisclosure>}
  </>}
  {decision&&<Dialog title="Confirm transaction statement" busy={busy} onClose={()=>setDecision(null)}>
   <p>{decision.kind==='return'?'I confirm I received the returned item. The photo, condition and claim will be stored as an immutable statement.':decision.kind==='accept'?'I confirm I returned the item and agree to the recorded condition and proposed deduction.':decision.kind==='dispute'?'I confirm I returned the item but dispute the recorded condition or claim. Remaining releases will be frozen.':'I confirm no item transfer occurred and request cancellation review. You cannot undo this request.'}</p>
   {decision.kind==='return'&&<div className="secure-agreement__review"><strong>Return evidence to submit</strong><p>Condition: {CONDITIONS[decision.draft.condition]}</p><p className="prewrap">{decision.draft.notes}</p><EvidenceDraftPreview file={decision.draft.file}/><DepositBreakdown proposal={draftProposal}/>{decision.draft.reason&&<p className="prewrap">Justification: {decision.draft.reason}</p>}</div>}
   {(decision.kind==='accept'||decision.kind==='dispute')&&<DepositBreakdown proposal={proposed}/>}
   <button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>setDecision(null)}>Cancel</button><button type="button" className="btn btn-primary" disabled={busy} onClick={confirm}>Confirm statement</button>
  </Dialog>}
 </section>
}

function DepositBreakdown({proposal}){
 if(!proposal)return <p className="detail__meta">Deposit proposal unavailable. Review the recorded contract and claim.</p>
 return <section aria-label="Proposed deposit breakdown"><h4>Proposed deposit breakdown</h4><dl className="secure-agreement__amounts">
  <div><dt>Contract deposit</dt><dd>{money(proposal.deposit)}</dd></div>
  <div><dt>Requested deduction</dt><dd>{money(proposal.claim)}</dd></div>
  <div><dt>Remainder if approved in full</dt><dd>{money(proposal.remainder)}</dd></div>
 </dl><p className="detail__meta">This is a proposal, not an approved refund or final settlement. Check the confirmed transaction records for the actual outcome.</p></section>
}
