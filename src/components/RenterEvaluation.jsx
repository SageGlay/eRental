import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabaseClient.js'
import { EVALUATION_DIMENSIONS, evaluationArgs } from '../lib/renterEvaluation.js'
import { StarRating } from './Stars.jsx'
import Dialog from './Dialog.jsx'

const emptyRatings = { payment:0,conduct:0,care:0 }
export function RenterEvaluation({bookingId}) {
  const [state,setState]=useState({loading:true,error:'',record:null})
  const [ratings,setRatings]=useState(emptyRatings)
  const [open,setOpen]=useState(false)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [needsCheck,setNeedsCheck]=useState(false)
  const readRef=useRef(null)
  const writeRef=useRef(null)
  const mounted=useRef(false)
  const load=useCallback(async()=>{
    readRef.current?.abort()
    const controller=new AbortController()
    readRef.current=controller
    const timer=setTimeout(()=>controller.abort(),15000)
    setState({loading:true,error:'',record:null})
    try{
      const {data,error}=await supabase.from('renter_evaluations').select('payment_rating,conduct_rating,property_care_rating').eq('booking_id',bookingId).abortSignal(controller.signal).maybeSingle()
      if(error)throw error
      if(mounted.current&&readRef.current===controller){setState({loading:false,error:'',record:data});return true}
    }catch{if(mounted.current&&readRef.current===controller)setState({loading:false,error:'Could not check the private evaluation. Try again.',record:null})}
    finally{clearTimeout(timer)}
    return false
  },[bookingId])
  useEffect(()=>{mounted.current=true;load();return()=>{mounted.current=false;readRef.current?.abort();writeRef.current?.abort()}},[load])
  async function submit(){
    if(writeRef.current||needsCheck)return
    let args
    try{args=evaluationArgs(bookingId,ratings)}catch(e){setError(e.message);return}
    const controller=new AbortController();writeRef.current=controller
    const timer=setTimeout(()=>controller.abort(),15000)
    setBusy(true);setError('')
    try{
      const {data,error}=await supabase.rpc('submit_renter_evaluation',args).abortSignal(controller.signal)
      if(error||data!==bookingId)throw Error('Unconfirmed')
      if(mounted.current){setOpen(false);setNeedsCheck(true);if(await load())setNeedsCheck(false)}
    }catch{if(mounted.current){setNeedsCheck(true);setError('Could not confirm submission. Check the saved evaluation before retrying.')}}
    finally{clearTimeout(timer);writeRef.current=null;if(mounted.current)setBusy(false)}
  }
  async function check(){
    if(busy)return
    setBusy(true)
    if(await load()){setNeedsCheck(false);setError('');setOpen(false)}
    if(mounted.current)setBusy(false)
  }
  const r=state.record
  return <section className="booking-card__review" aria-label="Private renter evaluation">
    <h4>Private renter evaluation</h4>
    <p className="detail__meta">Your ratings are private to you; qualifying owner-side applicant screening shows limited anonymous aggregate ratings. Simulated payments do not establish real payment performance.</p>
    {state.loading?<p role="status">Checking evaluation…</p>:state.error?<><p role="alert" className="form-error">{state.error}</p><button type="button" className="btn btn-ghost" onClick={check} disabled={busy}>Check saved evaluation</button></>:r?<dl>
      {EVALUATION_DIMENSIONS.map(({key,label})=><div key={key}><dt>{label}</dt><dd><StarRating value={r[{payment:'payment_rating',conduct:'conduct_rating',care:'property_care_rating'}[key]]}/></dd></div>)}
    </dl>:<button type="button" className="btn btn-ghost" onClick={()=>setOpen(true)} disabled={busy||needsCheck}>Evaluate renter</button>}
    {needsCheck&&!state.error&&<button type="button" className="btn btn-ghost" disabled={busy} onClick={check}>Check saved evaluation</button>}
    {open&&!r&&<Dialog title="Evaluate completed rental" busy={busy} onClose={()=>setOpen(false)}>
      <p>Rate the rental experience in all three categories. The submitted evaluation is final. Do not rate unrelated personal characteristics.</p>
      <fieldset disabled={busy||needsCheck}><legend className="sr-only">Evaluation ratings</legend>
       {EVALUATION_DIMENSIONS.map(({key,label})=><div className="field" key={key}><label htmlFor={bookingId+'-'+key}>{label}</label><select id={bookingId+'-'+key} value={ratings[key]} onChange={e=>setRatings(s=>({...s,[key]:Number(e.target.value)}))}><option value={0}>Choose rating</option>{[1,2,3,4,5].map(n=><option key={n} value={n}>{n} / 5</option>)}</select></div>)}
      </fieldset>
      {error&&<p role="alert" className="form-error">{error}</p>}
      <button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>setOpen(false)}>Cancel</button>
      <button type="button" className="btn btn-primary" disabled={busy} onClick={needsCheck?check:submit}>{busy?'Checking…':needsCheck?'Check saved evaluation':'Submit evaluation'}</button>
    </Dialog>}
  </section>
}

export function ApplicantReputation({bookingId}) {
  const [state,setState]=useState({loading:false,error:'',summary:null})
  const active=useRef(null)
  useEffect(()=>()=>{active.current?.abort();active.current=null},[])
  async function load(){
    if(active.current)return
    const controller=new AbortController();active.current=controller
    const timer=setTimeout(()=>controller.abort(),15000)
    setState({loading:true,error:'',summary:null})
    try{
      const {data,error}=await supabase.rpc('applicant_evaluation_summary',{p_booking:bookingId}).abortSignal(controller.signal)
      if(error||typeof data?.available!=='boolean')throw Error('Unavailable')
      if(data.available&&![data.payment,data.conduct,data.care].every(n=>Number.isFinite(n)&&n>=1&&n<=5))throw Error('Invalid data')
      if(active.current===controller)setState({loading:false,error:'',summary:data})
    }catch{if(active.current===controller)setState({loading:false,error:'Could not check applicant reputation. Refresh and try again.',summary:null})}
    finally{clearTimeout(timer);if(active.current===controller)active.current=null}
  }
  return <section className="booking-card__review" aria-label="Private applicant reputation">
    <h4>Applicant reputation</h4>
    <p className="detail__meta">Limited aggregate of previous completed-rental evaluations. No rating does not imply a poor rental history. Use your own judgment; this is not an automatic screening decision.</p>
    <button type="button" className="btn btn-ghost" disabled={state.loading} onClick={load}>{state.loading?'Checking…':state.summary?'Refresh summary':'Check private summary'}</button>
    {state.error&&<p role="alert" className="form-error">{state.error}</p>}
    {state.summary?.available===false&&<p role="status">Not enough eligible independent evaluations to display a summary.</p>}
    {state.summary?.available&&<dl>{EVALUATION_DIMENSIONS.map(({key,label})=><div key={key}><dt>{label}</dt><dd>{state.summary[key].toFixed(1)} / 5</dd></div>)}</dl>}
  </section>
}
