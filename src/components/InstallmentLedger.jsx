import {useState} from 'react'
import {formatDate,formatPrice} from '../lib/format.js'
import {planArgs,summarizeObligations,obligationStatus} from '../lib/installmentLedger.js'
const money=c=>formatPrice(c/100)
const manilaToday=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())
export default function InstallmentLedger({booking,rows,owner,canPublish,busy,onPublish}){
 const [count,setCount]=useState(2),[down,setDown]=useState(''),[error,setError]=useState('')
 let totals
 if(rows.length){try{totals=summarizeObligations(booking,rows)}catch{return <p role="alert" className="form-error">Installment ledger requires reconciliation.</p>}}
 function submit(e){e.preventDefault();setError('');try{onPublish(planArgs(booking,count,down))}catch(e){setError(e.message)}}
 return <section className="booking-card__note" aria-label="Installment ledger">
  <h3>Installment ledger (simulation)</h3>
  {totals?<><dl><div><dt>Rental charges</dt><dd>{money(totals.rental)}</dd></div><div><dt>Deposit obligation</dt><dd>{money(totals.deposit)}</dd></div><div><dt>Simulated paid (before deposit settlement)</dt><dd>{money(totals.paid)}</dd></div><div><dt>Simulated refunded</dt><dd>{money(totals.refunded)}</dd></div><div><dt>Cancelled unpaid charges</dt><dd>{money(totals.voided)}</dd></div><div><dt>Outstanding</dt><dd>{money(totals.outstanding)}</dd></div></dl>
  <ol>{rows.map(row=><li key={row.id}>{row.kind==='deposit'?'Deposit':'Rental installment '+row.installment_no} · {formatDate(row.due_date)} · {money(Number(row.amount_centavos))} · {obligationStatus(row,manilaToday())}{row.kind==='deposit'&&booking.status==='completed'&&row.paid_at?' — see deposit settlement':''}</li>)}</ol><p className="detail__meta">Post-completion deposit settlement is tracked separately; it does not create a new amount due.</p></>:<p>No persistent installment plan. The full-payment simulation remains available through proof review if configured.</p>}
  {owner&&canPublish&&!totals&&<form onSubmit={submit}><fieldset disabled={busy}><legend>Publish installment plan</legend>
    <div className="field"><label htmlFor="ledger-count">Number of rental installments (including down payment)</label><select id="ledger-count" value={count} onChange={e=>setCount(Number(e.target.value))}>{Array.from({length:12},(_,i)=>i+1).map(n=><option key={n}>{n}</option>)}</select></div>
    <div className="field"><label htmlFor="ledger-down">Optional first down payment (PHP)</label><input id="ledger-down" type="number" min="0" step=".01" value={down} onChange={e=>setDown(e.target.value)}/></div>
    <p className="detail__meta">The total rental charge is unchanged. A separate deposit obligation is due on the first day. Publishing locks the plan and requires separate proof for each obligation.</p>
    {error&&<p role="alert" className="form-error">{error}</p>}<button type="submit" className="btn btn-primary">Publish plan</button></fieldset></form>}
 </section>
}
