import { useLocale } from '../context/LocaleContext.jsx'
import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { formatDate, formatPrice, formatRate } from '../lib/format.js'
import { photoUrl, sortedPhotos } from '../lib/photos.js'
import { fieldsFor } from '../data/categoryFields.js'
import { isFixedTerm, isPropertyCategory } from '../lib/listingLease.js'
import { propertyCopy } from '../lib/propertyCopy.js'
import { useAuth } from '../context/AuthContext.jsx'
import ReportListing from '../components/ReportListing.jsx'
import ReportMarketplaceUser from '../components/ReportMarketplaceUser.jsx'
import {CatalogDetails} from '../components/MarketplaceCatalogFields.jsx'
import ListingReviews from '../components/ListingReviews.jsx'
import OwnerRating from '../components/OwnerRating.jsx'
import MessageOwnerButton from '../components/MessageOwnerButton.jsx'
import RequestForm from '../components/RequestForm.jsx'
import RequestViewingButton from '../components/RequestViewingButton.jsx'
import EmptyState from '../components/EmptyState.jsx'
import BookmarkButton from '../components/BookmarkButton.jsx'
import { ListingCompareControl, ListingCompareToggle } from '../components/ListingComparison.jsx'
import SimilarListings from '../components/SimilarListings.jsx'
import { recordView, visibleRental } from '../lib/discovery.js'
import LoadError from '../components/LoadError.jsx'
import Dialog from '../components/Dialog.jsx'
import { useListingRecord } from '../hooks/useListingRecord.js'
import VerifiedBadge from '../components/VerifiedBadge.jsx'
import Icon from '../components/Icon.jsx'
import '../styles/detail.css'

const FIELDS =
  'id, owner_id, title, description, price, price_period, deposit, location_text, terms, details, status, removed_by_admin, created_at, categories(name, slug), listing_photos(storage_path, sort_order), profiles!listings_owner_id_fkey(display_name, account_type, business_name, created_at, verified_kind, verified_at)'

function RentalPhoto({ path, alt, thumbnail = false }) {
  const { t } = useLocale()
  const [failed, setFailed] = useState(false)
  return failed ? (
    <span
      className={`rental-photo-fallback${thumbnail ? ' rental-photo-fallback--thumbnail' : ''}`}
    >
      <Icon name="image" size={thumbnail ? 24 : 40} />
      {!thumbnail && <span>{t('photoLoadFailed')}</span>}
    </span>
  ) : (
    <img
      src={photoUrl(path)}
      alt={alt}
      onError={() => setFailed(true)}
      loading={thumbnail ? 'lazy' : 'eager'}
    />
  )
}

export default function ListingDetail() {
  const { locale, t } = useLocale()
  const { id } = useParams()
  const { user, loading, authError } = useAuth()
  if (loading) return <p lang={locale} className="container page" role="status">{t('loadingListing')}</p>
  return <RentalDetails key={user?.id || 'guest'} id={id} user={user} trackViews={!authError} />
}

