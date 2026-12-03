import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext.jsx'
import { useLocale } from '../context/LocaleContext.jsx'
import { useToast } from '../context/ToastContext.jsx'
import { supabase } from '../lib/supabaseClient.js'
import { formatDate, formatPrice } from '../lib/format.js'
import { financeCopy, financeTone } from '../lib/financePresentation.js'
import { financeDisplayLabel } from '../lib/localization.js'
import { downloadText, manilaToday } from '../lib/secureDashboard.js'
import { financeData, financePageTotals, financePreset, financeRange, financeReceipt, financialCsv } from '../lib/secureFinanceCenter.js'
import EmptyState from '../components/EmptyState.jsx'
import Icon from '../components/Icon.jsx'
import InformationPanel from '../components/InformationPanel.jsx'
import LoadError from '../components/LoadError.jsx'
import PageHeading from '../components/PageHeading.jsx'
import ReceiptPreview from '../components/ReceiptPreview.jsx'
import '../styles/financial-center.css'

const roles = [['renter', 'As renter'], ['owner', 'As owner']]
const views = [['schedule', 'Payment schedule'], ['events', 'Transaction history']]
const metricLabels = {
  schedule: [['scheduled', 'Scheduled payments'], ['unfunded', 'Outstanding payments'], ['pending', 'Awaiting confirmation'], ['overdue', 'Overdue payments']],
  events: [['funding', 'Payments'], ['release', 'Releases'], ['refund', 'Refunds'], ['deduction', 'Deductions']],
}

