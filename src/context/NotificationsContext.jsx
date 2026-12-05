import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { useAuth } from './AuthContext.jsx'
import { supabase } from '../lib/supabaseClient.js'

const NotificationsContext = createContext(null)
const fallbackInterval = 30000
const connectedInterval = 120000

// Load the current query once at a time. If records changed during a read,
// follow with one fresh query and cancel reads when the account or view changes.
export function useNotificationQuery(key, subscribe, query) {
  const [result, setResult] = useState(null)

  useEffect(() => {
    if (!key) {
      setResult(null)
      return
    }
    let active = true
    let controller = null
    let pending = false
    async function load() {
      if (controller) {
        pending = true
        return
      }
      controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), 15000)
      try {
        const data = await query(controller.signal)
        if (active) setResult({ key, data })
      } catch {
        if (active && !pending) setResult({ key, error: true })
      } finally {
        clearTimeout(timeout)
        controller = null
        if (active && pending) {
          pending = false
          void load()
        }
      }
    }

    const unsubscribe = subscribe(load)
    void load()
    return () => {
      active = false
      unsubscribe()
      controller?.abort()
    }
  }, [key, query, subscribe])

  return key && result?.key === key ? result : null
}

export function NotificationsProvider({ children }) {
  const userId = useAuth().user?.id
  const listeners = useRef(new Set())
  const refresh = useRef(null)
  const subscribe = useCallback((callback) => {
    listeners.current.add(callback)
    return () => listeners.current.delete(callback)
  }, [])
  const refreshNotifications = useCallback(({ broadcast = false } = {}) => {
    if (userId && refresh.current?.userId === userId) refresh.current.invalidate(broadcast)
  }, [userId])
  const readCount = useCallback(async (signal) => {
    const { count, error } = await supabase.from('notifications')
      .select('id', { head: true, count: 'exact' })
      .eq('recipient_id', userId).is('read_at', null).abortSignal(signal)
    if (error || count === null) throw new Error('Count unavailable')
    return count
  }, [userId])

  useEffect(() => {
    if (!supabase || !userId) return
    let active = true
    let subscribed = false
    let channel = null
    let debounce
    let poll
    let lastRefresh = Date.now()
    const tabChannel = typeof BroadcastChannel === 'function'
      ? new BroadcastChannel('erental:notifications:' + userId)
      : null

    function invalidate(broadcast = false) {
      if (!active) return
      if (broadcast) tabChannel?.postMessage('refresh')
      if (debounce) return
      lastRefresh = Date.now()
      schedulePoll()
      debounce = setTimeout(() => {
        debounce = undefined
        for (const callback of listeners.current) void callback()
      }, 100)
    }

    const onTabMessage = (event) => { if (event.data === 'refresh') invalidate() }

    function schedulePoll() {
      clearTimeout(poll)
      if (document.hidden || !navigator.onLine) return
      const interval = subscribed ? connectedInterval : fallbackInterval
      poll = setTimeout(() => {
        connect()
        invalidate()
      }, Math.max(0, interval - (Date.now() - lastRefresh)))
    }

    // Supabase reconnects existing channels after network errors. A channel
    // closed by the server can be recreated when the page is active again.
    const connect = () => {
      if (channel || !navigator.onLine) return
      const binding = {
        schema: 'public', table: 'notifications', filter: 'recipient_id=eq.' + userId,
        select: ['id', 'recipient_id', 'read_at'],
      }
      channel = supabase.channel('notifications-' + crypto.randomUUID(), {
        config: { postgres_changes_options: { wait: true } },
      })
        .on('postgres_changes', { ...binding, event: 'INSERT' }, () => invalidate())
        .on('postgres_changes', { ...binding, event: 'UPDATE' }, () => invalidate())
        .subscribe((status) => {
          if (!active) return
          subscribed = status === 'SUBSCRIBED' && navigator.onLine
          if (status === 'CLOSED') channel = null
          if (subscribed) invalidate()
          schedulePoll()
        })
    }
    const refreshVisible = () => {
      if (!document.hidden && navigator.onLine) {
        connect()
        invalidate()
      } else {
        schedulePoll()
      }
    }
    const onOffline = () => {
      subscribed = false
      schedulePoll()
    }

    refresh.current = { userId, invalidate }
    tabChannel?.addEventListener('message', onTabMessage)
    window.addEventListener('focus', refreshVisible)
    window.addEventListener('online', refreshVisible)
    window.addEventListener('offline', onOffline)
    document.addEventListener('visibilitychange', refreshVisible)
    connect()
    schedulePoll()

    return () => {
      active = false
      refresh.current = null
      clearTimeout(debounce)
      clearTimeout(poll)
      tabChannel?.close()
      window.removeEventListener('focus', refreshVisible)
      window.removeEventListener('online', refreshVisible)
      window.removeEventListener('offline', onOffline)
      document.removeEventListener('visibilitychange', refreshVisible)
      if (channel) void supabase.removeChannel(channel)
    }
  }, [userId])

  const count = useNotificationQuery(userId, subscribe, readCount)
  return (
    <NotificationsContext.Provider value={{
      unreadCount: count?.data ?? null,
      countError: Boolean(count?.error),
      refreshNotifications,
      subscribe,
    }}>
      {children}
    </NotificationsContext.Provider>
  )
}

export const useNotifications = () => useContext(NotificationsContext)
