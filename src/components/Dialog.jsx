import { useEffect, useId, useRef } from 'react'
import { useLocale } from '../context/LocaleContext.jsx'

export default function Dialog({ title, onClose, children, busy = false, className = '', returnFocus }) {
  const dialog = useRef(null)
  const fallbackFocus = useRef(returnFocus)
  const { locale } = useLocale()
  const titleId = useId()
  useEffect(() => { fallbackFocus.current = returnFocus }, [returnFocus])
  useEffect(() => {
    const element = dialog.current
    const opener = document.activeElement
    element.showModal()
    return () => {
      element.close()
      if (opener?.isConnected && opener !== document.body && opener !== document.documentElement && !opener.matches(':disabled')) {
        opener.focus()
        if (document.activeElement === opener) return
      }
      fallbackFocus.current?.()?.focus()
    }
  }, [])
  useEffect(() => {
    if (busy) dialog.current?.focus()
  }, [busy])
  return (
    <dialog
      ref={dialog}
      className={`app-dialog${className ? ` ${className}` : ''}`}
      tabIndex={-1}
      aria-busy={busy}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) onClose()
      }}
    >
      <div className="dialog-heading">
        <h2 id={titleId}>{title}</h2>
        <button
          type="button"
          className="btn btn-ghost"
          disabled={busy}
          onClick={onClose}
          lang={locale}
          autoFocus
        >
          {locale === 'fil' ? 'Isara' : 'Close'}
        </button>
      </div>
      {children}
    </dialog>
  )
}