function FinanceTabs({ id, label, choices, value, onChange, disabled, tr }) {
  const tabs = useRef([])
  function onKeyDown(event, index) {
    if (disabled || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const direction = event.key === 'ArrowLeft' ? -1 : 1
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1
      : (index + direction + choices.length) % choices.length
    onChange(choices[next][0])
    tabs.current[next]?.focus()
  }

  return (
    <div className="finance-selector">
      <span id={id + '-label'} className="finance-selector__label">{tr(label)}</span>
      <div className="finance-tabs" role="tablist" aria-labelledby={id + '-label'}>
        {choices.map(([key, text], index) => (
          <button
            key={key}
            ref={element => { tabs.current[index] = element }}
            type="button"
            role="tab"
            id={id + '-' + key}
            aria-selected={value === key}
            aria-controls={id + '-panel'}
            tabIndex={value === key ? 0 : -1}
            disabled={disabled}
            onClick={() => onChange(key)}
            onKeyDown={event => onKeyDown(event, index)}
          >{tr(text)}</button>
        ))}
      </div>
    </div>
  )
}

function FinanceSummary({ data, scoped, tr }) {
  const totals = financePageTotals(data)
  if (!data.rows.length) return null
  const metrics = metricLabels[data.view].map(([key, label]) => [label, totals?.[key]])
  if (scoped && totals && data.view === 'schedule') {
    metrics.push(['Funds held', data.rows.reduce((sum, row) => sum + (row.state === 'held' ? row.amount_centavos : 0), 0)])
    metrics.push(['Upcoming payments', data.rows.reduce((sum, row) => sum + (row.state === 'upcoming' ? row.amount_centavos : 0), 0)])
  }
  return (
    <section className="finance-summary" aria-labelledby="finance-summary-title">
      <div className="finance-section-heading">
        <h2 id="finance-summary-title">{tr('Totals on this page')}</h2>
        <p>{tr('Amounts cover the records on the current page.')}</p>
      </div>
      {totals ? (
        <dl className="finance-metrics">
          {metrics.map(([label, amount]) => (
            <div className="finance-metric" key={label}>
              <dt>{tr(label)}</dt>
              <dd>{formatPrice(amount / 100)}</dd>
            </div>
          ))}
        </dl>
      ) : <p className="detail__meta">{tr('Totals are unavailable for these records.')}</p>}
      {totals && data.view === 'schedule' && (
        <p className="detail__meta finance-summary__note">{tr('Outstanding includes payments awaiting confirmation and overdue payments.')}</p>
      )}
    </section>
  )
}

const listingPaymentMetrics = [
  ['contracted_centavos', 'Agreed rent'], ['outstanding_centavos', 'Outstanding payments'],
  ['held_centavos', 'Funds held'], ['released_centavos', 'Released funds'],
  ['upcoming_centavos', 'Upcoming payments'], ['overdue_centavos', 'Overdue payments'],
  ['refunded_centavos', 'Refunds'], ['deposit_held_centavos', 'Deposits held'],
]

export function ListingPaymentSummary({ payment, compact = false }) {
  const { locale } = useLocale()
  const tr = label => financeCopy(locale, label)
  const { data, failed, loading, retry } = payment
  const Heading = compact ? 'h2' : 'h3'
  const metrics = compact ? listingPaymentMetrics.slice(0, 4) : listingPaymentMetrics
  return (
    <section className={compact ? 'managed-listing__panel' : 'finance-summary'} aria-labelledby="listing-payment-totals">
      <div className="finance-section-heading">
        <Heading id="listing-payment-totals">{tr('Listing payment totals')}</Heading>
        <p>{tr('Totals cover all dates for mutually accepted secure agreements. Amounts are simulated.')}</p>
      </div>
      {loading && <p role="status">{tr('Loading listing payment totals…')}</p>}
      {failed && <LoadError onRetry={retry}>{tr('Could not load listing payment totals.')}</LoadError>}
      {data && !data.balanced && <p role="alert" className="form-error">{tr('Payment totals are withheld pending reconciliation.')}</p>}
      {data?.summary && (
        <dl className="finance-metrics">
          {metrics.map(([key, label]) => <div key={key} className="finance-metric"><dt>{tr(label)}</dt><dd>{formatPrice(data.summary[key] / 100)}</dd></div>)}
        </dl>
      )}
    </section>
  )
}

function RecordActions({ row, history, onReceipt, tr }) {
  return (
    <div className="finance-record-actions">
      <Link className="btn btn-ghost" to={'/rentals/' + row.booking_id}>{tr('Rental record')}</Link>
      {history && <button type="button" className="btn btn-ghost" onClick={() => onReceipt(row)}>{tr('View receipt')}</button>}
    </div>
  )
}

function RecordStatus({ row, locale, tr }) {
  return (
    <div className="finance-statuses">
      <span className="finance-status" data-tone={financeTone(row.state)}>
        {row.state === 'pending_checkout' ? tr('Awaiting checkout confirmation') : financeDisplayLabel(locale, row.state)}
      </span>
      {row.restricted && <span className="finance-status" data-tone="warning">{tr('Review hold')}</span>}
    </div>
  )
}

function Records({ data, locale, tr, onReceipt }) {
  const history = data.view === 'events'
  const dateLabel = tr(history ? 'Transaction date' : 'Payment due')
  const typeLabel = tr(history ? 'Transaction type' : 'Obligation')
  const title = row => row.title || tr('Rental listing')
  const obligation = row => row.kind === 'deposit' ? tr('Deposit') : tr('Installment') + ' ' + row.installment_no
  const type = row => history ? financeDisplayLabel(locale, row.event_type) + ' · ' + obligation(row) : obligation(row)
  const billing = row => row.period_start && (
    <span className="finance-billing-period"><span className="sr-only">{tr('Billing period')} </span>
      <time dateTime={row.period_start}>{formatDate(row.period_start)}</time> – <time dateTime={row.period_end}>{formatDate(row.period_end)}</time>
    </span>
  )

  return (
    <>
      <div className="finance-table">
        <table aria-label={tr('Financial records')}>
          <thead>
            <tr>
              <th scope="col">{tr('Rental')}</th>
              <th scope="col">{typeLabel}</th>
              <th scope="col">{dateLabel}</th>
              <th scope="col" className="finance-amount">{tr('Amount')}</th>
              <th scope="col">{tr('Status')}</th>
              <th scope="col">{tr('Actions')}</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map(row => (
              <tr key={row.reference}>
                <th scope="row">
                  <span className="finance-record-title">{title(row)}</span>
                  <span className="finance-reference">{row.reference}</span>
                </th>
                <td>{type(row)}{billing(row)}</td>
                <td><time dateTime={row.day}>{formatDate(row.day)}</time></td>
                <td className="finance-amount">{formatPrice(row.amount_centavos / 100)}</td>
                <td><RecordStatus row={row} locale={locale} tr={tr} /></td>
                <td><RecordActions row={row} history={history} onReceipt={onReceipt} tr={tr} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="finance-record-list" aria-label={tr('Financial records')}>
        {data.rows.map(row => (
          <li className="finance-record" key={row.reference}>
            <div className="finance-record__heading">
              <div>
                <h3>{title(row)}</h3>
                <p>{type(row)}{billing(row)}</p>
              </div>
              <strong className="finance-amount">{formatPrice(row.amount_centavos / 100)}</strong>
            </div>
            <div className="finance-record__details">
              <p>{dateLabel} <time dateTime={row.day}>{formatDate(row.day)}</time></p>
              <RecordStatus row={row} locale={locale} tr={tr} />
            </div>
            <p className="finance-reference">{row.reference}</p>
            <RecordActions row={row} history={history} onReceipt={onReceipt} tr={tr} />
          </li>
        ))}
      </ul>
    </>
  )
}

export default function SecureFinancePage() {
  const { user } = useAuth()
  return user && <Finance key={user.id} />
}

export function ListingFinance({ listingId, payment }) {
  return <Finance key={listingId} listingId={listingId} payment={payment} />
}

function Finance({ listingId, payment }) {
  const { locale } = useLocale()
  const toast = useToast()
  const tr = value => financeCopy(locale, value)
  const today = manilaToday()
  const initialThrough = listingId ? financePreset(today, 'upcoming').p_to : today
  const [from, setFrom] = useState(() => today.slice(0, 7) + '-01')
  const [through, setThrough] = useState(initialThrough)
  const [request, setRequest] = useState(() => ({
    p_role: listingId ? 'owner' : 'renter', p_view: 'schedule', p_from: today.slice(0, 7) + '-01', p_to: initialThrough, p_page: 0, p_export: false,
    ...(listingId ? { p_listing: listingId } : {}),
  }))
  const [state, setState] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [receipt, setReceipt] = useState(null)
  const active = useRef(null)
  const exporting = useRef(null)
  const recordsHeading = useRef(null)

  useEffect(() => {
    const controller = new AbortController()
    active.current = controller
    setState(null)
    const timer = setTimeout(() => controller.abort(), 20000)
    async function load() {
      try {
        const { data, error } = await supabase.rpc('secure_finance_records', request).abortSignal(controller.signal)
        if (error) throw error
        const records = financeData(data, request)
        if (active.current === controller) setState({ request, records })
      } catch {
        if (active.current === controller) setState({ request, failed: true })
      } finally {
        clearTimeout(timer)
      }
    }
    load()
    return () => {
      if (active.current === controller) active.current = null
      controller.abort()
      clearTimeout(timer)
    }
  }, [request])

  useEffect(() => () => {
    exporting.current?.abort()
    exporting.current = null
  }, [])

  const current = state?.request === request ? state : null
  const data = current?.records
  const selectedReceipt = receipt?.scope === request ? receipt : null
  const draftChanged = from !== request.p_from || through !== request.p_to

  function selectScope(key, value) {
    if (request[key] === value) return
    setError('')
    setRequest(previous => ({ ...previous, [key]: value, p_page: 0 }))
  }

  function preset(kind) {
    const range = financePreset(today, kind)
    setFrom(range.p_from)
    setThrough(range.p_to)
    setError('')
  }

  function apply(event) {
    event.preventDefault()
    setError('')
    try {
      setRequest({ ...request, ...financeRange(from, through), p_page: 0 })
    } catch (failure) {
      setError(failure.message)
    }
  }

  function refresh() {
    setError('')
    setRequest({ ...request })
    payment?.retry()
  }

  function changePage(offset) {
    recordsHeading.current?.focus()
    setRequest(previous => ({ ...previous, p_page: previous.p_page + offset }))
  }

  function showReceipt(row) {
    try {
      setReceipt({ scope: request, row, text: financeReceipt(row) })
    } catch (failure) {
      setError(failure.message)
    }
  }

  async function exportCsv() {
    if (exporting.current || !data?.balanced) return
    const controller = new AbortController()
    exporting.current = controller
    setBusy(true)
    setError('')
    const timer = setTimeout(() => controller.abort(), 20000)
    const scope = { ...request, p_page: 0, p_export: true }
    try {
      const { data, error } = await supabase.rpc('secure_finance_records', scope).abortSignal(controller.signal)
      if (error) throw error
      if (exporting.current === controller) {
        const filename = ['erental', listingId || scope.p_role, scope.p_view, scope.p_from, scope.p_to].join('-') + '.csv'
        downloadText(financialCsv(data, scope), filename, 'text/csv;charset=utf-8')
        toast(tr('CSV download ready.'))
      }
    } catch {
      if (exporting.current === controller) setError('Export unavailable. Narrow the dates (maximum 1,000 records) or resolve reconciliation.')
    } finally {
      clearTimeout(timer)
      if (exporting.current === controller) {
        exporting.current = null
        setBusy(false)
      }
    }
  }

  return (
    <section lang={locale} className={listingId ? 'finance-page finance-page--embedded' : 'container page finance-page'}>
      {listingId ? <><h2>{tr('Listing payments')}</h2><ListingPaymentSummary payment={payment} /></> : <><PageHeading
        title={tr('Financial center')}
        actions={<Link className="btn btn-ghost" to="/dashboard"><Icon name="arrowLeft" size={16} />{tr('Dashboard')}</Link>}
      >{tr('Review payment schedules and transaction history.')}</PageHeading>

      <FinanceTabs id="finance-role" label="Role" choices={roles} value={request.p_role} onChange={value => selectScope('p_role', value)} disabled={busy} tr={tr} /></>}
      <div id={listingId ? undefined : 'finance-role-panel'} className="finance-workspace" role={listingId ? undefined : 'tabpanel'} aria-labelledby={listingId ? undefined : 'finance-role-' + request.p_role}>
        <FinanceTabs id="finance-view" label="View" choices={views} value={request.p_view} onChange={value => selectScope('p_view', value)} disabled={busy} tr={tr} />
        <div id="finance-view-panel" className="finance-content" role="tabpanel" aria-labelledby={'finance-view-' + request.p_view}>
          <p className="finance-scope" aria-live="polite">
            <strong>{tr(request.p_role === 'owner' ? 'As owner' : 'As renter')}</strong>
            <span><time dateTime={request.p_from}>{formatDate(request.p_from)}</time> – <time dateTime={request.p_to}>{formatDate(request.p_to)}</time></span>
            {data && <span>{tr('As of')} <time dateTime={data.as_of}>{formatDate(data.as_of)}</time></span>}
          </p>

          {data?.balanced && <FinanceSummary data={data} scoped={Boolean(listingId)} tr={tr} />}

          <form className="finance-filters" onSubmit={apply}>
            <fieldset disabled={busy}>
              <legend>{tr('Date range')}</legend>
              <div className="finance-filter-fields">
                <div className="field">
                  <label htmlFor="finance-from">{tr('From (Philippine date)')}</label>
                  <input type="date" id="finance-from" required value={from} onChange={event => setFrom(event.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="finance-through">{tr('Through (inclusive)')}</label>
                  <input type="date" id="finance-through" required min={from} value={through} onChange={event => setThrough(event.target.value)} />
                </div>
                <button type="submit" className="btn btn-primary">{tr('Apply filters')}</button>
              </div>
              <div className="finance-filter-shortcuts" aria-label={tr('Date shortcuts')} role="group">
                <button type="button" className="btn btn-ghost" onClick={() => preset('month')}>{tr('This month to date')}</button>
                <button type="button" className="btn btn-ghost" onClick={() => preset('upcoming')}>{tr('Today and next 30 days')}</button>
                {draftChanged && <span className="detail__meta" role="status">{tr('Date changes are ready to apply.')}</span>}
              </div>
            </fieldset>
          </form>

          {error && <p role="alert" className="form-error">{tr(error)}</p>}

          <section className="finance-records" aria-labelledby="finance-records-title">
            <div className="finance-records__heading">
              <h2 id="finance-records-title" tabIndex={-1} ref={recordsHeading}>{tr(request.p_view === 'schedule' ? 'Payment schedule' : 'Transaction history')}</h2>
              <div className="finance-records__controls">
                <button type="button" className="btn btn-ghost" aria-disabled={busy || !current} onClick={() => { if (current && !busy) refresh() }}><Icon name="refresh" size={16} />{tr('Refresh')}</button>
                {data?.balanced && <button type="button" className="btn" disabled={busy} onClick={exportCsv}>{busy ? tr('Preparing…') : tr('Download complete filtered CSV')}</button>}
              </div>
            </div>
            {!current && <p role="status">{tr('Checking records…')}</p>}
            {current?.failed && <LoadError onRetry={refresh}>{tr('Financial records unavailable.')}</LoadError>}
            {data && !data.balanced && <p role="alert" className="form-error">{tr('Financial records withheld pending reconciliation. Open the relevant rental dispute if you need assistance.')}</p>}
            {data?.balanced && (data.rows.length ? (
              <Records data={data} locale={locale} tr={tr} onReceipt={showReceipt} />
            ) : (
              <EmptyState icon={<Icon name="calendar" size={24} />} title={tr('No matching records.')}>{tr('Try a different date range or switch views.')}</EmptyState>
            ))}
            {data?.balanced && (
              <nav className="finance-pagination" aria-label={tr('Financial record pages')}>
                <button type="button" className="btn btn-ghost" disabled={busy || request.p_page === 0} onClick={() => changePage(-1)}>{tr('Previous')}</button>
                <span>{tr('Page')} {request.p_page + 1}</span>
                <button type="button" className="btn btn-ghost" disabled={busy || !data.overflow || request.p_page === 10000} onClick={() => changePage(1)}>{tr('Next')}</button>
              </nav>
            )}
          </section>

          <InformationPanel title={tr('Payment information')}>
            <p><strong>{tr('Simulation only')}.</strong> {tr('No real money is collected, transferred or refunded.')} {tr('Exported records are not tax receipts or proof of actual transfer.')}</p>
            <details>
              <summary>{tr('Financial records')}</summary>
              <p>{tr('Schedule filters use contractual due dates, including future dates. History filters use actual recorded event dates. Only mutually accepted secure contracts are included.')}</p>
              <p>{tr('Payment records retain original funding and separately show releases, refunds and deductions.')}</p>
              {data?.legacy > 0 && <p>{tr('Legacy bookings are excluded from secure financial records.')}</p>}
            </details>
          </InformationPanel>
        </div>
      </div>
      {selectedReceipt && <ReceiptPreview record={selectedReceipt.row} text={selectedReceipt.text} onClose={() => setReceipt(null)} tr={tr} />}
    </section>
  )
}
