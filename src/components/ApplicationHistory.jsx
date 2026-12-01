import { useEffect,useRef,useState } from 'react'
import { supabase } from '../lib/supabaseClient.js'
import { STATUS_LABELS } from '../lib/bookings.js'

const stamp=value=>new Date(value).toLocaleString('en-PH',{timeZone:'Asia/Manila',dateStyle:'medium',timeStyle:'short'})
export default function ApplicationHistory({bookingId,status}) {
  const [state,setState]=useState({loading:false,error:false,rows:null})
  const active=useRef(null)
  useEffect(()=>{active.current?.abort();active.current=null;setState({loading:false,error:false,rows:null});return()=>{active.current?.abort();active.current=null}},[bookingId,status])
  async function load(){
    if(active.current)return
    const controller=new AbortController();active.current=controller
    const timer=setTimeout(()=>controller.abort(),15000)
    setState({loading:true,error:false,rows:null})
    try{
      const {data,error}=await supabase.from('rental_application_events').select('id,previous_status,status,event_kind,recorded_at').eq('booking_id',bookingId).order('id',{ascending:true}).abortSignal(controller.signal)
      if(error||!Array.isArray(data))throw Error('Unavailable')
      if(active.current===controller)setState({loading:false,error:false,rows:data})
    }catch{if(active.current===controller)setState({loading:false,error:true,rows:null})}
    finally{clearTimeout(timer);if(active.current===controller)active.current=null}
  }
  return <section className="booking-card__note" aria-label="Application status history">
    <h4>Application history</h4>
    <button type="button" className="btn btn-ghost" disabled={state.loading} onClick={load}>{state.loading?'Loading history…':state.rows?'Refresh history':'View history'}</button>
    {state.error&&<p role="alert" className="form-error">Application history could not be loaded. Try again.</p>}
    {state.rows?.length===0&&<p>No recorded status events. Earlier transactions may predate history recording.</p>}
    {state.rows?.length>0&&<ol>{state.rows.map(row=><li key={row.id}>{row.event_kind==='submitted'?'Application submitted':(STATUS_LABELS[row.previous_status]||row.previous_status)+' → '+(STATUS_LABELS[row.status]||row.status)} · {stamp(row.recorded_at)}</li>)}</ol>}
    {state.rows&&<p className="detail__meta">Current status: {STATUS_LABELS[status]||status}. History begins when event recording is enabled.</p>}
  </section>
}
