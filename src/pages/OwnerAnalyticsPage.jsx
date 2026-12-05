import { useLocale } from '../context/LocaleContext.jsx'
import { translateKnown } from '../lib/localization.js'
import {useEffect,useRef,useState} from 'react'
import {Link} from 'react-router-dom'
import {useAuth} from '../context/AuthContext.jsx'
import {supabase} from '../lib/supabaseClient.js'
import {formatPrice,formatDate} from '../lib/format.js'
import {analyticsData,analyticsCsv,downloadText,reportRange,manilaToday,percent} from '../lib/secureDashboard.js'
import {ownerBusinessText} from '../lib/ownerBusiness.js'
import PageHeading from '../components/PageHeading.jsx'
import LoadError from '../components/LoadError.jsx'
import InformationPanel from '../components/InformationPanel.jsx'
import '../styles/user-dashboard.css'
const money=n=>n===undefined?'Withheld':formatPrice(n/100)
const rate=(n,d)=>percent(n,d)===null?'N/A':percent(n,d)+'%'
function Chart({title,rows,metric,format}){
 const {locale}=useLocale()
 const tr=value=>translateKnown(locale,value)
 const values=rows.map(metric),max=Math.max(1,...values.filter(v=>typeof v==='number'))
 return <section className="dashboard-metric dashboard-section"><h2>{title}</h2><ul className="dashboard-chart">{rows.map((r,i)=><li key={r.key}><span>{formatDate(r.key)}</span><span className="dashboard-chart-track" aria-hidden="true"><span className="dashboard-chart-bar" style={{display:'block',width:(values[i]===null?0:values[i]/max*100)+'%'}}/></span><strong>{values[i]===null?tr("N/A"):format(values[i])}</strong></li>)}</ul></section>
}
function ReportsTable({rows,listings,balanced}){
 const {locale}=useLocale()
 const tr=value=>translateKnown(locale,value)
 return <div className="dashboard-table-wrap" tabIndex={0} role="region" aria-label={listings?tr("Individual listing performance"):tr("Monthly performance")}><table className="dashboard-table"><thead><tr><th scope="col">{listings?tr("Listing"):tr("Month")}</th><th scope="col">{tr("Views")}</th><th scope="col">{tr("Inquiries")}</th><th scope="col">{tr("Applications")}</th><th scope="col">{tr("Accepted / completed")}</th><th scope="col">{tr("Conversion")}</th><th scope="col">{tr("Reservation utilization")}</th>{balanced&&<><th scope="col">{tr("Rent funded")}</th><th scope="col">{tr("Rent released")}</th><th scope="col">{tr("Refunded")}</th><th scope="col">{tr("Deposit compensation")}</th></>}</tr></thead><tbody>{rows.map(r=><tr key={listings?r.listing_id:r.key}><th scope="row">{listings?r.title||tr("Rental listing"):formatDate(r.key)}</th><td>{r.views??tr("Unavailable")}</td><td>{r.inquiries}</td><td>{r.applications}</td><td>{r.accepted_now}</td><td>{tr(rate(r.accepted_now,r.applications))}</td><td>{tr(rate(r.reserved_days,r.capacity_days))} ({r.reserved_days}/{r.capacity_days} {tr('days')})</td>{balanced&&<><td>{tr(money(r.collected))}</td><td>{tr(money(r.released))}</td><td>{tr(money(r.refunded))}</td><td>{tr(money(r.deducted))}</td></>}</tr>)}</tbody></table></div>
}
export default function OwnerAnalyticsPage(){
 const {user}=useAuth();return user&&<Analytics key={user.id} userId={user.id}/>
}
function Analytics({userId}){
 const {locale}=useLocale()
 const tr=value=>translateKnown(locale,value)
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
 return <section lang={locale} className="container page user-dashboard">
  <PageHeading title={tr("Business analytics")} actions={<Link className="btn btn-ghost" to="/dashboard">{tr("Back to dashboard")}</Link>}>{locale === "fil" ? "Mga ulat ng may-ari mula sa iyong mga rental at tala ng bayad." : "Owner reports based on your rentals and payment records."}</PageHeading>
  <form className="dashboard-tools" onSubmit={apply}><div className="field"><label htmlFor="report-from">{tr("From (Philippine date)")}</label><input id="report-from" type="date" required max={today} value={start} onChange={e=>setStart(e.target.value)}/></div><div className="field"><label htmlFor="report-through">{tr("Through (inclusive)")}</label><input id="report-through" type="date" required min={start} max={today} value={end} onChange={e=>setEnd(e.target.value)}/></div><div className="field"><label htmlFor="report-listing">{tr("Listing")}</label><select id="report-listing" value={listing} onChange={e=>setListing(e.target.value)}><option value="">{tr("All owned listings")}</option>{options?.slice(0,250).map(l=><option key={l.id} value={l.id}>{l.title}</option>)}</select></div><button type="submit" className="btn btn-primary">{tr("Apply filters")}</button></form>
  {optionError&&<p role="alert">{tr("Listing filter could not be loaded. Refresh the page to retry.")}</p>}{options?.length>250&&<p>{tr("All-listing reports are limited to 250 listings. Choose a listing; only the first 250 are currently shown.")}</p>}{error&&<p role="alert" className="form-error">{tr(error)}</p>}
  {!current?<p role="status">{tr("Loading report…")}</p>:current.failed?<LoadError onRetry={()=>setRequest({...request})}>{tr("Report unavailable. Check the date range and listing scope, then retry.")}</LoadError>:<>
   <p className="detail__meta">{tr('Report')}: {formatDate(d.start)} – {formatDate(d.end)} · {tr('Generated from current records as of')} {formatDate(d.as_of)}.</p>
   {!d.balanced&&<p role="alert" className="form-error">{tr("Ledger reconciliation required. Financial metrics and downloads are withheld.")}</p>}
   {d.legacy_bookings>0&&<p>{tr("Legacy bookings are included in activity and reservation metrics, not secure-ledger money.")}</p>}
   <div className="dashboard-metrics">{[[tr("Rent released"),money(r.released),tr("Owner income, excluding deposits")],[tr("Rent funded"),money(r.collected),locale === "fil" ? "Kabuuang pondong inilaan sa upa" : "Total rent funding"],[tr("Deposit funded"),money(r.deposit_funded),tr("Separate from rent")],[tr("Refunded"),money(r.refunded),tr("Rental and deposit refunds")],[tr("Deposit compensation"),money(r.deducted),tr("Separate from owner rent")],[tr("Reservation utilization"),rate(r.reserved_days,r.capacity_days),tr("Current inventory proxy")],[tr("Daily signed-in views"),r.views??tr("Unavailable"),tr("No guest views; owner self-views excluded")],[tr("New inquiry threads"),r.inquiries,tr("Conversations opened in period")],[tr("Applications"),r.applications,tr("Submitted in period")],[tr("Application conversion"),rate(r.accepted_now,r.applications),tr("Current accepted/completed share")]].map(([label,value,note])=><article className="dashboard-metric" key={label}><h2>{label}</h2><strong>{typeof value==='string'?tr(value):value}</strong><p>{note}</p></article>)}</div>
   {d.balanced&&<><Chart title={locale === "fil" ? "Buwanang inilabas na upa" : "Monthly rent released"} rows={d.months} metric={r=>r.released} format={money}/><Chart title={tr("Monthly rental funding")} rows={d.months} metric={r=>r.collected} format={money}/></>}
   <Chart title={tr("Monthly reservation utilization")} rows={d.months} metric={r=>percent(r.reserved_days,r.capacity_days)} format={n=>n+'%'}/>
   <section className="dashboard-section"><h2>{tr("Monthly report")}</h2><ReportsTable rows={d.months} balanced={d.balanced}/></section>
   <section className="dashboard-section"><h2>{tr("Individual listing performance")}</h2>{d.listings.length?<ReportsTable rows={d.listings} listings balanced={d.balanced}/>:<p>{tr("No listings in this report scope.")}</p>}</section>
   <button type="button" className="btn btn-primary" disabled={!d.balanced} onClick={()=>{try{downloadText(analyticsCsv(d),'erental-owner-'+d.start+'-'+d.end+'.csv','text/csv;charset=utf-8')}catch(e){setError(e.message)}}}>{tr("Download Excel-compatible CSV")}</button>
   <section className="dashboard-section">
    <h2>{tr("How metrics are calculated")}</h2>
    {[
      'Report periods use Philippine dates. Reservation utilization divides currently reserved listing-days by eligible listing-days from creation within the selected period. It is an estimate, not verified occupancy.',
      'The denominator includes currently nonremoved inventory. Cancelled rentals are excluded, and historical availability is not reconstructed.',
      'Funding, releases and refunds are counted once on their recorded dates. All amounts come from the simulated ledger.',
      'Application conversion uses the current accepted or completed share of applications submitted in the period. Inquiry threads are counted when opened.',
      'Views count at most one signed-in nonowner viewer per listing per Philippine day. Incomplete periods are unavailable.',
    ].map(message => <p key={message}>{ownerBusinessText(locale, message)}</p>)}
    {d.view_coverage_start && <p>{ownerBusinessText(locale, 'View coverage started')} {formatDate(d.view_coverage_start)}.</p>}
   </section>
  </>}
  <InformationPanel title={tr("Payment information")}>
    <p>{tr("All payments, deposits, releases, refunds and settlements on eRental are simulated for academic and testing purposes. No real money is collected, transferred or refunded. No live payment gateway is connected.")}</p>
  </InformationPanel>
 </section>
}
