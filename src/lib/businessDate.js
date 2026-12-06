const manilaDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit',
})

export const manilaToday = (instant = new Date()) => manilaDate.format(instant)

export function untilManilaMidnight(instant = new Date()) {
  // For the modern rental calendar Manila uses UTC+08:00 year round.
  const beginning = Date.parse(`${manilaToday(instant)}T00:00:00+08:00`)
  return beginning + 86_400_000 - instant.getTime()
}
