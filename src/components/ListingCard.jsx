import { useLocale } from '../context/LocaleContext.jsx'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { formatPrice } from '../lib/format.js'
import { photoUrl, sortedPhotos } from '../lib/photos.js'
import Icon from './Icon.jsx'
import BookmarkButton from './BookmarkButton.jsx'
import VerifiedBadge from './VerifiedBadge.jsx'
import '../styles/discovery.css'

export default function ListingCard({ listing }) {
  const { locale, t } = useLocale()
  const cover = sortedPhotos(listing.listing_photos)[0]
  const coverUrl = cover ? photoUrl(cover.storage_path) : null
  const [failedUrl, setFailedUrl] = useState(null)

  return (
    <div lang={locale} className="bookmark-card">
      <Link className="listing-card rental-card" to={'/listings/' + listing.id}>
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
          <p className="listing-card__location"><Icon name="mapPin" size={15} />{listing.location_text}</p>
          <div className="rental-card__meta">
            {listing.status === 'available' && <span className="rental-card__status rental-card__status--open">{t('openRequests')}</span>}
            {listing.status === 'unavailable' && <span className="rental-card__status">{t('currentlyUnavailable')}</span>}
            <VerifiedBadge profile={listing.profiles} />
          </div>
        </div>
      </Link>
      <BookmarkButton listing={listing} compact />
    </div>
  )
}
