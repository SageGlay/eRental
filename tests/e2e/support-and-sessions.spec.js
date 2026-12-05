import { expect } from '@playwright/test'
import { apiError, json, mockMarketplace, test, USER_ID } from './fixtures.js'

const timestamp = '2026-12-01T07:00:00Z'
async function reply(route, value) {
  await json(route, value)
  return true
}

test('help opens private privacy intake and retries an interrupted request with the same ID', async ({ page }) => {
  let ticket
  const submissions = []
  await mockMarketplace(page, async (route, { url, method, body }) => {
    if (method === 'OPTIONS') return false
    if (url.pathname === '/rest/v1/rpc/open_support_ticket') {
      submissions.push(body)
      ticket = {
        id: body.p_id, requester_id: USER_ID, category: body.p_category, subject: body.p_subject,
        status: 'awaiting_support', created_at: timestamp, updated_at: timestamp,
      }
      if (submissions.length === 1) {
        await apiError(route, 'internal response detail', 503, 'RESPONSE_TIMEOUT')
        return true
      }
      return reply(route, ticket.id)
    }
    if (url.pathname === '/rest/v1/support_tickets') return reply(route, url.searchParams.has('id') ? ticket : [])
    if (url.pathname === '/rest/v1/support_ticket_messages') {
      return reply(route, [{
        id: ticket.id, author_role: 'requester', body: submissions[0].p_body,
        resulting_status: 'awaiting_support', created_at: timestamp,
      }])
    }
    return false
  })
  await page.setViewportSize({ width: 360, height: 760 })
  await page.goto('/help')
  await page.getByRole('searchbox', { name: 'Search help' }).fill('personal information')
  await page.getByRole('link', { name: 'Personal information requests' }).click()
  await expect(page.getByLabel('Category')).toHaveValue('privacy_access')
  await page.getByLabel('Subject').fill('Account request')
  await page.getByLabel('Message').fill('Please review my synthetic information.')
  await page.getByRole('button', { name: 'Send ticket' }).click()
  await expect(page.getByRole('alert')).toHaveText('Could not confirm the request. Retry with the same details.')
  await expect(page.getByText('internal response detail')).toHaveCount(0)
  await expect(page.getByLabel('Message')).not.toBeEditable()
  await page.getByRole('button', { name: 'Send ticket' }).click()
  await expect(page.getByRole('heading', { name: 'Account request' })).toBeVisible()
  await expect(page.getByText('Please review my synthetic information.')).toBeVisible()
  expect(submissions[0]).toEqual(submissions[1])
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
})

test('requires confirmation and revokes only other Auth sessions', async ({ page }) => {
  const scopes = []
  await mockMarketplace(page, async (route, { url, method }) => {
    if (url.pathname !== '/auth/v1/logout' || method !== 'POST') return false
    scopes.push(url.searchParams.get('scope'))
    return reply(route, {})
  })
  await page.goto('/profile')
  await page.getByRole('button', { name: 'Sign out other devices' }).click()
  expect(scopes).toEqual([])
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm sign out' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Other sessions were revoked.' })).toBeVisible()
  expect(scopes).toEqual(['others'])
  await expect(page).toHaveURL(/\/profile$/)
})

test('administrator queue records a reply and its reviewed disposition', async ({ page }) => {
  const ticket = {
    id: '90000000-0000-4000-8000-000000000019', requester_id: '90000000-0000-4000-8000-000000000020',
    category: 'privacy_correction', subject: 'Synthetic profile correction',
    status: 'awaiting_support', created_at: timestamp, updated_at: timestamp,
  }
  const messages = [{
    id: ticket.id, body: 'This is a synthetic request.', author_role: 'requester',
    resulting_status: 'awaiting_support', created_at: timestamp,
  }]
  const responses = []
  await mockMarketplace(page, async (route, { url, method, body }) => {
    if (method === 'OPTIONS') return false
    if (url.pathname === '/rest/v1/rpc/is_admin') return reply(route, true)
    if (url.pathname === '/rest/v1/support_tickets') return reply(route, url.searchParams.has('id') ? ticket : [ticket])
    if (url.pathname === '/rest/v1/support_ticket_messages') return reply(route, messages)
    if (url.pathname === '/rest/v1/rpc/reply_to_support_ticket') {
      responses.push(body)
      ticket.status = 'closed'
      messages.push({ id: body.p_message, body: body.p_body, author_role: 'administrator', resulting_status: 'closed', created_at: timestamp })
      return reply(route, null)
    }
    return false
  })
  await page.goto('/admin/support')
  await page.getByRole('link', { name: ticket.subject }).click()
  await page.getByLabel('Message').fill('The synthetic request was reviewed.')
  await page.getByLabel('Response status').selectOption('closed')
  await page.getByRole('button', { name: 'Send reply' }).click()
  await expect(page.getByText('The synthetic request was reviewed.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Send reply' })).toHaveCount(0)
  expect(responses).toEqual([expect.objectContaining({ p_ticket: ticket.id, p_status: 'closed' })])
})
