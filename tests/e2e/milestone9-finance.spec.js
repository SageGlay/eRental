import { readFile } from 'node:fs/promises'
import { expect } from '@playwright/test'
import { calls, json, mockMarketplace, test } from './fixtures.js'

const booking = '12345678-1234-1234-1234-123456789abc'
const obligation = '22345678-1234-1234-1234-123456789abc'
const deposit = '32345678-1234-1234-1234-123456789abc'
const extra = '42345678-1234-1234-1234-123456789abc'
const endpoint = '/rest/v1/rpc/secure_finance_records'

function financialFixture(request, { balanced = true } = {}) {
  const schedule = request.p_view === 'schedule'
  const owner = request.p_role === 'owner'
  const items = [
    [obligation, owner ? 'Audio rental' : 'Camera rental', 'rental', 1, 120000, 'funding', 'held'],
    [deposit, 'Studio rental', 'deposit', 0, 30000, 'refund', 'pending_checkout'],
  ]
  if (request.p_page === 1 || request.p_export) items.push([extra, 'Additional rental', 'rental', 2, 5000, 'release', 'released'])
  const rows = balanced ? items.map(([id, title, kind, installment, amount, event, state]) => ({
    reference: schedule ? id : 'ER-SIM-' + event.toUpperCase() + '-' + id.toUpperCase(),
    booking_id: booking,
    title,
    kind,
    installment_no: installment,
    event_type: schedule ? 'obligation' : event,
    amount_centavos: amount,
    day: request.p_from,
    recorded_at: schedule ? null : request.p_from + 'T02:30:00Z',
    state: schedule ? state : 'recorded',
    restricted: state === 'pending_checkout',
  })) : []
  return {
    role: request.p_role, view: request.p_view, from: request.p_from, through: request.p_to,
    as_of: request.p_to, legacy: 0, overflow: balanced && request.p_page === 0 && !request.p_export, balanced, rows,
  }
}

test('financial selectors preserve applied dates and export the complete filtered ledger', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 950 })
  const model = await mockMarketplace(page, async (route, { url, body }) => {
    if (url.pathname !== endpoint) return false
    await json(route, financialFixture(body))
    return true
  })

  await page.goto('/payments')
  const table = page.getByRole('table', { name: 'Financial records' })
  await expect(table.getByRole('row', { name: /Camera rental/ })).toContainText('Held')
  const totals = page.getByRole('region', { name: 'Totals on this page' })
  await expect(totals).toContainText('₱1,500')
  await expect(totals).toContainText('Amounts cover the records on the current page.')
  await expect(totals).toContainText('Outstanding includes payments awaiting confirmation and overdue payments.')
  const initial = calls(model, endpoint, 'POST')[0].body

  await page.getByRole('button', { name: 'Today and next 30 days' }).click()
  await expect(page.getByText('Date changes are ready to apply.')).toBeVisible()
  expect(calls(model, endpoint, 'POST')).toHaveLength(1)
  await page.getByRole('tab', { name: 'As renter', exact: true }).focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('tab', { name: 'As owner', exact: true })).toBeFocused()
  await expect(table.getByRole('row', { name: /Audio rental/ })).toBeVisible()
  expect(calls(model, endpoint, 'POST').at(-1).body).toEqual({ ...initial, p_role: 'owner' })
  await page.getByRole('tab', { name: 'Transaction history', exact: true }).click()
  await expect(table.getByRole('columnheader', { name: 'Transaction date' })).toBeVisible()
  expect(calls(model, endpoint, 'POST').at(-1).body).toEqual({ ...initial, p_role: 'owner', p_view: 'events' })
  await page.getByRole('button', { name: 'Apply filters' }).click()
  await expect(page.getByText('Date changes are ready to apply.')).toHaveCount(0)
  await expect(table.getByRole('row', { name: /Audio rental/ })).toBeVisible()
  const applied = calls(model, endpoint, 'POST').at(-1).body
  expect(applied.p_from).toBe(initial.p_to)
  expect((Date.parse(applied.p_to) - Date.parse(applied.p_from)) / 86400000).toBe(30)
  await page.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Transaction history', exact: true })).toBeFocused()
  await expect(table.getByRole('row', { name: /Additional rental/ })).toBeVisible()
  expect(calls(model, endpoint, 'POST').at(-1).body).toEqual({ ...applied, p_page: 1 })
  const downloadEvent = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download complete filtered CSV' }).click()
  const download = await downloadEvent
  expect(download.suggestedFilename()).toBe(`erental-owner-events-${applied.p_from}-${applied.p_to}.csv`)
  expect(calls(model, endpoint, 'POST').at(-1).body).toEqual({ ...applied, p_page: 0, p_export: true })
  const csv = await readFile(await download.path(), 'utf8')
  expect(csv).toContain('Additional rental')
  expect(csv).toContain('SIMULATION ONLY')
  await expect(page.getByRole('status').filter({ hasText: 'CSV download ready.' })).toBeAttached()
})

