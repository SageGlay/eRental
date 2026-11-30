import {useEffect,useState} from 'react'
import {useAuth} from '../context/AuthContext.jsx'
import {supabase} from '../lib/supabaseClient.js'
export default function MarketplaceRestrictionNotice(){
 const {user}=useAuth()
 return user&&<Restriction key={user.id}/>
}
function Restriction(){
 const [restricted,setRestricted]=useState(false),[revision,setRevision]=useState(0)
 useEffect(()=>{
  let active=true;const c=new AbortController(),timer=setTimeout(()=>c.abort(),10000)
  ;(async()=>{try{const {data,error}=await supabase.rpc('my_marketplace_restriction').abortSignal(c.signal);if(!error&&typeof data==='boolean'&&active)setRestricted(data)}catch{/* Server checks remain authoritative. */}finally{clearTimeout(timer)}})()
  return()=>{active=false;clearTimeout(timer);c.abort()}
 },[revision])
 useEffect(()=>{const reload=()=>setRevision(n=>n+1);window.addEventListener('focus',reload);return()=>window.removeEventListener('focus',reload)},[])
 return restricted?<div className="offline-notice" role="status">New marketplace activity is restricted on this account. You can still access existing rentals and dispute recovery. <button type="button" className="btn btn-ghost btn-small" onClick={()=>setRevision(n=>n+1)}>Check restriction status</button></div>:null
}
