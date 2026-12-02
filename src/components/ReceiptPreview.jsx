import { useState } from 'react'
import { useLocale } from '../context/LocaleContext.jsx'
import Dialog from './Dialog.jsx'
import { formatPrice } from '../lib/format.js'
import { agreementAcceptance } from '../lib/agreementPresentation.js'
import { financeCopy } from '../lib/financePresentation.js'
import { downloadText } from '../lib/secureDashboard.js'
import '../styles/receipt-preview.css'

const eventLabels = { funding: 'Payment', release: 'Release', refund: 'Refund', deduction: 'Deduction' }

export default function ReceiptPreview({ record, text, onClose, tr }) {
  const { locale } = useLocale()
  const copy = tr || (message => financeCopy(locale, message))
  const [error, setError] = useState(false)
  const label = eventLabels[record.event_type || record.type]
  const stamp = agreementAcceptance(record.recorded_at).timestamp

  function download() {
    try {
      downloadText(text, record.reference + '.txt')
      setError(false)
    } catch {
      setError(true)
    }
  }

  return (
    <Dialog title={copy('Transaction receipt')} onClose={onClose}>
      <div className="transaction-receipt" lang={locale}>
        <div className="transaction-receipt__amount">
          <span>{copy(label)}</span>
          <strong>{formatPrice(record.amount_centavos / 100)}</strong>
        </div>
        {record.title && <h3>{record.title}</h3>}
        <dl className="transaction-receipt__facts">
          <div><dt>{copy('Obligation')}</dt><dd>{record.kind === 'deposit' ? copy('Deposit') : copy('Installment') + ' ' + record.installment_no}</dd></div>
          <div><dt>{copy('Recorded at')}</dt><dd>{stamp ? <time dateTime={record.recorded_at}>{stamp}</time> : copy('Date unavailable')}</dd></div>
          <div><dt>{copy('Transaction status')}</dt><dd>{copy('Recorded')}</dd></div>
          <div><dt>{copy('Booking')}</dt><dd>{record.booking_id}</dd></div>
          <div className="transaction-receipt__reference"><dt>{copy('Reference')}</dt><dd>{record.reference}</dd></div>
        </dl>
        <div className="transaction-receipt__notes">
          <p>{copy('Historical transaction only. Review the current rental record for balances and settlement status.')}</p>
          <p>{copy('Simulation only — not an official receipt, tax invoice or proof of real money transfer.')}</p>
        </div>
        {error && <p role="alert" className="form-error">{copy('Receipt download unavailable.')}</p>}
        <div className="transaction-receipt__actions">
          <button type="button" className="btn btn-primary" onClick={download}>{copy('Download receipt')}</button>
        </div>
      </div>
    </Dialog>
  )
}
