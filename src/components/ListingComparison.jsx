import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useLocale } from '../context/LocaleContext.jsx'
import { useListingComparison } from '../context/ListingComparisonContext.jsx'
import { usePublicDiscovery } from '../hooks/usePublicDiscovery.js'
import { COMPARISON_LIMIT, comparisonAmount, isComparisonId } from '../lib/marketplaceComparison.js'
import { formatPrice } from '../lib/format.js'
import { isFixedTerm } from '../lib/listingLease.js'
import { propertyCopy } from '../lib/propertyCopy.js'
import Dialog from './Dialog.jsx'
import LoadError from './LoadError.jsx'
import '../styles/marketplace-comparison.css'

const periods = new Set(['hour', 'day', 'week', 'month', 'year'])

export function ListingCompareToggle({ listing, compact = false }) {
  const { locale } = useLocale()
  const selection = useListingComparison()
  if (!selection || !isComparisonId(listing.id)) return null
  const { ids, toggle } = selection
  const selected = ids.includes(listing.id)
  const full = !selected && ids.length >= COMPARISON_LIMIT
  const fil = locale === 'fil'
  const compare = fil ? 'Ihambing' : 'Compare'
  const label = compare + ' ' + listing.title
  const limit = fil ? 'Hanggang tatlong listing ang puwedeng ihambing.' : 'Compare up to three listings.'

  return (
    <button
      type="button"
      className={'btn btn-ghost listing-compare-toggle' + (compact ? ' listing-compare-toggle--card' : '')}
      aria-label={full ? label + '. ' + limit : label}
      aria-disabled={full || undefined}
      aria-pressed={selected}
      onClick={() => toggle(listing.id)}
    >
      {selected ? (fil ? 'Kasama sa paghahambing' : 'Added to comparison') : compare}
    </button>
  )
}

export function ListingCompareControl() {
  const { locale } = useLocale()
  const selection = useListingComparison()
  const [open, setOpen] = useState(false)
  if (!selection || (!open && !selection.ids.length)) return null
  const { ids, remove } = selection
  const title = locale === 'fil' ? 'Ihambing ang mga listing' : 'Compare listings'
  return (
    <>
      <button
        type="button"
        className="btn listing-comparison-control"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
      >
        {title} ({ids.length}/{COMPARISON_LIMIT})
      </button>
      {open && <ComparisonDialog ids={ids} remove={remove} title={title} onClose={() => setOpen(false)} />}
    </>
  )
}

function ComparisonDialog({ ids, remove, title, onClose }) {
  const { locale, t } = useLocale()
  const fil = locale === 'fil'
  const unknown = fil ? 'Hindi nakasaad' : 'Not specified'
  const { rows, loading, error, retry } = usePublicDiscovery(
    'marketplace_listing_comparison', ids.length ? { p_listing_ids: ids } : null,
  )
  const notices = useRef(null)
  const missing = ids.filter(id => !rows.some(row => row.id === id))
  const showMissing = !loading && !error && missing.length > 0

  function removeListings(listings) {
    notices.current?.focus()
    remove(listings)
  }

  const price = amount => comparisonAmount(amount) === null ? unknown : formatPrice(amount)
  const rate = row => periods.has(row.price_period) && comparisonAmount(row.price) !== null
    ? price(row.price) + ' / ' + t(row.price_period)
    : unknown
  const duration = row => {
    const { lease_min_months: minimum, lease_max_months: maximum } = row
    if (!Number.isInteger(minimum) || !Number.isInteger(maximum)) return unknown
    return (minimum === maximum ? minimum : minimum + '–' + maximum) + ' ' + (fil ? 'buwan' : (maximum === 1 ? 'month' : 'months'))
  }
  const fields = [
    [t('category'), row => row.category_name || unknown],
    [t('rentalRate'), rate],
    [t('deposit'), row => price(row.deposit)],
    [propertyCopy(locale, 'Rental arrangement'), row => {
      if (isFixedTerm(row)) return propertyCopy(locale, 'Fixed-term lease')
      return row.rental_arrangement === 'standard' ? propertyCopy(locale, 'Standard rental') : unknown
    }],
    ...(rows.some(isFixedTerm) ? [[fil ? 'Tagal ng takdang upa' : 'Fixed lease length', row => isFixedTerm(row) ? duration(row) : (fil ? 'Hindi naaangkop' : 'Not applicable')]] : []),
    [fil ? 'Status ng listing' : 'Listing status', row => row.status === 'available' ? t('openRequests') : t('currentlyUnavailable')],
  ]

  return (
    <Dialog title={title} className="listing-comparison-dialog" onClose={onClose}
      returnFocus={() => document.querySelector('.listing-compare-toggle')}>
      <div ref={notices} tabIndex={-1}>
        {loading && <p role="status">{fil ? 'Nilo-load ang paghahambing…' : 'Loading comparison…'}</p>}
        {ids.length > 0 && error && <LoadError onRetry={() => { notices.current?.focus(); retry() }}>
          {fil ? 'Hindi ma-load ang paghahambing.' : 'We couldn’t load the comparison.'}
        </LoadError>}
        {!loading && !error && rows.length < 2 && <p>
          {fil ? 'Pumili ng dalawa o tatlong pampublikong listing para makapaghambing.' : 'Choose two or three public listings to compare.'}
        </p>}
        {showMissing && <p className="listing-comparison__missing">
          {fil ? 'May napiling listing na hindi na pampubliko.' : 'Some selected listings are no longer public.'}{' '}
          <button className="btn btn-ghost" type="button" onClick={() => removeListings(missing)}>
            {fil ? 'Alisin ang hindi na pampublikong listing' : 'Remove unavailable selections'}
          </button>
        </p>}
      </div>
      {rows.length > 0 && (
        <>
          <div className="listing-comparison__table" role="region" tabIndex={0} aria-label={title}>
            <table>
              <caption className="sr-only">{title}</caption>
              <thead>
                <tr>
                  <th scope="col">{fil ? 'Detalye' : 'Details'}</th>
                  {rows.map(row => (
                    <th scope="col" key={row.id}>
                      <Link to={'/listings/' + row.id} onClick={onClose}>{row.title}</Link>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        aria-label={(fil ? 'Alisin sa paghahambing' : 'Remove from comparison') + ' ' + row.title}
                        onClick={() => removeListings([row.id])}
                      >
                        {fil ? 'Alisin' : 'Remove'}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {fields.map(([name, read]) => (
                  <tr key={name}>
                    <th scope="row">{name}</th>
                    {rows.map(row => <td key={row.id}>{read(row)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="listing-comparison__note">
            {fil
              ? 'Ang bawat presyo ay para sa nakasaad na panahon. Buksan ang listing para sa eksaktong presyo at availability ng mga napili mong petsa. Simulation ang mga bayad.'
              : 'Each rate uses its stated period. Open the listing for a quote and availability for your dates. Payments are simulated.'}
          </p>
        </>
      )}
    </Dialog>
  )
}
