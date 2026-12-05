import { useEffect, useId, useState } from 'react'
import { useLocale } from '../context/LocaleContext.jsx'
import { supabase } from '../lib/supabaseClient.js'
import { suggestionPrefix } from '../lib/marketplaceComparison.js'
import '../styles/marketplace-comparison.css'

export default function MarketplaceSearchInput({ id, value, placeholder, categoryId, onChange }) {
  const { locale } = useLocale()
  const listId = useId()
  const [composing, setComposing] = useState(false)
  const [focused, setFocused] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const [result, setResult] = useState(null)
  const prefix = suggestionPrefix(value)
  const queryKey = JSON.stringify([prefix, categoryId])
  const options = result?.key === queryKey ? result.titles : []
  const expanded = focused && !composing && !dismissed && options.length > 0

  useEffect(() => {
    if (!supabase || !focused || composing || !prefix) return
    const request = new AbortController()
    const debounce = setTimeout(async () => {
      try {
        const { data, error } = await supabase.rpc('marketplace_listing_suggestions', {
          p_prefix: prefix,
          p_category: categoryId ?? null,
        }).abortSignal(AbortSignal.any([request.signal, AbortSignal.timeout(5000)]))
        if (error || request.signal.aborted) return
        const titles = [...new Set((data ?? []).map(row => row.title).filter(title => typeof title === 'string'))]
        setActiveIndex(-1)
        setResult({ key: queryKey, titles })
      } catch {
        // Suggestions are optional. The entered search can still be submitted.
      }
    }, 250)
    return () => {
      clearTimeout(debounce)
      request.abort()
    }
  }, [categoryId, composing, focused, prefix, queryKey])

  function select(title) {
    onChange(title)
    setActiveIndex(-1)
    setDismissed(true)
  }

  function handleKey(event) {
    if (event.nativeEvent.isComposing || composing) {
      if (event.key === 'Enter') event.preventDefault()
      return
    }
    if (!expanded) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex(index => {
        if (index < 0) return event.key === 'ArrowDown' ? 0 : options.length - 1
        return (index + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length
      })
    } else if (event.key === 'Escape') {
      event.preventDefault()
      setActiveIndex(-1)
      setDismissed(true)
    } else if (event.key === 'Enter' && options[activeIndex]) {
      event.preventDefault()
      select(options[activeIndex])
    }
  }

  return (
    <>
      <input
        id={id}
        type="search"
        role="combobox"
        autoComplete="off"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={expanded ? listId : undefined}
        aria-activedescendant={expanded && options[activeIndex] ? listId + '-' + activeIndex : undefined}
        placeholder={placeholder}
        value={value}
        onChange={event => {
          setActiveIndex(-1)
          setDismissed(false)
          onChange(event.target.value)
        }}
        onFocus={() => { setFocused(true); setDismissed(false) }}
        onBlur={() => { setFocused(false); setActiveIndex(-1) }}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
        onKeyDown={handleKey}
      />
      {expanded && (
        <ul id={listId} role="listbox" className="marketplace-suggestions"
          aria-label={locale === 'fil' ? 'Mga mungkahing listing' : 'Listing suggestions'}>
          {options.map((title, index) => (
            <li
              id={listId + '-' + index}
              key={title}
              role="option"
              aria-selected={activeIndex === index}
              onMouseDown={event => event.preventDefault()}
              onClick={() => select(title)}
            >
              {title}
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
