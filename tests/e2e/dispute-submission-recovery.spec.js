import { expect } from '@playwright/test'
import { json, OWNER_ID, test } from './fixtures.js'
import { checkoutBooking, checkoutPath, makeCheckoutModel, mockCheckout } from './checkout-fixture.js'

test('keeps a no-show statement when another participant opens the case first', async ({ page }) => {
  const model = makeCheckoutModel()
  const caseId = '90000000-0000-4000-8000-000000000099'
  const statement = 'The agreed handover did not happen.'
  const appended = []
  await mockCheckout(page, model)
  await page.route('**/rest/v1/rpc/open_secure_dispute', async route => {
    model.dispute = {
      id: caseId, booking_id: checkoutBooking, opened_by: OWNER_ID,
      category: 'renter_no_show', status: 'open', secure_dispute_statements: [],
    }
    await json(route, { code: 'P4091', message: 'A dispute is already open.' }, 400)
  })
  await page.route('**/rest/v1/rpc/add_secure_dispute_statement', async route => {
    appended.push(route.request().postDataJSON())
    await json(route, null)
  })

  await page.goto(checkoutPath)
  const region = page.getByRole('region', { name: 'Transaction disputes' })
  await region.getByText('Cancellation, no-show or early end').click()
  await expect(region.getByRole('link', { name: 'Pre-handover cancellation' })).toHaveAttribute('href', '#rental-return-heading')
  await region.getByText('Open a dispute', { exact: true }).click()
  await region.getByLabel('Problem').selectOption('owner_no_show')
  await region.getByLabel('Statement (required)').fill(statement)
  await region.getByRole('button', { name: 'Open case and freeze releases' }).click()
  await expect(region.getByRole('alert')).toHaveText('A case is already open. Review it and submit your statement there.')
  await expect(region.getByLabel('Statement (required)')).toHaveValue(statement)
  await region.getByRole('button', { name: 'Submit statement' }).click()
  await expect.poll(() => appended.map(row => [row.p_case, row.p_kind, row.p_note]))
    .toEqual([[caseId, 'statement', statement]])
  await expect(region.getByLabel('Statement (required)')).toHaveValue('')
})
