import {useState} from 'react'
import Dialog from './Dialog.jsx'
import {formatPrice} from '../lib/format.js'
import {agreementAcceptance} from '../lib/agreementPresentation.js'
import {downloadText} from '../lib/secureDashboard.js'
import '../styles/secure-agreement.css'
export default function ReceiptPreview({record,text,onClose,tr=value=>value}){
 const [error,setError]=useState('')
 const type=record.event_type||record.type
 const label={funding:'Payment',release:'Release',refund:'Refund',deduction:'Deduction'}[type]
 const stamp=agreementAcceptance(record.recorded_at).timestamp
 return <Dialog title={tr('Transaction receipt')} onClose={onClose}>
 <p className="detail__meta">{tr('Recorded transaction')}</p>
 <div className="secure-agreement__review"><h3>{tr(label)} · {formatPrice(record.amount_centavos/100)}</h3>
 <dl className="secure-agreement__amounts"><div><dt>{tr('Obligation')}</dt><dd>{record.kind==='deposit'?tr('Deposit'):tr('Installment')+' '+record.installment_no}</dd></div><div><dt>{tr('Recorded at')}</dt><dd>{stamp||tr('Date unavailable')}</dd></div><div><dt>{tr('Reference')}</dt><dd>{record.reference}</dd></div><div><dt>{tr('Booking')}</dt><dd>{record.booking_id}</dd></div></dl>
 <p className="detail__meta">{tr('Historical transaction only. Review the current rental record for balances and settlement status.')}</p>
 <p className="detail__meta">{tr('Simulation only — not an official receipt, tax invoice or proof of real money transfer.')}</p></div>
 {error&&<p role="alert" className="form-error">{error}</p>}
 <button type="button" className="btn btn-primary" onClick={()=>{try{downloadText(text,record.reference+'.txt')}catch{setError(tr('Receipt download unavailable.'))}}}>{tr('Download receipt')}</button>
 </Dialog>
}
