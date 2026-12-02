import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { useAuth } from './AuthContext.jsx'
import { useLocale } from './LocaleContext.jsx'
import Icon from '../components/Icon.jsx'
import '../styles/toasts.css'

const ToastContext = createContext(() => {})

function Toast({ item, onDismiss, locale }) {
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  useEffect(() => {
    if (hovered || focused) return
    const timer = setTimeout(() => onDismiss(item.id), 6000)
    return () => clearTimeout(timer)
  }, [item.id, onDismiss, hovered, focused])

  return (
    <div
      className="confirmation-toast"
      lang={item.locale}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
    >
      <span className="confirmation-toast__message">
        <Icon name="check" size={18} />
        {item.text}
      </span>
      <button
        className="btn btn-ghost confirmation-toast__close"
        type="button"
        lang={locale}
        aria-label={locale === 'fil' ? 'Isara ang mensahe' : 'Dismiss message'}
        onClick={() => onDismiss(item.id)}
      >
        <Icon name="x" size={18} />
      </button>
    </div>
  )
}

export function ToastProvider({ children }) {
  const { user } = useAuth()
  const { locale } = useLocale()
  const account = user?.id ?? null
  const scope = useRef(account)
  const nextId = useRef(0)
  const [messages, setMessages] = useState([])

  useEffect(() => {
    scope.current = account
    setMessages((current) => current.filter((item) => item.account === account))
  }, [account])

  const notify = useCallback((text) => {
    if (!text || scope.current !== account) return
    const id = ++nextId.current
    setMessages((current) => [
      ...current.filter((item) => item.account === account && item.text !== text).slice(-2),
      { id, text, account, locale },
    ])
  }, [account, locale])
  const dismiss = useCallback((id) => {
    setMessages((current) => current.filter((item) => item.id !== id))
  }, [])
  const visible = messages.filter((item) => item.account === account)
  const latest = visible.at(-1)

  return (
    <ToastContext.Provider value={notify}>
      {children}
      <div className="sr-only" aria-live="polite" role={latest ? 'status' : undefined} aria-atomic="true" lang={latest?.locale}>
        {latest?.text}
      </div>
      {visible.length > 0 && (
        <div className="confirmation-toasts">
          {visible.map((item) => <Toast key={item.id} item={item} onDismiss={dismiss} locale={locale} />)}
        </div>
      )}
    </ToastContext.Provider>
  )
}

export const useToast = () => useContext(ToastContext)
