import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabaseClient.js'
import {HANDOVER_BUCKET,validateHandoverPhoto} from '../lib/secureHandover.js'
export default function PrivateHandoverPhoto({path,bucket=HANDOVER_BUCKET,alt='Submitted item condition at handover'}){
 const [url,setUrl]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('')
 const active=useRef(true),object=useRef(null),working=useRef(false)
 useEffect(()=>{active.current=true;return()=>{active.current=false;if(object.current)URL.revokeObjectURL(object.current)}},[])
 async function open(){
  if(working.current)return
  working.current=true;setBusy(true);setError('')
  let timer
  try{
   const {data,error}=await Promise.race([supabase.storage.from(bucket).download(path),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('timeout')),15000)})])
   if(error||!data)throw Error('Unavailable')
   await validateHandoverPhoto(data)
   if(active.current){if(object.current)URL.revokeObjectURL(object.current);object.current=URL.createObjectURL(data);setUrl(object.current)}
  }catch{if(active.current)setError('Private photograph could not be opened.')}
  finally{clearTimeout(timer);working.current=false;if(active.current)setBusy(false)}
 }
 function close(){if(object.current)URL.revokeObjectURL(object.current);object.current=null;setUrl(null)}
 return <div>{url?<><img src={url} alt={alt} style={{maxWidth:'100%',maxHeight:'480px',objectFit:'contain'}}/><button type="button" className="btn btn-ghost" onClick={close}>Close photograph</button></>:<button type="button" className="btn btn-ghost" disabled={busy} onClick={open}>{busy?'Opening…':'View private photograph'}</button>}{error&&<p role="alert" className="form-error">{error}</p>}</div>
}
