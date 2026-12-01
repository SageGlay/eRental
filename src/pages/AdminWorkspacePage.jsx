import { useLocale } from '../context/LocaleContext.jsx'
import { translateKnown } from '../lib/localization.js'
import {useEffect,useRef,useState} from 'react'
import {Link,useSearchParams} from 'react-router-dom'
import {useAuth} from '../context/AuthContext.jsx'
import {supabase} from '../lib/supabaseClient.js'
import {formatPrice,formatDate} from '../lib/format.js'
import {SECTIONS,COUNTS,AMOUNTS,overviewData,reviewBalance,allowedActions,reasonText,catalogInput} from '../lib/platformAdmin.js'
import AdminNavigation from '../components/AdminNavigation.jsx'
import PageHeading from '../components/PageHeading.jsx'
import Dialog from '../components/Dialog.jsx'
import LoadError from '../components/LoadError.jsx'
import SecureTransactionAudit from '../components/SecureTransactionAudit.jsx'
import '../styles/admin-reports.css'
import '../styles/user-dashboard.css'
const names={overview:'Overview',accounts:'Accounts',listings:'Listings',reports:'User reports',catalog:'Catalog',transactions:'Transaction oversight',audit:'Activity log'}
const captions={accounts:'Accounts',suspended:'Restricted accounts',verified:'Verified accounts',visible_listings:'Visible listings',listing_reports:'Open listing reports',user_reports:'Open user reports',verification_pending:'Pending verification',applications_pending:'Pending applications',secure_bookings:'Secure bookings',disputes:'Open transaction disputes',handover_pending:'Handover reviews',return_pending:'Return reviews'}
const money=n=>n==null?'Withheld':formatPrice(n/100)
const amounts={funded:'Confirmed funding',released:'Rental releases',held:'Funds held',refunded:'Refunded',deducted:'Deposit compensation'}
const actions={suspend:'Restrict new marketplace activity',reinstate:'Reinstate marketplace activity',quality_passed:'Record passing quality review',quality_needs_changes:'Request quality improvements',unpublish:'Unpublish listing',restore:'Restore listing',promote:'Promote listing',unpromote:'End promotion',dismissed:'Dismiss report',substantiated:'Substantiate report',catalog:'Save directory entry'}
export default function AdminWorkspacePage(){const {user}=useAuth();return user&&<Workspace key={user.id} actor={user.id}/>}
function Workspace({actor}){
 const {locale}=useLocale()
 const tr=value=>translateKnown(locale,value)
 const [params,setParams]=useSearchParams(),section=SECTIONS.includes(params.get('section'))?params.get('section'):'overview'
 const [search,setSearch]=useState(''),[query,setQuery]=useState(''),[page,setPage]=useState(0),[revision,setRevision]=useState(0),[state,setState]=useState(null)
 const [decision,setDecision]=useState(null),[reason,setReason]=useState(''),[name,setName]=useState(''),[kind,setKind]=useState('category'),[enabled,setEnabled]=useState(true),[days,setDays]=useState('7'),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
 const active=useRef(null),write=useRef(null)
 useEffect(()=>{
  const c=new AbortController();active.current=c;setState(null)
  const timer=setTimeout(()=>c.abort(),20000)
  ;(async()=>{try{
   const {data,error}=await (section==='overview'?supabase.rpc('admin_marketplace_overview'):supabase.rpc('admin_marketplace_rows',{p_section:section,p_search:query,p_page:page})).abortSignal(c.signal)
   if(error)throw error
   const value=section==='overview'?overviewData(data):data
   if(section!=='overview'&&(!Array.isArray(value)||value.length>26))throw Error('Invalid directory.')
   if(active.current===c)setState({section,query,page,value})
  }catch{if(active.current===c)setState({section,query,page,failed:true})}finally{clearTimeout(timer)}})()
  return()=>{if(active.current===c)active.current=null;c.abort();clearTimeout(timer)}
 },[section,query,page,revision])
 useEffect(()=>()=>{write.current?.abort();write.current=null},[])
 function choose(next){setSearch('');setQuery('');setPage(0);setState(null);setNotice('');setError('');setParams(next==='overview'?{}:{section:next})}
 function refresh(){setState(null);setRevision(n=>n+1)}
 function begin(action,row=null){setReason('');setError('');setName(row?.name||'');setKind(row?.kind||'category');setEnabled(row?.active??true);setDays('7');setDecision({action,row})}
 async function confirm(){
  if(!decision||write.current)return
  const {action,row}=decision
  let rpc,args
  try{
   const note=reasonText(reason)
   if(action==='catalog'){rpc='admin_catalog_action';args={...catalogInput(kind,name,enabled),p_id:row?.id||null,p_reason:note}}
   else if(section==='accounts'){rpc='admin_account_action';args={p_user:row.id,p_action:action,p_reason:note}}
   else if(section==='listings'&&action.startsWith('quality_')){rpc='admin_review_listing_quality';args={p_listing:row.id,p_decision:action.slice(8),p_reason:note}}
   else if(section==='listings'){const n=Number(days);if(action==='promote'&&(!Number.isInteger(n)||n<1||n>30))throw Error('Choose 1–30 days.');rpc='admin_listing_action';args={p_listing:row.id,p_action:action,p_reason:note,p_days:action==='promote'?n:null}}
   else if(section==='reports'){rpc='admin_resolve_user_report';args={p_id:row.id,p_decision:action,p_note:note}}
   else throw Error('Action unavailable.')
  }catch(e){setError(e.message);return}
  const c=new AbortController();write.current=c;setBusy(true);setError('');setNotice('')
  const timer=setTimeout(()=>c.abort(),15000)
  try{const {error}=await supabase.rpc(rpc,args).abortSignal(c.signal);if(error)throw error
   if(write.current===c){setDecision(null);setNotice('Administrative decision recorded.');refresh()}
  }catch{if(write.current===c){setDecision(null);setError('Decision not confirmed. Review refreshed records before retrying.');refresh()}}
  finally{clearTimeout(timer);if(write.current===c){write.current=null;setBusy(false)}}
 }
 const current=state?.section===section&&state.query===query&&state.page===page?state:null,d=current?.value
 return <section lang={locale} className="container page moderation-workspace"><AdminNavigation/><div className="moderation-workspace__body">
 <PageHeading title={tr("Platform administration")}><p>{tr("Marketplace controls, review queues and read-only simulated financial oversight.")}</p></PageHeading>
 <nav className="dashboard-tools" aria-label={tr("Administration workspace")}>{SECTIONS.map(s=><button key={s} type="button" className={'btn '+(s===section?'btn-primary':'btn-ghost')} aria-pressed={s===section} disabled={busy} onClick={()=>choose(s)}>{tr(names[s])}</button>)}</nav>
 {section!=='overview'&&<form className="dashboard-tools" onSubmit={e=>{e.preventDefault();setPage(0);setQuery(search.trim());refresh()}}><div className="field"><label htmlFor="admin-search">{tr('Search')} {tr(names[section])}</label><input id="admin-search" maxLength={120} value={search} onChange={e=>setSearch(e.target.value)}/></div><button type="submit" className="btn btn-primary" disabled={busy}>{tr("Search")}</button>{section==='catalog'&&<button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>begin('catalog')}>{tr("Add directory entry")}</button>}</form>}
 <button className="btn btn-ghost" type="button" disabled={busy} onClick={refresh}>{tr("Refresh records")}</button>
 {notice&&<p className="form-success" role="status">{tr(notice)}</p>}{error&&!decision&&<p className="form-error" role="alert">{tr(error)}</p>}
 {!current?<p role="status">{tr("Loading administration records…")}</p>:current.failed?<LoadError onRetry={refresh}>{tr("Records could not be checked.")}</LoadError>:section==='overview'?<>
  <p className="detail__meta">{tr('As of')} {formatDate(d.as_of)} · {tr('Philippine dates · Transaction totals exclude your own bookings.')}</p>
  <div className="dashboard-metrics">{COUNTS.map(k=><article className="dashboard-metric" key={k}><h2>{tr(captions[k])}</h2><strong>{d[k]}</strong></article>)}</div>
  <h2>{tr("Secure financial oversight (simulation)")}</h2>{!d.balanced&&<p role="alert" className="form-error">{tr("Ledger reconciliation required; all monetary totals withheld.")}</p>}
  <div className="dashboard-metrics">{AMOUNTS.map(k=><article className="dashboard-metric" key={k}><h2>{tr(amounts[k])}</h2><strong>{tr(money(d[k]))}</strong></article>)}</div>
  <h2>{tr("Six-month marketplace activity")}</h2><div className="dashboard-table-wrap" role="region" aria-label={tr("Monthly platform activity")} tabIndex={0}><table className="dashboard-table"><thead><tr><th scope="col">{tr("Month")}</th><th scope="col">{tr("New accounts")}</th><th scope="col">{tr("Applications submitted")}</th><th scope="col">{tr("New listings")}</th><th scope="col">{tr("Inquiry threads")}</th><th scope="col">{tr("Signed-in daily views")}</th><th scope="col">{tr("Rent funded")}</th><th scope="col">{tr("Rent released")}</th></tr></thead><tbody>{d.months.map(m=><tr key={m.month}><th scope="row">{formatDate(m.month)}</th><td>{m.registrations}</td><td>{m.applications}</td><td>{m.listings}</td><td>{m.inquiries}</td><td>{m.views??tr("Unavailable")}</td><td>{money(m.rent_funded)}</td><td>{money(m.rent_released)}</td></tr>)}</tbody></table></div>
  <p className="detail__meta">Current month is partial. Views are signed-in nonowner viewer-days; historical periods before tracking coverage ({d.view_coverage_start||'not available'}) are unavailable. Rent uses event dates and excludes deposits. Inquiry and booking trends exclude your own transactions.</p><h2>{tr("Specialized review queues")}</h2><div className="dashboard-tools">{[['/admin',tr("Listing reports")],['/admin/verification',tr("Identity verification")],['/admin/conversation-reports',tr("Conversation reports")],['/admin/review-disputes',tr("Review disputes")],['/admin/transactions/disputes',tr("Fraud and transaction recovery")],['/admin/handovers',tr("Handover review")],['/admin/settlements',tr("Return and refund review")]].map(([url,label])=><Link key={url} className="btn btn-ghost" to={url}>{tr(label)}</Link>)}</div>
 </>:<>
  <h2>{tr(names[section])}</h2><p className="detail__meta">{tr('Page')} {page+1} · {tr('25 records per page')}</p>
  {d.length===0?<p>{tr("No matching records.")}</p>:<ul className="moderation-queue">{d.slice(0,25).map(row=><li key={section==='catalog'?row.kind+':'+row.id:row.id} className="moderation-card"><div className="moderation-card__content">
   {section==='accounts'&&<><h3>{row.display_name||tr("Unnamed account")}</h3><p>{row.account_type} · {row.verified_at?tr("Verified"):tr("Unverified")} · {row.administrator?tr("Administrator"):row.suspended?tr("Restricted"):tr("Active")}</p><p style={{overflowWrap:'anywhere'}}>{row.id}</p><p>Created {formatDate(row.created_at)}</p></>}
   {section==='listings'&&<><h3>{row.title}</h3><p>{row.status} · {row.photos} {tr('photos')} · {row.open_reports} {tr('open reports')} · {tr('Quality')}: {row.quality_state||tr('unreviewed')}{row.owner_suspended?' · '+tr('Owner restricted'):''}</p>{row.promotion_until&&<p>{tr('Promotion expiry')}: {formatDate(row.promotion_until)}</p>}<Link className="btn btn-ghost" to={'/listings/'+row.id}>{tr("Inspect listing")}</Link></>}
   {section==='reports'&&<><h3>{row.reason} · {row.status}</h3><p className="prewrap">{row.details}</p><p style={{overflowWrap:'anywhere'}}>{tr('Reporter')}: {row.reporter_id} · {tr('Subject')}: {row.subject_id}</p>{row.decision_note&&<p>{tr('Decision')}: {row.decision_note}</p>}</>}
   {section==='catalog'&&<><h3>{row.name}</h3><p>{row.kind} · {row.active?tr("Active"):tr("Archived")}</p><button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>begin('catalog',row)}>{tr("Edit entry")}</button></>}
   {section==='transactions'&&<Transaction row={row}/>}
   {section==='audit'&&<><h3>{row.action} · {row.subject_type}</h3><p className="prewrap">{row.reason}</p><p style={{overflowWrap:'anywhere'}}>{tr('Subject')}: {row.subject_id} · {tr('Administrator')}: {row.actor_id}</p><p>{new Date(row.recorded_at).toLocaleString('en-PH',{timeZone:'Asia/Manila'})}</p></>}
   <div className="dashboard-tools">{allowedActions(section,row,actor).map(action=><button key={action} type="button" className="btn btn-ghost" disabled={busy} onClick={()=>begin(action,row)}>{tr(actions[action])}</button>)}</div>
  </div></li>)}</ul>}
  <div className="dashboard-tools"><button type="button" className="btn btn-ghost" disabled={busy||page===0} onClick={()=>setPage(n=>n-1)}>{tr("Previous")}</button><button type="button" className="btn btn-ghost" disabled={busy||d.length<26||page===10000} onClick={()=>setPage(n=>n+1)}>{tr("Next")}</button></div>
 </>}
 {decision&&<Dialog title={tr(actions[decision.action])} busy={busy} onClose={()=>setDecision(null)}>
  {decision.action==='suspend'&&<p>{tr("Blocks new listings, rental applications/acceptance and new conversations. Existing rental records, messages and recovery remain accessible. This does not ban authentication.")}</p>}
  {decision.action==='unpublish'&&<p>{tr("Remove this listing from public inventory without deleting rental records. Existing secure transactions remain intact.")}</p>}
  {decision.action==='promote'&&<div className="field"><label htmlFor="promotion-days">{tr("Free promotion duration (days)")}</label><input id="promotion-days" type="number" min="1" max="30" value={days} disabled={busy} onChange={e=>setDays(e.target.value)}/></div>}
  {decision.action==='catalog'&&<><div className="field"><label htmlFor="directory-kind">{tr("Directory")}</label><select id="directory-kind" value={kind} disabled={busy||Boolean(decision.row)} onChange={e=>setKind(e.target.value)}>{['category','barangay','landmark','amenity'].map(k=><option key={k} value={k}>{k}</option>)}</select></div><div className="field"><label htmlFor="directory-name">{tr("Name")}</label><input id="directory-name" maxLength={100} value={name} disabled={busy} onChange={e=>setName(e.target.value)}/></div><label><input type="checkbox" checked={enabled} disabled={busy} onChange={e=>setEnabled(e.target.checked)}/>{tr("Available for new selection")}</label><p>{tr("Archiving retains historical references.")}</p></>}
  <div className="field"><label htmlFor="admin-reason">{tr("Reason (required)")}</label><textarea id="admin-reason" maxLength={1000} value={reason} disabled={busy} onChange={e=>setReason(e.target.value)}/></div>{error&&<p role="alert" className="form-error">{tr(error)}</p>}
  <button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>setDecision(null)}>{tr("Cancel")}</button><button type="button" className="btn btn-primary" disabled={busy} onClick={confirm}>{tr("Record decision")}</button>
 </Dialog>}
 </div></section>
}
function Transaction({row}){
 const {locale}=useLocale()
 const tr=value=>translateKnown(locale,value)
 let balance=null;try{balance=reviewBalance(row.reconciliation)}catch{/* Fail closed. */}
 return <><h3>{row.title||tr("Rental listing")} · {row.status}</h3><p style={{overflowWrap:'anywhere'}}>{row.id}</p><p>{formatDate(row.start_date)} – {formatDate(row.end_date)}{row.frozen?' · '+tr('Release hold'):''}{row.disputed?' · '+tr('Open dispute'):''}</p>{balance?<dl>{AMOUNTS.map(k=><div key={k}><dt>{tr(amounts[k])}</dt><dd>{tr(money(balance[k]))}</dd></div>)}</dl>:<p role="alert">{tr("Financial records require reconciliation. No balances shown.")}</p>}<p>{tr("No direct balance editing or payout override. Use the appropriate review queue.")}</p><details><summary>{tr("Transaction audit")}</summary><SecureTransactionAudit bookingId={row.id}/></details></>
}
