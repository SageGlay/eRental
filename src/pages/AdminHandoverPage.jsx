import {useCallback,useEffect,useRef,useState} from 'react'
import {useAuth} from '../context/AuthContext.jsx'
import {supabase} from '../lib/supabaseClient.js'
import {CONDITIONS} from '../lib/rentalAgreement.js'
import {formatDate} from '../lib/format.js'
import AdminNavigation from '../components/AdminNavigation.jsx'
import PageHeading from '../components/PageHeading.jsx'
import PrivateHandoverPhoto from '../components/PrivateHandoverPhoto.jsx'
import '../styles/admin-reports.css'
export default function AdminHandoverPage(){
 const {user}=useAuth()
 return user&&<Queue key={user.id}/>
}
function Queue(){
 const [page,setPage]=useState(0),[state,setState]=useState(null)
 const active=useRef(null)
 const load=useCallback(async()=>{
  active.current?.abort();const c=new AbortController();active.current=c;setState(null)
  const timer=setTimeout(()=>c.abort(),15000)
  try{
   const {data,error}=await supabase.rpc('secure_handover_queue',{p_page:page}).abortSignal(c.signal)
   if(error||!Array.isArray(data)||data.length>25)throw Error('Unavailable')
   if(active.current===c)setState({rows:data})
  }catch{if(active.current===c)setState({failed:true})}
  finally{clearTimeout(timer);if(active.current===c)active.current=null}
 },[page])
 useEffect(()=>{load();return()=>{active.current?.abort();active.current=null}},[load])
 return <section className="container page moderation-workspace"><AdminNavigation/><div className="moderation-workspace__body">
  <PageHeading title="Handover verification"><p>Private evidence acknowledged by both participants. Read-only review queue; approvals and payouts are not enabled.</p></PageHeading>
  <button className="btn btn-ghost" type="button" disabled={!state} onClick={load}>Refresh queue</button>
  {!state?<p role="status">Loading evidence…</p>:state.failed?<p role="alert">Evidence queue unavailable. Check your access and refresh.</p>:<>
   <p role="status">Page {page+1}</p>{!state.rows.length?<p>No submissions on this page.</p>:<ul className="moderation-queue">{state.rows.map(h=><li key={h.id} className="moderation-card"><div className="moderation-card__content">
   <h3>{h.title||'Rental listing'}</h3><p>{formatDate(h.start_date)} – {formatDate(h.end_date)}</p><p>Condition: {CONDITIONS[h.condition]||h.condition}</p><p>{h.notes}</p>
   <p>Renter acknowledgment: {new Date(h.renter_ack_at).toLocaleString('en-PH',{timeZone:'Asia/Manila'})}</p><p>Owner confirmation: {new Date(h.owner_confirmed_at).toLocaleString('en-PH',{timeZone:'Asia/Manila'})}</p><PrivateHandoverPhoto path={h.photo_path}/>
   <p>Awaiting review. No release authorized.</p></div></li>)}</ul>}
   <button type="button" className="btn btn-ghost" disabled={!page} onClick={()=>setPage(n=>n-1)}>Previous page</button><button type="button" className="btn btn-ghost" disabled={state.rows.length<25||page===10000} onClick={()=>setPage(n=>n+1)}>Next page</button>
  </>}
 </div></section>
}
