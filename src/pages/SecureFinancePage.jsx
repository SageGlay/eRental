import { useLocale } from '../context/LocaleContext.jsx'
import { translateKnown, financeDisplayLabel } from '../lib/localization.js'
import {useEffect,useRef,useState} from 'react'
import {Link} from 'react-router-dom'
import {useAuth} from '../context/AuthContext.jsx'
import {supabase} from '../lib/supabaseClient.js'
import {formatDate,formatPrice} from '../lib/format.js'
import {manilaToday,downloadText} from '../lib/secureDashboard.js'
import {financeRange,financeData,financialCsv,financeReceipt,financePageTotals,financePreset} from '../lib/secureFinanceCenter.js'
import PageHeading from '../components/PageHeading.jsx'
import LoadError from '../components/LoadError.jsx'
import ReceiptPreview from '../components/ReceiptPreview.jsx'
import '../styles/user-dashboard.css'
export default function SecureFinancePage(){const {user}=useAuth();return user&&<Finance key={user.id}/>}
function Finance(){
 const {locale}=useLocale()
 const tr=value=>translateKnown(locale,value)
 const today=manilaToday(),[role,setRole]=useState('renter'),[view,setView]=useState('schedule'),[from,setFrom]=useState(today.slice(0,7)+'-01'),[through,setThrough]=useState(today)
 const [request,setRequest]=useState(()=>({p_role:'renter',p_view:'schedule',p_from:today.slice(0,7)+'-01',p_to:today,p_page:0,p_export:false}))
 const [state,setState]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false)
 const [receipt,setReceipt]=useState(null)
 const active=useRef(null),exporting=useRef(null)
 useEffect(()=>{
  const c=new AbortController();active.current=c;setState(null);const timer=setTimeout(()=>c.abort(),20000)
  ;(async()=>{try{const {data,error}=await supabase.rpc('secure_finance_records',request).abortSignal(c.signal);if(error)throw error;const d=financeData(data,request);if(active.current===c)setState({request,d})}catch{if(active.current===c)setState({request,failed:true})}finally{clearTimeout(timer)}})()
  return()=>{if(active.current===c)active.current=null;c.abort();clearTimeout(timer)}
 },[request])
 useEffect(()=>()=>{exporting.current?.abort();exporting.current=null},[])
 const current=state?.request===request?state:null,d=current?.d
 const totals=d?.balanced?financePageTotals(d):null
 const selectedReceipt=receipt?.scope===request?receipt:null
 function preset(kind){const range=financePreset(today,kind);setFrom(range.p_from);setThrough(range.p_to);setError('')}
 function apply(e){e.preventDefault();setError('');try{setRequest({p_role:role,p_view:view,...financeRange(from,through),p_page:0,p_export:false})}catch(e){setError(e.message)}}
 async function exportCsv(){
  if(exporting.current||!d?.balanced)return
  const c=new AbortController();exporting.current=c;setBusy(true);setError('');const timer=setTimeout(()=>c.abort(),20000)
  const scope={...request,p_page:0,p_export:true}
  try{const {data,error}=await supabase.rpc('secure_finance_records',scope).abortSignal(c.signal);if(error)throw error;if(exporting.current===c)downloadText(financialCsv(data,scope),'erental-'+scope.p_role+'-'+scope.p_view+'-'+scope.p_from+'-'+scope.p_to+'.csv','text/csv;charset=utf-8')}
  catch{if(exporting.current===c)setError('Export unavailable. Narrow the dates (maximum 1,000 records) or resolve reconciliation.')}
  finally{clearTimeout(timer);if(exporting.current===c){exporting.current=null;setBusy(false)}}
 }
 return <section lang={locale} className="container page user-dashboard"><PageHeading title={tr("Financial center")} actions={<Link className="btn btn-ghost" to="/dashboard">{tr("Dashboard")}</Link>}>{tr("Manage payment schedules, deposits and transaction history.")}</PageHeading>
 <form className="dashboard-tools" onSubmit={apply}><fieldset disabled={busy} className="dashboard-tools"><legend>{tr("Report filters")}</legend><div className="field"><label htmlFor="finance-role">{tr("Role")}</label><select id="finance-role" value={role} onChange={e=>setRole(e.target.value)}><option value="renter">{tr("Renter")}</option><option value="owner">{tr("Owner")}</option></select></div><div className="field"><label htmlFor="finance-view">{tr("View")}</label><select id="finance-view" value={view} onChange={e=>setView(e.target.value)}><option value="schedule">{tr("Payment schedule")}</option><option value="events">{tr("Payment, release and refund history")}</option></select></div><div className="field"><label htmlFor="finance-from">{tr("From (Philippine date)")}</label><input type="date" required id="finance-from" value={from} onChange={e=>setFrom(e.target.value)}/></div><div className="field"><label htmlFor="finance-through">{tr("Through (inclusive)")}</label><input type="date" required id="finance-through" min={from} value={through} onChange={e=>setThrough(e.target.value)}/></div><button type="submit" className="btn btn-primary">{tr("Apply filters")}</button></fieldset></form>
 <div className="dashboard-tools" aria-label={tr("Date shortcuts")}>
 <button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>preset('month')}>{tr("This month to date")}</button>
 <button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>preset('upcoming')}>{tr("Today and next 30 days")}</button>
 <span className="detail__meta">{tr("Choose a range, then apply filters.")}</span></div>
 <p>{tr("Schedule filters use contractual due dates, including future dates. History filters use actual recorded event dates. Only mutually accepted secure contracts are included.")}</p>
 {error&&<p role="alert" className="form-error">{tr(error)}</p>}
 {!current?<p role="status">{tr("Checking records…")}</p>:current.failed?<LoadError onRetry={()=>setRequest({...request})}>{tr("Financial records unavailable.")}</LoadError>:<>
 <p className="detail__meta">{d.role==='owner'?tr('Owner'):tr('Renter')} · {d.view==='schedule'?tr('Payment schedule'):tr('Payment, release and refund history')} · {formatDate(d.from)} – {formatDate(d.through)} · {tr('As of')} {formatDate(d.as_of)}</p>
 {d.legacy>0&&<p>{tr("Legacy bookings are excluded from secure financial records.")}</p>}
 {!d.balanced?<p role="alert" className="form-error">{tr("Financial records withheld pending reconciliation. Open the relevant rental dispute if you need assistance.")}</p>:<>
 {totals&&d.rows.length>0&&<section aria-label={tr("Displayed page totals")}><h2>{tr("Displayed page totals")}</h2><p className="detail__meta">{tr("These totals cover only the records on this page, not your account balance or complete filtered results.")}</p><div className="dashboard-metrics">{(d.view==='schedule'?[['Scheduled obligations',totals.scheduled],['Unfunded obligations',totals.unfunded],['Awaiting confirmation',totals.pending],['Overdue obligations',totals.overdue]]:[['Funding',totals.funding],['Release',totals.release],['Refund',totals.refund],['Deduction',totals.deduction]]).map(([label,amount])=><article className="dashboard-metric" key={label}><h2>{tr(label)}</h2><strong>{formatPrice(amount/100)}</strong></article>)}</div>{d.view==='schedule'&&<p className="detail__meta">{tr("Pending and overdue amounts are included in unfunded obligations; do not add these figures together.")}</p>}</section>}
 <button type="button" className="btn btn-primary" disabled={busy} onClick={exportCsv}>{busy?tr("Preparing…"):tr("Download complete filtered CSV")}</button>
 <button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>setRequest({...request})}>{tr("Refresh")}</button>
 {d.rows.length===0?<p>{tr("No matching records.")}</p>:<div className="dashboard-table-wrap" role="region" tabIndex={0} aria-label={tr("Financial records")}><table className="dashboard-table"><thead><tr><th scope="col">{tr("Rental / reference")}</th><th scope="col">{tr("Date")}</th><th scope="col">{tr("Type")}</th><th scope="col">{tr("Amount")}</th><th scope="col">{tr("State")}</th><th scope="col">{tr("Record")}</th></tr></thead><tbody>{d.rows.map(r=><tr key={r.reference}><th scope="row">{r.title||tr("Rental listing")}<p style={{overflowWrap:'anywhere'}}>{r.reference}</p></th><td>{formatDate(r.day)}</td><td>{financeDisplayLabel(locale, r.event_type)} · {r.kind==='deposit'?tr("Deposit"):tr("Installment")+' '+r.installment_no}</td><td>{formatPrice(r.amount_centavos/100)}</td><td>{financeDisplayLabel(locale, r.state)}{r.restricted?' · '+tr('Review hold'):''}</td><td><Link className="btn btn-ghost" to={'/rentals/'+r.booking_id}>{tr("Rental record")}</Link>{d.view==='events'&&<button type="button" className="btn btn-ghost" onClick={()=>{try{setReceipt({scope:request,row:r,text:financeReceipt(r)})}catch(e){setError(e.message)}}}>{tr("View receipt")}</button>}</td></tr>)}</tbody></table></div>}
 <div className="dashboard-tools"><button type="button" className="btn btn-ghost" disabled={busy||request.p_page===0} onClick={()=>setRequest(p=>({...p,p_page:p.p_page-1}))}>{tr("Previous")}</button><span>{tr('Page')} {request.p_page+1}</span><button type="button" className="btn btn-ghost" disabled={busy||!d.overflow||request.p_page===10000} onClick={()=>setRequest(p=>({...p,p_page:p.p_page+1}))}>{tr("Next")}</button></div>
 <p>{tr("Payment records retain original funding and separately show releases, refunds and deductions.")}</p>
 </>}
 </>}
 <aside className="dashboard-metric" aria-label={tr("Payment information")}><h2>{tr("Payment information")}</h2><p>{tr("All payments, deposits, releases, refunds and settlements on eRental are simulated for academic and testing purposes. No real money is collected, transferred or refunded. No live payment gateway is connected.")}</p><p>{tr("Exported records are not tax receipts or proof of actual transfer.")}</p></aside>
 {selectedReceipt&&<ReceiptPreview record={selectedReceipt.row} text={selectedReceipt.text} onClose={()=>setReceipt(null)} tr={tr}/>}
 </section>
}
