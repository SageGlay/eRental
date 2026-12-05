import { useLocale } from '../context/LocaleContext.jsx'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { formatPrice } from '../lib/format.js'
import { discoveryCopy } from '../lib/discoveryFilters.js'
import { photoUrl, sortedPhotos } from '../lib/photos.js'
import Icon from './Icon.jsx'
import BookmarkButton from './BookmarkButton.jsx'
import VerifiedBadge from './VerifiedBadge.jsx'
import { ListingCompareToggle } from './ListingComparison.jsx'
import '../styles/discovery.css'

export default function ListingCard({ listing, compare = false }) {
  const { locale, t } = useLocale()
  const cover = sortedPhotos(listing.listing_photos)[0]
  const coverUrl = cover ? photoUrl(cover.storage_path) : null
  const [failedUrl, setFailedUrl] = useState(null)
  const dateQuery = listing.discoveryDates ? '?' + new URLSearchParams(listing.discoveryDates).toString() : ''
  const estimate = listing.estimated_total_centavos

  return (
    <div lang={locale} className={'bookmark-card' + (compare ? ' bookmark-card--comparison' : '')}>
      <Link className="listing-card rental-card" to={'/listings/' + listing.id + dateQuery}>
        <div className="listing-card__media">
          {coverUrl && failedUrl !== coverUrl ? (
            <img src={coverUrl} alt="" loading="lazy" decoding="async" onError={() => setFailedUrl(coverUrl)} />
          ) : (
            <span className="rental-card__placeholder">
              <Icon name="image" size={32} />
              <span>{coverUrl ? t('photoUnavailable') : t('noPhoto')}</span>
            </span>
          )}
        </div>
        <div className="listing-card__body">
          {listing.categories?.name && <p className="listing-card__category">{listing.categories.name}</p>}
          <h3>{listing.title}</h3>
          <p className="listing-card__price"><strong>{formatPrice(listing.price)}</strong> / {t(listing.price_period) || listing.price_period}</p>
          {listing.deposit != null && <p className="rental-card__estimate">{t('deposit')} {formatPrice(listing.deposit)}</p>}
          {listing.discoveryDates && <p className="rental-card__estimate">
            {Number.isSafeInteger(estimate) && estimate >= 0
              ? <>{discoveryCopy(locale, 'Estimated total')} <strong>{formatPrice(estimate / 100)}</strong></>
              : discoveryCopy(locale, 'Estimate unavailable')}
          </p>}
          {listing.location_text && <p className="listing-card__location"><Icon name="mapPin" size={15} />{listing.location_text}</p>}
          <div className="rental-card__meta">
            {listing.status === 'available' && <span className="rental-card__status rental-card__status--open">{t('openRequests')}</span>}
            {listing.status === 'unavailable' && <span className="rental-card__status">{t('currentlyUnavailable')}</span>}
            <VerifiedBadge profile={listing.profiles} />
          </div>
        </div>
      </Link>
      <BookmarkButton listing={listing} compact />
      {compare && <ListingCompareToggle listing={listing} compact />}
    </div>
  )
}
