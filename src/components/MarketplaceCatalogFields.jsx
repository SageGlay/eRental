import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabaseClient.js'
import LoadError from './LoadError.jsx'
function useDirectory(){
 const [state,setState]=useState(null),[revision,setRevision]=useState(0)
 useEffect(()=>{
  let active=true;const c=new AbortController(),timer=setTimeout(()=>c.abort(),15000)
  ;(async()=>{try{
   const {data,error}=await supabase.from('marketplace_catalog').select('id,kind,name,active').order('kind').order('name').limit(1001).abortSignal(c.signal)
   if(error||!Array.isArray(data)||data.length>1000)throw Error('Unavailable')
   if(active)setState({rows:data})
  }catch{if(active)setState({failed:true})}finally{clearTimeout(timer)}})()
  return()=>{active=false;clearTimeout(timer);c.abort()}
 },[revision])
 return {state,retry:()=>{setState(null);setRevision(n=>n+1)}}
}
export function CatalogFields({details,onChange}){
 const {state,retry}=useDirectory()
 if(!state)return <p role="status">Loading optional marketplace directory…</p>
 if(state.failed)return <LoadError onRetry={retry}>Optional directory unavailable. Existing location text can still be used.</LoadError>
 const rows=state.rows
 const selected=Array.isArray(details.catalogAmenities)?details.catalogAmenities:[]
 return <fieldset><legend>Optional location and amenities</legend>
 { [['barangay','catalogBarangay','Barangay'],['landmark','catalogLandmark','Nearby public landmark']].map(([kind,key,label])=><div key={key} className="field"><label htmlFor={key}>{label}</label><select id={key} value={details[key]||''} onChange={e=>onChange(key,e.target.value)}><option value="">Not specified</option>{rows.filter(r=>r.kind===kind&&(r.active||r.id===details[key])).map(r=><option key={r.id} value={r.id} disabled={!r.active&&r.id!==details[key]}>{r.name}{!r.active?' (archived)':''}</option>)}</select></div>)}
 <div className="field"><p>Amenities (up to 20)</p>{rows.filter(r=>r.kind==='amenity'&&(r.active||selected.includes(r.id))).map(r=><label key={r.id}><input type="checkbox" checked={selected.includes(r.id)} disabled={!selected.includes(r.id)&&(!r.active||selected.length>=20)} onChange={e=>onChange('catalogAmenities',e.target.checked?[...selected,r.id]:selected.filter(id=>id!==r.id))}/> {r.name}{!r.active?' (archived)':''}</label>)}<p className="field__hint">Archived entries can be retained unchanged or removed. Use public areas, not a private address.</p></div>
 </fieldset>
}
export function CatalogDetails({details}){
 const {state}=useDirectory()
 if(!state?.rows||!details)return null
 const names=(kind,ids)=>state.rows.filter(r=>r.kind===kind&&ids.includes(r.id)).map(r=>r.name+(r.active?'':' (archived)'))
 const items=[['Barangay',names('barangay',[details.catalogBarangay])],['Nearby landmark',names('landmark',[details.catalogLandmark])],['Amenities',names('amenity',Array.isArray(details.catalogAmenities)?details.catalogAmenities:[])]].filter(([,names])=>names.length)
 if(!items.length)return null
 return <section className="listing-detail__section"><h2>Location and amenities</h2><dl className="specs">{items.map(([label,values])=><div key={label}><dt>{label}</dt><dd>{values.join(', ')}</dd></div>)}</dl></section>
}
