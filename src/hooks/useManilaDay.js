import { useEffect, useState } from 'react'
import { manilaToday, untilManilaMidnight } from '../lib/businessDate.js'

export function useManilaDay() {
  const [day, setDay] = useState(manilaToday)

  useEffect(() => {
    let timer
    function refresh() {
      clearTimeout(timer)
      const instant = new Date()
      setDay(manilaToday(instant))
      // Recheck occasionally for changes to the device clock as well as midnight.
      timer = setTimeout(refresh, Math.min(60_000, untilManilaMidnight(instant)))
    }
    refresh()
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])

  return day
}
