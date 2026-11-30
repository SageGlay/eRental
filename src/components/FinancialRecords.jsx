import {useCallback,useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabaseClient.js'
import {formatPrice} from '../lib/format.js'
import {reportData,recordsCsv,rentalsCsv,receiptHtml,downloadRecord} from '../lib/financialRecords.js'
const manilaToday=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())
export default function FinancialRecords({bookingId=null}){
 const today=manilaToday()
 const [from,setFrom]=useState(today.slice(0,8)+'01'),[to,setTo]=useState(today)
 const [state,setState]=useState({loading:Boolean(bookingId),error:'',data:null})
 const active=useRef(null)
 const load=useCallback(async()=>{
  active.current?.abort()
  const c=new AbortController();active.current=c
  const timer=setTimeout(()=>c.abort(),15000)
  setState({loading:true,error:'',data:null})
  try{
   const args=bookingId?{p_booking:bookingId}:{p_from:from,p_to:to}
   const {data,error}=await supabase.rpc('rental_financial_records',args).abortSignal(c.signal)
   if(error)throw error
   const validated=reportData(data)
   if(active.current===c)setState({loading:false,error:'',data:validated})
  }catch{if(active.current===c)setState({loading:false,error:'Financial records could not be loaded. Check access, reconciliation, or choose a shorter report period.',data:null})}
  finally{clearTimeout(timer);if(active.current===c)active.current=null}
 },[bookingId,from,to])
 useEffect(()=>{if(bookingId)load();return()=>{active.current?.abort();active.current=null}},[bookingId,load])
 function change(set,value){active.current?.abort();active.current=null;set(value);setState({loading:false,error:'',data:null})}
 const d=state.data
 return <section className="availability-calendar" aria-label={bookingId?'Simulated receipts':'Owner financial export'}>
  <h2>{bookingId?'Receipts and financial records':'Owner financial export'}</h2>
  <p className="detail__meta">Simulated transactions only. Payment receipts preserve original payments; refunds and deposit deductions are separate records.</p>
  {!bookingId&&<form onSubmit={e=>{e.preventDefault();load()}}>
    <fieldset disabled={state.loading}><legend>Report period (Philippine dates)</legend>
     <div className="field"><label htmlFor="finance-from">From</label><input id="finance-from" type="date" required value={from} max={to} onChange={e=>change(setFrom,e.target.value)}/></div>
     <div className="field"><label htmlFor="finance-to">To</label><input id="finance-to" type="date" required value={to} min={from} onChange={e=>change(setTo,e.target.value)}/></div>
     <button type="submit" className="btn btn-primary">Prepare report</button>
    </fieldset><p className="detail__meta">Up to 366 days and 1,000 rows per file. Includes rentals created in the period or with payment activity in the period. CSV opens in Excel.</p>
   </form>}
  {bookingId&&<button className="btn btn-ghost" type="button" disabled={state.loading} onClick={load}>Refresh receipts</button>}
  {state.loading&&<p role="status">Checking records…</p>}
  {state.error&&<p className="form-error" role="alert">{state.error}</p>}
  {d&&(!bookingId?<><p role="status">{d.rentals.length} rental records · {d.records.length} payment/refund/deduction records.</p>
    <button className="btn btn-ghost" type="button" onClick={()=>downloadRecord('erental-rentals.csv',rentalsCsv(d),'text/csv;charset=utf-8')}>Download rental records CSV</button>
    <button className="btn btn-ghost" type="button" onClick={()=>downloadRecord('erental-financial-events.csv',recordsCsv(d),'text/csv;charset=utf-8')}>Download financial records CSV</button>
    <p className="detail__meta">Export is a snapshot of this request, not a live balance or tax document. Do not add deductions to received payments.</p></>:d.records.length===0?<p>No confirmed financial records yet.</p>:<ul className="booked-list">{d.records.map(r=><li key={r.reference}>
      <strong>{r.event_type==='payment'?'Payment receipt':r.event_type==='refund'?'Refund record':'Deposit deduction record'} · {formatPrice(r.amount_centavos/100)}</strong>
      <p>{r.kind}{r.installment_no? ' · Installment '+r.installment_no:''} · {new Date(r.recorded_at).toLocaleString('en-PH',{timeZone:'Asia/Manila'})}</p>
      <p style={{overflowWrap:'anywhere'}}>{r.reference}</p>
      <button type="button" className="btn btn-ghost" onClick={()=>downloadRecord(r.reference+'.html',receiptHtml(r),'text/html;charset=utf-8')}>Download printable record</button>
    </li>)}</ul>)}
 </section>
}
