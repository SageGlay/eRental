import { useLocale } from '../context/LocaleContext.jsx'
import { translateKnown } from '../lib/localization.js'
import { useLayoutEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import ListingCard from '../components/ListingCard.jsx'
import EmptyState from '../components/EmptyState.jsx'
import { useCategories } from '../hooks/useCategories.js'
import { useSearchListings } from '../hooks/useSearchListings.js'
import LoadError from '../components/LoadError.jsx'
import Icon from '../components/Icon.jsx'
import { formatPrice } from '../lib/format.js'
import PageHeading from '../components/PageHeading.jsx'
import ListingSkeleton from '../components/ListingSkeleton.jsx'
import '../styles/discovery.css'

const PERIODS = ['hour', 'day', 'week', 'month', 'year']
const SORTS = [['relevance', 'bestMatch'], ['newest', 'newest'], ['price_asc', 'priceAsc'], ['price_desc', 'priceDesc']]

function FilterForm({ initial, categories, onApply, onClear }) {
  const { locale, t } = useLocale()
  const [f, setF] = useState(initial)
  const [error, setError] = useState(null)
  const [expanded, setExpanded] = useState(false)
  const formRef = useRef(null)
  const queryRef = useRef(null)
  const composing = useRef(false)
  const set = (key) => (e) => { setF({ ...f, [key]: e.target.value }); setError(null) }
  const filterCount = ['category', 'location', 'min', 'max', 'per'].filter((key) => initial[key] !== '').length

  function showError(field, message) {
    setError({ field, message })
    setExpanded(true)
    requestAnimationFrame(() => formRef.current?.elements.namedItem(field)?.focus())
  }

  function handleSubmit(e) {
    e.preventDefault()
    if (composing.current) return
    for (const field of ['min', 'max']) {
      if (f[field] !== '' && (!Number.isFinite(Number(f[field])) || Number(f[field]) < 0)) return showError(field, 'Enter a price of zero or more.')
    }
    if (f.min !== '' && f.max !== '' && Number(f.min) > Number(f.max)) return showError('min', 'The minimum price can’t be higher than the maximum.')
    setError(null)
    onApply(f)
  }

  const compositionEvents = {
    onCompositionStart: () => { composing.current = true },
    onCompositionEnd: () => { composing.current = false },
    onKeyDown: (e) => { if (e.key === 'Enter' && (e.nativeEvent.isComposing || composing.current)) e.preventDefault() },
  }

  return (
    <form lang={locale} className="filters browse-filters" role="search" noValidate onSubmit={handleSubmit} ref={formRef}>
      <div className="browse-filters__heading"><Icon name="sliders" /><h2>{t('filtersSort')}</h2></div>
      <div className="browse-filters__keywords">
        <div className="field browse-filters__query">
          <label htmlFor="q">{t('search')}</label>
          <div className="browse-query-control">
            <input id="q" ref={queryRef} type="search" placeholder={t('searchExample')} value={f.q} onChange={set('q')} {...compositionEvents} />
            {f.q && <button type="button" className="browse-query-control__clear" aria-label={t('clearSearch')} onClick={() => { setF({ ...f, q: '' }); setError(null); onApply({ ...f, q: '' }, 'query') }}><Icon name="x" size={16} /></button>}
          </div>
        </div>
        <button type="submit" className="btn btn-primary browse-filters__search">{t('search')}</button>
      </div>
      <button type="button" className="btn browse-filters__toggle" aria-expanded={expanded} aria-controls="browse-filter-options" onClick={() => setExpanded((value) => !value)}>
        <Icon name="sliders" size={18} />{t('filtersSort')}{filterCount > 0 && <span className="browse-filter-count">{filterCount}</span>}<Icon name="chevronDown" className={expanded ? 'is-expanded' : ''} size={18} />
      </button>
      <div id="browse-filter-options" className={`browse-filters__options ${expanded ? 'is-expanded' : ''}`}>
        <div className="field">
          <label htmlFor="category">{t('category')}</label>
          <select id="category" value={f.category} onChange={set('category')}>
            <option value="">{t('allCategories')}</option>
            {categories.map((c) => <option key={c.id} value={c.slug}>{c.name}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="location">{t('location')}</label>
          <input id="location" type="text" placeholder={t('tibangaExample')} value={f.location} onChange={set('location')} {...compositionEvents} />
        </div>
        <div className="browse-filters__price">
          <div className="field">
            <label htmlFor="min">{t('minPrice')}</label>
            <input id="min" name="min" type="number" min="0" inputMode="decimal" placeholder="0" value={f.min} onChange={set('min')} aria-invalid={error?.field === 'min' || undefined} aria-describedby={error?.field === 'min' ? 'filter-error' : undefined} />
          </div>
          <div className="field">
            <label htmlFor="max">{t('maxPrice')}</label>
            <input id="max" name="max" type="number" min="0" inputMode="decimal" placeholder={t('any')} value={f.max} onChange={set('max')} aria-invalid={error?.field === 'max' || undefined} aria-describedby={error?.field === 'max' ? 'filter-error' : undefined} />
          </div>
        </div>
        <div className="field">
          <label htmlFor="per">{t('pricedPer')}</label>
          <select id="per" value={f.per} onChange={set('per')}>
            <option value="">{t('anyPeriod')}</option>
            {PERIODS.map((p) => <option key={p} value={p}>{t(p)}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="sort">{t('sortBy')}</label>
          <select id="sort" value={f.sort} onChange={set('sort')}>
            {SORTS.map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
          </select>
        </div>
        {error && <p id="filter-error" className="form-error" role="alert">{translateKnown(locale, error.message)}</p>}
        <div className="filters__actions">
          <button type="submit" className="btn browse-filters__apply">{t('workspace099')}</button>
          <button type="button" className="btn btn-ghost" onClick={onClear}>{t('clearFilters')}</button>
        </div>
      </div>
    </form>
  )
}

export default function BrowsePage() {
  const { locale, t } = useLocale()
  const [params, setParams] = useSearchParams()
  const { categories, loading: catsLoading, error: catsError, retry: retryCategories } = useCategories()

  const resultsHeading = useRef(null)
  const chipList = useRef(null)
  const pendingFocus = useRef(null)
  const paramsKey = params.toString()

  // Router v7 may commit a search-parameter update after the next frame.
  // Restore focus only after the matching URL and its controls are committed.
  function restoreFilterFocus(intent) {
    if (intent.kind === 'query') {
      document.getElementById('q')?.focus()
      return
    }
    if (intent.kind === 'results') {
      resultsHeading.current?.focus()
      return
    }
    const remaining = chipList.current?.querySelectorAll('button')
    const target = remaining?.[intent.position] || remaining?.[intent.position - 1] || resultsHeading.current
    target?.focus()
  }

  useLayoutEffect(() => {
    const intent = pendingFocus.current
    if (!intent) return
    pendingFocus.current = null
    if (intent.key === paramsKey) restoreFilterFocus(intent)
  }, [paramsKey])

  function updateFilters(next, intent) {
    const key = new URLSearchParams(next).toString()
    if (intent && key === paramsKey) {
      pendingFocus.current = null
      restoreFilterFocus(intent)
      return
    }
    pendingFocus.current = intent ? { ...intent, key } : null
    setParams(next)
  }

  const get = (key) => params.get(key) ?? ''
  const slug = get('category')
  const category = categories.find((c) => c.slug === slug)
  const initial = { q: get('q'), category: slug, location: get('location'), min: get('min'), max: get('max'), per: get('per'), sort: get('sort') || (get('q') ? 'relevance' : 'newest') }
  // An unknown category matches nothing; it must not silently show everything.
  const filters = { q: initial.q, categoryId: slug ? (category?.id ?? -1) : null, location: initial.location, min: initial.min, max: initial.max, per: initial.per, sort: initial.sort }
  const waitingForCategory = Boolean(slug && (catsLoading || catsError))
  const { items, total, hasMore, loading, loadingMore, error, moreError, loadMore, retry } = useSearchListings(filters, !waitingForCategory)

  const chips = [
    ['q', initial.q && t('search') + ' · ' + initial.q],
    ['category', slug && (category?.name || slug)],
    ['location', initial.location && t('area') + ' · ' + initial.location],
    ['min', initial.min && t('fromPrice') + ' ' + formatPrice(initial.min)],
    ['max', initial.max && t('upTo') + ' ' + formatPrice(initial.max)],
    ['per', initial.per && t('per') + ' ' + (PERIODS.includes(initial.per) ? t(initial.per) : initial.per)],
  ].filter(([, label]) => label)

  function removeFilter(key, position) {
    const next = new URLSearchParams(params)
    next.delete(key)
    updateFilters(next, { kind: 'chip', position })
  }

  function apply(f, focus) {
    const next = {}
    for (const [key, value] of Object.entries(f)) if (String(value).trim() !== '') next[key] = String(value).trim()
    updateFilters(next, { kind: focus === 'query' ? 'query' : 'results' })
  }

  function clearFilters() {
    updateFilters({}, { kind: 'query' })
  }

  const searching = loading || (waitingForCategory && catsLoading)

  return (
    <section lang={locale} className="container page browse-page">
      <PageHeading title={t('browseRentals')} actions={<span className="browse-place"><Icon name="mapPin" size={17} />{t('city')}</span>} />
      <div className="browse-layout">
        <aside className="browse-sidebar" aria-label={t('rentalFilters')}>
          <FilterForm key={paramsKey} initial={initial} categories={categories} onApply={apply} onClear={clearFilters} />
        </aside>
        <div className="browse-results">
          <header className="browse-results__heading">
            <h2 ref={resultsHeading} tabIndex={-1}>{category?.name || (chips.length ? t('searchResults') : t('allRentals'))}</h2>
            <p className="results__count" aria-live="polite">{waitingForCategory ? catsLoading ? t('loadingCategories') : '' : loading ? t('searching') : error ? '' : `${total} ${t(total === 1 ? 'listingFound' : 'listingsFound')}`}</p>
          </header>
          {chips.length > 0 && (
            <ul className="browse-chips" ref={chipList} aria-label={t('activeFilters')}>
              {chips.map(([key, label], index) => (
                <li key={key}><button type="button" onClick={() => removeFilter(key, index)} aria-label={t('remove') + ' ' + label}>
                  {label}<Icon name="x" size={15} />
                </button></li>
              ))}
            </ul>
          )}
          {catsError && <LoadError onRetry={retryCategories}><span lang="en">{catsError}</span></LoadError>}
          {error && <LoadError onRetry={retry}>{t('listingsLoadFailed')}{' '}<span lang="en">{error}</span></LoadError>}
          {searching && <ListingSkeleton count={6} />}
          {!waitingForCategory && !loading && !error && items.length === 0 && (
            <EmptyState icon={<Icon name="search" size={30} />} title={t('noMatches')} action={<button type="button" className="btn btn-primary" onClick={clearFilters}>{t('clearFilters')}</button>}>
              {t('trySearch')}
            </EmptyState>
          )}
          {items.length > 0 && (
            <ul className="listing-grid">
              {items.map((l) => <li key={l.id}><ListingCard listing={l} /></li>)}
            </ul>
          )}
          {items.length > 0 && hasMore && (
            <div className="load-more">
              {moreError && <p className="form-error" role="alert"><span lang="en">{moreError}</span></p>}
              <button type="button" className="btn btn-primary" disabled={loadingMore} aria-busy={loadingMore} onClick={loadMore}>{loadingMore ? t('loadingMore') : moreError ? t('retryMore') : t('loadMore')}</button>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
