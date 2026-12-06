import { useLocale } from '../context/LocaleContext.jsx'
import { rentalText } from '../lib/rentalRecordCopy.js'
import { calendarLease, leaseText } from '../lib/leasePresentation.js'
import { actionCenterText } from '../lib/actionCenter.js'
import { startConversation } from '../lib/messages.js'
import { formatRange, STATUS_LABELS } from '../lib/bookings.js'
import Icon from '../components/Icon.jsx'
import RentalDisclosure from '../components/RentalDisclosure.jsx'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabaseClient.js'
import { useAuth } from '../context/AuthContext.jsx'
import { formatRate, formatPrice } from '../lib/format.js'
import { CONDITIONS, rentalProgress, validateAgreementPdf } from '../lib/rentalAgreement.js'
import PageHeading from '../components/PageHeading.jsx'
import LoadError from '../components/LoadError.jsx'
import Dialog from '../components/Dialog.jsx'
import SecureRentalContract from '../components/SecureRentalContract.jsx'
import LeaseRenewal from '../components/LeaseRenewal.jsx'
import { RentalProgressSummary } from '../components/RentalProgressGuide.jsx'
import ReportMarketplaceUser from '../components/ReportMarketplaceUser.jsx'
import RentalTimeline from '../components/RentalTimeline.jsx'
import RentalAmendments from '../components/RentalAmendments.jsx'
import RentalInspection, { RentalEvidenceProvenance } from '../components/RentalInspection.jsx'

