import { useCallback,useEffect,useRef,useState } from 'react'
import { supabase } from '../lib/supabaseClient.js'
import { validateAgreementPdf } from '../lib/rentalAgreement.js'
import { PAYMENT_METHODS, paymentReviewArgs } from '../lib/paymentProof.js'
import Dialog from './Dialog.jsx'
import InstallmentLedger from './InstallmentLedger.jsx'
import { formatPrice } from '../lib/format.js'
const bucket='rental-payment-proofs'
async function bounded(promise){
 let timer
 try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Timeout')),15000)})])}
 finally{clearTimeout(timer)}
}
export default function RentalPaymentProof({booking,owner}){
 const id=booking.id
 const [state,setState]=useState({loading:true,error:false,instructions:null,proofs:[],obligations:[],paid:false})
 const [method,setMethod]=useState('cash')
 const [instructions,setInstructions]=useState('')
 const [file,setFile]=useState(null)
 const [obligationId,setObligationId]=useState('')
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState('')
 const [feedback,setFeedback]=useState('')
 const [decision,setDecision]=useState(null)
 const [note,setNote]=useState('')
 const [download,setDownload]=useState(null)
 const attempt=useRef(null),working=useRef(false),active=useRef(null),mounted=useRef(false)
 const load=useCallback(async()=>{
  active.current?.abort()
  const c=new AbortController();active.current=c
  const timer=setTimeout(()=>c.abort(),15000)
  setState({loading:true,error:false,instructions:null,proofs:[],obligations:[],paid:false})
  try{
   const [i,p,s,o]=await Promise.all([
    supabase.from('rental_payment_instructions').select('booking_id,method,instructions').eq('booking_id',id).abortSignal(c.signal).maybeSingle(),
    supabase.from('rental_payment_proofs').select('id,status,document_path,decision_note,created_at,decided_at,obligation_id').eq('booking_id',id).order('created_at',{ascending:false}).abortSignal(c.signal),
    supabase.from('simulated_payments').select('id').eq('booking_id',id).limit(1).abortSignal(c.signal),
    supabase.from('rental_payment_obligations').select('*').eq('booking_id',id).order('due_date').order('installment_no').abortSignal(c.signal)])
   if(i.error||p.error||s.error||o.error||(o.data?.length&&s.data?.length))throw Error('Unavailable or mixed payment modes')
   if(active.current===c)setState({loading:false,error:false,instructions:i.data,proofs:p.data||[],obligations:o.data||[],paid:Boolean(s.data?.length)})
  }catch{if(active.current===c)setState({loading:false,error:true,instructions:null,proofs:[],obligations:[],paid:false})}
  finally{clearTimeout(timer)}
 },[id])
 useEffect(()=>{mounted.current=true;load();return()=>{mounted.current=false;active.current?.abort();active.current=null}},[load])
 useEffect(()=>()=>{if(download?.url)URL.revokeObjectURL(download.url)},[download])
 async function rpc(name,args){
  const c=new AbortController(),timer=setTimeout(()=>c.abort(),15000)
  try{const {error}=await supabase.rpc(name,args).abortSignal(c.signal);if(error)throw error}
  finally{clearTimeout(timer)}
 }
 async function run(task,message){
  if(working.current)return
  working.current=true;setBusy(true);setError('');setFeedback('')
  try{await task();if(mounted.current){setDecision(null);setFeedback(message);await load()}}
  catch{if(mounted.current){setError('Operation not confirmed. Check the latest record before retrying.');await load()}}
  finally{working.current=false;if(mounted.current)setBusy(false)}
 }
 async function submit(){
  try{await validateAgreementPdf(file)}catch(e){setError(e.message);return}
  if(state.obligations.length&&!eligible.some(o=>o.id===obligationId)){setError('Select an outstanding obligation.');return}
  if(!attempt.current)attempt.current={id:crypto.randomUUID(),file,obligationId:state.obligations.length?obligationId:null}
  if(attempt.current.file!==file||attempt.current.obligationId!==(state.obligations.length?obligationId:null)){setError('Restore the original file or reload before retrying the unresolved upload.');return}
  const a=attempt.current
  await run(async()=>{
   try{await bounded(supabase.storage.from(bucket).upload(id+'/'+a.id+'.pdf',a.file,{contentType:'application/pdf',upsert:false}))}catch{/* server verifies immutable path */}
   if(a.obligationId)await rpc('submit_installment_proof',{p_booking:id,p_proof:a.id,p_obligation:a.obligationId})
   else await rpc('submit_rental_payment_proof',{p_booking:id,p_proof:a.id})
   attempt.current=null;setFile(null)
  },'Proof submitted for simulated review.')
 }
 async function openProof(p){
  if(working.current)return
  working.current=true;setBusy(true);setError('');setDownload(null)
  try{const {data,error}=await bounded(supabase.storage.from(bucket).download(p.document_path));if(error||!data)throw Error('Unavailable');if(mounted.current)setDownload({id:p.id,url:URL.createObjectURL(data)})}
  catch{if(mounted.current)setError('Private proof could not be opened.')}
  finally{working.current=false;if(mounted.current)setBusy(false)}
 }
 function review(){
  let args
  try{args=paymentReviewArgs(id,decision.id,decision.status,note)}catch(e){setError(e.message);return}
  run(()=>rpc('review_rental_payment_proof',args),'Simulated review recorded.')
 }
 const obligationLabel=proof=>{
  if(!proof?.obligation_id)return 'Full rental and deposit'
  const o=state.obligations.find(row=>row.id===proof.obligation_id)
  return o?(o.kind==='deposit'?'Deposit':'Rental installment '+o.installment_no)+' · '+formatPrice(Number(o.amount_centavos)/100):'Obligation unavailable'
 }
 const pending=state.proofs.some(p=>['pending','confirmed'].includes(p.status))
 const eligible=state.obligations.filter(o=>!o.paid_at&&!o.voided_at&&!state.proofs.some(p=>p.obligation_id===o.id&&['pending','confirmed'].includes(p.status)))
 return <section className="availability-calendar" aria-label="Simulated payment proof">
  <h2>Payment methods and proof (simulation)</h2>
  <p className="detail__meta">Use synthetic documents only. Do not transfer real money or enter actual account numbers, passwords or financial credentials.</p>
  {feedback&&<p role="status" className="form-success">{feedback}</p>}
  {error&&<p role="alert" className="form-error">{error}</p>}
  {state.loading?<p role="status">Checking payment instructions…</p>:state.error?<><p role="alert">Payment information unavailable.</p><button type="button" className="btn btn-ghost" disabled={busy} onClick={load}>Try again</button></>:<>
  <button type="button" className="btn btn-ghost" disabled={busy} onClick={load}>Refresh payment information</button>
  {state.instructions?<><p><strong>{PAYMENT_METHODS[state.instructions.method]||'Simulated method'}</strong></p><p className="prewrap">{state.instructions.instructions}</p></>:<p>No proof-based method published for this booking. Existing instant simulation remains available until instructions are published.</p>}
  {owner&&booking.status==='accepted'&&!state.instructions&&!state.paid&&<form onSubmit={e=>{e.preventDefault();run(()=>rpc('configure_rental_payment',{p_booking:id,p_method:method,p_instructions:instructions.trim()}),'Simulated payment instructions published.')}}>
   <fieldset disabled={busy}><legend>Configure this booking</legend><div className="field"><label htmlFor="proof-method">Accepted method</label><select id="proof-method" value={method} onChange={e=>setMethod(e.target.value)}>{Object.entries(PAYMENT_METHODS).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></div>
   <div className="field"><label htmlFor="proof-instructions">Test instructions</label><textarea id="proof-instructions" maxLength={1000} required value={instructions} onChange={e=>setInstructions(e.target.value)}/></div>
   <p>Publishing locks this booking to proof-based review. Instructions cannot be changed in this version.</p>
   <button type="submit" className="btn btn-primary">Publish instructions</button></fieldset>
  </form>}
  {state.instructions&&<InstallmentLedger booking={booking} rows={state.obligations} owner={owner} canPublish={booking.status==='accepted'&&!state.paid&&!state.proofs.length} busy={busy} onPublish={args=>run(()=>rpc('publish_rental_installments',args),'Installment plan published.')}/>}
  {!owner&&booking.status==='accepted'&&state.instructions&&!state.paid&&(state.obligations.length?eligible.length>0:!pending)&&<form onSubmit={e=>{e.preventDefault();submit()}}>
   <fieldset disabled={busy}><legend>Submit test payment proof</legend>{state.obligations.length>0&&<div className="field"><label htmlFor="proof-obligation">Payment obligation</label><select id="proof-obligation" required value={obligationId} onChange={e=>setObligationId(e.target.value)}><option value="">Choose obligation</option>{eligible.map(o=><option key={o.id} value={o.id}>{o.kind==='deposit'?'Deposit':'Installment '+o.installment_no} · {formatPrice(Number(o.amount_centavos)/100)}</option>)}</select></div>}<div className="field"><label htmlFor="proof-pdf">Synthetic PDF (up to 5 MB)</label><input id="proof-pdf" type="file" required accept="application/pdf" onChange={e=>setFile(e.target.files?.[0]||null)}/></div>
   <button type="submit" className="btn btn-primary">Submit proof</button></fieldset>
  </form>}
  {state.proofs.map(p=><article key={p.id} className="booking-card__note">
   <h3>Proof · {p.status}</h3><p><strong>{obligationLabel(p)}</strong></p><p>{new Date(p.created_at).toLocaleString('en-PH',{timeZone:'Asia/Manila'})}</p>
   {p.decision_note&&<p>{p.decision_note}</p>}
   <button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>openProof(p)}>Open private proof</button>
   {download?.id===p.id&&<><a className="btn btn-ghost" href={download.url} download="simulated-payment-proof.pdf">Save private PDF</a><button type="button" className="btn btn-ghost" onClick={()=>setDownload(null)}>Close</button></>}
   {owner&&p.status==='pending'&&booking.status==='accepted'&&<><button type="button" className="btn btn-primary" disabled={busy} onClick={()=>{setNote('');setDecision({id:p.id,status:'confirmed'})}}>Confirm simulation</button><button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>{setNote('');setDecision({id:p.id,status:'rejected'})}}>Reject proof</button></>}
  </article>)}
  </>}
  {decision&&<Dialog title={decision.status==='confirmed'?'Confirm simulated payment?':'Reject payment proof?'} busy={busy} onClose={()=>setDecision(null)}>
   <p><strong>{obligationLabel(state.proofs.find(p=>p.id===decision.id))}</strong></p>
   <p>{decision.status==='confirmed'?'This records the selected obligation (or full rental and deposit for non-installment bookings) as simulated paid. No real funds are transferred.':'The renter may submit a new synthetic proof.'}</p>
   <div className="field"><label htmlFor="proof-decision-note">Decision note {decision.status==='rejected'?'(required)':'(optional)'}</label><textarea id="proof-decision-note" maxLength={500} value={note} disabled={busy} onChange={e=>setNote(e.target.value)}/></div>
   {error&&<p role="alert" className="form-error">{error}</p>}
   <button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>setDecision(null)}>Cancel</button>
   <button type="button" className="btn btn-primary" disabled={busy} onClick={review}>Save decision</button>
  </Dialog>}
 </section>
}
