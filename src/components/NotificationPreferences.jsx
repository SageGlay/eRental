import {useCallback,useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabaseClient.js'
import {ALERT_CATEGORIES,DEFAULT_PREFERENCES,parsePreferences,togglePreference,preferenceArgs} from '../lib/notificationPreferences.js'

export default function NotificationPreferences({userId}){
 const [saved,setSaved]=useState(null),[draft,setDraft]=useState(null)
 const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false)
 const [error,setError]=useState(''),[notice,setNotice]=useState('')
 const active=useRef(null),mutation=useRef(null)
 const load=useCallback(async()=>{
  active.current?.abort()
  const c=new AbortController();active.current=c
  const timer=setTimeout(()=>c.abort(),15000)
  setLoading(true);setSaved(null);setDraft(null)
  try{
   const {data,error}=await supabase.from('notification_preferences').select('email_mask,sms_mask,revision').eq('user_id',userId).abortSignal(c.signal).maybeSingle()
   if(error)throw error
   const parsed=parsePreferences(data??DEFAULT_PREFERENCES)
   if(active.current===c){setSaved(parsed);setDraft(parsed)}
  }catch{if(active.current===c)setError('Preferences could not be checked. Try again.')}
  finally{clearTimeout(timer);if(active.current===c){setLoading(false);active.current=null}}
 },[userId])
 useEffect(()=>{load();return()=>{active.current?.abort();active.current=null;mutation.current?.abort();mutation.current=null}},[load])
 async function save(e){
  e.preventDefault()
  if(mutation.current||!draft||!saved)return
  const c=new AbortController();mutation.current=c
  const timer=setTimeout(()=>c.abort(),15000)
  setBusy(true);setError('');setNotice('')
  try{
   const {data,error}=await supabase.rpc('save_notification_preferences',preferenceArgs(draft)).abortSignal(c.signal)
   if(error)throw error
   const parsed=parsePreferences(data)
   if(parsed.email_mask!==draft.email_mask||parsed.sms_mask!==draft.sms_mask)throw Error('Unconfirmed')
   if(mutation.current===c){setSaved(parsed);setDraft(parsed);setNotice('Alert preferences saved. Email and SMS remain in test-preview mode.')}
  }catch{
   if(mutation.current===c){setError('Could not confirm your changes. Check the reloaded preferences before retrying.');await load()}
  }finally{clearTimeout(timer);if(mutation.current===c){mutation.current=null;setBusy(false)}}
 }
 const changed=draft&&saved&&(draft.email_mask!==saved.email_mask||draft.sms_mask!==saved.sms_mask)
 return <section className="availability-calendar" aria-label="Notification preferences">
  <h2>Notification preferences</h2>
  <p className="detail__meta">In-app notifications stay available. Email and SMS selections are opt-in for the academic prototype; external delivery is not active. Do not enter contact information here.</p>
  {notice&&<p role="status" className="form-success">{notice}</p>}
  {error&&<p role="alert" className="form-error">{error}</p>}
  {loading?<p role="status">Checking alert preferences…</p>:!draft?<button type="button" className="btn btn-ghost" onClick={()=>{setError('');load()}}>Try again</button>:<form onSubmit={save}>
   <fieldset disabled={busy}><legend>Optional alert channels (test preview)</legend>
    {ALERT_CATEGORIES.map(category=><fieldset key={category.bit}><legend>{category.label}</legend>
     {['email_mask','sms_mask'].map(channel=><div className="field" key={channel}><label>
      <input type="checkbox" checked={Boolean(draft[channel]&category.bit)} onChange={e=>{setNotice('');setDraft(p=>togglePreference(p,channel,category.bit,e.target.checked))}}/> {channel==='email_mask'?'Email':'SMS'}
     </label></div>)}
    </fieldset>)}
    <button type="submit" className="btn btn-primary" disabled={!changed||busy}>{busy?'Saving…':'Save preferences'}</button>
    <button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>{setError('');setNotice('');load()}}>Reload preferences</button>
   </fieldset>
  </form>}
 </section>
}
