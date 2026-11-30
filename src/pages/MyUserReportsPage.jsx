import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabaseClient.js'
import {useAuth} from '../context/AuthContext.jsx'
import {formatDate} from '../lib/format.js'
import PageHeading from '../components/PageHeading.jsx'
import LoadError from '../components/LoadError.jsx'
import '../styles/admin-reports.css'
export default function MyUserReportsPage(){const {user}=useAuth();return user&&<Reports key={user.id} actor={user.id}/>}
function Reports({actor}){
 const [page,setPage]=useState(0),[revision,setRevision]=useState(0),[state,setState]=useState(null)
 useEffect(()=>{
  let active=true;const c=new AbortController(),timer=setTimeout(()=>c.abort(),15000)
  setState(null)
  ;(async()=>{try{const {data,error}=await supabase.from('marketplace_user_reports').select('id,reason,details,status,created_at,decision_note,reviewed_at').eq('reporter_id',actor).order('created_at',{ascending:false}).order('id').range(page*25,page*25+25).abortSignal(c.signal);if(error)throw error;if(active)setState({page,rows:data||[]})}catch{if(active)setState({page,failed:true})}finally{clearTimeout(timer)}})()
  return()=>{active=false;clearTimeout(timer);c.abort()}
 },[actor,page,revision])
 const s=state?.page===page?state:null
 return <section className="container page"><PageHeading title="My account reports">Reports you submitted about marketplace accounts. Payment disputes and listing reports use their existing workflows.</PageHeading><button type="button" className="btn btn-ghost" onClick={()=>setRevision(n=>n+1)}>Refresh reports</button>{!s?<p role="status">Loading reports…</p>:s.failed?<LoadError onRetry={()=>setRevision(n=>n+1)}>Reports could not be loaded.</LoadError>:<><p>Page {page+1}</p>{s.rows.length?<ul className="moderation-queue">{s.rows.slice(0,25).map(r=><li className="moderation-card" key={r.id}><div className="moderation-card__content"><h3>{r.reason} · {r.status}</h3><p>{formatDate(r.created_at)}</p><p className="prewrap">{r.details}</p>{r.decision_note&&<p>Decision: {r.decision_note}</p>}</div></li>)}</ul>:<p>No account reports submitted.</p>}<button type="button" className="btn btn-ghost" disabled={!page} onClick={()=>setPage(n=>n-1)}>Previous</button><button type="button" className="btn btn-ghost" disabled={s.rows.length<26} onClick={()=>setPage(n=>n+1)}>Next</button></>}</section>
}
