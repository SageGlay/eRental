const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const reference=/^ER-(?:P-[LI]|R-[LID]|D-D)-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function reportData(data){
 if(!data||!Array.isArray(data.records)||!Array.isArray(data.rentals)||data.records.length>1000||data.rentals.length>1000)throw Error('Financial records unavailable.')
 const ids=new Set(),bookings=new Set()
 for(const b of data.rentals){if(!uuid.test(b.booking_id)||bookings.has(b.booking_id))throw Error('Invalid rental record.');bookings.add(b.booking_id)}
 for(const r of data.records){
  if(!reference.test(r.reference)||ids.has(r.reference)||!bookings.has(r.booking_id)||!['payment','refund','deduction'].includes(r.event_type)||!['rental','deposit'].includes(r.kind)||!Number.isSafeInteger(r.amount_centavos)||r.amount_centavos<0||r.amount_centavos>999999999999||typeof r.recorded_at!=='string'||!Number.isFinite(Date.parse(r.recorded_at)))throw Error('Invalid financial record.')
  if(r.reference[3]!==({payment:'P',refund:'R',deduction:'D'}[r.event_type]))throw Error('Invalid receipt reference.')
  ids.add(r.reference)
 }
 return data
}
export function csvCell(value){
 let text=String(value??'')
 // Protect spreadsheet consumers against user-authored formula injection,
 // including leading whitespace and control characters.
 if(/^[\s\u0000-\u001f\u007f]*[=+\-@]/.test(text)||/^[\t\r\n]/.test(text))text="'"+text
 return '"'+text.replaceAll('"','""')+'"'
}
export const csvFile=(headers,rows)=>'\uFEFF'+[headers,...rows].map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n'
const amount=n=>(n/100).toFixed(2)
export function recordsCsv(data){
 const d=reportData(data)
 return csvFile(['Reference','Booking ID','Listing','Event','Kind','Installment','Amount PHP','Recorded timestamp','Mode'],d.records.map(r=>[r.reference,r.booking_id,r.title,r.event_type,r.kind,r.installment_no,amount(r.amount_centavos),r.recorded_at,'SIMULATED']))
}
export function rentalsCsv(data){
 const d=reportData(data)
 return csvFile(['Booking ID','Listing','Status','Start date','End date','Rate PHP','Rate period','Deposit PHP','Created timestamp','Mode'],d.rentals.map(b=>[b.booking_id,b.title,b.status,b.start_date,b.end_date,b.price,b.price_period,b.deposit,b.created_at,'SIMULATED']))
}
const escapeHtml=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'","&#39;")
export function receiptHtml(record){
 reportData({rentals:[{booking_id:record.booking_id}],records:[record]})
 const label={payment:'Payment receipt',refund:'Refund record',deduction:'Deposit deduction record'}[record.event_type]
 const fields=[['Reference',record.reference],['Booking',record.booking_id],['Listing',record.title||'Rental listing'],['Kind',record.kind],['Installment',record.installment_no??'Not applicable'],['Recorded at',record.recorded_at],['Amount','PHP '+amount(record.amount_centavos)]]
 return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>eRental simulated '+label+'</title><style>body{font:16px system-ui,sans-serif;max-width:620px;margin:48px auto;padding:20px;color:#1b2632}h1{font-size:24px}dt{font-weight:600;margin-top:12px}dd{margin:4px 0;overflow-wrap:anywhere}footer{border-top:1px solid #888;margin-top:24px;padding-top:12px}</style><h1>eRental — '+label+'</h1><p><strong>SIMULATION ONLY</strong></p><dl>'+fields.map(([k,v])=>'<dt>'+escapeHtml(k)+'</dt><dd>'+escapeHtml(v)+'</dd>').join('')+'</dl><footer>No real funds transferred. Academic prototype record; not an official tax receipt. Use the current rental record to check later refunds or settlements.</footer></html>'
}
export function downloadRecord(filename,content,type){
 const url=URL.createObjectURL(new Blob([content],{type}))
 const a=document.createElement('a');a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove()
 setTimeout(()=>URL.revokeObjectURL(url),1000)
}
