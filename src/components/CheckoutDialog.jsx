import { useEffect, useId, useRef, useState } from 'react'
import { useLocale } from '../context/LocaleContext.jsx'
import { agreementAcceptance } from '../lib/agreementPresentation.js'
import { checkoutText } from '../lib/checkoutCopy.js'
import { formatDate, formatPrice } from '../lib/format.js'
import Brand from './Brand.jsx'
import Dialog from './Dialog.jsx'
import Icon from './Icon.jsx'
import '../styles/checkout-dialog.css'

const paymentMethods = [
  { key: 'gcash', detail: 'demoWallet', lastFour: '0147' },
  { key: 'maya', detail: 'demoWallet', lastFour: '0358' },
  { key: 'card', detail: 'demoCard', lastFour: '0426' },
  { key: 'bank', detail: 'demoBank', lastFour: '0963' },
]
const headings = { review: 'summary', methods: 'methods', confirm: 'confirm' }

function Amount({ centavos }) {
  return <strong className="checkout-amount">{formatPrice(centavos / 100)}</strong>
}

function CheckoutProgress({ step, copy }) {
  const current = step === 'review' ? 'review' : ['methods', 'confirm', 'processing'].includes(step) ? 'payment' : 'confirmation'
  return (
    <ol className="checkout-progress" aria-label={copy('stages')}>
      {['review', 'payment', 'confirmation'].map(label => (
        <li key={label} aria-current={label === current ? 'step' : undefined}>{copy(label)}</li>
      ))}
    </ol>
  )
}

function CheckoutSummary({ rental, obligation, result, method, copy }) {
  const titleId = useId()
  const [failedThumbnail, setFailedThumbnail] = useState(null)
  return (
    <aside className="checkout-summary" aria-labelledby={titleId}>
      <div className="checkout-summary__rental">
        <span className="checkout-summary__media" aria-hidden="true">
          {rental.thumbnail && rental.thumbnail !== failedThumbnail
            ? <img src={rental.thumbnail} alt="" onError={() => setFailedThumbnail(rental.thumbnail)} />
            : <Icon name="box" size={21} />}
        </span>
        <h4 id={titleId}>{rental.title}</h4>
      </div>
      <dl className="checkout-summary__facts">
        <div>
          <dt>{copy('dates')}</dt>
          <dd><time dateTime={rental.startDate}>{formatDate(rental.startDate)}</time> – <time dateTime={rental.endDate}>{formatDate(rental.endDate)}</time></dd>
        </div>
        <div>
          <dt>{copy('obligation')}</dt>
          <dd>{obligation.kind === 'deposit' ? copy('deposit') : `${copy('installment')} ${obligation.installmentNo}`}</dd>
        </div>
        <div>
          <dt>{copy('due')}</dt>
          <dd><time dateTime={obligation.dueDate}>{formatDate(obligation.dueDate)}</time></dd>
        </div>
        {rental.version != null && <div><dt>{copy('agreement')}</dt><dd>{rental.version}</dd></div>}
        {method && <div><dt>{copy('demoMethod')}</dt><dd>{copy(method.key)}</dd></div>}
      </dl>
      {!result && (
        <div className="checkout-summary__total">
          <span>{copy('payable')}</span>
          <Amount centavos={obligation.amountCentavos} />
        </div>
      )}
    </aside>
  )
}

function DemoDetails({ method, copy }) {
  return (
    <span className="checkout-demo-details">
      {copy(method.detail)} <span aria-hidden="true"> · •••• </span><span className="sr-only"> {copy('ending')} </span>{method.lastFour}
    </span>
  )
}

