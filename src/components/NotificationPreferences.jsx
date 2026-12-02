import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocale } from '../context/LocaleContext.jsx'
import { useToast } from '../context/ToastContext.jsx'
import { supabase } from '../lib/supabaseClient.js'
import { ALERT_CATEGORIES, DEFAULT_PREFERENCES, parsePreferences, togglePreference, preferenceArgs } from '../lib/notificationPreferences.js'
import { notificationText } from '../lib/notificationCopy.js'
import Icon from './Icon.jsx'
import LoadError from './LoadError.jsx'

export default function NotificationPreferences({ userId }) {
  const { locale, t } = useLocale()
  const toast = useToast()
  const copy = (text) => notificationText(locale, text)
  const [saved, setSaved] = useState(null)
  const [draft, setDraft] = useState(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const active = useRef(null)
  const mutation = useRef(null)

  const load = useCallback(async () => {
    active.current?.abort()
    const controller = new AbortController()
    active.current = controller
    const timer = setTimeout(() => controller.abort(), 15000)
    setLoading(true)
    setSaved(null)
    setDraft(null)
    try {
      const { data, error } = await supabase.from('notification_preferences')
        .select('email_mask,revision').eq('user_id', userId).abortSignal(controller.signal).maybeSingle()
      if (error) throw error
      const parsed = parsePreferences(data ?? DEFAULT_PREFERENCES)
      if (active.current === controller) {
        setSaved(parsed)
        setDraft(parsed)
      }
    } catch {
      if (active.current === controller) setError('Preferences could not be checked. Try again.')
    } finally {
      clearTimeout(timer)
      if (active.current === controller) {
        setLoading(false)
        active.current = null
      }
    }
  }, [userId])

  useEffect(() => {
    load()
    return () => {
      active.current?.abort()
      active.current = null
      mutation.current?.abort()
      mutation.current = null
    }
  }, [load])

  const changed = Boolean(draft && saved && draft.email_mask !== saved.email_mask)

  function reload() {
    setError('')
    load()
  }

  async function save(event) {
    event.preventDefault()
    if (mutation.current || !changed) return
    const controller = new AbortController()
    mutation.current = controller
    const timer = setTimeout(() => controller.abort(), 15000)
    setBusy(true)
    setError('')
    try {
      const { data, error } = await supabase.rpc('save_notification_preferences', preferenceArgs(draft))
        .abortSignal(controller.signal)
      if (error) throw error
      const parsed = parsePreferences(data)
      if (parsed.email_mask !== draft.email_mask) throw new Error('Unconfirmed')
      if (mutation.current === controller) {
        setSaved(parsed)
        setDraft(parsed)
        toast(copy('Alert preferences saved.'))
      }
    } catch {
      if (mutation.current === controller) {
        setError('Could not confirm your changes. Check the reloaded preferences before retrying.')
        await load()
      }
    } finally {
      clearTimeout(timer)
      if (mutation.current === controller) {
        mutation.current = null
        setBusy(false)
      }
    }
  }

  const selected = saved && ALERT_CATEGORIES.filter(({ bit }) => saved.email_mask & bit).length
  const selectionLabel = selected === null
    ? copy('Choose which updates to receive by email.')
    : locale === 'fil' ? `${selected} sa ${ALERT_CATEGORIES.length} ang napili`
      : `${selected} of ${ALERT_CATEGORIES.length} selected`

  return (
    <section className="notification-settings" aria-label={copy('Notification preferences')}>
      <details className="notification-preferences">
        <summary>
          <Icon name="sliders" size={20} />
          <span className="notification-preferences__label">
            <strong>{copy('Email preferences')}</strong>
            <span className={changed ? 'notification-preferences__unsaved' : undefined}>
              {changed ? copy('Unsaved changes') : selectionLabel}
            </span>
          </span>
          <Icon name="chevronDown" size={18} className="notification-preferences__chevron" />
        </summary>
        <div className="notification-preferences__body">
          <p>{copy('Email delivery is off. In-app notifications are still available.')}</p>
          {loading && <p role="status">{copy('Checking alert preferences…')}</p>}
          {!loading && !draft && <LoadError onRetry={reload}>{copy(error)}</LoadError>}
          {error && draft && <p role="alert" className="form-error">{copy(error)}</p>}
          {!loading && draft && (
            <form onSubmit={save}>
              <fieldset disabled={busy}>
                <legend className="sr-only">{copy('Email alert categories')}</legend>
                <div className="notification-preferences__categories">
                  {ALERT_CATEGORIES.map(({ bit, label }) => (
                    <label className="notification-preferences__row" key={bit}>
                      <span>{copy(label)}</span>
                      <input
                        type="checkbox"
                        checked={Boolean(draft.email_mask & bit)}
                        onChange={(event) => {
                          const { checked } = event.target
                          setDraft((previous) => togglePreference(previous, bit, checked))
                        }}
                      />
                    </label>
                  ))}
                </div>
                <div className="notification-preferences__actions">
                  <button type="submit" className="btn btn-primary" disabled={!changed || busy}>
                    {busy ? t('saving') : copy('Save preferences')}
                  </button>
                  <button type="button" className="btn btn-ghost" onClick={reload}>
                    {copy('Reload preferences')}
                  </button>
                </div>
              </fieldset>
            </form>
          )}
        </div>
      </details>
    </section>
  )
}