function RentalDetails({ id, user, trackViews }) {
  const { locale, t } = useLocale()
  const copy = message => propertyCopy(locale, message)
  const { listing, loading, error, retry } = useListingRecord(id, FIELDS)
  const lastView = useRef(null)
  useEffect(() => {
    if (!trackViews || !visibleRental(listing) || listing.id !== id || lastView.current === id) return
    lastView.current = id
    // Optional personalization must never block access to a successfully loaded rental.
    recordView(user?.id || null, id).catch(() => {})
  }, [id, listing, user?.id, trackViews])
  const [active, setActive] = useState(0)
  const [shareOpen, setShareOpen] = useState(false)
  const thumbnailStrip = useRef(null)

  useEffect(() => {
    setActive(0)
    setShareOpen(false)
  }, [id])

  useEffect(() => {
    const strip = thumbnailStrip.current
    const selected = strip?.querySelector('[aria-current="true"]')
    if (!selected) return
    const stripBounds = strip.getBoundingClientRect()
    const selectedBounds = selected.getBoundingClientRect()
    if (selectedBounds.right > stripBounds.right) strip.scrollLeft += selectedBounds.right - stripBounds.right
    else if (selectedBounds.left < stripBounds.left) strip.scrollLeft -= stripBounds.left - selectedBounds.left
  }, [active, id])

  if (loading)
    return (
      <section lang={locale} className="container page listing-detail" aria-busy="true">
        <p role="status">{t('loadingListing')}</p>
        <div className="listing-detail__loading" aria-hidden="true">
          <div className="skeleton" />
          <div className="skeleton" />
        </div>
      </section>
    )
  if (error)
    return (
      <section lang={locale} className="container page">
        <LoadError onRetry={retry}><span lang="en">{error}</span></LoadError>
      </section>
    )
  if (!listing) {
    return (
      <section lang={locale} className="container page">
        <EmptyState
          icon={<Icon name="search" size={32} />}
          title={t('listingNotFound')}
          action={
            <Link className="btn btn-primary" to="/">
              {t('backHome')}
            </Link>
          }
        >
          {t('listingMissing')}
        </EmptyState>
      </section>
    )
  }

  const photos = sortedPhotos(listing.listing_photos)
  const owner = listing.profiles
  const ownerName =
    owner?.account_type === 'business' && owner.business_name
      ? owner.business_name
      : owner?.display_name || t('listingOwner')
  const fixedTerm = isFixedTerm(listing)
  const property = isPropertyCategory(listing.categories?.slug)
  const specs = fieldsFor(listing.categories?.slug).flatMap(field => {
    const value = listing.details?.[field.key]
    return ['string', 'number', 'boolean'].includes(typeof value) && String(value).trim() ? [{ ...field, value }] : []
  })
  const offersViewing = listing.status === 'available' && !listing.removed_by_admin
    && user?.id !== listing.owner_id && listing.viewing_preference !== 'off'
  const encouragesViewing = offersViewing && listing.viewing_preference === 'encouraged'
  const viewing = offersViewing && (
    <div className="rental-request__viewing">
      {encouragesViewing && <p className="detail__meta">{copy('The owner encourages a viewing before you apply.')}</p>}
      <RequestViewingButton key={listing.id} listingId={listing.id} ownerId={listing.owner_id} />
    </div>
  )
  const activeIndex = Math.min(active, Math.max(0, photos.length - 1))

  return (
    <section lang={locale} className="container page listing-detail">
      <nav className="rental-breadcrumb" aria-label={t('breadcrumb')}>
        <Link to="/">{t('home')}</Link>
        <Icon name="chevronRight" size={14} />
        <Link to="/listings">{t('browseRentals')}</Link>
        {listing.categories?.slug && (
          <>
            <Icon name="chevronRight" size={14} />
            <Link to={`/listings?category=${listing.categories.slug}`}>
              {listing.categories.name}
            </Link>
          </>
        )}
      </nav>

      <header className="listing-detail__heading">
        <div>
          <h1>{listing.title}</h1>
          <div className="listing-detail__meta">
            <span>
              <Icon name="mapPin" size={18} />
              {listing.location_text}
            </span>
            {listing.status === 'available' && <span className="rental-card__status rental-card__status--open">{t('openRequests')}</span>}
            {listing.status === 'unavailable' && <span className="rental-card__status">{t('currentlyUnavailable')}</span>}
            {fixedTerm && <span className="rental-card__status">{copy('Fixed-term lease')}</span>}
            <span>{t('listed')} {formatDate(listing.created_at)}</span>
          </div>
        </div>
        {(visibleRental(listing) || user?.id === listing.owner_id) && (
          <div className="listing-detail__actions">
            {visibleRental(listing) && <BookmarkButton listing={listing} />}
            {visibleRental(listing) && <button type="button" className="btn btn-ghost" onClick={() => setShareOpen(true)}>{locale === 'fil' ? 'Ibahagi ang listing' : 'Share listing'}</button>}
            {visibleRental(listing) && <ListingCompareToggle listing={listing} />}
            <ListingCompareControl />
            {user?.id === listing.owner_id && (
              <Link className="btn btn-ghost listing-detail__edit" to={`/listings/${listing.id}/edit`}>
                {t('editThisListing')}
                <Icon name="arrowRight" size={16} />
              </Link>
            )}
          </div>
        )}
      </header>

      {shareOpen && visibleRental(listing) && <ListingShareDialog key={listing.id} listingId={listing.id} locale={locale} onClose={() => setShareOpen(false)} />}

      <nav className="rental-jumps" aria-label={t('onThisListing')}>
        <a href="#rental-overview">{t('overview')}</a>
        <a href="#rental-request">{t('rateDates')}</a>
        <a href="#rental-owner">{t('owner')}</a>
        <a href="#rental-reviews">{t('reviews')}</a>
      </nav>
      <div className="listing-detail__layout">
        <section className="rental-gallery" aria-label={t('listingPhotos')}>
          <div className={'gallery__main' + (photos.length ? '' : ' gallery__main--empty')}>
            {photos.length > 0 ? (
              <RentalPhoto
                key={photos[activeIndex].storage_path}
                path={photos[activeIndex].storage_path}
                alt={`${listing.title}, ${t('photo')} ${activeIndex + 1} ${t('of')} ${photos.length}`}
              />
            ) : (
              <span className="rental-photo-fallback">
                <Icon name="image" size={40} />
                <span>{t('noPhotosAdded')}</span>
              </span>
            )}
            {photos.length > 0 && (
              <span className="rental-gallery__count" role="status">
                <span className="sr-only">{t('photo')}{' '}</span>{activeIndex + 1}
                <span aria-hidden="true"> / </span><span className="sr-only">{' '}{t('of')}{' '}</span>{photos.length}
              </span>
            )}
          </div>
          {photos.length > 1 && (
            <div className="rental-gallery__navigation">
              <button
                type="button"
                className="rental-gallery__arrow"
                aria-label={t('previousPhoto')}
                disabled={activeIndex === 0}
                onClick={() => setActive(activeIndex - 1)}
              >
                <Icon name="arrowLeft" size={18} />
              </button>
              <ul className="gallery__thumbs" ref={thumbnailStrip}>
                {photos.map((p, i) => (
                  <li key={p.storage_path}>
                    <button
                      type="button"
                      className={i === activeIndex ? 'is-active' : ''}
                      aria-label={`${t('showPhoto')} ${i + 1}`}
                      aria-current={i === activeIndex ? 'true' : undefined}
                      onClick={() => setActive(i)}
                    >
                      <RentalPhoto path={p.storage_path} alt="" thumbnail />
                    </button>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className="rental-gallery__arrow"
                aria-label={t('nextPhoto')}
                disabled={activeIndex === photos.length - 1}
                onClick={() => setActive(activeIndex + 1)}
              >
                <Icon name="arrowRight" size={18} />
              </button>
            </div>
          )}
        </section>

        <aside
          id="rental-request"
          className="rental-request"
          aria-label={t('rateBooking')}
          tabIndex={-1}
        >
          <div className="rental-request__rate">
            <h2 className="rental-request__heading">{fixedTerm ? copy('Monthly rent') : t('rentalRate')}</h2>
            <p className="detail__price">
              {formatRate(listing.price, ['hour', 'day', 'week', 'month', 'year'].includes(listing.price_period) ? t(listing.price_period) : listing.price_period)}
            </p>
            {!fixedTerm && listing.deposit != null && (
              <dl className="rental-request__deposit">
                <dt>{t('deposit')}</dt><dd>{formatPrice(listing.deposit)}</dd>
              </dl>
            )}
            {fixedTerm && (
              <dl className="lease-listing__terms" aria-label={copy('Lease terms')}>
                <div><dt>{copy('Lease duration')}</dt><dd>{listing.lease_min_months}–{listing.lease_max_months} {copy('months')}</dd></div>
                <div><dt>{copy('Advance rent')}</dt><dd>{listing.lease_advance_months} {copy(listing.lease_advance_months === 1 ? 'month' : 'months')}</dd></div>
                <div><dt>{copy('Security deposit')}</dt><dd>{formatPrice(listing.deposit ?? 0)}</dd></div>
              </dl>
            )}
          </div>
          {encouragesViewing && viewing}
          <RequestForm
            key={`request-${listing.id}-${user?.id ?? 'guest'}`}
            listing={listing}
          />
          {!encouragesViewing && viewing}
        </aside>

        <div className="listing-detail__content">
          <section className="listing-detail__section" id="rental-overview" tabIndex={-1}>
            <h2>{t('aboutRental')}</h2>
            <p className="prewrap">{listing.description}</p>
          </section>
          {specs.length > 0 && (
            <section className="listing-detail__section">
              <h2>{property ? copy('Owner-provided specifications') : t('details')}</h2>
              <dl className="specs">
                {specs.map((f) => (
                  <div key={f.key}>
                    <dt>{copy(f.label)}</dt>
                    <dd>{f.options?.includes(f.value) ? copy(f.value) : typeof f.value === 'boolean' ? copy(f.value ? 'Yes' : 'No') : f.value}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}
          <CatalogDetails details={listing.details}/>
          {listing.terms && (
            <section className="listing-detail__section">
              <h2>{t('rentalTerms')}</h2>
              <p className="prewrap">{listing.terms}</p>
            </section>
          )}

          <section
            id="rental-owner"
            tabIndex={-1}
            className="owner-card rental-owner"
            aria-labelledby="rental-owner-title"
          >
            <div className="rental-owner__avatar" aria-hidden="true">
              <Icon
                name={owner?.account_type === 'business' ? 'building' : 'user'}
                size={28}
              />
            </div>
            <div className="rental-owner__identity">
              <p className="detail__meta" id="rental-owner-title">
                {t('listedBy')}
              </p>
              <h2>{ownerName}</h2>
              <div className="rental-owner__badges">
                <VerifiedBadge profile={owner} />
                {owner?.account_type === 'business' && (
                  <span className="badge badge--inline">{t('rentalBusiness')}</span>
                )}
              </div>
              <OwnerRating ownerId={listing.owner_id} />
              {owner && (
                <p className="detail__meta">
                  {t('memberSince')} {formatDate(owner.created_at)}
                </p>
              )}
              <MessageOwnerButton listing={listing} />
            </div>
          </section>

          <section
            id="rental-reviews"
            tabIndex={-1}
            className="listing-detail__section listing-detail__reviews"
            aria-label={t('listingReviews')}
          >
            <ListingReviews listingId={listing.id} />
          </section>
          <section className="listing-detail__section rental-safety">
            <h2><Icon name="shield" size={22} /> {t('handoverSafety')}</h2>
            <p>{t('safetyNotice')}</p>
            <ReportListing
              key={`report-${listing.id}-${user?.id ?? 'guest'}`}
              listing={listing}
            />
            <ReportMarketplaceUser key={'account-report-'+listing.owner_id} subjectId={listing.owner_id} label={t('reportListingOwner')}/>
          </section>
        </div>
      </div>
      {visibleRental(listing) && <SimilarListings listing={listing} />}
    </section>
  )
}

// Only share the canonical public listing path, never query parameters, fragments,
// account identifiers or the current browser session URL.
function ListingShareDialog({ listingId, locale, onClose }) {
  const fil = locale === 'fil'
  const url = new URL('/listings/' + encodeURIComponent(listingId), window.location.origin).href
  const [status, setStatus] = useState('')
  const [copying, setCopying] = useState(false)
  const input = useRef(null)
  const mounted = useRef(false)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  async function copyLink() {
    setCopying(true)
    setStatus('')
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable')
      await navigator.clipboard.writeText(url)
      if (mounted.current) setStatus('copied')
    } catch {
      if (mounted.current) {
        input.current?.focus()
        input.current?.select()
        setStatus('manual')
      }
    } finally {
      if (mounted.current) setCopying(false)
    }
  }
  return <Dialog title={fil ? 'Ibahagi ang listing' : 'Share listing'} onClose={onClose}>
    <p>{fil ? 'Ipadala ang pampublikong link sa taong nais mong bahaginan.' : 'Send this public listing link to someone who may be interested.'}</p>
    <div className="field">
      <label htmlFor="listing-share-url">{fil ? 'Link ng listing' : 'Listing link'}</label>
      <input id="listing-share-url" ref={input} value={url} readOnly onFocus={event => event.currentTarget.select()} />
    </div>
    <button type="button" className="btn btn-primary" disabled={copying} onClick={copyLink}>{fil ? 'Kopyahin ang link' : 'Copy link'}</button>
    <p className="detail__meta" role="status">{status === 'copied' ? (fil ? 'Nakopya ang link.' : 'Link copied.') : status === 'manual' ? (fil ? 'Kopyahin nang manu-mano ang napiling link.' : 'Copy the selected link manually.') : ''}</p>
  </Dialog>
}