test('mobile history keeps peso amounts and downloads the canonical receipt with its disclosure', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await mockMarketplace(page, async (route, { url, body }) => {
    if (url.pathname !== endpoint) return false
    await json(route, financialFixture(body))
    return true
  })

  await page.goto('/payments')
  await page.getByRole('tab', { name: 'Transaction history', exact: true }).click()
  const records = page.getByRole('list', { name: 'Financial records' })
  const rental = records.getByRole('listitem').filter({ hasText: 'Camera rental' })
  await expect(rental).toContainText('₱1,200')
  await expect(rental.getByRole('link', { name: 'Rental record' })).toHaveAttribute('href', '/rentals/' + booking)
  await expect(page.getByRole('table', { name: 'Financial records' })).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)

  const openReceipt = rental.getByRole('button', { name: 'View receipt' })
  await openReceipt.click()
  const dialog = page.getByRole('dialog', { name: 'Transaction receipt' })
  await expect(dialog.getByRole('heading', { name: 'Camera rental' })).toBeVisible()
  await expect(dialog).toContainText('Recorded')
  await expect(dialog).toContainText('proof of real money transfer')
  const downloadEvent = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Download receipt' }).click()
  const download = await downloadEvent
  expect(download.suggestedFilename()).toBe('ER-SIM-FUNDING-' + obligation.toUpperCase() + '.txt')
  const receipt = await readFile(await download.path(), 'utf8')
  expect(receipt).toContain('PHP 1200.00')
  expect(receipt).toContain('SIMULATED TRANSACTION RECORD')
  await page.keyboard.press('Escape')
  await expect(openReceipt).toBeFocused()
})

test('reconciliation withholds currency totals and export while keeping refresh available', async ({ page }) => {
  let balanced = false
  let completeRefresh
  const refreshPending = new Promise(resolve => { completeRefresh = resolve })
  await mockMarketplace(page, async (route, { url, body }) => {
    if (url.pathname !== endpoint) return false
    if (balanced) await refreshPending
    await json(route, financialFixture(body, { balanced }))
    return true
  })
  await page.goto('/payments')
  await expect(page.getByRole('alert')).toContainText('Financial records withheld pending reconciliation.')
  await expect(page.getByRole('region', { name: 'Totals on this page' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Download complete filtered CSV' })).toHaveCount(0)
  balanced = true
  const refresh = page.getByRole('button', { name: 'Refresh', exact: true })
  await refresh.focus()
  await page.keyboard.press('Enter')
  try {
    await expect(refresh).toBeFocused()
    await expect(refresh).toBeDisabled()
  } finally {
    completeRefresh()
  }
  await expect(page.getByRole('region', { name: 'Totals on this page' })).toBeVisible()
  await expect(refresh).toBeFocused()
  await expect(page.getByRole('button', { name: 'Download complete filtered CSV' })).toBeEnabled()
})

test('Filipino labels and status retain readable records across narrow widths', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 840 })
  await page.addInitScript(() => localStorage.setItem('erental-locale', 'fil'))
  await mockMarketplace(page, async (route, { url, body }) => {
    if (url.pathname !== endpoint) return false
    await json(route, financialFixture(body))
    return true
  })
  await page.goto('/payments')
  await expect(page.getByRole('tab', { name: 'Bilang renter' })).toHaveAttribute('aria-selected', 'true')
  await page.getByRole('tab', { name: 'Bilang may-ari' }).click()
  const records = page.getByRole('list', { name: 'Mga financial record' })
  await expect(records.getByRole('heading', { name: 'Audio rental', exact: true })).toBeVisible()
  await expect(records.getByText('Naka-hold', { exact: true })).toBeVisible()
  await page.getByRole('tab', { name: 'Kasaysayan ng transaksyon' }).click()
  await expect(records.getByText('Petsa ng transaksyon', { exact: false }).first()).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
})