function CheckoutMethods({ selection, onSelect, copy }) {
  const id = useId()
  return (
    <fieldset className="checkout-methods">
      <legend className="sr-only">{copy('demoMethods')}</legend>
      {paymentMethods.map(method => {
        const labelId = `${id}-${method.key}`
        return (
          <label className="checkout-method" key={method.key}>
            <input
              type="radio"
              name={id}
              value={method.key}
              checked={selection === method}
              aria-labelledby={labelId}
              aria-describedby={`${labelId}-demo`}
              onChange={() => onSelect(method)}
            />
            <span>
              <strong id={labelId}>{copy(method.key)}</strong>
              <span id={`${labelId}-demo`}><DemoDetails method={method} copy={copy} /></span>
            </span>
          </label>
        )
      })}
    </fieldset>
  )
}

function PaymentResult({ result, copy }) {
  const stamp = agreementAcceptance(result.recordedAt).timestamp
  return (
    <div className="checkout-result" role="status">
      <div className="checkout-result__total">
        <span className="checkout-result__icon"><Icon name="check" size={23} /></span>
        <div><span>{copy('recordedAmount')}</span><Amount centavos={result.amountCentavos} /></div>
      </div>
      <p className="checkout-result__status">{copy(result.status)}</p>
      <dl className="checkout-result__facts">
        <div><dt>{copy('paymentRef')}</dt><dd>{result.reference}</dd></div>
        <div><dt>{copy('checkoutRef')}</dt><dd>{result.checkoutReference}</dd></div>
        {stamp && <div><dt>{copy('recorded')}</dt><dd><time dateTime={result.recordedAt}>{stamp}</time></dd></div>}
      </dl>
    </div>
  )
}

