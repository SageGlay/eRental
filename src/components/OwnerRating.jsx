import { useLocale } from '../context/LocaleContext.jsx'
import { useCallback } from 'react'
import { Link } from 'react-router-dom'
import useReviewResource from '../hooks/useReviewResource.js'
import { readReviewSummary } from '../lib/reviewTrust.js'
import ReviewSummary from './ReviewSummary.jsx'

export default function OwnerRating({ ownerId }) {
  const { locale, t } = useLocale()
  const load = useCallback(signal => readReviewSummary({ p_owner_id: ownerId }, signal), [ownerId])
  const rating = useReviewResource(load)

  return (
    <>
      {rating.loading && <p lang={locale} className="detail__meta" role="status">{t('loadingOwnerRating')}</p>}
      {rating.error && <button lang={locale} type="button" className="btn btn-ghost" onClick={rating.refresh}>{t('reloadOwnerRating')}</button>}
      {rating.data && <ReviewSummary summary={rating.data} />}
      <Link lang={locale} className="home-text-link" to={`/owners/${ownerId}`}>{t('viewOwnerProfile')}</Link>
    </>
  )
}
