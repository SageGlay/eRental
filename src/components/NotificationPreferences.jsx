import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useLocale } from '../context/LocaleContext.jsx'
import { useToast } from '../context/ToastContext.jsx'
import { supabase } from '../lib/supabaseClient.js'
import { ALERT_CATEGORIES, DEFAULT_PREFERENCES, deliveryPreferenceArgs, parseDeliveryPreferences, parsePreferences, togglePreference, preferenceArgs } from '../lib/notificationPreferences.js'
import { notificationText } from '../lib/notificationCopy.js'
import Icon from './Icon.jsx'
import LoadError from './LoadError.jsx'

const deliveryLabels = {
  16: 'Viewings, agreements, handovers, returns and lease reminders',
  32: 'Simulated payment confirmations',
}

export default function NotificationPreferences({ userId }) {
  const { hash } = useLocation()
  const { locale, t } = useLocale()
  const toast = useToast()
  const copy = (text) => notificationText(locale, text)
  const [saved, setSaved] = useState(null)
  const [draft, setDraft] = useState(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [deliveryAvailable, setDeliveryAvailable] = useState(false)
  const active = useRef(null)
  const mutation = useRef(null)
  const disclosure = useRef(null)
  const appLocale = useRef(locale)
  appLocale.current = locale

  const load = useCallback(async () => {
    active.current?.abort()
    const controller = new AbortController()
    active.current = controller
    const timer = setTimeout(() => controller.abort(), 15000)
    setLoading(true)
    setSaved(null)
    setDraft(null)
    try {
      const loadFields = (fields) => supabase.from('notification_preferences')
        .select(fields).eq('user_id', userId).abortSignal(controller.signal).maybeSingle()
      let { data, error } = await loadFields('email_mask,revision,email_delivery_enabled,email_locale')
      const supportsDelivery = !['42703', 'PGRST204'].includes(error?.code)
      if (!supportsDelivery) ({ data, error } = await loadFields('email_mask,revision'))
      if (error) throw error
      const parsed = parseDeliveryPreferences(data ?? DEFAULT_PREFERENCES, appLocale.current)
      if (active.current === controller) {
        setDeliveryAvailable(supportsDelivery)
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

  useEffect(() => {
    if (hash === '#notification-preferences' && disclosure.current) disclosure.current.open = true
  }, [hash])

  const deliveryChanged = Boolean(draft && saved &&
    (draft.email_delivery_enabled !== saved.email_delivery_enabled ||
      (draft.email_delivery_enabled && draft.email_locale !== saved.email_locale)))
  const changed = Boolean(draft && saved && (draft.email_mask !== saved.email_mask || deliveryChanged))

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
      const saveDelivery = deliveryChanged || draft.email_delivery_enabled
      const api = saveDelivery ? 'save_notification_delivery_preferences' : 'save_notification_preferences'
      const args = saveDelivery ? deliveryPreferenceArgs(draft) : preferenceArgs(draft)
      const { data, error } = await supabase.rpc(api, args).abortSignal(controller.signal)
      if (error) throw error
      const parsed = saveDelivery
        ? parseDeliveryPreferences(data)
        : { ...saved, ...parsePreferences(data) }
      if (parsed.email_mask !== draft.email_mask || (saveDelivery &&
          (data.email_delivery_enabled !== draft.email_delivery_enabled || data.email_locale !== draft.email_locale))) {
        throw new Error('Unconfirmed')
      }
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
      <details className="notification-preferences" ref={disclosure}>
        <summary id="notification-preferences">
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
          <p>{copy(saved?.email_delivery_enabled
            ? 'Email alerts are enabled for the categories you select. Email availability depends on the service.'
            : 'Email delivery is off. In-app notifications are still available.')}</p>
          {loading && <p role="status">{copy('Checking alert preferences…')}</p>}
          {!loading && !draft && <LoadError onRetry={reload}>{copy(error)}</LoadError>}
          {error && draft && <p role="alert" className="form-error">{copy(error)}</p>}
          {!loading && draft && (
            <form onSubmit={save}>
              <fieldset disabled={busy}>
                <legend className="sr-only">{copy('Email preferences')}</legend>
                {deliveryAvailable && <div className="notification-preferences__delivery">
                  <label className="notification-preferences__row">
                    <span>{copy('Enable email alerts')}</span>
                    <input type="checkbox" role="switch" checked={draft.email_delivery_enabled} onChange={(event) => {
                      const { checked } = event.target
                      setDraft((previous) => ({ ...previous, email_delivery_enabled: checked }))
                    }} />
                  </label>
                  {draft.email_delivery_enabled && <div className="field">
                    <label htmlFor="notification-email-locale">{copy('Email language')}</label>
                    <select id="notification-email-locale" value={draft.email_locale} onChange={(event) => {
                      const { value } = event.target
                      setDraft((previous) => ({ ...previous, email_locale: value }))
                    }}>
                      <option value="en">English</option>
                      <option value="fil">Filipino</option>
                    </select>
                  </div>}
                </div>}
                <div className="notification-preferences__categories">
                  {ALERT_CATEGORIES.map(({ bit, label }) => (
                    <label className="notification-preferences__row" key={bit}>
                      <span>{copy(deliveryAvailable ? deliveryLabels[bit] ?? label : label)}</span>
                      <input
                        type="checkbox"
                        checked={Boolean(draft.email_mask & bit)}
                        onChange={(event) => {
                          const { checked } = event.target
                          setDraft((previous) => ({ ...previous, ...togglePreference(previous, bit, checked) }))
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
