import { useCallback, useEffect, useRef, useState } from 'react'
import { manilaToday } from '../lib/businessDate.js'
import { readHandoverEligibility } from '../lib/secureHandover.js'
import { supabase } from '../lib/supabaseClient.js'
import { useManilaDay } from './useManilaDay.js'

export function useHandoverEligibility(bookingId) {
  const day = useManilaDay()
  const active = useRef(null)
  const [snapshot, setSnapshot] = useState(null)

  const refresh = useCallback(async () => {
    active.current?.abort()
    const controller = new AbortController()
    active.current = controller
    const scope = { bookingId, day: manilaToday() }
    setSnapshot(null)
    const timer = setTimeout(() => controller.abort(), 15000)
    try {
      const { data, error } = await supabase.rpc('secure_handover_eligibility', {
        p_booking: bookingId,
      }).abortSignal(controller.signal)
      const record = !error && readHandoverEligibility(data)
      if (!record || controller.signal.aborted) throw new Error('Unavailable')
      if (active.current !== controller) return null
      setSnapshot({ ...scope, record })
      return record
    } catch {
      if (active.current === controller) setSnapshot({ ...scope, record: { status: 'unknown' } })
      return null
    } finally {
      clearTimeout(timer)
      if (active.current === controller) active.current = null
    }
  }, [bookingId])

  useEffect(() => {
    refresh()
    return () => {
      active.current?.abort()
      active.current = null
    }
  }, [day, refresh])

  return [snapshot?.bookingId === bookingId && snapshot.day === day ? snapshot.record : null, refresh]
}
