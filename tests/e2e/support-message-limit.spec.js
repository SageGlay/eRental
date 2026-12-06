import { expect } from '@playwright/test'
import { LOCALE_STORAGE_KEY } from '../../src/lib/localization.js'
import { apiError, json, mockMarketplace, test, USER_ID } from './fixtures.js'

const timestamp = '2026-12-01T07:00:00Z'
const id = number => '90000000-0000-4000-8000-' + String(number).padStart(12, '0')
const ticketId = id(1)

function cappedTicket(requester) {
  return {
    id: ticketId, requester_id: requester, category: 'account', subject: 'Support message limit fixture',
    status: 'awaiting_customer', created_at: timestamp, updated_at: timestamp,
  }
}

function messageHistory() {
  return Array.from({ length: 100 }, (_, index) => ({
    id: id(index + 10), body: 'Synthetic message ' + (index + 1),
    author_role: index === 0 ? 'requester' : 'administrator',
    resulting_status: index === 0 ? 'awaiting_support' : 'awaiting_customer', created_at: timestamp,
  }))
}

test('administrator can close a capped ticket and recover an uncertain closure with the same message ID', async ({ page }) => {
  const ticket = cappedTicket(id(2))
  const messages = messageHistory()
  const responses = []
  await mockMarketplace(page, async (route, { url, method, body }) => {
    if (method === 'OPTIONS') return false
    if (url.pathname === '/rest/v1/rpc/is_admin') await json(route, true)
    else if (url.pathname === '/rest/v1/support_tickets') await json(route, ticket)
    else if (url.pathname === '/rest/v1/support_ticket_messages') {
      await json(route, messages.slice(0, Number(url.searchParams.get('limit'))))
    } else if (url.pathname === '/rest/v1/rpc/reply_to_support_ticket') {
      responses.push(body)
      if (responses.length === 1) {
        ticket.status = 'closed'
        messages.push({
          id: body.p_message, body: body.p_body, author_role: 'administrator',
          resulting_status: 'closed', created_at: '2026-12-01T08:00:00Z',
        })
        await apiError(route, 'uncertain closure', 503, 'RESPONSE_TIMEOUT')
      } else await json(route, null)
    } else return false
    return true
  })
  await page.goto('/admin/support?ticket=' + ticketId)
  await expect(page.getByText('The message limit was reached. You can add a final reply and close this ticket.')).toBeVisible()
  await expect(page.getByLabel('Response status')).toHaveCount(0)
  await page.getByLabel('Final reply').fill('Resolved at the message limit.')
  const close = page.getByRole('button', { name: 'Close ticket' })
  await close.click()
  await expect(page.getByRole('alert')).toHaveText('Could not confirm the request. Retry with the same details.')
  await expect(page.getByLabel('Final reply')).not.toBeEditable()
  await close.click()
  await expect(page.getByText('Resolved at the message limit.')).toBeVisible()
  await expect(close).toHaveCount(0)
  expect(responses).toHaveLength(2)
  expect(responses[0]).toMatchObject({ p_ticket: ticketId, p_status: 'closed', p_body: 'Resolved at the message limit.' })
  expect(responses[0]).toEqual(responses[1])
})

test('requester sees the cap in Filipino and can read the 101st closure reply', async ({ page }) => {
  const ticket = cappedTicket(USER_ID)
  const messages = messageHistory()
  await page.addInitScript(key => localStorage.setItem(key, 'fil'), LOCALE_STORAGE_KEY)
  await mockMarketplace(page, async (route, { url, method }) => {
    if (method === 'OPTIONS') return false
    if (url.pathname === '/rest/v1/support_tickets') await json(route, ticket)
    else if (url.pathname === '/rest/v1/support_ticket_messages') {
      await json(route, messages.slice(0, Number(url.searchParams.get('limit'))))
    } else return false
    return true
  })
  await page.goto('/support?ticket=' + ticketId)
  await expect(page.getByText('Naabot na ang limitasyon ng mensahe. Maaari pa ring isara ng suporta ang ticket na ito.')).toBeVisible()
  await expect(page.getByRole('textbox')).toHaveCount(0)

  ticket.status = 'closed'
  messages.push({
    id: id(120), body: 'Isinara ang nasuring ticket.', author_role: 'administrator',
    resulting_status: 'closed', created_at: '2026-12-01T08:00:00Z',
  })
  await page.reload()
  await expect(page.getByText('Isinara ang nasuring ticket.')).toBeVisible()
  await expect(page.getByRole('textbox')).toHaveCount(0)
})
