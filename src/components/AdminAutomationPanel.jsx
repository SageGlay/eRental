import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useLocale } from '../context/LocaleContext.jsx'
import { adminText } from '../lib/adminLocalization.js'
import { automationOverviewData, deliveryModeLabels, emailMetrics, runLabels, schedulerLabels } from '../lib/adminAutomation.js'
import { supabase } from '../lib/supabaseClient.js'
import Icon from './Icon.jsx'

export default function AdminAutomationPanel({ revision }) {
  const { locale } = useLocale()
  const [open, setOpen] = useState(false)
  const tr = value => adminText(locale, value)

  return (
    <details className="admin-overview-section admin-automation" onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>{tr('Automation monitoring')}</summary>
      {open && <AutomationSnapshot key={revision} locale={locale} tr={tr} />}
    </details>
  )
}

function AutomationSnapshot({ locale, tr }) {
  const [result, setResult] = useState(null)
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 15000)
    let active = true
    async function load() {
      try {
        const { data, error } = await supabase.rpc('admin_automation_overview').abortSignal(controller.signal)
        if (error) throw error
        const snapshot = automationOverviewData(data)
        if (active) setResult({ revision, snapshot })
      } catch {
        if (active) setResult({ revision, error: true })
      } finally {
        clearTimeout(timeout)
      }
    }
    load()
    return () => {
      active = false
      controller.abort()
      clearTimeout(timeout)
    }
  }, [revision])

  if (result?.revision !== revision) return <p role="status">{tr('Checking automation status…')}</p>
  if (result.error) return (
    <div className="admin-automation__message">
      <p role="status">{tr('Automation status unavailable.')}</p>
      <button type="button" className="btn btn-small" onClick={() => setRevision(value => value + 1)}>{tr('Try again')}</button>
    </div>
  )

  const { scheduler, email, queues } = result.snapshot
  const timeFormat = new Intl.DateTimeFormat(locale === 'fil' ? 'fil-PH' : 'en-PH', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila',
  })
  const localTime = value => value === null ? tr('No recorded run') : timeFormat.format(new Date(value))

  return (
    <div className="admin-automation__body">
      <section aria-labelledby="admin-reminder-status">
        <h3 id="admin-reminder-status">{tr('Rental reminders')}</h3>
        <dl className="admin-metric-grid">
          <Metric label={tr('Scheduler status')} value={tr(schedulerLabels[scheduler.status])} />
          <Metric label={tr('Last successful run')} value={localTime(scheduler.last_success_at)} />
          <Metric label={tr('Last failed run')} value={localTime(scheduler.last_failure_at)} />
          <Metric label={tr('Notifications from last success')} value={scheduler.last_success_generated ?? '—'} />
        </dl>
        {scheduler.recent_runs.length > 0 && (
          <ul className="admin-automation__runs" aria-label={tr('Recent reminder runs')}>
            {scheduler.recent_runs.map((run, index) => (
              <li key={`${run.completed_at}-${index}`}>
                <Icon name="clock" size={16} />
                <time dateTime={run.completed_at}>{localTime(run.completed_at)}</time>
                <strong>{tr(runLabels[run.outcome])}</strong>
                {run.error_code && <code aria-label={tr('Database error code')}>{run.error_code}</code>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="admin-email-status">
        <h3 id="admin-email-status">{tr('Transactional email')}</h3>
        <p className="admin-record-meta">{tr('Delivery mode')} <strong>{tr(deliveryModeLabels[email.mode])}</strong></p>
        <dl className="admin-metric-grid">
          {Object.entries(emailMetrics).map(([key, label]) => <Metric key={key} label={tr(label)} value={email[key]} />)}
        </dl>
      </section>

      <ul className="admin-review-links" aria-label={tr('Additional review queues')}>
        <li><Link className="btn btn-small" to="/admin/conversation-reports">{tr('Conversation safety reports')} <strong>{queues.conversation_reports}</strong></Link></li>
        <li><Link className="btn btn-small" to="/admin/review-disputes">{tr('Review disputes')} <strong>{queues.review_disputes}</strong></Link></li>
      </ul>
    </div>
  )
}

function Metric({ label, value }) {
  return <div className="admin-metric"><dt>{label}</dt><dd>{value}</dd></div>
}
