import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext.jsx'
import { useLocale } from '../context/LocaleContext.jsx'
import { useNotificationQuery, useNotifications } from '../context/NotificationsContext.jsx'
import { useToast } from '../context/ToastContext.jsx'
import { filterNotificationCategory, notificationDisplay, NOTIFICATION_CATEGORIES } from '../lib/notifications.js'
import { formatNotificationTime, notificationDateGroup, notificationEventCopy, notificationText } from '../lib/notificationCopy.js'
import { supabase } from '../lib/supabaseClient.js'
import PageHeading from '../components/PageHeading.jsx'
import NotificationPreferences from '../components/NotificationPreferences.jsx'
import Icon from '../components/Icon.jsx'
import LoadError from '../components/LoadError.jsx'
import EmptyState from '../components/EmptyState.jsx'
import '../styles/inbox.css'
import '../styles/notifications.css'

const fields = 'id,event_type,entity_id,recipient_role,created_at,read_at'
const pageSize = 15

function viewParams(unread, category, page = 1) {
  return {
    ...(unread ? { view: 'unread' } : {}),
    ...(category ? { category } : {}),
    ...(page > 1 ? { page: String(page) } : {}),
  }
}

function NotificationCenter({ userId }) {
  const navigate = useNavigate()
  const { locale, t } = useLocale()
  const toast = useToast()
  const copy = (text) => notificationText(locale, text)
  const [params, setParams] = useSearchParams()
  const unreadOnly = params.get('view') === 'unread'
  const categoryParam = params.get('category')
  const category = Object.hasOwn(NOTIFICATION_CATEGORIES, categoryParam) ? categoryParam : ''
  const pageNumber = Number(params.get('page') ?? 1)
  const page = Number.isSafeInteger(pageNumber) && pageNumber > 0 && pageNumber <= Math.floor(Number.MAX_SAFE_INTEGER / pageSize) ? pageNumber : 1
  const viewKey = [userId, unreadOnly, category, page].join('/')
  const { unreadCount, countError, refreshNotifications, subscribe } = useNotifications()
  const [busy, setBusy] = useState(null)
  const [actionError, setActionError] = useState(null)
  const mutation = useRef(null)
  const heading = useRef(null)

  useEffect(() => {
    return () => {
      mutation.current?.abort()
      mutation.current = null
    }
  }, [])

  const readNotifications = useCallback(async (signal) => {
    let query = supabase.from('notifications').select(fields, { count: 'exact' }).eq('recipient_id', userId)
    if (unreadOnly) query = query.is('read_at', null)
    const { data, count, error } = await filterNotificationCategory(query, category)
      .order('created_at', { ascending: false }).order('id', { ascending: false })
      .range((page - 1) * pageSize, page * pageSize - 1).abortSignal(signal)
    // Another tab can read the last item on the final unread page.
    if (page > 1 && (error?.code === 'PGRST103' || (!error && !data?.length))) return { invalidPage: true }
    if (error || !Array.isArray(data) || count === null) throw new Error('Notifications unavailable')
    return { rows: data, total: count }
  }, [userId, unreadOnly, category, page])
  const result = useNotificationQuery(viewKey, subscribe, readNotifications)
  const current = result?.data
  useEffect(() => {
    if (current?.invalidPage) setParams(viewParams(unreadOnly, category), { replace: true })
  }, [current, unreadOnly, category, setParams])

  function showView(unread, nextCategory = category, pageToShow = 1, focusActivity = false) {
    setParams(viewParams(unread, nextCategory, pageToShow))
    setActionError(null)
    if (focusActivity) heading.current?.focus()
  }

  async function markRead(id, destination = null) {
    if (mutation.current) return
    const controller = new AbortController()
    mutation.current = controller
    setBusy(id ?? 'all')
    setActionError(null)
    const deadline = setTimeout(() => controller.abort(), 15000)
    try {
      const { error } = id
        ? await supabase.rpc('mark_notification_read', { p_notification_id: id }).abortSignal(controller.signal)
        : await supabase.rpc('mark_all_notifications_read').abortSignal(controller.signal)
      if (mutation.current !== controller) return
      if (error) throw error
      refreshNotifications({ broadcast: true })
      if (destination) navigate(destination)
      else {
        toast(copy(id ? 'Notification marked as read.' : 'Notifications marked as read.'))
        heading.current?.focus()
      }
    } catch {
      if (mutation.current === controller) {
        setActionError('We couldn’t confirm the read status. Check the refreshed list before trying again.')
        refreshNotifications({ broadcast: true })
      }
    } finally {
      clearTimeout(deadline)
      if (mutation.current === controller) {
        mutation.current = null
        setBusy(null)
      }
    }
  }

  function openNotification(event, row, to) {
    if (row.read_at || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    markRead(row.id, to)
  }

  const rows = current?.rows ?? []
  const loading = !result || current?.invalidPage
  const countLabel = unreadCount !== null
    ? locale === 'fil' ? `${unreadCount.toLocaleString('fil-PH')} na hindi pa nababasa` : `${unreadCount.toLocaleString('en-PH')} unread`
    : copy(countError ? 'Unread count unavailable.' : 'Checking unread count…')
  const now = new Date()
  const grouped = new Map()
  for (const row of rows) {
    const label = notificationDateGroup(row.created_at, now)
    if (!grouped.has(label)) grouped.set(label, [])
    grouped.get(label).push(row)
  }

  return (
    <section lang={locale} className="container page notifications-page">
      <PageHeading title={copy('Notifications')} actions={
        <button type="button" className="btn" onClick={() => refreshNotifications()}>
          <Icon name="refresh" size={18} />{copy('Refresh')}
        </button>
      }>
        <p aria-live="polite">{countLabel}</p>
      </PageHeading>
      <div className="notification-center">
        <section className="notification-activity" aria-labelledby="notification-activity-title">
          <h2 id="notification-activity-title" tabIndex={-1} ref={heading}>{copy(unreadOnly ? 'Unread activity' : 'Your activity')}</h2>
          <div className="notification-toolbar">
            <div className="notification-tabs" role="group" aria-label={copy('Show notifications')}>
              <button type="button" aria-pressed={!unreadOnly} onClick={() => showView(false)}>{copy('All notifications')}</button>
              <button type="button" aria-pressed={unreadOnly} onClick={() => showView(true)}>{copy('Unread')}</button>
            </div>
            <button type="button" className="btn btn-ghost" disabled={Boolean(busy) || !(unreadCount > 0 || rows.some((row) => !row.read_at))}
              onClick={() => markRead(null)}>
              <Icon name="check" size={16} />{copy(busy === 'all' ? 'Marking as read…' : 'Mark all as read')}
            </button>
          </div>
          <div className="field notification-category">
            <label htmlFor="notification-category">{copy('Category')}</label>
            <select id="notification-category" value={category} onChange={(event) => showView(unreadOnly, event.target.value)}>
              <option value="">{copy('All categories')}</option>
              {Object.entries(NOTIFICATION_CATEGORIES).map(([id, item]) =>
                <option key={id} value={id}>{copy(item.label)}</option>,
              )}
            </select>
          </div>
          {actionError && <p role="alert" className="form-error">{copy(actionError)}</p>}
          <div role="status" className="sr-only">{loading && copy('Loading notifications…')}</div>
          {loading && <div className="inbox-loading" aria-hidden="true">
            {[1, 2, 3].map((key) => <div key={key} className="skeleton" />)}
          </div>}
          {result?.error && <LoadError onRetry={() => refreshNotifications()}>
            {copy('We couldn’t load your notifications. Check your connection and try again.')}
          </LoadError>}
          {current?.rows && !rows.length && <EmptyState
            icon={<Icon name={unreadOnly ? 'check' : 'bell'} size={28} />}
            title={copy(category
              ? (unreadOnly ? 'No unread notifications in this category' : 'No notifications in this category')
              : (unreadOnly ? 'You’re all caught up' : 'No notifications yet'))}
            action={category
              ? <button type="button" className="btn" onClick={() => showView(unreadOnly, '', 1, true)}>{copy('Show all categories')}</button>
              : unreadOnly && <button type="button" className="btn" onClick={() => showView(false, '', 1, true)}>{copy('Show all notifications')}</button>}
          >{copy(category ? 'Choose another category to see more activity.'
              : (unreadOnly ? 'You have no unread notifications.' : 'Updates about rentals, messages and account verification will appear here.'))}</EmptyState>}
          {[...grouped].map(([label, group]) => (
            <div className="notification-group" key={label}>
              <h3>{copy(label)}</h3>
              <ul aria-label={copy(label)}>
                {group.map((row) => {
                  const { icon, title, description, category, reminder, to } = notificationEventCopy(locale, row.event_type, notificationDisplay(row))
                  const markLabel = locale === 'fil' ? `Markahang nabasa ang “${title}”` : `Mark ${title} as read`
                  return (
                    <li key={row.id} className={'notification-row' + (row.read_at ? '' : ' notification-row--unread')}>
                      <span className="notification-icon" aria-hidden="true"><Icon name={icon} /></span>
                      <div className="notification-details">
                        <div className="notification-title">
                          {to ? <Link to={to} onClick={(event) => openNotification(event, row, to)}>{title}</Link> : <strong>{title}</strong>}
                          {!row.read_at && <span className="notification-unread-dot" aria-hidden="true" />}
                        </div>
                        <p>{description}</p>
                        <div className="notification-meta">
                          <span>{copy(NOTIFICATION_CATEGORIES[category].label)}</span>
                          {reminder && <span className="notification-meta__reminder">{copy('Reminder')}</span>}
                          <time dateTime={row.created_at}>{formatNotificationTime(locale, row.created_at)}</time>
                          {!row.read_at && <span className="notification-meta__unread">{copy('Unread')}</span>}
                        </div>
                      </div>
                      {!row.read_at && <div className="notification-controls">
                        <button className="btn btn-ghost" type="button" disabled={Boolean(busy)}
                          aria-label={markLabel} onClick={() => markRead(row.id)}>
                          {busy === row.id ? t('saving') : copy('Mark as read')}
                        </button>
                      </div>}
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
          {current?.total > pageSize && <nav className="notification-pagination" aria-label={copy('Notification pages')}>
            <button className="btn" type="button" disabled={page === 1} onClick={() => showView(unreadOnly, category, page - 1, true)}>{t('previous')}</button>
            <span>{locale === 'fil' ? `Pahina ${page} sa ${Math.ceil(current.total / pageSize)}` : `Page ${page} of ${Math.ceil(current.total / pageSize)}`}</span>
            <button className="btn" type="button" disabled={page * pageSize >= current.total} onClick={() => showView(unreadOnly, category, page + 1, true)}>{t('next')}</button>
          </nav>}
        </section>
        <NotificationPreferences key={userId} userId={userId} />
      </div>
    </section>
  )
}

export default function NotificationsPage() {
  const { user } = useAuth()
  return user && <NotificationCenter key={user.id} userId={user.id} />
}
