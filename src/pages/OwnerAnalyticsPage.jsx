import {useEffect,useRef,useState} from 'react'
import {Link} from 'react-router-dom'
import {useAuth} from '../context/AuthContext.jsx'
import {supabase} from '../lib/supabaseClient.js'
import {formatPrice,formatDate} from '../lib/format.js'
import {analyticsData,analyticsCsv,downloadText,reportRange,manilaToday,percent} from '../lib/secureDashboard.js'
import PageHeading from '../components/PageHeading.jsx'
import LoadError from '../components/LoadError.jsx'
import '../styles/user-dashboard.css'
const money=n=>n===undefined?'Withheld':formatPrice(n/100)
const rate=(n,d)=>percent(n,d)===null?'N/A':percent(n,d)+'%'
function Chart({title,rows,metric,format}){
 const values=rows.map(metric),max=Math.max(1,...values.filter(v=>typeof v==='number'))
 return <section className="dashboard-metric dashboard-section"><h2>{title}</h2><ul className="dashboard-chart">{rows.map((r,i)=><li key={r.key}><span>{formatDate(r.key)}</span><span className="dashboard-chart-track" aria-hidden="true"><span className="dashboard-chart-bar" style={{display:'block',width:(values[i]===null?0:values[i]/max*100)+'%'}}/></span><strong>{values[i]===null?'N/A':format(values[i])}</strong></li>)}</ul></section>
}
function ReportsTable({rows,listings,balanced}){
 return <div className="dashboard-table-wrap" tabIndex={0} role="region" aria-label={listings?'Individual listing performance':'Monthly performance'}><table className="dashboard-table"><thead><tr><th scope="col">{listings?'Listing':'Month'}</th><th scope="col">Views</th><th scope="col">Inquiries</th><th scope="col">Applications</th><th scope="col">Accepted / completed</th><th scope="col">Conversion</th><th scope="col">Reservation utilization</th>{balanced&&<><th scope="col">Rent funded</th><th scope="col">Rent released</th><th scope="col">Refunded</th><th scope="col">Deposit compensation</th></>}</tr></thead><tbody>{rows.map(r=><tr key={listings?r.listing_id:r.key}><th scope="row">{listings?r.title||'Rental listing':formatDate(r.key)}</th><td>{r.views??'Unavailable'}</td><td>{r.inquiries}</td><td>{r.applications}</td><td>{r.accepted_now}</td><td>{rate(r.accepted_now,r.applications)}</td><td>{rate(r.reserved_days,r.capacity_days)} ({r.reserved_days}/{r.capacity_days} days)</td>{balanced&&<><td>{money(r.collected)}</td><td>{money(r.released)}</td><td>{money(r.refunded)}</td><td>{money(r.deducted)}</td></>}</tr>)}</tbody></table></div>
}
export default function OwnerAnalyticsPage(){
 const {user}=useAuth();return user&&<Analytics key={user.id} userId={user.id}/>
}
function Analytics({userId}){
 const today=manilaToday(),[start,setStart]=useState(today.slice(0,7)+'-01'),[end,setEnd]=useState(today),[listing,setListing]=useState('')
 const [options,setOptions]=useState(null),[optionError,setOptionError]=useState(false),[request,setRequest]=useState(()=>({p_start:today.slice(0,7)+'-01',p_end:today,p_listing:null})),[state,setState]=useState(null),[error,setError]=useState('')
 const active=useRef(null)
 useEffect(()=>{
  const c=new AbortController(),timer=setTimeout(()=>c.abort(),15000)
  ;(async()=>{try{const {data,error}=await supabase.from('listings').select('id,title').eq('owner_id',userId).order('title').order('id').limit(251).abortSignal(c.signal);if(error)throw error;if(!c.signal.aborted)setOptions(data)}catch{if(!c.signal.aborted)setOptionError(true)}finally{clearTimeout(timer)}})()
  return()=>{clearTimeout(timer);c.abort()}
 },[userId])
 useEffect(()=>{
  const c=new AbortController();active.current=c;setState(null)
  const timer=setTimeout(()=>c.abort(),20000)
  ;(async()=>{try{
   const {data,error}=await supabase.rpc('secure_owner_analytics',request).abortSignal(c.signal)
   if(error)throw error
   const report=analyticsData(data,request.p_start,request.p_end)
   if(request.p_listing&&(report.listings.length!==1||report.listings[0].listing_id!==request.p_listing))throw Error('Listing scope mismatch.')
   if(active.current===c)setState({request,report})
  }catch{if(active.current===c)setState({request,failed:true})}finally{clearTimeout(timer)}})()
  return()=>{if(active.current===c)active.current=null;c.abort();clearTimeout(timer)}
 },[request])
 function apply(e){e.preventDefault();setError('');try{setState(null);setRequest({...reportRange(start,end,today),p_listing:listing||null})}catch(e){setError(e.message)}}
 const current=state?.request===request?state:null,d=current?.report,r=d?.total
 return <section className="container page user-dashboard">
  <PageHeading title="Business analytics" actions={<Link className="btn btn-ghost" to="/dashboard">Back to dashboard</Link>}>Owner-only reports based on rental records and the simulated secure payment ledger.</PageHeading>
  <form className="dashboard-tools" onSubmit={apply}><div className="field"><label htmlFor="report-from">From (Philippine date)</label><input id="report-from" type="date" required max={today} value={start} onChange={e=>setStart(e.target.value)}/></div><div className="field"><label htmlFor="report-through">Through (inclusive)</label><input id="report-through" type="date" required min={start} max={today} value={end} onChange={e=>setEnd(e.target.value)}/></div><div className="field"><label htmlFor="report-listing">Listing</label><select id="report-listing" value={listing} onChange={e=>setListing(e.target.value)}><option value="">All owned listings</option>{options?.slice(0,250).map(l=><option key={l.id} value={l.id}>{l.title}</option>)}</select></div><button type="submit" className="btn btn-primary">Apply filters</button></form>
  {optionError&&<p role="alert">Listing filter could not be loaded. Refresh the page to retry.</p>}{options?.length>250&&<p>All-listing reports are limited to 250 listings. Choose a listing; only the first 250 are currently shown.</p>}{error&&<p role="alert" className="form-error">{error}</p>}
  {!current?<p role="status">Loading report…</p>:current.failed?<LoadError onRetry={()=>setRequest({...request})}>Report unavailable. Check the date range and listing scope, then retry.</LoadError>:<>
   <p className="detail__meta">Report: {formatDate(d.start)} – {formatDate(d.end)} · Generated from current records as of {formatDate(d.as_of)}.</p>
   {!d.balanced&&<p role="alert" className="form-error">Ledger reconciliation required. Financial metrics and downloads are withheld.</p>}
   {d.legacy_bookings>0&&<p>Legacy bookings are included in activity and reservation metrics, not secure-ledger money.</p>}
   <div className="dashboard-metrics">{[['Rent released',money(r.released),'Owner income, excluding deposits'],['Rent funded',money(r.collected),'Gross simulated rental funding'],['Deposit funded',money(r.deposit_funded),'Separate from rent'],['Refunded',money(r.refunded),'Rental and deposit refunds'],['Deposit compensation',money(r.deducted),'Separate from owner rent'],['Reservation utilization',rate(r.reserved_days,r.capacity_days),'Current inventory proxy'],['Daily signed-in views',r.views??'Unavailable','No guest views; owner self-views excluded'],['New inquiry threads',r.inquiries,'Conversations opened in period'],['Applications',r.applications,'Submitted in period'],['Application conversion',rate(r.accepted_now,r.applications),'Current accepted/completed share']].map(([label,value,note])=><article className="dashboard-metric" key={label}><h2>{label}</h2><strong>{value}</strong><p>{note}</p></article>)}</div>
   {d.balanced&&<><Chart title="Monthly simulated rent released" rows={d.months} metric={r=>r.released} format={money}/><Chart title="Monthly rental funding" rows={d.months} metric={r=>r.collected} format={money}/></>}
   <Chart title="Monthly reservation utilization" rows={d.months} metric={r=>percent(r.reserved_days,r.capacity_days)} format={n=>n+'%'}/>
   <section className="dashboard-section"><h2>Monthly report</h2><ReportsTable rows={d.months} balanced={d.balanced}/></section>
   <section className="dashboard-section"><h2>Individual listing performance</h2>{d.listings.length?<ReportsTable rows={d.listings} listings balanced={d.balanced}/>:<p>No listings in this report scope.</p>}</section>
   <button type="button" className="btn btn-primary" disabled={!d.balanced} onClick={()=>{try{downloadText(analyticsCsv(d),'erental-owner-'+d.start+'-'+d.end+'.csv','text/csv;charset=utf-8')}catch(e){setError(e.message)}}}>Download Excel-compatible CSV</button>
   <section className="dashboard-section"><h2>How metrics are calculated</h2><p>Rent released is recorded on release date, funding on confirmed funding date, and refunds/deductions on settlement date. These are not actual cash transfers. Application conversion uses current accepted/completed status of applications submitted during the period, not historical funnel or unique people. Inquiry threads count conversation creation, not message volume. Views count at most one signed-in nonowner viewer per listing per Philippine day, with coverage starting {d.view_coverage_start?formatDate(d.view_coverage_start):'when tracking is enabled'}; incomplete periods are unavailable. Occupancy estimates reserved listing-days from current accepted/completed booking dates divided by eligible days since listing creation for currently nonremoved inventory; excludes cancelled bookings and is not actual occupancy or historical availability.</p></section>
  </>}
 </section>
}
