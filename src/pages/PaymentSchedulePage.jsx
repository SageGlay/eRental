import {useCallback,useEffect,useRef,useState} from 'react'
import {Link} from 'react-router-dom'
import {supabase} from '../lib/supabaseClient.js'
import {useAuth} from '../context/AuthContext.jsx'
import {formatPrice,formatDate} from '../lib/format.js'
import {SCHEDULE_STATUS,schedulePage,scheduleLabel} from '../lib/paymentSchedule.js'
import PageHeading from '../components/PageHeading.jsx'
import FinancialRecords from '../components/FinancialRecords.jsx'
import LoadError from '../components/LoadError.jsx'
import '../styles/bookings.css'
import '../styles/availability-calendar.css'

export default function PaymentSchedulePage(){
 const {user}=useAuth()
 return <PaymentSchedule key={user.id}/>
}
function PaymentSchedule(){
 const [role,setRole]=useState('renter'),[filter,setFilter]=useState('open'),[page,setPage]=useState(0)
 const [state,setState]=useState({loading:true,error:false,data:null})
 const active=useRef(null)
 const load=useCallback(async()=>{
  active.current?.abort()
  const c=new AbortController();active.current=c
  const timer=setTimeout(()=>c.abort(),15000)
  setState({loading:true,error:false,data:null})
  try{
   const {data,error}=await supabase.rpc('rental_payment_schedule',{p_role:role,p_filter:filter,p_page:page}).abortSignal(c.signal)
   if(error)throw error
   const validated=schedulePage(data)
   if(active.current===c)setState({loading:false,error:false,data:validated})
  }catch{if(active.current===c)setState({loading:false,error:true,data:null})}
  finally{clearTimeout(timer)}
 },[role,filter,page])
 useEffect(()=>{load();return()=>{active.current?.abort();active.current=null}},[load])
 return <section className="container page bookings-page">
  <PageHeading title="Payment schedule"><p>Review simulated payment deadlines and recorded payment history.</p></PageHeading>
  <Link to="/bookings" className="btn btn-ghost">Back to bookings</Link>
  <section className="availability-calendar" aria-label="Payment schedule filters">
   <div className="field"><label htmlFor="payment-role">Rental role</label><select id="payment-role" value={role} onChange={e=>{setRole(e.target.value);setPage(0)}}><option value="renter">My rental payments</option><option value="owner">Payments for my listings</option></select></div>
   <div className="field"><label htmlFor="payment-filter">Payment status</label><select id="payment-filter" value={filter} onChange={e=>{setFilter(e.target.value);setPage(0)}}><option value="open">Outstanding and upcoming</option><option value="history">Payment history</option><option value="unscheduled">No recorded due date</option><option value="all">All records</option></select></div>
   <button className="btn btn-ghost" type="button" disabled={state.loading} onClick={()=>{if(page===0)load();else setPage(0)}}>Refresh schedule</button>
  </section>
  <p className="detail__meta">Due dates use Philippine calendar days. Older full-payment simulations have no recorded deadline. Deposit settlements after rental completion remain in the rental record. No real funds are charged.</p>
  {state.loading?<p role="status">Loading payment schedule…</p>:state.error?<LoadError onRetry={load}>Payment schedule could not be checked.</LoadError>:<>
   <p role="status">As of {formatDate(state.data.as_of)} · Page {page+1}</p>
   {state.data.entries.length===0?<p>No matching records on this page.</p>:<ul className="bookings">{state.data.entries.map(e=><li className="booking booking-card" key={e.entry_id}><div className="booking-card__content">
    <h3>{e.title||'Rental listing'}</h3>
    <p><strong>{scheduleLabel(e)}</strong> · {SCHEDULE_STATUS[e.status]}</p>
    {e.amount_centavos!==null&&<p>{formatPrice(e.amount_centavos/100)}</p>}
    {e.due_date&&<p>Due {formatDate(e.due_date)}</p>}
    {e.recorded_at&&<p className="detail__meta">Last recorded event: {new Date(e.recorded_at).toLocaleString('en-PH',{timeZone:'Asia/Manila'})}</p>}
    {e.under_review&&<p>Proof awaiting owner review; no payment confirmed yet.</p>}
    {e.status==='reconcile'&&<p className="form-error">Records need reconciliation before relying on a balance.</p>}
    <Link className="btn btn-ghost" to={'/rentals/'+e.booking_id}>Open rental record</Link>
   </div></li>)}</ul>}
   <div className="availability-calendar__navigation"><button className="btn btn-ghost" type="button" disabled={page===0} onClick={()=>setPage(n=>n-1)}>Previous page</button><button className="btn btn-ghost" type="button" disabled={!state.data.has_more||page===10000} onClick={()=>setPage(n=>n+1)}>Next page</button></div>
  </>}
  {role==='owner'&&<FinancialRecords/>}
 </section>
}
