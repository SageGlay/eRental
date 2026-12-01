import { useLocale } from '../context/LocaleContext.jsx'
import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabaseClient.js'
import {CARD_FIELDS,visibleRental} from '../lib/discovery.js'
import ListingCard from './ListingCard.jsx'
export default function PromotedRentals(){
  const { locale, t } = useLocale()
 const [rows,setRows]=useState([])
 useEffect(()=>{
  let active=true;const c=new AbortController(),timer=setTimeout(()=>c.abort(),10000)
  ;(async()=>{try{
   const {data:ids,error}=await supabase.rpc('promoted_listing_ids').abortSignal(c.signal)
   if(error||!Array.isArray(ids)||!ids.length||ids.length>12)return
   const {data,error:loadError}=await supabase.from('listings').select(CARD_FIELDS).in('id',ids).eq('status','available').eq('removed_by_admin',false).abortSignal(c.signal)
   if(loadError||!Array.isArray(data))return
   if(active){const byId=new Map(data.filter(visibleRental).map(r=>[r.id,r]));setRows(ids.map(id=>byId.get(id)).filter(Boolean))}
  }catch{/* Optional promotion must never interrupt discovery. */}finally{clearTimeout(timer)}})()
  return()=>{active=false;clearTimeout(timer);c.abort()}
 },[])
 if(!rows.length)return null
 return <section lang={locale} className="discovery-section" aria-labelledby="curated-title"><div className="home-section-head"><h2 id="curated-title">{t('promotedListings')}</h2></div><p className="discovery-caption">{t('promotionNotice')}</p><ul className="listing-grid">{rows.map(r=><li key={r.id}><ListingCard listing={r}/></li>)}</ul></section>
}
