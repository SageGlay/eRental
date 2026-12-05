import { useLocale } from '../context/LocaleContext.jsx'
import { useCallback, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../lib/supabaseClient.js'
import { ownerBusinessText } from '../lib/ownerBusiness.js'
import { CARD_FIELDS, ownerName, visibleRental } from '../lib/discovery.js'
import { UUID_PATTERN, readReviewSummary } from '../lib/reviewTrust.js'
import useReviewResource from '../hooks/useReviewResource.js'
import EmptyState from '../components/EmptyState.jsx'
import ListingCard from '../components/ListingCard.jsx'
import ListingSkeleton from '../components/ListingSkeleton.jsx'
import LoadError from '../components/LoadError.jsx'
import PageHeading from '../components/PageHeading.jsx'
import ReviewSummary from '../components/ReviewSummary.jsx'
import VerifiedBadge from '../components/VerifiedBadge.jsx'
import '../styles/review-trust.css'

const pageSize = 12
const ownerFields = 'id,display_name,business_name,account_type,verified_kind,verified_at'

function OwnerProfile({ ownerId }) {
  const { locale, t } = useLocale()
  const [page, setPage] = useState(1)
  const resultsHeading = useRef(null)
  const loadOwner = useCallback(async signal => {
    if (!UUID_PATTERN.test(ownerId)) return null
    const { data, error } = await supabase.from('profiles').select(ownerFields).eq('id', ownerId).maybeSingle().abortSignal(signal)
    if (error) throw error
    return data
  }, [ownerId])
  const loadRating = useCallback(signal => readReviewSummary({ p_owner_id: ownerId }, signal), [ownerId])
  const loadListings = useCallback(async signal => {
    const offset = (page - 1) * pageSize
    const { data, error } = await supabase.from('listings')
      .select(CARD_FIELDS).eq('owner_id', ownerId).in('status', ['available', 'unavailable']).eq('removed_by_admin', false)
      .order('created_at', { ascending: false }).order('id').range(offset, offset + pageSize).abortSignal(signal)
    if (error) throw error
    return (data ?? []).filter(visibleRental)
  }, [ownerId, page])
  const owner = useReviewResource(loadOwner)

  if (owner.loading) return <p lang={locale} className="container page" role="status">{t('loadingOwnerProfile')}</p>
  if (owner.error) return <section lang={locale} className="container page"><PageHeading title={t('ownerProfile')} /><LoadError onRetry={owner.refresh}>{t('ownerProfileFailed')}</LoadError></section>
  if (!owner.data) {
    return (
      <section lang={locale} className="container page">
        <PageHeading title={t('ownerUnavailable')} />
        <EmptyState title={t('profileNotFound')} action={<Link className="btn btn-primary" to="/listings">{t('browseRentals')}</Link>}>
          {t('profileRemoved')}
        </EmptyState>
      </section>
    )
  }

  return (
    <section lang={locale} className="container page owner-profile-page">
      <PageHeading title={ownerName({ profiles: owner.data }) || t('marketplaceOwner')}>
        {owner.data.account_type === 'business' && <p>{ownerBusinessText(locale, 'Business rental profile')}</p>}
        <VerifiedBadge profile={owner.data} />
      </PageHeading>
      <OwnerListings
        loadRating={loadRating}
        loadListings={loadListings}
        heading={resultsHeading}
        page={page}
        onPage={next => { setPage(next); resultsHeading.current?.focus() }}
      />
    </section>
  )
}

function OwnerListings({ loadRating, loadListings, heading, page, onPage }) {
  const { t } = useLocale()
  const rating = useReviewResource(loadRating)
  const listings = useReviewResource(loadListings)
  const rows = listings.data ?? []
  return (
    <>
      <section className="owner-profile-section" aria-labelledby="owner-rating-title">
        <h2 id="owner-rating-title">{t('ownerRating')}</h2>
        {rating.loading && <p role="status">{t('loadingRating')}</p>}
        {rating.error && <LoadError onRetry={rating.refresh}>{t('ownerRatingFailed')}</LoadError>}
        {rating.data && <ReviewSummary summary={rating.data} />}
      </section>
      <section className="owner-profile-section" aria-labelledby="owner-listings-title">
        <h2 ref={heading} id="owner-listings-title" tabIndex={-1}>{t('publishedRentals')}</h2>
        {listings.loading && <><p className="sr-only" role="status">{t('loadingRentals')}</p><ListingSkeleton count={3} /></>}
        {listings.error && <LoadError onRetry={listings.refresh}>{t('ownerRentalsFailed')}</LoadError>}
        {listings.data && rows.length === 0 && <p className="detail__meta">{page === 1 ? t('noPublishedRentals') : t('noMoreRentals')}</p>}
        {rows.length > 0 && <ul className="listing-grid">{rows.slice(0, pageSize).map(listing => <li key={listing.id}><ListingCard listing={listing} /></li>)}</ul>}
        {(page > 1 || rows.length > pageSize) && (
          <nav className="review-pagination" aria-label={t('publishedRentalPages')}>
            <button type="button" className="btn btn-ghost" disabled={page === 1} onClick={() => onPage(page - 1)}>{t('previous')}</button>
            <span>{t('page')} {page}</span>
            <button type="button" className="btn btn-ghost" disabled={rows.length <= pageSize} onClick={() => onPage(page + 1)}>{t('next')}</button>
          </nav>
        )}
      </section>
    </>
  )
}

export default function OwnerProfilePage() {
  const { id } = useParams()
  return <OwnerProfile key={id} ownerId={id} />
}
