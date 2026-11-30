import { useState } from 'react'
import { formatPrice,formatDate } from '../lib/format.js'
import { simulatedLedger,installmentPreview } from '../lib/rentalFinance.js'
const money=centavos=>formatPrice(centavos/100)

export default function RentalFinancialSummary({booking}) {
 const [count,setCount]=useState(1)
 let ledger
 try{ledger=simulatedLedger(booking)}catch{return <section className="booking-card__note" aria-label="Financial summary"><p className="form-error" role="alert">Financial summary unavailable. Refresh the booking or request reconciliation.</p></section>}
 const canPreview=booking.status==='accepted'&&ledger.balance===ledger.charges.total&&ledger.charges.rental>0
 let preview=[]
 if(canPreview){try{preview=installmentPreview(ledger.charges.rental,count,booking.start_date,booking.end_date)}catch{/* invalid count is shown below */}}
 return <section className="booking-card__note" aria-label="Simulated financial summary">
  <h4>Financial summary (simulation)</h4>
  <dl>
   <div><dt>Rental charge estimate</dt><dd>{money(ledger.charges.rental)}</dd></div>
   <div><dt>Deposit requirement</dt><dd>{money(ledger.charges.deposit)}</dd></div>
   <div><dt>Original simulated rental payment</dt><dd>{money(ledger.rental)}</dd></div>
   <div><dt>Original simulated deposit payment</dt><dd>{money(ledger.deposit)}</dd></div>
   <div><dt>Simulated refunds recorded</dt><dd>{money(ledger.refundedRental+ledger.refundedDeposit)}</dd></div>
   <div><dt>Deposit status</dt><dd>{booking.status==='completed'&&ledger.deposit>0?'Payment recorded — see rental record for settlement':ledger.depositState}</dd></div>
   {ledger.active&&<div><dt>Outstanding simulated amount</dt><dd>{money(ledger.balance)}</dd></div>}
  </dl>
  {ledger.closed&&<p>Cancelled booking. No outstanding amount is presented.</p>}
  <p className="detail__meta">Based on stored booking rates and existing simulated payment records. No real money changed hands. Post-completion deposit returns and deductions are displayed separately in the rental record.</p>
  {canPreview&&<details>
   <summary>Preview installment schedule</summary>
   <p className="detail__meta">Planning estimate only. Not a saved agreement or payment schedule. Deposit is separate and the existing payment action still simulates full payment.</p>
   <div className="field"><label htmlFor={'installments-'+booking.id}>Number of installments</label><select id={'installments-'+booking.id} value={count} onChange={e=>setCount(Number(e.target.value))}>{Array.from({length:12},(_,i)=>i+1).map(n=><option value={n} key={n}>{n}</option>)}</select></div>
   {preview.length?<ol>{preview.map(row=><li key={row.dueDate}>{formatDate(row.dueDate)} · {money(row.amount)}</li>)}</ol>:<p role="status">Choose fewer installments for this rental duration or amount.</p>}
  </details>}
 </section>
}