export default function CheckoutDialog({
  rental, obligation, stage, result, nextDeposit, recovery, resumeOutcome, checking, receiptError,
  onClose, onResolve, onRefresh, onReceipt, onContinueDeposit, returnFocus,
}) {
  const { locale } = useLocale()
  const [step, setStep] = useState('review')
  const [method, setMethod] = useState(null)
  const [retrying, setRetrying] = useState(false)
  const heading = useRef(null)
  const screen = stage === 'reviewing' || (stage === 'unsuccessful' && retrying)
    ? step : stage === 'successful' && !result ? 'blocked' : stage
  const busy = screen === 'processing'
  const copy = key => checkoutText(locale, key)
  const headingKey = busy && checking ? 'refreshing' : headings[screen] || screen

  useEffect(() => { heading.current?.focus() }, [screen])

  function retry(target) {
    setStep(target)
    setRetrying(true)
  }

  function resolve(outcome) {
    setRetrying(false)
    onResolve(outcome)
  }

  function renderStep() {
    switch (screen) {
      case 'review':
        return (
          <div className="checkout-dialog__actions checkout-dialog__actions--review">
            <p className="detail__meta">{copy('reviewHelp')}</p>
            <button type="button" className="btn btn-primary" onClick={() => setStep('methods')}>
              {copy('choose')}<Icon name="arrowRight" size={17} />
            </button>
          </div>
        )
      case 'methods':
        return (
          <>
            <p className="detail__meta">{copy('methodHelp')}</p>
            <CheckoutMethods selection={method} onSelect={setMethod} copy={copy} />
            <div className="checkout-dialog__actions">
              <button type="button" className="btn btn-ghost" onClick={() => setStep('review')}>{copy('back')}</button>
              <button type="button" className="btn btn-primary" disabled={!method} onClick={() => setStep('confirm')}>{copy('continuePayment')}</button>
            </div>
          </>
        )
      case 'confirm':
        return (
          <>
            <dl className="checkout-confirmation">
              <div>
                <dt>{copy('method')}</dt>
                <dd><strong>{copy(method.key)}</strong><DemoDetails method={method} copy={copy} /></dd>
              </div>
              <div><dt>{copy('reference')}</dt><dd>{obligation.id}</dd></div>
            </dl>
            <p className="checkout-disclosure"><Icon name="shield" size={18} /><span>{copy('disclosure')}</span></p>
            {resumeOutcome && <p className="detail__meta">{copy('resumeHelp')}</p>}
            <div className="checkout-dialog__actions">
              <button type="button" className="btn btn-ghost" onClick={() => setStep('methods')}>{copy('back')}</button>
              {resumeOutcome === 'failed' ? (
                <button type="button" className="btn" onClick={() => resolve('failed')}>{copy('testFailure')}</button>
              ) : (
                <button type="button" className="btn btn-primary" onClick={() => resolve('succeeded')}>
                  {copy('pay')} {formatPrice(obligation.amountCentavos / 100)}
                </button>
              )}
            </div>
            {!resumeOutcome && (
              <details className="checkout-testing">
                <summary>{copy('tester')}</summary>
                <button type="button" className="btn btn-ghost" onClick={() => resolve('failed')}>{copy('testFailure')}</button>
              </details>
            )}
          </>
        )
      case 'processing':
        return (
          <div className="checkout-processing" role="status">
            <span className="checkout-processing__spinner" aria-hidden="true" />
            <div>
              <p>{copy(checking ? 'refreshHelp' : 'processHelp')}</p>
              {method && <strong>{copy(method.key)}</strong>}
            </div>
          </div>
        )
      case 'successful':
        return (
          <>
            <PaymentResult result={result} copy={copy} />
            {receiptError && <p role="alert" className="form-error">{copy('receiptUnavailable')}</p>}
            <div className="checkout-dialog__actions">
              {onReceipt && <button type="button" className="btn" onClick={onReceipt}>{copy('receipt')}</button>}
              {nextDeposit && onContinueDeposit ? (
                <button type="button" className="btn btn-primary" onClick={onContinueDeposit}>{copy('continueDeposit')}</button>
              ) : <button type="button" className="btn btn-primary" onClick={onClose}>{copy('continueRental')}</button>}
            </div>
          </>
        )
      case 'unsuccessful':
        return (
          <>
            <p className="checkout-message checkout-message--failed" role="alert"><Icon name="x" size={20} /><span>{copy('failedHelp')}</span></p>
            <div className="checkout-dialog__actions">
              <button type="button" className="btn btn-primary" onClick={() => retry(method ? 'confirm' : 'methods')}>{copy('retry')}</button>
              <button type="button" className="btn" onClick={() => retry('methods')}>{copy('change')}</button>
              <button type="button" className="btn btn-ghost" onClick={onClose}>{copy('returnRental')}</button>
            </div>
          </>
        )
      default: {
        const reason = recovery || (screen === 'uncertain' ? 'unknownHelp' : 'restricted')
        return (
          <>
            <p className="checkout-message" role="alert"><Icon name="clock" size={20} /><span>{copy(reason)}</span></p>
            <div className="checkout-dialog__actions">
              {onRefresh && <button type="button" className="btn btn-primary" onClick={onRefresh}>{copy('check')}</button>}
              <button type="button" className="btn btn-ghost" onClick={onClose}>{copy('returnRental')}</button>
            </div>
          </>
        )
      }
    }
  }

  return (
    <Dialog
      title={<><span className="checkout-dialog__brand" aria-hidden="true"><Brand /></span><span>{copy('checkout')}</span></>}
      className="checkout-dialog"
      busy={busy}
      onClose={onClose}
      returnFocus={returnFocus}
    >
      <div className="checkout-dialog__body" lang={locale}>
        <CheckoutProgress step={screen} copy={copy} />
        <h3 ref={heading} tabIndex={-1}>{copy(headingKey)}</h3>
        <div className={`checkout-dialog__grid${screen === 'review' ? ' checkout-dialog__grid--review' : ''}`}>
          <CheckoutSummary
            rental={rental} obligation={obligation} result={screen === 'successful' ? result : null}
            method={['successful', 'unsuccessful', 'uncertain', 'blocked'].includes(screen) ? method : null} copy={copy}
          />
          <div className="checkout-dialog__step">{renderStep()}</div>
        </div>
      </div>
    </Dialog>
  )
}
