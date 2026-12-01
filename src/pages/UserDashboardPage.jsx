import { useLocale } from '../context/LocaleContext.jsx'
import { translateKnown } from '../lib/localization.js'
import {useEffect,useRef,useState} from 'react'
import {Link} from 'react-router-dom'
import {useAuth} from '../context/AuthContext.jsx'
import {supabase} from '../lib/supabaseClient.js'
import {formatPrice,formatDate} from '../lib/format.js'
import {formatRange,STATUS_LABELS} from '../lib/bookings.js'
import {dashboardData,percent} from '../lib/secureDashboard.js'
import PageHeading from '../components/PageHeading.jsx'
import LoadError from '../components/LoadError.jsx'
import '../styles/user-dashboard.css'
const money=n=>n===null?'Needs reconciliation':formatPrice(n/100)
const filters=[['recent','Recent activity'],['applications','Applications'],['active','Active rentals'],['upcoming','Upcoming rentals'],['verification','Verification pending'],['disputes','Disputes and holds'],['history','Completed and cancelled']]
export default function UserDashboardPage(){
 const {user}=useAuth()
 return user&&<Dashboard key={user.id}/>
}
function Dashboard(){
 const {locale}=useLocale()
 const tr=value=>translateKnown(locale,value)
 const [role,setRole]=useState('renter'),[filter,setFilter]=useState('recent'),[page,setPage]=useState(0),[revision,setRevision]=useState(0),[state,setState]=useState(null)
 const active=useRef(null)
 useEffect(()=>{
  const c=new AbortController();active.current=c;setState(null)
  const timer=setTimeout(()=>c.abort(),15000)
  ;(async()=>{try{
   const {data,error}=await supabase.rpc('secure_user_dashboard',{p_role:role,p_filter:filter,p_page:page}).abortSignal(c.signal)
   if(error)throw error
   const value=dashboardData(data,role)
   if(active.current===c)setState({role,filter,page,value})
  }catch{if(active.current===c)setState({role,filter,page,error:true})}finally{clearTimeout(timer)}})()
  return()=>{if(active.current===c)active.current=null;c.abort();clearTimeout(timer)}
 },[role,filter,page,revision])
 const current=state?.role===role&&state.filter===filter&&state.page===page?state:null,d=current?.value,owner=role==='owner'
 const occupancy=d?percent(d.reserved,d.eligible):null
 const metrics=d?[
 ...(owner?[['Listings accepting requests',d.available,'Listing status, not date availability'],['Unavailable listings',d.unavailable,'Nonremoved inventory'],['Reserved listings today',occupancy===null?'Not applicable':occupancy+'%',d.reserved+' of '+d.eligible+' nonremoved listings'],['Rent released',money(d.released_centavos),'All-time simulated owner rent; excludes deposits']]:[['Applications pending',d.pending,'Awaiting owner decision'],['Total funded',money(d.funded_centavos),'All-time simulated funding, including deposits']]),
 ...(owner?[['Applications pending',d.pending,'Awaiting your decision']]:[]),
 ['Active rentals',d.active,'Confirmed booking dates include today'],['Upcoming rentals',d.upcoming,'Confirmed future dates'],
 ['Outstanding obligations',money(d.outstanding_centavos),'Mutually accepted secure contracts only'],
 ['Due in next 7 days',money(d.due_soon_centavos),'Includes today and day 7'],['Overdue obligations',money(d.overdue_centavos),'Unfunded obligations before today'],
 ['Rental funds held',money(d.rental_held_centavos),'Awaiting eligible release or refund'],['Security deposits held',money(d.deposit_held_centavos),'Separate from rent'],['Refunded funds',money(d.refunded_centavos),'All-time simulated refunds'],['Deposit deductions',money(d.deducted_centavos),'All-time simulated compensation'],
 ['Handover pending',d.handover_pending,'Confirmed secure rentals without approved handover'],['Return pending',d.return_pending,'Approved handover, rental end reached, no return response'],['Disputes / release holds',d.disputes,'Open cases or active holds']
 ]:[]
 const retry=()=>{setState(null);setRevision(n=>n+1)}
 return <section lang={locale} className="container page user-dashboard">
  <PageHeading title={tr("Dashboard")}>{tr("Rental activity, verification and simulated secure financial records.")}</PageHeading>
  <div className="dashboard-tools"><div className="field"><label htmlFor="dashboard-role">{tr("Rental role")}</label><select id="dashboard-role" value={role} onChange={e=>{setState(null);setRole(e.target.value);setFilter('recent');setPage(0)}}><option value="renter">{tr("Renter")}</option><option value="owner">{tr("Owner")}</option></select></div><button type="button" className="btn btn-ghost" onClick={retry}>{tr("Refresh dashboard")}</button></div>
  {!current?<p role="status">{tr("Loading dashboard…")}</p>:current.error?<LoadError onRetry={retry}>{tr("Dashboard could not be checked.")}</LoadError>:<>
   <p className="detail__meta">{tr('As of')} {formatDate(d.as_of)} · {tr('Philippine dates. Financial totals are simulated, secure bookings only.')}</p>
   {!d.balanced&&<p className="form-error" role="alert">{tr("Financial records require reconciliation; financial totals and schedule are withheld.")}</p>}
   {d.legacy>0&&<p>{d.legacy} {tr('legacy booking(s) included in activity, not secure financial totals.')}</p>}
   {d.unscheduled>0&&<p>{d.unscheduled} {tr('confirmed secure rental(s) need a mutually accepted contract; unagreed amounts are not included in the payment schedule.')}</p>}
   <div className="dashboard-metrics">{metrics.map(([label,value,note])=><article className="dashboard-metric" key={label}><h2>{tr(label)}</h2><strong>{typeof value==='string'?tr(value):value}</strong><p>{tr(note)}</p></article>)}</div>
   <nav className="dashboard-tools" aria-label={tr("Dashboard actions")}><Link className="btn btn-ghost" to="/payments">{tr("Financial center")}</Link><Link className="btn btn-primary" to={owner?'/bookings?tab=incoming':'/bookings'}>{owner?tr("Review applications"):tr("My applications and rentals")}</Link>{owner&&<><Link className="btn btn-ghost" to="/my-listings">{tr("Manage listings and availability")}</Link><Link className="btn btn-ghost" to="/dashboard/analytics">{tr("Business analytics")}</Link></>}</nav>
   <section className="dashboard-metric dashboard-section"><h2>{tr("Next payment obligations")}</h2>{!d.balanced?<p>{tr("Schedule withheld pending reconciliation.")}</p>:!d.due.length?<p>{tr("No outstanding agreed obligations.")}</p>:<ul className="dashboard-recent">{d.due.map(o=><li key={o.id}><div><strong>{o.title||tr("Rental listing")} · {o.kind==='deposit'?tr("Deposit"):tr("Rental payment")}</strong><p>{tr(money(o.amount_centavos))} · {formatDate(o.due_date)} · {o.due_date<d.as_of?tr("Overdue"):o.due_date===d.as_of?tr("Due today"):tr("Upcoming")}</p></div><Link className="btn btn-ghost" to={'/rentals/'+o.booking_id}>{tr("View payment record")}</Link></li>)}</ul>}<p>{tr("Up to eight earliest obligations; all totals include the full role scope.")}</p></section>
   <section className="dashboard-metric dashboard-section"><h2>{tr("Rental activity")}</h2><div className="dashboard-tools"><div className="field"><label htmlFor="dashboard-filter">{tr("Activity filter")}</label><select id="dashboard-filter" value={filter} onChange={e=>{setState(null);setFilter(e.target.value);setPage(0)}}>{filters.map(([v,l])=><option key={v} value={v}>{tr(l)}</option>)}</select></div></div>
    {d.recent.length===0?<p>{tr("No matching activity.")}</p>:<ul className="dashboard-recent">{d.recent.map(b=><li key={b.id}><div><strong>{b.title||tr("Rental listing")}</strong><p>{formatRange(b.start_date,b.end_date)} · {STATUS_LABELS[b.status]?tr(STATUS_LABELS[b.status]):b.status}</p>{b.secure_payment_required&&['accepted','completed','cancelled'].includes(b.status)&&<p>{tr('Contract')}: {b.contract_accepted?tr("Accepted"):tr("Not mutually accepted")} · {tr('Handover')}: {b.handover_status||tr("Not submitted")} · {tr('Return')}: {b.return_response|| (b.return_submitted?tr("Awaiting response"):tr("Not submitted"))}{b.disputed?' · '+tr('Open dispute'):b.frozen?' · '+tr('Release hold'):''}{b.settlement_outcome?' · '+tr('Settled')+': '+b.settlement_outcome:''}</p>}{!b.secure_payment_required&&<p>{tr("Legacy rental")}</p>}</div><Link className="btn btn-ghost" to={['accepted','completed','cancelled'].includes(b.status)?'/rentals/'+b.id:'/bookings'+(owner?'?tab=incoming':'')+'#booking-'+b.id}>{b.secure_payment_required&&['accepted','completed','cancelled'].includes(b.status)?tr("Contract, payments & receipts"):tr("View record")}</Link></li>)}</ul>}
    <div className="dashboard-tools"><button type="button" className="btn btn-ghost" disabled={page===0} onClick={()=>{setState(null);setPage(n=>n-1)}}>{tr("Previous")}</button><span>{tr('Page')} {page+1}</span><button type="button" className="btn btn-ghost" disabled={!d.has_more||page===10000} onClick={()=>{setState(null);setPage(n=>n+1)}}>{tr("Next")}</button></div>
   </section>
  </>}
 </section>
}
