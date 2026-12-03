import {initialObligation,secureContractSummary} from './secureContract.js'
const escape=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'","&#39;")
const money=n=>'PHP '+(Number(n)/100).toFixed(2)
export function contractHtml(agreement,rows){
 const s=secureContractSummary(agreement,rows),c=agreement.secure_contract
 if(!s.mutual)throw Error('Both participants must accept the agreement before downloading the accepted contract.')
 if(!c.owner_id||!c.renter_id||c.booking_id!==agreement.booking_id||!c.start_date||!c.end_date||!Number.isFinite(Date.parse(agreement.owner_accepted_at))||!Number.isFinite(Date.parse(agreement.renter_accepted_at)))throw Error('Incomplete contract snapshot.')
 const fields=[['Agreement ID',agreement.id],['Booking ID',agreement.booking_id],['Version',agreement.version],['Owner account reference',c.owner_id],['Renter account reference',c.renter_id],['Listing',c.listing_title||c.listing_id],['Rental period',c.start_date+' to '+c.end_date],['Total rental',money(s.rent)],['Required deposit',money(s.deposit)],['Total agreement amount',money(s.rent+s.deposit)],['Initial funding required',money(s.initialDue)],['Owner accepted at',agreement.owner_accepted_at],['Renter accepted at',agreement.renter_accepted_at]]
 const billing=c.lease_billing
 if(billing)fields.push(
  ['Monthly rent',money(billing.monthly_centavos)],
  ['Advance rental periods',billing.advance_months],
  ['Billing calculation','Calendar-month anniversaries of the agreed commencement. The final partial period is prorated by occupied calendar days.']
 )
 const periods=billing?.schedule
 const schedule=[...rows].sort((a,b)=>a.installment_no-b.installment_no).map(o=>{
  const isRental=o.kind==='rental'
  const period=isRental?periods?.[o.installment_no-1]:null
  const label=isRental?(billing?'Rental period ':'Rental installment ')+o.installment_no:'Deposit'
  const advance=isRental&&billing&&initialObligation(o,s.advanceMonths)?' · Advance funding':''
  const boundary=period?period.start_date+' to '+period.end_date+(period.prorated?' · Prorated':''):'—'
  return '<tr><td>'+escape(label+advance)+'</td>'+(billing?'<td>'+escape(boundary)+'</td>':'')+'<td>'+escape(o.due_date)+'</td><td>'+escape(money(o.amount_centavos))+'</td></tr>'
 }).join('')
 const propertyTerms=billing?.listing_terms?'<h2>Agreed listing conditions</h2><p>'+escape(billing.listing_terms)+'</p>':''
 const paymentHeading=billing?'<th>Billing dates</th>':''

 return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>eRental accepted rental agreement</title><style>body{font:15px system-ui,sans-serif;max-width:740px;margin:32px auto;padding:20px;color:#1b2632}dt{font-weight:600;margin-top:10px}dd{margin:3px 0;overflow-wrap:anywhere}p{white-space:pre-wrap;overflow-wrap:anywhere}table{width:100%;border-collapse:collapse}th,td{text-align:left;border-bottom:1px solid #ccc;padding:8px}footer{border-top:1px solid #888;margin-top:24px;padding-top:12px}h1{font-size:26px;line-height:1.2;margin-bottom:8px}h2{font-size:18px;border-bottom:1px solid #aaa;padding-bottom:6px;margin-top:24px}dl{display:grid;grid-template-columns:1fr 1.5fr;gap:4px 12px}dt,dd{margin:0;padding:4px 0;border-bottom:1px solid #ddd;overflow-wrap:anywhere}th{background:#eee}td:last-child,th:last-child{text-align:right;font-variant-numeric:tabular-nums}thead{display:table-header-group}tr{break-inside:avoid}h2{break-after:avoid} @page{size:A4;margin:16mm} @media print{body{margin:0;padding:0;max-width:none;color:#111;font-size:11pt}footer{break-inside:avoid}h1{font-size:20pt}} @media(max-width:480px){dl{grid-template-columns:1fr}dt{border:0}body{margin:8px;padding:12px}}</style></head><body><h1>eRental — accepted rental agreement</h1><p><strong>SIMULATION ONLY · Academic prototype</strong></p><dl>'+fields.map(([k,v])=>'<dt>'+escape(k)+'</dt><dd>'+escape(v)+'</dd>').join('')+'</dl><h2>Terms and responsibilities</h2><p>'+escape(agreement.terms)+'</p>'+propertyTerms+'<h2>Payment and dispute policies</h2><p>'+escape(c.payment_policy)+'</p><p>'+escape(c.dispute_policy)+'</p><h2>Agreed funding schedule</h2><table><thead><tr><th>Obligation</th>'+paymentHeading+'<th>Due date (Philippines)</th><th>Amount</th></tr></thead><tbody>'+schedule+'</tbody></table><footer>Authenticated electronic acknowledgment; not a certified digital signature or an official receipt. This copy describes the accepted agreement, not current payment status. No real money transferred.</footer></body></html>'
}
export function downloadContract(agreement,rows){
 const url=URL.createObjectURL(new Blob([contractHtml(agreement,rows)],{type:'text/html;charset=utf-8'}))
 const a=document.createElement('a');a.href=url;a.download='erental-contract-'+agreement.id+'.html';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000)
}
