import {useCallback,useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabaseClient.js'
import {formatPrice} from '../lib/format.js'
import {depositBreakdown,depositProposalArgs} from '../lib/depositSettlement.js'
import Dialog from './Dialog.jsx'
const money=n=>formatPrice(n/100)
export default function DepositSettlement({booking,owner}){
 const id=booking.id
 const [summary,setSummary]=useState(null),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false)
 const [error,setError]=useState(''),[feedback,setFeedback]=useState(''),[amount,setAmount]=useState('0'),[reason,setReason]=useState(''),[decision,setDecision]=useState(null),[note,setNote]=useState('')
 const active=useRef(null),working=useRef(false),mounted=useRef(false)
 const load=useCallback(async()=>{
  active.current?.abort();const c=new AbortController();active.current=c
  const timer=setTimeout(()=>c.abort(),15000)
  setLoading(true);setSummary(null)
  try{const {data,error}=await supabase.rpc('rental_deposit_summary',{p_booking:id}).abortSignal(c.signal)
   if(error||!data)throw Error('Unavailable')
   depositBreakdown(data)
   if(active.current===c)setSummary(data)
  }catch{if(active.current===c)setError('Deposit records could not be checked. Refresh before continuing.')}
  finally{clearTimeout(timer);if(active.current===c){setLoading(false);active.current=null}}
 },[id])
 useEffect(()=>{mounted.current=true;load();return()=>{mounted.current=false;active.current?.abort();active.current=null}},[load])
 async function run(name,args){
  if(working.current)return
  working.current=true;setBusy(true);setError('');setFeedback('')
  const c=new AbortController(),timer=setTimeout(()=>c.abort(),15000)
  try{const {error}=await supabase.rpc(name,args).abortSignal(c.signal);if(error)throw error
   if(mounted.current){setDecision(null);setFeedback('Simulated deposit update recorded.');await load()}
  }catch{if(mounted.current){setDecision(null);setError('Update not confirmed. Check the refreshed record before retrying.');await load()}}
  finally{clearTimeout(timer);working.current=false;if(mounted.current)setBusy(false)}
 }
 function propose(e){
  e.preventDefault();setError('')
  try{const args=depositProposalArgs(id,summary,amount,reason);setDecision({kind:'publish',args})}catch(e){setError(e.message)}
 }
 function respond(kind){setNote('');setDecision({kind})}
 function confirm(){
  if(decision.kind==='publish')return run('propose_rental_deposit',decision.args)
  const text=note.trim()
  if(decision.kind==='dispute'&&(!text||text.length>1000)){setError('Enter a dispute reason of up to 1,000 characters.');return}
  run('respond_rental_deposit',{p_booking:id,p_decision:decision.kind,p_note:decision.kind==='dispute'?text:null})
 }
 const d=summary?depositBreakdown(summary):null,s=summary?.settlement
 return <section className="availability-calendar" aria-label="Simulated deposit settlement">
  <h2>Deposit management (simulation)</h2>
  <p className="detail__meta">Original payment records remain unchanged. These entries record simulated settlement only, not real fund transfers.</p>
  {feedback&&<p role="status" className="form-success">{feedback}</p>}
  {error&&<p role="alert" className="form-error">{error}</p>}
  <button type="button" className="btn btn-ghost" disabled={busy||loading} onClick={()=>{setError('');load()}}>Refresh deposit</button>
  {loading?<p role="status">Checking deposit records…</p>:d?<><dl>
   <div><dt>Status</dt><dd>{d.status}</dd></div><div><dt>Required</dt><dd>{money(d.required)}</dd></div>
   <div><dt>Originally paid</dt><dd>{money(d.paid)}</dd></div><div><dt>Held</dt><dd>{money(d.held)}</dd></div>
   <div><dt>Returned (simulated)</dt><dd>{money(d.returned)}</dd></div><div><dt>Deducted (simulated)</dt><dd>{money(d.deducted)}</dd></div>
  </dl>
  {s&&<div className="booking-card__note"><h3>Settlement record</h3><p>Originally proposed deduction: {money(s.proposed_deduction_centavos)}</p>{s.reason&&<p className="prewrap">{s.reason}</p>}{s.checkout_id&&<p>Linked to the damaged-condition check-out above.</p>}{s.dispute_note&&<p className="prewrap">Renter dispute: {s.dispute_note}</p>}
   {s.status==='disputed'&&<p>Nothing has been deducted. The owner may waive the deduction and record a full simulated return.</p>}
   {s.settled_at&&<p>Finalized: {new Date(s.settled_at).toLocaleString('en-PH',{timeZone:'Asia/Manila'})}</p>}
   {!owner&&s.status==='proposed'&&<><button className="btn btn-primary" type="button" disabled={busy} onClick={()=>respond('accept')}>Accept deduction</button><button className="btn btn-ghost" type="button" disabled={busy} onClick={()=>respond('dispute')}>Dispute deduction</button></>}
   {owner&&['proposed','disputed'].includes(s.status)&&<button className="btn btn-ghost" type="button" disabled={busy} onClick={()=>respond('waive')}>Waive deduction and return deposit</button>}
  </div>}
  {owner&&summary.booking_status==='completed'&&d.held>0&&!s&&<form onSubmit={propose}><fieldset disabled={busy}><legend>Record deposit settlement</legend>
   <div className="field"><label htmlFor="deposit-deduction">Proposed deduction (PHP; zero for full return)</label><input id="deposit-deduction" type="number" min="0" max={d.held/100} step=".01" required value={amount} disabled={!summary.deduction_allowed} onChange={e=>setAmount(e.target.value)}/></div>
   {!summary.deduction_allowed&&<p>A deduction requires a recorded damaged-condition check-out. Full return remains available.</p>}
   <div className="field"><label htmlFor="deposit-reason">Reason (required for deduction)</label><textarea id="deposit-reason" maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)}/></div>
   <button className="btn btn-primary" type="submit">Review settlement</button>
  </fieldset></form>}
  </>:<p>Deposit details unavailable.</p>}
  {decision&&<Dialog title="Confirm simulated deposit decision" busy={busy} onClose={()=>setDecision(null)}>
   <p>{decision.kind==='publish'?(decision.args.p_deduction_centavos===0?'Record a full simulated return.':'Propose a deduction of '+money(decision.args.p_deduction_centavos)+'. The deposit stays held until the renter accepts.'):decision.kind==='accept'?'Accept the recorded deduction and simulated return of the remainder.':decision.kind==='waive'?'Waive the proposed deduction and record a full simulated return.':'Dispute the deduction. No amount will be deducted.'}</p>
   {decision.kind==='dispute'&&<div className="field"><label htmlFor="deposit-dispute">Dispute reason</label><textarea id="deposit-dispute" maxLength={1000} disabled={busy} value={note} onChange={e=>setNote(e.target.value)}/></div>}
   {error&&<p role="alert" className="form-error">{error}</p>}
   <button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>setDecision(null)}>Cancel</button><button type="button" className="btn btn-primary" disabled={busy} onClick={confirm}>Confirm decision</button>
  </Dialog>}
 </section>
}
