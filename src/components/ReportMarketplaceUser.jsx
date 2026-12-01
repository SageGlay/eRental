import {useRef,useState} from 'react'
import {useAuth} from '../context/AuthContext.jsx'
import {supabase} from '../lib/supabaseClient.js'
import Dialog from './Dialog.jsx'
import {reasonText} from '../lib/platformAdmin.js'
export default function ReportMarketplaceUser({subjectId,label='Report this account'}){
 const {user}=useAuth()
 const [open,setOpen]=useState(false),[reason,setReason]=useState('fraud'),[note,setNote]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
 const attempt=useRef(null),working=useRef(false)
 if(!user||!subjectId||user.id===subjectId)return null
 async function submit(e){
  e.preventDefault();if(working.current)return
  let details;try{details=reasonText(note,2000)}catch(e){setError(e.message);return}
  if(attempt.current&&(attempt.current.reason!==reason||attempt.current.details!==details)){setError('An earlier submission is unresolved. Restore the previous statement or reload before starting another report.');return}
  if(!attempt.current)attempt.current={id:crypto.randomUUID(),reason,details}
  working.current=true;setBusy(true);setError('')
  try{
   const {data,error}=await supabase.rpc('report_marketplace_user',{p_id:attempt.current.id,p_subject:subjectId,p_reason:reason,p_details:details}).abortSignal(AbortSignal.timeout(15000))
   if(error||typeof data!=='string')throw Error('Unconfirmed')
   setNotice('Report recorded for administrator review. If you already had an open report, its original statement was retained.');setOpen(false);attempt.current=null;setNote('')
  }catch{setError('Report could not be confirmed. Retry the same statement or reload to check your reports.')}
  finally{working.current=false;setBusy(false)}
 }
 return <div className="report-box">{notice?<p role="status" className="form-success">{notice}</p>:<button type="button" className="btn btn-ghost btn-small" onClick={()=>setOpen(true)}>{label}</button>}
 {open&&<Dialog title="Report a marketplace account" busy={busy} onClose={()=>setOpen(false)}><form onSubmit={submit}><fieldset disabled={busy}><legend>Describe the concern</legend><div className="field"><label htmlFor="account-report-reason">Reason</label><select id="account-report-reason" value={reason} onChange={e=>setReason(e.target.value)}>{[['fraud','Suspected fraud'],['harassment','Harassment'],['misrepresentation','Misrepresentation'],['other','Other']].map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></div><div className="field"><label htmlFor="account-report-details">Supporting details</label><textarea id="account-report-details" required maxLength={2000} value={note} onChange={e=>setNote(e.target.value)}/></div><p>Do not include identity document numbers or unrelated personal information. A report is an allegation, not proof. Transaction payment disputes belong in the rental dispute workflow.</p>{error&&<p role="alert" className="form-error">{error}</p>}<button type="button" className="btn btn-ghost" onClick={()=>setOpen(false)}>Cancel</button><button type="submit" className="btn btn-primary">{busy?'Submitting…':'Submit report'}</button></fieldset></form></Dialog>}
 </div>
}
