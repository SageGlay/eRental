import { useId } from 'react'
import { Link } from 'react-router-dom'
import { useLocale } from '../context/LocaleContext.jsx'
import { usePublicDiscovery } from '../hooks/usePublicDiscovery.js'
import ListingCard from './ListingCard.jsx'
import LoadError from './LoadError.jsx'
import '../styles/marketplace-comparison.css'

export default function SimilarListings({ listing }) {
  const { locale } = useLocale()
  const headingId = useId()
  const fil = locale === 'fil'
  const { rows, loading, error, retry } = usePublicDiscovery('marketplace_similar_listings', {
    p_listing_id: listing.id,
  })
  const available = rows.filter(row => row.status === 'available' && row.id !== listing.id)
  if (!loading && !error && available.length === 0) return null
  const category = listing.categories?.slug
  return (
    <section className="marketplace-similar" aria-labelledby={headingId}>
      <div className="marketplace-similar__heading">
        <h2 id={headingId}>{fil ? 'Mga katulad na listing' : 'Similar listings'}</h2>
        {category && <Link to={'/listings?' + new URLSearchParams({ category })}>
          {fil ? 'Tingnan ang kategorya' : 'Browse this category'}
        </Link>}
      </div>
      {loading && <p role="status">{fil ? 'Nilo-load ang mga katulad na listing…' : 'Loading similar listings…'}</p>}
      {error && <LoadError onRetry={retry}>
        {fil ? 'Hindi ma-load ang mga katulad na listing.' : 'We couldn’t load similar listings.'}
      </LoadError>}
      {available.length > 0 && <ul className="listing-grid">
        {available.map(row => <li key={row.id}>
          <ListingCard
            compare
            listing={{
              ...row,
              categories: { name: row.category_name, slug: row.category_slug },
              listing_photos: row.cover_path ? [{ storage_path: row.cover_path, sort_order: 0 }] : [],
            }}
          />
        </li>)}
      </ul>}
    </section>
  )
}
