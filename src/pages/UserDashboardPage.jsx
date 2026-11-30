import {useEffect,useRef,useState} from 'react'
import {Link} from 'react-router-dom'
import {useAuth} from '../context/AuthContext.jsx'
import {supabase} from '../lib/supabaseClient.js'
import {formatPrice,formatDate} from '../lib/format.js'
import {formatRange,STATUS_LABELS} from '../lib/bookings.js'
import {dashboardData,occupancy} from '../lib/userDashboard.js'
import PageHeading from '../components/PageHeading.jsx'
import LoadError from '../components/LoadError.jsx'
import '../styles/user-dashboard.css'
export default function UserDashboardPage(){
 const {user}=useAuth()
 return user&&<Dashboard key={user.id}/>
}
function Dashboard(){
 const [role,setRole]=useState('renter'),[revision,setRevision]=useState(0),[state,setState]=useState(null)
 const active=useRef(null)
 useEffect(()=>{
  const c=new AbortController();active.current=c
  const timer=setTimeout(()=>c.abort(),15000)
  setState(null)
  ;(async()=>{try{
   const {data,error}=await supabase.rpc('user_rental_dashboard',{p_role:role}).abortSignal(c.signal)
   if(error)throw error
   const value=dashboardData(data,role)
   if(active.current===c)setState({role,value})
  }catch{if(active.current===c)setState({role,error:true})}finally{clearTimeout(timer)}})()
  return()=>{active.current=null;c.abort();clearTimeout(timer)}
 },[role,revision])
 const current=state?.role===role?state:null,d=current?.value
 const money=n=>n===null?'Needs reconciliation':formatPrice(n/100)
 const owner=role==='owner'
 const metrics=d?(owner?[
 ['Reserved listings today',occupancy(d)===null?'Not applicable':occupancy(d)+'%',d.occupied_listings+' of '+d.eligible_listings+' nonremoved listings'],
 ['Net simulated rent collected',money(d.collected_centavos),'All time; deposits excluded'],
 ['Pending applications',d.pending,'Awaiting your decision'],
 ['Overdue obligations',money(d.overdue_centavos),'Scheduled obligations only']
 ]:[
 ['Pending applications',d.pending,'Awaiting owner decision'],
 ['Current rentals',d.current,'Confirmed dates include today'],
 ['Outstanding simulated balance',money(d.outstanding_centavos),'Confirmed rentals only'],
 ['Overdue obligations',money(d.overdue_centavos),'Scheduled obligations only']
 ]):[]
 return <section className="container page user-dashboard">
  <PageHeading title="Dashboard">Your rental activity and financial overview.</PageHeading>
  <div className="dashboard-tools"><div className="field"><label htmlFor="dashboard-role">Rental role</label><select id="dashboard-role" value={role} onChange={e=>{setState(null);setRole(e.target.value)}}><option value="renter">Renter</option><option value="owner">Owner</option></select></div><button className="btn btn-ghost" onClick={()=>{setState(null);setRevision(n=>n+1)}}>Refresh dashboard</button></div>
  {!current?<p role="status">Loading dashboard…</p>:current.error?<LoadError onRetry={()=>setRevision(n=>n+1)}>Dashboard could not be checked.</LoadError>:<>
   <p className="detail__meta">As of {formatDate(d.as_of)} · Philippine dates. Simulated records only.</p>
   <div className="dashboard-metrics">{metrics.map(([label,value,note])=><article className="dashboard-metric" key={label}><h2>{label}</h2><strong>{value}</strong><p>{note}</p></article>)}</div>
   {d.reconcile&&<p className="form-error" role="alert">Financial records require reconciliation; totals are withheld.</p>}
   {d.unscheduled>0&&<p>{d.unscheduled} confirmed rental(s) without a recorded payment deadline. These are excluded from overdue totals.</p>}
   <nav className="dashboard-tools" aria-label="Dashboard actions"><Link className="btn btn-primary" to={owner?'/bookings?tab=incoming':'/bookings'}>{owner?'Review applications':'My applications and rentals'}</Link><Link className="btn btn-ghost" to="/payments">Payment schedule and receipts</Link>{owner&&<Link className="btn btn-ghost" to="/my-listings">Manage listings</Link>}</nav>
   <section className="dashboard-metric"><h2>Recent rental activity</h2>{d.recent.length===0?<p>No rental activity yet.</p>:<ul className="dashboard-recent">{d.recent.map(b=><li key={b.id}><div><strong>{b.title||'Rental listing'}</strong><p>{formatRange(b.start_date,b.end_date)} · {STATUS_LABELS[b.status]||b.status}</p></div><Link className="btn btn-ghost" to={['accepted','completed','cancelled'].includes(b.status)?'/rentals/'+b.id:'/bookings'+(owner?'?tab=incoming':'')+'#booking-'+b.id}>View record</Link></li>)}</ul>}</section>
  </>}
 </section>
}
