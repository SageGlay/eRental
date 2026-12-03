// Date-only calendar helpers. UTC is used only to build the calendar grid;
// the caller supplies today's date using the existing booking date convention.
export function shiftMonth(month, offset) {
  const [year, number] = month.split('-').map(Number)
  return new Date(Date.UTC(year, number - 1 + offset, 1)).toISOString().slice(0, 7)
}

export function calendarDays(month, today, ranges, listingAvailable) {
  const [year, number] = month.split('-').map(Number)
  const first = new Date(Date.UTC(year, number - 1, 1))
  const count = new Date(Date.UTC(year, number, 0)).getUTCDate()
  const cells = Array(first.getUTCDay()).fill(null)
  for (let day = 1; day <= count; day++) {
    const date = `${month}-${String(day).padStart(2, '0')}`
    const relevant = ranges.filter(range => range.start_date <= date && date <= range.end_date)
    let status = listingAvailable ? 'No confirmed booking' : 'Unavailable'
    if (date < today) status = 'Past'
    else if (relevant.some(range => range.kind === 'return_pending')) status = 'Return pending'
    else if (relevant.some(range => range.kind === 'occupied')) status = 'Active occupancy'
    else if (relevant.some(range => !range.kind || range.kind === 'reserved')) status = 'Reserved'
    else if (relevant.some(range => range.kind === 'blocked')) status = 'Owner block'
    else if (relevant.some(range => range.kind === 'pending')) status = 'Pending application'
    cells.push({ date, day, status })
  }
  while (cells.length % 7) cells.push(null)
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, (i + 1) * 7))
}
