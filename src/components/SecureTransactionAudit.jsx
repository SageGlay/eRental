import {useCallback,useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabaseClient.js'
const labels={bookings:'Booking',rental_agreements:'Contract',secure_payment_obligations:'Payment obligation',secure_checkout_attempts:'Checkout',secure_funding_events:'Funding',secure_handover_evidence:'Handover evidence',secure_handover_decisions:'Handover decision',secure_release_holds:'Release hold',secure_rental_releases:'Rental release',secure_returns:'Return',secure_cancellation_requests:'Cancellation request',secure_transaction_settlements:'Settlement',secure_terminal_allocations:'Refund or deduction allocation',secure_dispute_cases:'Dispute case',secure_dispute_statements:'Case statement',secure_dispute_proposals:'Proposed resolution',secure_dispute_reviews:'Independent review'}
export default function SecureTransactionAudit({bookingId}){
 const [rows,setRows]=useState(null),[page,setPage]=useState(0),[error,setError]=useState(false)
 const active=useRef(null)
 const load=useCallback(async()=>{
  active.current?.abort();const c=new AbortController();active.current=c;setRows(null);setError(false)
  const timer=setTimeout(()=>c.abort(),15000)
  try{const {data,error}=await supabase.from('secure_transaction_audit').select('id,entity,action,state,reference,recorded_at').eq('booking_id',bookingId).order('id',{ascending:false}).range(page*25,page*25+24).abortSignal(c.signal)
   if(error||!Array.isArray(data))throw Error('Unavailable')
   if(active.current===c)setRows(data)
  }catch{if(active.current===c)setError(true)}
  finally{clearTimeout(timer);if(active.current===c)active.current=null}
 },[bookingId,page])
 useEffect(()=>{load();return()=>{active.current?.abort();active.current=null}},[load])
 return <section aria-label="Transaction audit history"><h3>Transaction audit history</h3><p className="detail__meta">Recorded events since audit activation; no historical events are invented. This is not a receipt or proof of real payment.</p><button type="button" className="btn btn-ghost" onClick={load}>Refresh audit</button>{error?<p role="alert">Audit history unavailable.</p>:!rows?<p role="status">Loading history…</p>:<><p>Page {page+1}</p>{rows.length===0?<p>No recorded events on this page.</p>:<ol>{rows.map(r=><li key={r.id}><strong>{labels[r.entity]||r.entity}</strong> · {r.action}{r.state?' · '+r.state:''}<p>{new Date(r.recorded_at).toLocaleString('en-PH',{timeZone:'Asia/Manila'})}</p><p style={{overflowWrap:'anywhere'}}>Reference: {r.reference}</p></li>)}</ol>}<button type="button" className="btn btn-ghost" disabled={page===0} onClick={()=>setPage(n=>n-1)}>Previous</button><button type="button" className="btn btn-ghost" disabled={rows.length<25} onClick={()=>setPage(n=>n+1)}>Next</button></>}</section>
}
