import { useLocale } from '../context/LocaleContext.jsx'
import { adminText } from '../lib/adminLocalization.js'
import EmptyState from './EmptyState.jsx'
import Icon from './Icon.jsx'
import LoadError from './LoadError.jsx'

export function AdminQueuePlaceholder({ error, loading, empty, reload }) {
  const { locale } = useLocale()
  const tr = label => adminText(locale, label)
  if (error) return <LoadError onRetry={reload}>{tr(error)}</LoadError>
  if (loading) {
    return (
      <div className="admin-queue-loading" role="status">
        <span className="sr-only">{tr(loading)}</span>
        <div className="skeleton skeleton--line" aria-hidden="true" />
        <div className="skeleton skeleton--short" aria-hidden="true" />
      </div>
    )
  }
  if (empty) {
    return (
      <div className="admin-queue-empty">
        <EmptyState icon={<Icon name="check" size={24} />} title={tr(empty)}>
          {tr(empty === 'No matching records'
            ? 'Try another search or refresh the records.'
            : 'Refresh the queue or check another page for more records.')}
        </EmptyState>
      </div>
    )
  }
  return null
}

export function AdminQueuePagination({ page, onPageChange, titleRef, canNext, busy }) {
  const { locale } = useLocale()
  const tr = label => adminText(locale, label)
  function move(offset) {
    titleRef.current?.focus()
    onPageChange(page + offset)
  }
  return (
    <nav className="admin-queue-pagination" aria-label={tr('Record pages')}>
      <button type="button" className="btn btn-ghost btn-small" disabled={busy || page === 0} onClick={() => move(-1)}>
        <Icon name="arrowLeft" size={15} />{tr('Previous')}
      </button>
      <span role="status">{tr('Page')} {page + 1}</span>
      <button type="button" className="btn btn-ghost btn-small" disabled={busy || !canNext} onClick={() => move(1)}>
        {tr('Next')}<Icon name="arrowRight" size={15} />
      </button>
    </nav>
  )
}

export function AdminFinancialNote() {
  const { locale } = useLocale()
  const tr = label => adminText(locale, label)
  return (
    <aside className="admin-financial-note" aria-label={tr('Financial information')}>
      <Icon name="shield" size={18} />
      <p><strong>{tr('Financial information')}</strong> {tr('No real money moves in this workspace. Funding, releases, deductions, and refunds are simulated records.')}</p>
    </aside>
  )
}
