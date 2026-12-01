import {useEffect,useState} from 'react'
import {validateHandoverPhoto} from '../lib/secureHandover.js'
// Local only: no upload, persistent storage or public URL. Revoke on file
// change/unmount, including after async validation or dialog cancellation.
export default function EvidenceDraftPreview({file}){
 const [result,setResult]=useState(null)
 useEffect(()=>{
  let alive=true,url=null
  if(file)validateHandoverPhoto(file).then(()=>{
   if(!alive)return
   url=URL.createObjectURL(file);setResult({file,url})
  }).catch(error=>{if(alive)setResult({file,error:error.message})})
  return()=>{alive=false;if(url)URL.revokeObjectURL(url)}
 },[file])
 if(!file)return null
 const shown=result?.file===file?result:null
 return <div className="secure-agreement__review"><p>Selected photograph: {file.name}</p>
 {shown?.error?<p role="alert" className="form-error">{shown.error}</p>:shown?.url?<img src={shown.url} alt="Local preview of selected evidence photograph" style={{maxWidth:'100%',maxHeight:'220px',objectFit:'contain'}}/>:<p role="status">Checking photograph…</p>}
 <p className="detail__meta">Preview only. Evidence is submitted privately after confirmation.</p></div>
}
