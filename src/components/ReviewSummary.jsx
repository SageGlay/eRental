import { useLocale } from '../context/LocaleContext.jsx'
import { StarRating } from './Stars.jsx'

export default function ReviewSummary({ summary }) {
  const { locale, t } = useLocale()
  if (!summary.count) return <p lang={locale} className="detail__meta">{t('noReviews')}</p>
  return (
    <p lang={locale} className="review-summary">
      <StarRating value={summary.average} />
      <strong>{summary.average.toFixed(1)}</strong>
      <span> · {summary.count.toLocaleString('en-PH')} {summary.count === 1 ? t('review') : t('reviewCountPlural')}</span>
    </p>
  )
}