const BUCKET='rental-agreements'
// Storage calls do not reliably support cancellation. Bound the UI wait;
// an upload may still complete privately and must be reconciled by its stable path.
async function boundedStorage(promise) {
 let timer
 try { return await Promise.race([promise, new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Storage response unavailable')),15000)})]) }
 finally { clearTimeout(timer) }
}
const stamp=value=>new Date(value).toLocaleString('en-PH',{timeZone:'Asia/Manila',dateStyle:'medium',timeStyle:'short'})
export default function RentalRecordPage() {
 const {id}=useParams()
 return <RentalRecord key={id} id={id}/>
}
function RentalRecord({id}) {
 const {locale}=useLocale()
 const tr = (message) => rentalText(locale, message)
 const {user}=useAuth()
 const [state,setState]=useState({loading:true,error:'',booking:null,agreements:[],handovers:[]})
 const [terms,setTerms]=useState('')
 const [file,setFile]=useState(null)
 const [condition,setCondition]=useState('good')
 const [notes,setNotes]=useState('')
 const [feedback,setFeedback]=useState('')
 const [error,setError]=useState('')
 const [busy,setBusy]=useState(false)
 const [confirm,setConfirm]=useState(null)
 const [download,setDownload]=useState(null)
 const active=useRef(null)
 const working=useRef(false)
 const uploadAttempt=useRef(null)
 const mounted=useRef(true)
 const load=useCallback(async()=>{
   active.current?.abort()
   const controller=new AbortController(); active.current=controller
   const timer=setTimeout(()=>controller.abort(),15000)
   setState({loading:true,error:'',booking:null,agreements:[],handovers:[]})
   try{
    const {data:booking,error}=await supabase.from('bookings').select('id,listing_id,owner_id,renter_id,status,secure_payment_required,lease_snapshot,renewal_of,start_date,end_date,price,price_period,deposit,listings(title,categories(slug),listing_photos(storage_path,sort_order)),owner:profiles!bookings_owner_id_fkey(display_name),tenant:profiles!bookings_renter_id_fkey(display_name)').eq('id',id).abortSignal(controller.signal).maybeSingle()
    if(error||!booking||![booking.owner_id,booking.renter_id].includes(user.id)) throw Error('Unavailable')
    const [a,h]=await Promise.all([
     supabase.from('rental_agreements').select('*').eq('booking_id',id).order('version',{ascending:false}).abortSignal(controller.signal),
     supabase.from('rental_handovers').select('*').eq('booking_id',id).order('recorded_at').abortSignal(controller.signal)])
    if(a.error||h.error)throw Error('Unavailable')
    if(active.current===controller)setState({loading:false,error:'',booking,agreements:a.data||[],handovers:h.data||[]})
   }catch{if(active.current===controller)setState({loading:false,error:'This rental record could not be loaded. Check your access and try again.',booking:null,agreements:[],handovers:[]})}
   finally{clearTimeout(timer)}
 },[id,user.id])
 useEffect(()=>{mounted.current=true;load();return()=>{mounted.current=false;active.current?.abort();active.current=null}},[load])
 useEffect(()=>()=>{if(download?.url)URL.revokeObjectURL(download.url)},[download])
 const b=state.booking, current=state.agreements[0]
 const owner=b?.owner_id===user.id
 const progress=rentalProgress(current,state.handovers)
 async function run(operation,success){
   if(working.current)return
   working.current=true;setBusy(true);setError('');setFeedback('')
   try{await operation();if(mounted.current){setConfirm(null);setFeedback(success);await load()}}
   catch{if(mounted.current){setError('The operation could not be confirmed. Refresh the record and check before retrying.');await load()}}
   finally{working.current=false;if(mounted.current)setBusy(false)}
 }
 async function rpc(name,args){
   const controller=new AbortController(), timer=setTimeout(()=>controller.abort(),15000)
   try{const {error}=await supabase.rpc(name,args).abortSignal(controller.signal);if(error)throw error}
   finally{clearTimeout(timer)}
 }
 async function publish(){
   const text=terms.trim()
   if(!text||text.length>8000){setError('Enter agreement terms (up to 8,000 characters).');return}
   if(file){try{await validateAgreementPdf(file)}catch(e){setError(e.message);return}}
   if(!uploadAttempt.current)uploadAttempt.current={id:crypto.randomUUID(),terms:text,file,uploaded:false}
   const attempt=uploadAttempt.current
   if(attempt.terms!==text||attempt.file!==file){setError('An earlier upload is unresolved. Restore that draft or reload the record before preparing a new version.');return}
   await run(async()=>{
     if(attempt.file&&!attempt.uploaded){
       try {
         const {error}=await boundedStorage(supabase.storage.from(BUCKET).upload(id+'/'+attempt.id+'.pdf',attempt.file,{contentType:'application/pdf',cacheControl:'0',upsert:false}))
         if(!error)attempt.uploaded=true
       } catch { /* Publication RPC will verify the exact immutable private object. */ }
       // On uncertain/duplicate upload the RPC confirms whether that same path exists.
       // Do not choose a new path or overwrite an attachment.
     }
     await rpc('publish_rental_agreement',{p_booking:id,p_version_id:attempt.id,p_terms:text,p_attach:Boolean(attempt.file)})
     uploadAttempt.current=null;setTerms('');setFile(null)
   },'Agreement version published.')
 }
 async function openPdf(a){
   if(working.current||!a.document_path)return
   working.current=true;setBusy(true);setError('');setDownload(null)
   try{
     if(a.document_path!==id+'/'+a.id+'.pdf')throw Error('Unavailable')
     const {data,error}=await boundedStorage(supabase.storage.from(BUCKET).download(a.document_path, {}, { cache: 'no-store' }))
     if(error||!data)throw Error('Unavailable')
     await validateAgreementPdf(data)
     if(mounted.current)setDownload({id:a.id,url:URL.createObjectURL(data)})
   }catch{if(mounted.current)setError('The private PDF could not be opened.')}
   finally{working.current=false;if(mounted.current)setBusy(false)}
 }
 function record(stage){
   if(!notes.trim()){setError('Enter condition notes.');return}
   run(async()=>{await rpc('record_rental_handover',{p_booking:id,p_stage:stage,p_condition:condition,p_notes:notes.trim()});setNotes('')},'Condition record saved.')
 }
 function renderAgreement(a) {
   const isCurrent = a.id === current.id
   return (
    <article key={a.id} className="rental-agreement-version">
     <h3>{tr('Version')} {a.version} · {tr(isCurrent ? 'Current' : 'Previous version')}</h3>
     <p className="prewrap">{a.terms}</p>
     <p>{tr('Owner')}: {a.owner_accepted_at ? tr('Accepted') + ' ' + stamp(a.owner_accepted_at) : tr('Awaiting acceptance')}</p>
     <p>{tr('Renter')}: {a.renter_accepted_at ? tr('Accepted') + ' ' + stamp(a.renter_accepted_at) : tr('Awaiting acceptance')}</p>
     <div className="rental-workspace__actions">
      {a.document_path && <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => openPdf(a)}>{tr('Open private PDF')}</button>}
      {download?.id === a.id && (
       <>
        <a className="btn btn-ghost" href={download.url} target="_blank" rel="noopener noreferrer">{tr('View downloaded PDF')}</a>
        <button type="button" className="btn btn-ghost" onClick={() => setDownload(null)}>{tr('Close PDF')}</button>
       </>
      )}
      {isCurrent && b.status === 'accepted' && !(owner ? a.owner_accepted_at : a.renter_accepted_at) && (
       <button type="button" className="btn btn-primary" disabled={busy} onClick={() => setConfirm(a.id)}>{tr('Accept this version')}</button>
      )}
     </div>
    </article>
   )
 }
 if(state.loading)return <section lang={locale} className="container page"><p role="status">{tr("Loading rental record…")}</p></section>
 if(state.error)return <section lang={locale} className="container page"><LoadError onRetry={load}>{tr(state.error)}</LoadError><Link to="/bookings">{tr("Back to bookings")}</Link></section>
 const lease = calendarLease(b.lease_snapshot)
 const heading = <RentalRecordHeading booking={b} owner={owner} lease={lease} locale={locale} tr={tr} />
 if(b.secure_payment_required)return <section lang={locale} className="container page rental-record">
   {heading}
   {lease && !owner && b.status === 'accepted' && b.listing_id && <LeaseMaintenance listingId={b.listing_id} renterId={user.id} />}
   <SecureRentalContract key={b.id+'-'+user.id} booking={b} owner={owner}/>
   {['accepted','cancelled','completed'].includes(b.status) && <RentalAmendments key={'amendments-' + b.id + '-' + user.id} bookingId={b.id} viewerId={user.id} onApplied={load} />}
   <RentalTimeline bookingId={b.id} />
   {lease && <LeaseRenewal booking={b} owner={owner} />}
 </section>
 return <section lang={locale} className="container page rental-record rental-workspace">
   {heading}
   <LegacyRentalProgress booking={b} agreement={current} progress={progress} owner={owner} tr={tr} />
   {['accepted','cancelled','completed'].includes(b.status) && <RentalAmendments key={b.id + '-' + user.id} bookingId={b.id} viewerId={user.id} onApplied={load} />}
   <p className="rental-record__rate">{formatRate(b.price,['hour','day','week','month','year'].includes(b.price_period)?tr(b.price_period):b.price_period)} · {tr('Security deposit')}: {formatPrice(b.deposit??0)}</p>
   {feedback&&<p role="status" className="form-success">{tr(feedback)}</p>}
   {error&&<p role="alert" className="form-error">{tr(error)}</p>}
   <button type="button" className="btn btn-ghost" onClick={load} disabled={busy}>{tr("Refresh rental record")}</button>
   <section className="rental-section">
    <h2 id="secure-agreement-heading">{tr("Rental agreement")}</h2>
    <p className="detail__meta">{tr("Accepting records your electronic acknowledgment. A certified digital signature is not issued.")}</p>
    {!current&&<p>{tr("No agreement has been published.")}</p>}
    {current && renderAgreement(current)}
    {state.agreements.length > 1 && (
     <RentalDisclosure label={tr('Prior agreement versions')}>
      <div className="rental-workspace__history">{state.agreements.slice(1).map(renderAgreement)}</div>
     </RentalDisclosure>
    )}
    {owner&&b.status==='accepted'&&!progress.checkedIn&&<form onSubmit={e=>{e.preventDefault();publish()}}>
      <h3>{current?tr("Publish revised version"):tr("Publish agreement")}</h3>
      <fieldset disabled={busy}><legend className="sr-only">{tr("Agreement details")}</legend>
      <div className="field"><label htmlFor="rental-terms">{tr("Agreement terms")}</label><textarea id="rental-terms" value={terms} maxLength={8000} required onChange={e=>setTerms(e.target.value)}/></div>
      <div className="field"><label htmlFor="rental-pdf">{tr("Private agreement PDF (optional, up to 5 MB)")}</label><input id="rental-pdf" type="file" accept="application/pdf" onChange={e=>setFile(e.target.files?.[0]||null)}/></div>
      <button className="btn btn-primary" type="submit">{busy?tr("Saving…"):tr("Publish version")}</button></fieldset>
      <p className="detail__meta">{tr("Each version requires fresh acceptance from both participants. Previous versions remain available. Do not upload sensitive documents unrelated to the rental.")}</p>
    </form>}
   </section>
   <section className="rental-section">
    <h2>{tr("Rental handover and return")}</h2>
    {state.handovers.length===0&&<p>{tr("No condition records yet.")}</p>}
    {state.handovers.map(h=><article key={h.id}><h3>{h.stage==='check_in'?tr("Check-in"):tr("Check-out")} · {tr(CONDITIONS[h.condition])}</h3><p className="prewrap">{h.notes}</p><RentalEvidenceProvenance reference={h.id} records={[["recorded", h.recorded_by===b.owner_id?'owner':h.recorded_by===b.renter_id?'renter':null, h.recorded_at]]}/></article>)}
    {owner&&b.status==='accepted'&&progress.mutual&&!progress.checkedOut&&<form onSubmit={e=>{e.preventDefault();record(progress.checkedIn?'check_out':'check_in')}}>
      <fieldset disabled={busy}><legend>{progress.checkedIn?tr("Record check-out"):tr("Record check-in")}</legend>
      <RentalInspection booking={b} stage={progress.checkedIn ? 'return' : 'handover'} />
      <div className="field"><label htmlFor="rental-condition">{tr("Condition")}</label><select id="rental-condition" value={condition} onChange={e=>setCondition(e.target.value)}>{Object.entries(CONDITIONS).map(([k,v])=><option key={k} value={k}>{tr(v)}</option>)}</select></div>
      <div className="field"><label htmlFor="handover-notes">{tr("Condition notes")}</label><textarea id="handover-notes" value={notes} required maxLength={2000} onChange={e=>setNotes(e.target.value)}/></div>
      <button type="submit" className="btn btn-primary" disabled={busy}>{tr("Save condition record")}</button></fieldset>
      <p className="detail__meta">{tr("Records cannot be edited after submission and do not trigger a charge or deposit deduction.")}</p>
    </form>}
    {current&&!progress.mutual&&<p>{tr("Both participants must accept the current agreement before handover.")}</p>}
   </section>
   <RentalTimeline bookingId={b.id} />
   {confirm&&<Dialog title={tr("Accept this agreement version?")} busy={busy} onClose={()=>setConfirm(null)}>
    <p>{tr("Confirm that you reviewed the current terms and any attached PDF. This records your acknowledgment.")}</p>
    <button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>setConfirm(null)}>{tr("Go back")}</button>
    <button type="button" className="btn btn-primary" disabled={busy} onClick={()=>run(()=>rpc('accept_rental_agreement',{p_booking:id,p_version_id:confirm}),tr("Acceptance recorded."))}>{tr("Confirm acceptance")}</button>
   </Dialog>}
 </section>
}

function LegacyRentalProgress({ booking, agreement, progress, owner, tr }) {
 let step
 if (booking.status === 'completed') {
  step = ['Booking', 'Rental completed', 'Review the recorded rental terms and condition below.', 'check']
 } else if (booking.status !== 'accepted') {
  step = ['Booking', STATUS_LABELS[booking.status] || 'Status unavailable', 'Check the recorded booking status and review any available records below.']
 } else if (!agreement) {
  step = ['Agreement', 'Agreement preparation', owner ? 'You can publish rental terms below.' : 'Check with the owner for rental terms.']
 } else if (!progress.mutual) {
  const accepted = owner ? agreement.owner_accepted_at : agreement.renter_accepted_at
  step = ['Agreement', 'Agreement acknowledgment', accepted ? 'Your acknowledgment is recorded. The other participant still needs to accept.' : 'Review and accept the current agreement below.']
 } else if (progress.canComplete) {
  step = ['Return', 'Return recorded', owner ? 'Once the rental ends, you can mark it completed in Bookings.' : 'The owner can mark the rental completed in Bookings after it ends.']
 } else if (progress.checkedIn) {
  step = ['Active rental', 'Handover recorded', owner ? 'Record check-out below once the item is returned.' : 'Arrange the return with the owner. The owner records check-out.']
 } else {
  step = ['Handover', 'Ready for check-in', owner ? 'Record check-in below when you hand over the item.' : 'The owner records check-in when they hand over the item.']
 }
 const [stage, title, detail, icon] = step
 return <RentalProgressSummary stage={tr(stage)} title={tr(title)} detail={tr(detail)} icon={icon} />
}

function LeaseMaintenance({ listingId, renterId }) {
 const {locale}=useLocale()
 const tr = value => leaseText(locale, rentalText(locale, value))
 const navigate=useNavigate()
 const active=useRef(false)
 const pending=useRef(false)
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState(null)
 useEffect(()=>{
  active.current=true
  return ()=>{active.current=false}
 },[])

 async function open(){
  if (pending.current) return
  pending.current=true
  setBusy(true)
  setError(null)
  try {
   const result=await startConversation(listingId,renterId)
   if (!active.current) return
   if(result.id) navigate(`/messages/${result.id}`)
   else setError(result.error)
  } finally {
   pending.current=false
   if(active.current) setBusy(false)
  }
 }
 return (
  <div className="rental-workspace__actions">
   <button type="button" className="btn btn-ghost" onClick={open} disabled={busy}>
    <Icon name="message" size={17} />{tr(busy ? 'Opening conversation…' : 'Contact owner about maintenance')}
   </button>
   {error && <p className="form-error" role="alert">{tr(error)}</p>}
  </div>
 )
}

function RentalRecordHeading({ booking, owner, lease, locale, tr }) {
 const tone = { accepted: 'success', completed: 'success', pending: 'pending', rejected: 'danger' }[booking.status] || 'neutral'
 const leaseLabel=message=>leaseText(locale,message)
 return (
  <div className="rental-record__overview">
   <Link className="rental-record__back" to={owner ? '/bookings?tab=incoming' : '/bookings'}>
    <Icon name="arrowLeft" size={16} />
    {tr('Back to bookings')}
   </Link>
   <PageHeading
    eyebrow={lease ? leaseLabel('Lease record') : tr('Rental record')}
    title={lease?.listing_title || booking.listings?.title || tr('Rental record')}
    actions={<>
     <Link className="btn btn-ghost btn-small" to={`/dashboard${owner ? '?role=owner' : ''}#rental-actions`}>
      {actionCenterText(locale, 'heading')}
     </Link>
     <ReportMarketplaceUser key={booking.id + '-account-report'} subjectId={owner ? booking.renter_id : booking.owner_id} label={tr('Report rental participant')} />
    </>}
   >
    <div className="rental-record__facts">
     <span className={`rental-status rental-status--${tone}`}>{tr(STATUS_LABELS[booking.status] || 'Status unavailable')}</span>
     <span><Icon name="calendar" size={17} />{formatRange(booking.start_date, booking.end_date)}</span>
     <span><Icon name="user" size={17} />{lease && !owner && booking.status === 'accepted' ? leaseLabel('Tenant view') : tr(owner ? 'Owner view' : 'Renter view')}</span>
     {booking.renewal_of && <Link to={`/rentals/${booking.renewal_of}`}>{leaseLabel('Original lease')}</Link>}
    </div>
   </PageHeading>
  </div>
 )
}
