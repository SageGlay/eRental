import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { DEFAULT_LOCALE, LOCALE_STORAGE_KEY, normalizeLocale, readLocale, saveLocale, translate } from '../lib/localization.js'

const LocaleContext = createContext(null)
function browserStorage() {
  try { return window.localStorage } catch { return undefined }
}

export function LocaleProvider({ children }) {
  const [locale, setLocaleState] = useState(() => readLocale(browserStorage()))
  useEffect(() => { document.documentElement.lang = locale }, [locale])
  const setLocale = useCallback(value => {
    const next = normalizeLocale(value)
    saveLocale(browserStorage(), next)
    setLocaleState(next)
  }, [])
  useEffect(() => {
    const sync = event => {
      if (event.storageArea !== browserStorage()) return
      if (event.key === LOCALE_STORAGE_KEY || event.key === null) setLocaleState(readLocale(browserStorage()))
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])
  const value = useMemo(() => ({ locale, setLocale, t: key => translate(locale, key) }), [locale, setLocale])
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>
}

const fallback = { locale: DEFAULT_LOCALE, setLocale: () => {}, t: key => translate(DEFAULT_LOCALE, key) }
export function useLocale() {
  return useContext(LocaleContext) ?? fallback
}
