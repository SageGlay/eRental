import {useEffect,useRef,useState} from 'react'
import {Link} from 'react-router-dom'
import {useAuth} from '../context/AuthContext.jsx'
import {supabase} from '../lib/supabaseClient.js'
import {formatDate,formatPrice} from '../lib/format.js'
import {manilaToday,downloadText} from '../lib/secureDashboard.js'
import {financeRange,financeData,financialCsv,financeReceipt} from '../lib/secureFinanceCenter.js'
import PageHeading from '../components/PageHeading.jsx'
import LoadError from '../components/LoadError.jsx'
import '../styles/user-dashboard.css'
const label=s=>String(s).replaceAll('_',' ')
export default function SecureFinancePage(){const {user}=useAuth();return user&&<Finance key={user.id}/>}
function Finance(){
 const today=manilaToday(),[role,setRole]=useState('renter'),[view,setView]=useState('schedule'),[from,setFrom]=useState(today.slice(0,7)+'-01'),[through,setThrough]=useState(today)
 const [request,setRequest]=useState(()=>({p_role:'renter',p_view:'schedule',p_from:today.slice(0,7)+'-01',p_to:today,p_page:0,p_export:false}))
 const [state,setState]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false)
 const active=useRef(null),exporting=useRef(null)
 useEffect(()=>{
  const c=new AbortController();active.current=c;setState(null);const timer=setTimeout(()=>c.abort(),20000)
  ;(async()=>{try{const {data,error}=await supabase.rpc('secure_finance_records',request).abortSignal(c.signal);if(error)throw error;const d=financeData(data,request);if(active.current===c)setState({request,d})}catch{if(active.current===c)setState({request,failed:true})}finally{clearTimeout(timer)}})()
  return()=>{if(active.current===c)active.current=null;c.abort();clearTimeout(timer)}
 },[request])
 useEffect(()=>()=>{exporting.current?.abort();exporting.current=null},[])
 const current=state?.request===request?state:null,d=current?.d
 function apply(e){e.preventDefault();setError('');try{setRequest({p_role:role,p_view:view,...financeRange(from,through),p_page:0,p_export:false})}catch(e){setError(e.message)}}
 async function exportCsv(){
  if(exporting.current||!d?.balanced)return
  const c=new AbortController();exporting.current=c;setBusy(true);setError('');const timer=setTimeout(()=>c.abort(),20000)
  const scope={...request,p_page:0,p_export:true}
  try{const {data,error}=await supabase.rpc('secure_finance_records',scope).abortSignal(c.signal);if(error)throw error;if(exporting.current===c)downloadText(financialCsv(data,scope),'erental-'+scope.p_role+'-'+scope.p_view+'-'+scope.p_from+'-'+scope.p_to+'.csv','text/csv;charset=utf-8')}
  catch{if(exporting.current===c)setError('Export unavailable. Narrow the dates (maximum 1,000 records) or resolve reconciliation.')}
  finally{clearTimeout(timer);if(exporting.current===c){exporting.current=null;setBusy(false)}}
 }
 return <section className="container page user-dashboard"><PageHeading title="Financial center" actions={<Link className="btn btn-ghost" to="/dashboard">Dashboard</Link>}>Secure rental obligations and recorded financial events. All amounts are simulated.</PageHeading>
 <form className="dashboard-tools" onSubmit={apply}><fieldset disabled={busy} className="dashboard-tools"><legend>Report filters</legend><div className="field"><label htmlFor="finance-role">Role</label><select id="finance-role" value={role} onChange={e=>setRole(e.target.value)}><option value="renter">Renter</option><option value="owner">Owner</option></select></div><div className="field"><label htmlFor="finance-view">View</label><select id="finance-view" value={view} onChange={e=>setView(e.target.value)}><option value="schedule">Payment schedule</option><option value="events">Payment, release and refund history</option></select></div><div className="field"><label htmlFor="finance-from">From (Philippine date)</label><input type="date" required id="finance-from" value={from} onChange={e=>setFrom(e.target.value)}/></div><div className="field"><label htmlFor="finance-through">Through (inclusive)</label><input type="date" required id="finance-through" min={from} value={through} onChange={e=>setThrough(e.target.value)}/></div><button type="submit" className="btn btn-primary">Apply filters</button></fieldset></form>
 <p>Schedule filters use contractual due dates, including future dates. History filters use actual recorded simulated event dates. Only mutually accepted secure contracts are included.</p>
 {error&&<p role="alert" className="form-error">{error}</p>}
 {!current?<p role="status">Checking records…</p>:current.failed?<LoadError onRetry={()=>setRequest({...request})}>Financial records unavailable.</LoadError>:<>
 <p className="detail__meta">{d.role} · {d.view} · {formatDate(d.from)} – {formatDate(d.through)} · As of {formatDate(d.as_of)}</p>
 {d.legacy>0&&<p>Legacy bookings are excluded from secure financial records.</p>}
 {!d.balanced?<p role="alert" className="form-error">Financial records withheld pending reconciliation. Open the relevant rental dispute if you need assistance.</p>:<>
 <button type="button" className="btn btn-primary" disabled={busy} onClick={exportCsv}>{busy?'Preparing…':'Download complete filtered CSV'}</button>
 <button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>setRequest({...request})}>Refresh</button>
 {d.rows.length===0?<p>No matching records.</p>:<div className="dashboard-table-wrap" role="region" tabIndex={0} aria-label="Financial records"><table className="dashboard-table"><thead><tr><th scope="col">Rental / reference</th><th scope="col">Date</th><th scope="col">Type</th><th scope="col">Amount</th><th scope="col">State</th><th scope="col">Record</th></tr></thead><tbody>{d.rows.map(r=><tr key={r.reference}><th scope="row">{r.title||'Rental listing'}<p style={{overflowWrap:'anywhere'}}>{r.reference}</p></th><td>{formatDate(r.day)}</td><td>{label(r.event_type)} · {r.kind==='deposit'?'Deposit':'Installment '+r.installment_no}</td><td>{formatPrice(r.amount_centavos/100)}</td><td>{label(r.state)}{r.restricted?' · Review hold':''}</td><td><Link className="btn btn-ghost" to={'/rentals/'+r.booking_id}>Rental record</Link>{d.view==='events'&&<button type="button" className="btn btn-ghost" onClick={()=>{try{downloadText(financeReceipt(r),r.reference+'.txt')}catch(e){setError(e.message)}}}>Download record</button>}</td></tr>)}</tbody></table></div>}
 <div className="dashboard-tools"><button type="button" className="btn btn-ghost" disabled={busy||request.p_page===0} onClick={()=>setRequest(p=>({...p,p_page:p.p_page-1}))}>Previous</button><span>Page {request.p_page+1}</span><button type="button" className="btn btn-ghost" disabled={busy||!d.overflow||request.p_page===10000} onClick={()=>setRequest(p=>({...p,p_page:p.p_page+1}))}>Next</button></div>
 <p>Payment records retain original funding and separately show releases, refunds and deductions. Exported records are not tax receipts or proof of actual transfer.</p>
 </>}
 </>}
 </section>
}
