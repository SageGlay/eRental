import { createContext, useCallback, useContext, useMemo, useState } from 'react'
import { toggleComparisonId } from '../lib/marketplaceComparison.js'

const ComparisonContext = createContext(null)

export function ListingComparisonProvider({ children }) {
  const [ids, setIds] = useState([])
  const toggle = useCallback(id => setIds(current => toggleComparisonId(current, id)), [])
  const remove = useCallback(removed => setIds(current => current.filter(id => !removed.includes(id))), [])
  const value = useMemo(() => ({ ids, toggle, remove }), [ids, toggle, remove])
  return <ComparisonContext.Provider value={value}>{children}</ComparisonContext.Provider>
}

export function useListingComparison() {
  return useContext(ComparisonContext)
}
