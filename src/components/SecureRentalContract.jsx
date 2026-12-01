import {useCallback,useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabaseClient.js'
import {formatPrice,formatDate} from '../lib/format.js'
import {secureContractSummary,fundingRows} from '../lib/secureContract.js'
import Dialog from './Dialog.jsx'
import RentalProgressGuide from './RentalProgressGuide.jsx'
import SecureHandover from './SecureHandover.jsx'
import {terminalTotals} from '../lib/secureSettlement.js'
import SecureReturnSettlement from './SecureReturnSettlement.jsx'
import SecureDispute from './SecureDispute.jsx'
import SettlementAppeals from './SettlementAppeals.jsx'
import SecureTransactionAudit from './SecureTransactionAudit.jsx'
import {downloadContract} from '../lib/secureContractDownload.js'
import {paymentTiming} from '../lib/secureDispute.js'
import {receiptRecords,receiptText} from '../lib/secureReceipts.js'
import ReceiptPreview from './ReceiptPreview.jsx'
import {checkoutState} from '../lib/secureCheckout.js'
import {completeSandboxCheckout} from '../lib/selfServiceCheckout.js'
const selfService=__ERENTAL_SELF_SERVICE_SANDBOX__
import '../styles/availability-calendar.css'
import '../styles/secure-agreement.css'
import {agreementAcceptance,orderedAgreementSchedule} from '../lib/agreementPresentation.js'
const money=c=>formatPrice(c/100)
export default function SecureRentalContract({booking,owner}){
 const id=booking.id
 const [state,setState]=useState(null),[error,setError]=useState(''),[notice,setNotice]=useState('')
 const [count,setCount]=useState(1),[terms,setTerms]=useState(''),[decision,setDecision]=useState(null),[busy,setBusy]=useState(false)
 const [handoverProgress,setHandoverProgress]=useState(null),[returnProgress,setReturnProgress]=useState(null),[disputeProgress,setDisputeProgress]=useState(null)
 const [receipt,setReceipt]=useState(null)
 const active=useRef(null),write=useRef(null),attempt=useRef(null)
 const load=useCallback(async()=>{
  active.current?.abort()
  const c=new AbortController();active.current=c
  const timer=setTimeout(()=>c.abort(),15000)
  setState(null);setReceipt(null);setHandoverProgress(null);setReturnProgress(null)
  try{
   const [a,o,t,x,d,q]=await Promise.all([
    supabase.from('rental_agreements').select('id,booking_id,version,terms,secure_contract,owner_accepted_at,renter_accepted_at').eq('booking_id',id).abortSignal(c.signal).maybeSingle(),
    supabase.from('secure_payment_obligations').select('id,booking_id,agreement_id,kind,installment_no,amount_centavos,due_date,secure_funding_events(obligation_id,amount_centavos,funded_at),secure_checkout_attempts(id,status,amount_centavos,currency),secure_rental_releases(obligation_id,amount_centavos,released_at),secure_terminal_allocations(obligation_id,refund_centavos,deduction_centavos)').eq('booking_id',id).order('installment_no').abortSignal(c.signal),
    supabase.from('secure_transaction_settlements').select('outcome,reason,settled_at,negotiated').eq('booking_id',id).maybeSingle().abortSignal(c.signal),
    supabase.from('secure_cancellation_requests').select('booking_id').eq('booking_id',id).maybeSingle().abortSignal(c.signal),
    supabase.from('secure_dispute_cases').select('id').eq('booking_id',id).neq('status','resolved').maybeSingle().abortSignal(c.signal),
    supabase.rpc('secure_transaction_reconciliation',{p_booking:id}).abortSignal(c.signal)])
   if(a.error||o.error||t.error||x.error||d.error||q.error||(!a.data&&o.data?.length))throw Error('Unavailable')
   const summary=a.data?secureContractSummary(a.data,o.data):null
   for(const row of o.data||[])checkoutState(row,Boolean(fundingRows(row.secure_funding_events)?.length))
   const release=terminalTotals(o.data||[],t.data?.outcome||null,t.data?.negotiated===true)
   const receipts=a.data?receiptRecords(a.data,o.data||[],t.data):[]
   if(q.data?.balanced!==true||!['funded','released','refunded','deducted','held'].every(k=>q.data[k+'_centavos']===release[k]))throw Error('Reconciliation required.')
   if(active.current===c)setState({agreement:a.data,obligations:o.data||[],summary,release,receipts,settlement:t.data,cancelling:Boolean(x.data),disputed:Boolean(d.data)})
  }catch{if(active.current===c){setState({failed:true});setError('Secure rental records could not be checked. Financial records may require reconciliation. You can still open a dispute below.')}}
  finally{clearTimeout(timer);if(active.current===c)active.current=null}
 },[id])
 useEffect(()=>{load();return()=>{active.current?.abort();active.current=null;write.current?.abort();write.current=null}},[load])
 async function confirm(){
  if(!decision||write.current)return
  const c=new AbortController();write.current=c
  const timer=setTimeout(()=>c.abort(),15000)
  setBusy(true);setError('');setNotice('')
  try{
   if(decision.kind==='resolve'){
    await completeSandboxCheckout(supabase,__ERENTAL_SUPABASE_CONFIG__,decision.id,decision.outcome,c.signal)
    if(write.current===c){setNotice('Payment response recorded. Checking the transaction records.');setDecision(null);await load()}
    return
   }
   const publish=decision.kind==='publish', checkout=decision.kind==='checkout'
   const args=checkout?{p_obligation:decision.obligation,p_request:decision.id}:publish?{p_booking:id,p_contract:decision.id,p_count:decision.count,p_terms:decision.terms}:{p_booking:id,p_version_id:decision.id}
   const {data,error}=await supabase.rpc(checkout?'begin_sandbox_checkout':publish?'publish_secure_contract':'accept_rental_agreement',args).abortSignal(c.signal)
   if(error||publish&&data!==decision.id||checkout&&typeof data!=='string')throw Error('Unconfirmed')
   if(write.current===c){setNotice(checkout?'Checkout request recorded. Funds are not held until server confirmation.':publish?'Contract published. Both participants must accept it.':'Acceptance recorded.');attempt.current=null;setDecision(null);await load()}
  }catch{if(write.current===c){setError('Could not confirm the update. Check the refreshed contract before retrying.');setDecision(null);await load()}}
  finally{clearTimeout(timer);if(write.current===c){write.current=null;setBusy(false)}}
 }
 function publish(e){
  e.preventDefault();setError('')
  const note=terms.trim()
  if(!note||note.length>4000||!Number.isInteger(count)||count<1||count>12){setError('Enter terms and a valid installment count.');return}
  if(attempt.current&&(attempt.current.terms!==note||attempt.current.count!==count)){setError('An earlier publication is unresolved. Refresh the page before preparing different terms.');return}
  if(!attempt.current)attempt.current={kind:'publish',id:crypto.randomUUID(),count,terms:note}
  setDecision(attempt.current)
 }
 const a=state?.agreement,s=state?.summary,c=a?.secure_contract
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())
 return <section className="availability-calendar" aria-label="Secure online rental contract">
  <h2>Secure online rental</h2>
  <p className="detail__meta">Review your agreement, payment schedule and transaction records. Payments require server confirmation.</p>
  {error&&<p role="alert" className="form-error">{error}</p>}
  {notice&&<p role="status" className="form-success">{notice}</p>}
  <button type="button" className="btn btn-ghost" disabled={busy||!state} onClick={()=>{setError('');load()}}>Refresh contract</button>
  <RentalProgressGuide booking={booking} state={state} owner={owner} selfService={selfService} lifecycle={{handover:handoverProgress,returns:returnProgress,disputes:disputeProgress}}/>
  {!state?<p role="status">Checking secure contract…</p>:state.failed?<p>Contract unavailable.</p>:a?<><article className="secure-agreement" aria-label="Digital rental agreement">
   <header className="secure-agreement__header"><div><h3>Digital agreement · Version {a.version}</h3><p>{c.listing_title||'Rental listing'} · {formatDate(c.start_date)} – {formatDate(c.end_date)}</p></div><span className="secure-agreement__status">{s.mutual?'Accepted by both parties':'Awaiting acceptance'}</span></header>
   <dl className="secure-agreement__amounts"><div><dt>Rental amount</dt><dd>{money(s.rent)}</dd></div><div><dt>Required deposit</dt><dd>{money(s.deposit)}</dd></div><div><dt>Total agreement amount</dt><dd>{money(s.rent+s.deposit)}</dd></div><div><dt>Initial funding required</dt><dd>{money(s.initialDue)}</dd></div></dl>
   <section><h4>Rental terms and responsibilities</h4><p className="prewrap">{a.terms}</p></section>
   <section><h4>Payment policy</h4><p className="prewrap">{c.payment_policy}</p><h4>Dispute and settlement policy</h4><p className="prewrap">{c.dispute_policy}</p></section>
   <section aria-label="Agreement acknowledgments"><h4>Participant acceptance</h4><div className="secure-agreement__participants">{[['Owner',a.owner_accepted_at],['Renter',a.renter_accepted_at]].map(([label,value])=>{const accepted=agreementAcceptance(value);return <div key={label}><strong>{label}{(owner?label==='Owner':label==='Renter')?' (you)':''}</strong><p>{accepted.label}</p>{accepted.timestamp&&<time dateTime={value}>{accepted.timestamp}</time>}</div>})}</div>
   <p className="detail__meta">Acceptance is an authenticated electronic acknowledgment, not a certified digital signature.</p></section>
   </article>
   <h3>Payment overview</h3><dl className="secure-agreement__amounts"><div><dt>Funds held</dt><dd>{money(state.release.held)}</dd></div><div><dt>Released to owner</dt><dd>{money(state.release.released)}</dd></div><div><dt>Deposit held</dt><dd>{money(state.release.depositHeld)}</dd></div>
    <div><dt>Refunded</dt><dd>{money(state.release.refunded)}</dd></div><div><dt>Deposit deducted</dt><dd>{money(state.release.deducted)}</dd></div><div><dt>Remaining to fund</dt><dd>{state.settlement?.outcome==='cancelled'?'Cancelled — no amount due':money(s.remaining)}</dd></div></dl>
   <h3>Agreed funding schedule</h3><ol className="secure-agreement__schedule">{orderedAgreementSchedule(state.obligations).map(o=>{
    const status=checkoutState(o,Boolean(fundingRows(o.secure_funding_events).length))
    const released=Boolean(fundingRows(o.secure_rental_releases)?.length)
    const timing=paymentTiming(o.due_date,status==='held',today)
    const settled=Boolean(fundingRows(o.secure_terminal_allocations)?.length)
    const pendingAttempt=o.secure_checkout_attempts?.find(a=>a.status==='pending')
    const earlierReady=o.kind!=='rental'||o.installment_no===1||state.obligations.filter(p=>p.kind==='deposit'||p.kind==='rental'&&p.installment_no<o.installment_no).every(p=>fundingRows(p.secure_funding_events).length)
    return <li key={o.id}><div className="secure-agreement__schedule-row"><div><strong>{o.kind==='deposit'?'Required deposit':'Rental installment '+o.installment_no}</strong><p>Due {formatDate(o.due_date)}</p></div><div><strong>{money(Number(o.amount_centavos))}</strong><p>{settled?'Settled':released?'Released':state.settlement?.outcome==='cancelled'?'Closed — unfunded':{held:'Held',pending:'Awaiting confirmation',failed:'Payment failed',unfunded:'Unfunded'}[status]}</p></div></div>
     {!state.settlement&&timing==='overdue'&&<strong> · Overdue (not yet funded)</strong>}{!state.settlement&&timing==='due_today'&&<strong> · Due today</strong>}
     {pendingAttempt&&<p className="detail__meta" style={{overflowWrap:'anywhere'}}>Checkout reference: {pendingAttempt.id}. Awaiting server confirmation; refresh to check the outcome.</p>}
     {selfService&&pendingAttempt&&!owner&&booking.status==='accepted'&&!state.settlement&&!state.cancelling&&!state.disputed&&s.mutual&&earlierReady&&<div>
      <button type="button" className="btn btn-primary" disabled={busy} onClick={()=>setDecision({kind:'resolve',id:pendingAttempt.id,outcome:'succeeded',amount:Number(o.amount_centavos)})}>Complete payment</button>
      <button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>setDecision({kind:'resolve',id:pendingAttempt.id,outcome:'failed',amount:Number(o.amount_centavos)})}>Simulate payment failure</button>
     </div>}
     {!owner&&booking.status==='accepted'&&!state.settlement&&!state.cancelling&&!state.disputed&&s.mutual&&earlierReady&&['failed','unfunded'].includes(status)&&<button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>setDecision({kind:'checkout',id:crypto.randomUUID(),obligation:o.id,amount:Number(o.amount_centavos)})}>{status==='failed'?'Retry payment':'Proceed to checkout'}</button>}
    </li>
   })}</ol>
   {booking.status==='accepted'&&!state.settlement&&!state.cancelling&&!(owner?a.owner_accepted_at:a.renter_accepted_at)&&<button type="button" className="btn btn-primary" disabled={busy} onClick={()=>setDecision({kind:'accept',id:a.id})}>Accept this agreement</button>}
   {s.mutual&&<button type="button" className="btn btn-ghost" onClick={()=>{try{downloadContract(a,state.obligations)}catch(e){setError(e.message)}}}>Download accepted contract (printable HTML)</button>}
   {s.mutual&&<section aria-label="Transaction receipts"><h3>Payment, release and refund records</h3><p>Each confirmed transaction has its own reference. Downloaded records are not tax invoices.</p>{state.receipts.length===0?<p>No confirmed financial events.</p>:<ul>{state.receipts.map(r=><li key={r.reference}><strong>{{funding:'Payment',release:'Release',refund:'Refund',deduction:'Deduction'}[r.type]} · {money(r.amount_centavos)}</strong><p>{formatDate(r.recorded_at)} · {r.kind==='deposit'?'Security deposit':'Installment '+r.installment_no}</p><p className="detail__meta" style={{overflowWrap:'anywhere'}}>{r.reference}</p><button type="button" className="btn btn-ghost" onClick={()=>{try{setReceipt({row:r,text:receiptText(r)})}catch(e){setError(e.message)}}}>View receipt</button></li>)}</ul>}</section>}
   {state.disputed&&<p role="status">Dispute active. New checkout requests and releases remain blocked.</p>}
   {state.settlement?.negotiated&&<p>Negotiated closure: prior releases remain recorded, held funding refunded, unpaid obligations closed. Closure does not prove physical return.</p>}
   {s.mutual&&!state.settlement&&<p>{s.readyForHandoverReview?'Initial funding confirmed. Review the handover and release records below.':'Contract accepted. Proceed to checkout for the required payments. Funding depends on server confirmation.'}</p>}
  </>:<><p>No secure contract published yet.</p>{owner&&booking.status==='accepted'&&!state.settlement&&!state.cancelling&&!state.disputed&&<form onSubmit={publish}>
   <fieldset disabled={busy}><legend>Prepare digital agreement</legend><div className="field"><label htmlFor="secure-count">Payment plan</label><select id="secure-count" value={count} onChange={e=>setCount(Number(e.target.value))}>{Array.from({length:12},(_,i)=>i+1).map(n=><option key={n} value={n}>{n===1?'Full payment':n+' installments'}</option>)}</select></div>
   <div className="field"><label htmlFor="secure-terms">Rental terms and responsibilities</label><textarea id="secure-terms" value={terms} required maxLength={4000} onChange={e=>setTerms(e.target.value)}/></div>
   <p>Fixed booking prices and required deposit will be included automatically. The first installment and full required deposit must be funded before handover. Publishing locks this agreement; revisions are not yet supported.</p><p className="detail__meta">{terms.length.toLocaleString('en-PH')} / 4,000 characters</p>
   <button type="submit" className="btn btn-primary">Review contract publication</button></fieldset>
  </form>}</>}
  {state&&!state.failed&&<SecureHandover key={id} booking={{...booking,status:state.settlement?.outcome||booking.status}} owner={owner} onProgress={setHandoverProgress} ready={Boolean(s?.readyForHandoverReview)&&!state.cancelling&&!state.settlement}/>} 
  {state&&!state.failed&&<SecureReturnSettlement key={id+'-return'} booking={booking} owner={owner} settlement={state.settlement} onProgress={setReturnProgress}/>}
  <SecureDispute booking={booking} closed={Boolean(state?.settlement)} onProgress={setDisputeProgress}/><SecureTransactionAudit bookingId={id}/>{state?.settlement&&<SettlementAppeals bookingId={id}/>}
  <aside className="availability-calendar" aria-label="Payment information">
   <h3>Payment information</h3>
   <p className="detail__meta">All payments, deposits, releases, refunds and settlements on eRental are simulated for academic and testing purposes. No real money is collected, transferred or refunded. No live payment gateway is connected.</p>
  </aside>
  {receipt&&<ReceiptPreview record={receipt.row} text={receipt.text} onClose={()=>setReceipt(null)}/>}
  {decision&&<Dialog title={decision.kind==='resolve'?(decision.outcome==='succeeded'?'Confirm payment?':'Simulate payment failure?'):decision.kind==='checkout'?'Proceed to checkout?':decision.kind==='publish'?'Publish immutable agreement?':'Accept the digital agreement?'} busy={busy} onClose={()=>setDecision(null)}>
    <p>{decision.kind==='resolve'?(decision.outcome==='succeeded'?'Confirm payment of '+money(decision.amount)+'. This is a simulated transaction. No real money will be charged and no payment details are collected.':'Record a simulated failure for this checkout. No funds will be added.'):decision.kind==='checkout'?'Request payment of '+money(decision.amount)+'. This is a simulated transaction. No real money will be charged. This request alone does not mark the obligation paid.':decision.kind==='publish'?'The payment schedule is calculated from the stored booking rate and dates. Both parties must accept the published terms.':'I have reviewed the rental terms, amount, payment schedule and required deposit. This records my electronic acknowledgment, not a certified digital signature.'}</p>
    {decision.kind==='publish'&&<div className="secure-agreement__review"><strong>Review before publishing</strong><p>Payment plan: {decision.count===1?'Full payment':decision.count+' installments'}</p><p className="prewrap">{decision.terms}</p><p className="detail__meta">The server determines the exact payment schedule from the stored booking. Review it before accepting the published version.</p></div>}
    {decision.kind==='accept'&&a&&s&&<div className="secure-agreement__review"><strong>Agreement version {a.version}</strong><p>Rental amount: {money(s.rent)} · Deposit: {money(s.deposit)}</p><p>Total agreement amount: {money(s.rent+s.deposit)}</p><p>Initial payment required: {money(s.initialDue)}</p></div>}
    <button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>setDecision(null)}>Cancel</button><button type="button" className="btn btn-primary" disabled={busy} onClick={confirm}>Confirm</button>
  </Dialog>}
 </section>
}
