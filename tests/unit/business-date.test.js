import assert from 'node:assert/strict'
import { test } from 'node:test'
import { manilaToday, untilManilaMidnight } from '../../src/lib/businessDate.js'

test('calendar dates roll at midnight in Manila through year, month, and leap day boundaries', () => {
  for (const [date, before, after] of [
    ['2024-02-28', '2024-02-28', '2024-02-29'],
    ['2024-02-29', '2024-02-29', '2024-03-01'],
    ['2024-12-31', '2024-12-31', '2025-01-01'],
  ]) {
    const previous = new Date(date + 'T15:59:59.999Z')
    const midnight = new Date(date + 'T16:00:00.000Z')
    assert.equal(manilaToday(previous), before)
    assert.equal(untilManilaMidnight(previous), 1)
    assert.equal(manilaToday(midnight), after)
    assert.equal(untilManilaMidnight(midnight), 86_400_000)
  }
})
