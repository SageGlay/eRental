import { useCallback, useEffect, useRef, useState } from 'react'
import { parseAvailabilityPage } from '../lib/discoveryFilters.js'
import { supabase } from '../lib/supabaseClient.js'

const PAGE_SIZE = 12

// Turns a row from the search_listings database function into the shape ListingCard expects.
const toCard = (r, discoveryDates) => ({
  id: r.id, title: r.title, price: r.price, price_period: r.price_period, location_text: r.location_text,
  status: r.status, created_at: r.created_at, deposit: r.deposit,
  estimated_total_centavos: r.estimated_total_centavos, discoveryDates,
  categories: { name: r.category_name, slug: r.category_slug },
  listing_photos: r.cover_path ? [{ storage_path: r.cover_path, sort_order: 0 }] : [],
})

export function useSearchListings(filters, enabled = true) {
  const key = JSON.stringify(filters)
  const active = useRef(null)
  const [revision, setRevision] = useState(0)
  const [state, setState] = useState({ items: [], total: 0, hasMore: false, loading: Boolean(supabase), loadingMore: false, error: supabase ? null : 'Supabase is not configured.', moreError: null })

  const fetchPage = useCallback(async (offset, signal) => {
    const f = JSON.parse(key)
    const dated = Boolean(f.start && f.end)
    const advanced = dated || Boolean(f.spec)
    const { data, error } = await supabase.rpc(advanced ? 'search_rental_availability' : 'search_listings', {
      p_query: f.q || null,
      p_category: f.categoryId,
      p_location: f.location || null,
      p_min_price: f.min === '' ? null : Number(f.min),
      p_max_price: f.max === '' ? null : Number(f.max),
      p_period: f.per || null,
      p_sort: f.sort,
      p_limit: PAGE_SIZE,
      p_offset: offset,
      ...(advanced && { p_start: f.start || null, p_end: f.end || null, p_attribute: f.spec || null }),
    }).abortSignal(signal)
    if (error) throw error
    const { rows, total } = advanced
      ? parseAvailabilityPage(data)
      : { rows: data ?? [], total: data?.[0]?.total_count == null ? null : Number(data[0].total_count) }
    const dates = dated ? { start: f.start, end: f.end } : null
    return { items: rows.map(row => toCard(row, dates)), total }
  }, [key])

  useEffect(() => {
    const request = { controller: new AbortController(), loading: true, loadingMore: false, offset: 0, total: 0, exhausted: false, key }
    active.current = request
    if (!supabase || !enabled) {
      setState({ items: [], total: 0, hasMore: false, loading: false, loadingMore: false, error: supabase ? null : 'Supabase is not configured.', moreError: null })
      return () => { request.controller.abort(); active.current = null }
    }
    setState({ items: [], total: 0, hasMore: false, loading: true, loadingMore: false, error: null, moreError: null })
    const timeout = setTimeout(() => request.controller.abort(), 15000)
    ;(async () => {
      try {
        const { items, total } = await fetchPage(0, request.controller.signal)
        if (active.current !== request) return
        request.offset = items.length
        request.total = total ?? 0
        request.exhausted = !items.length
        setState({ items, total: request.total, hasMore: !request.exhausted && request.offset < request.total, loading: false, loadingMore: false, error: null, moreError: null })
      } catch {
        if (active.current === request) setState((s) => ({ ...s, loading: false, error: 'Check your connection and try again.' }))
      } finally {
        request.loading = false
        clearTimeout(timeout)
      }
    })()
    return () => { clearTimeout(timeout); request.controller.abort(); active.current = null }
  }, [fetchPage, enabled, revision, key])

  async function loadMore() {
    const request = active.current
    if (!supabase || !enabled || !request || request.key !== key || request.loading || request.loadingMore || request.exhausted || request.offset >= request.total) return
    request.loadingMore = true
    // Use a separate controller so a timed-out page can be retried without
    // poisoning all later requests for the same filters.
    const controller = new AbortController()
    const abort = () => controller.abort()
    request.controller.signal.addEventListener('abort', abort, { once: true })
    const timeout = setTimeout(abort, 15000)
    setState((s) => ({ ...s, loadingMore: true, moreError: null }))
    try {
      const { items, total } = await fetchPage(request.offset, controller.signal)
      if (active.current !== request) return
      // Pagination advances by rows fetched, even when changing catalog data
      // causes overlapping IDs that are omitted from the rendered list.
      request.offset += items.length
      request.total = total ?? request.total
      request.exhausted = !items.length
      setState((s) => ({ ...s, total: request.total, hasMore: !request.exhausted && request.offset < request.total, loadingMore: false, moreError: null, items: [...s.items, ...items.filter((item) => !s.items.some((old) => old.id === item.id))] }))
    } catch {
      if (active.current === request) setState((s) => ({ ...s, loadingMore: false, moreError: 'We couldn’t load more listings. Your current results are still here.' }))
    } finally {
      clearTimeout(timeout)
      request.controller.signal.removeEventListener('abort', abort)
      request.loadingMore = false
    }
  }

  return { ...state, loadMore, retry: () => setRevision((r) => r + 1) }
}
