import { readFile } from 'node:fs/promises'
import { expect } from '@playwright/test'
import { json, test } from './fixtures.js'
import { checkoutBooking, checkoutPath, checkoutTitle, depositObligation, makeCheckoutModel, mockCheckout, paidAt, pendingAttempt, receiptReference, rentalObligation } from './checkout-fixture.js'

const methodNames = ['GCash', 'Maya', 'Debit/Credit Card', 'Online Banking']
const flagEnabled = process.env.VITE_ERENTAL_SELF_SERVICE_SANDBOX === 'true'

function paymentSchedule(page) {
  return page.getByRole('region', { name: 'Payment schedule', exact: true })
}

function obligationRow(page, label) {
  return paymentSchedule(page).getByRole('listitem').filter({ has: page.getByText(label, { exact: true }) })
}

async function openCheckout(page, { label = 'Rental installment 1', button = 'Continue checkout' } = {}) {
  const opener = obligationRow(page, label).getByRole('button', { name: button, exact: true })
  await opener.click()
  const dialog = page.getByRole('dialog', { name: 'Checkout', exact: true })
  await expect(dialog.getByRole('heading', { name: 'Payment summary' })).toBeVisible()
  return { opener, dialog }
}

function chooseMethod(dialog, name) {
  return dialog.getByRole('radio', { name: new RegExp('^' + name) }).check()
}

function checkoutFact(dialog, label) {
  return dialog.locator('dt').filter({ hasText: new RegExp('^' + label + '$') }).locator('xpath=following-sibling::dd[1]')
}

async function confirmUsing(dialog, method = 'GCash') {
  await dialog.getByRole('button', { name: 'Choose payment method', exact: true }).click()
  await chooseMethod(dialog, method)
  await dialog.getByRole('button', { name: 'Continue to payment', exact: true }).click()
  await expect(dialog.getByRole('heading', { name: 'Confirm payment', exact: true })).toBeVisible()
}

function signal() {
  let release
  const promise = new Promise(resolve => { release = resolve })
  return { promise, release }
}

async function capture(page, testInfo, name) {
  if (process.env.ERENTAL_CHECKOUT_CAPTURES === 'true') {
    await page.screenshot({ path: testInfo.outputPath(name + '.png'), animations: 'disabled' })
  }
}

test('signed-out visitors cannot open a rental checkout', async ({ page }) => {
  const model = await mockCheckout(page, makeCheckoutModel(), 'guest')
  await page.goto(checkoutPath)
  await expect(page).toHaveURL(/\/login(?:\?|$)/)
  await expect(page.getByRole('dialog', { name: 'Checkout' })).toHaveCount(0)
  expect(model.beginWrites).toEqual([])
  expect(model.checkoutWrites).toEqual([])
})

test('a flag-off rental keeps access to the existing operator checkout request', async ({ page }) => {
  test.skip(flagEnabled, 'Exercises the default flag-off checkout path.')
  const model = await mockCheckout(page, makeCheckoutModel({ pending: false }))
  const row = obligationRow(page, 'Rental installment 1')
  await page.goto(checkoutPath)
  await row.getByRole('button', { name: 'Proceed to checkout', exact: true }).click()
  const confirmation = page.getByRole('dialog', { name: 'Proceed to checkout?' })
  await expect(confirmation).toContainText('This request alone does not mark the obligation paid.')
  await confirmation.getByRole('button', { name: 'Proceed to checkout', exact: true }).click()
  await expect(row.getByText('Awaiting confirmation', { exact: true })).toBeVisible()
  await expect(row.getByRole('button', { name: 'Continue checkout' })).toHaveCount(0)
  expect(model.beginWrites).toEqual([{ p_obligation: rentalObligation, p_request: expect.any(String) }])
  expect(model.checkoutWrites).toEqual([])
})

test.describe('flag-enabled demonstration checkout', () => {
  test.skip(!flagEnabled, 'Run with VITE_ERENTAL_SELF_SERVICE_SANDBOX=true to exercise this workflow.')

  test('presents four accessible methods, the selected method and the exact separate payable amount', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const model = await mockCheckout(page)
    await page.goto(checkoutPath)
    const { opener, dialog } = await openCheckout(page)
    await expect(dialog).toContainText(checkoutTitle)
    await expect(dialog).toContainText('Rental installment 1')
    await expect(dialog).toContainText('₱1,500')
    await expect(dialog.locator('time[datetime="2026-12-14"]').first()).toBeVisible()
    await expect(dialog.locator('time[datetime="2026-12-16"]').first()).toBeVisible()

    const methods = dialog.getByRole('button', { name: 'Choose payment method', exact: true })
    await methods.focus()
    await page.keyboard.press('Enter')
    await expect(dialog.getByRole('radio')).toHaveCount(4)
    await chooseMethod(dialog, 'GCash')
    await dialog.getByRole('radio', { name: /^GCash/ }).press('ArrowRight')
    await expect(dialog.getByRole('radio', { name: /^Maya/ })).toBeChecked()
    await capture(page, testInfo, 'after-methods-desktop-light')

    for (const name of methodNames) {
      await chooseMethod(dialog, name)
      await expect(dialog.getByRole('radio', { name: new RegExp('^' + name) })).toBeChecked()
      await expect(dialog.locator('input:not([type="radio"]),textarea')).toHaveCount(0)
      await dialog.getByRole('button', { name: 'Continue to payment', exact: true }).click()
      await expect(dialog.getByText(name, { exact: true })).toBeVisible()
      await expect(dialog.getByText('This is a demonstration payment. No real money will be charged.', { exact: true })).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Pay ₱1,500', exact: true })).toBeEnabled()
      await expect(dialog.getByRole('button', { name: 'Pay ₱2,000', exact: true })).toHaveCount(0)
      if (name === 'Online Banking') break
      await dialog.getByRole('button', { name: 'Back', exact: true }).click()
    }
    await capture(page, testInfo, 'after-confirmation-desktop-light')
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(opener).toBeFocused()
    expect(model.beginWrites).toEqual([])
    expect(model.checkoutWrites).toEqual([])
  })

  test('waits for reconciled funding, blocks repeat confirmation and preserves the separate deposit and receipt', async ({ page }, testInfo) => {
    test.setTimeout(35000)
    await page.setViewportSize({ width: 1440, height: 900 })
    const model = makeCheckoutModel({ installments: 2 })
    const edgeGate = signal(), ledgerGate = signal()
    let readAfterWrite = false
    model.onResolve = async () => { await edgeGate.promise; return false }
    model.beforeLedger = async () => {
      if (model.attempts.some(attempt => attempt.status === 'succeeded')) {
        readAfterWrite = true
        await ledgerGate.promise
      }
    }
    await mockCheckout(page, model)
    await page.goto(checkoutPath)
    const later = obligationRow(page, 'Rental installment 2')
    await expect(later).toBeVisible()
    await expect(later.getByRole('button', { name: /checkout|retry payment/i })).toHaveCount(0)
    const { dialog } = await openCheckout(page)
    await confirmUsing(dialog)
    await dialog.getByRole('button', { name: 'Pay ₱1,500', exact: true }).click()
    const success = dialog.getByRole('heading', { name: 'Payment successful', exact: true })
    try {
      await expect(dialog.getByRole('heading', { name: 'Processing payment…' })).toBeVisible()
      await expect(dialog).toHaveAttribute('aria-busy', 'true')
      await page.keyboard.press('Enter')
      await page.keyboard.press('Escape')
      await expect(dialog).toBeVisible()
      await expect.poll(() => model.checkoutWrites).toEqual([{ attempt_id: pendingAttempt, outcome: 'succeeded' }])
      await expect(success).toHaveCount(0)
      await capture(page, testInfo, 'after-processing-desktop-light')
      edgeGate.release()
      await expect.poll(() => readAfterWrite).toBe(true)
      await expect(success).toHaveCount(0)
    } finally {
      edgeGate.release()
      ledgerGate.release()
    }
    await expect(success).toBeVisible()
    await expect(dialog).toContainText('₱1,500')
    await expect(checkoutFact(dialog, 'Demo payment method')).toHaveText('GCash')
    await expect(checkoutFact(dialog, 'Transaction reference')).toHaveText(receiptReference(rentalObligation))
    await expect(checkoutFact(dialog, 'Checkout reference')).toHaveText(pendingAttempt)
    await expect(dialog.locator(`time[datetime="${paidAt}"]`)).toBeVisible()
    await expect(dialog.getByText(/held/i).first()).toBeVisible()
    await capture(page, testInfo, 'after-success-desktop-light')
    expect(model.beginWrites).toEqual([])

    const receiptAction = dialog.getByRole('button', { name: 'View receipt', exact: true })
    await receiptAction.click()
    const receipt = page.getByRole('dialog', { name: 'Transaction receipt' })
    await expect(receipt).toContainText(receiptReference(rentalObligation))
    await expect(receipt).toContainText('proof of real money transfer')
    await expect(receipt.getByText('GCash', { exact: true })).toHaveCount(0)
    await capture(page, testInfo, 'after-receipt-desktop-light')
    const available = page.waitForEvent('download')
    await receipt.getByRole('button', { name: 'Download receipt' }).click()
    const file = await available
    expect(file.suggestedFilename()).toBe(receiptReference(rentalObligation) + '.txt')
    const text = await readFile(await file.path(), 'utf8')
    expect(text).toContain('Amount: PHP 1500.00')
    expect(text).toContain('SIMULATED TRANSACTION RECORD')
    expect(text).not.toContain('GCash')
    await page.keyboard.press('Escape')
    await expect(receipt).toHaveCount(0)
    await expect(receiptAction).toBeFocused()

    await dialog.getByRole('button', { name: 'Continue to security deposit', exact: true }).click()
    await expect(dialog.getByRole('heading', { name: 'Payment summary', exact: true })).toBeVisible()
    await confirmUsing(dialog, 'Online Banking')
    await expect(dialog.getByRole('button', { name: 'Pay ₱1,500', exact: true })).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Pay ₱500', exact: true }).click()
    await expect(success).toBeVisible()
    expect(model.beginWrites).toEqual([{ p_obligation: depositObligation, p_request: expect.any(String) }])
    const depositAttempt = model.attempts.find(attempt => attempt.obligation_id === depositObligation)
    await expect(checkoutFact(dialog, 'Demo payment method')).toHaveText('Online Banking')
    await expect(checkoutFact(dialog, 'Transaction reference')).toHaveText(receiptReference(depositObligation))
    await expect(checkoutFact(dialog, 'Checkout reference')).toHaveText(depositAttempt.id)
    expect(model.checkoutWrites).toEqual([{ attempt_id: pendingAttempt, outcome: 'succeeded' }, { attempt_id: depositAttempt.id, outcome: 'succeeded' }])
    await dialog.getByRole('button', { name: 'Continue to rental record', exact: true }).click()
    await expect(obligationRow(page, 'Rental installment 1').getByText('Held', { exact: true })).toBeVisible()
    await expect(obligationRow(page, 'Security deposit').getByText('Held', { exact: true })).toBeVisible()
    await expect(later.getByRole('button', { name: 'Proceed to checkout', exact: true })).toBeVisible()
  })

  test('confirmed failure permits a new attempt with the same or a different demonstration method', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const model = await mockCheckout(page)
    await page.goto(checkoutPath)
    const { dialog } = await openCheckout(page)
    await confirmUsing(dialog, 'Maya')
    await dialog.getByText('Testing options', { exact: true }).click()
    await dialog.getByRole('button', { name: 'Test unsuccessful payment', exact: true }).click()
    await expect(dialog.getByRole('heading', { name: 'Payment unsuccessful', exact: true })).toBeVisible()
    await expect(dialog).toContainText('₱1,500')
    await expect(checkoutFact(dialog, 'Demo payment method')).toHaveText('Maya')
    await expect(checkoutFact(dialog, 'Transaction reference')).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: 'View receipt' })).toHaveCount(0)
    expect(model.checkoutWrites).toEqual([{ attempt_id: pendingAttempt, outcome: 'failed' }])
    expect(model.attempts.filter(attempt => attempt.status === 'succeeded')).toEqual([])
    await capture(page, testInfo, 'after-unsuccessful-desktop-light')

    await dialog.getByRole('button', { name: 'Retry payment', exact: true }).click()
    await expect(dialog.getByText('Maya', { exact: true })).toBeVisible()
    expect(model.beginWrites).toEqual([])
    await dialog.getByRole('button', { name: 'Back', exact: true }).click()
    await chooseMethod(dialog, 'Debit/Credit Card')
    await dialog.getByRole('button', { name: 'Continue to payment', exact: true }).click()
    await expect(dialog.getByText('Debit/Credit Card', { exact: true })).toBeVisible()
    await dialog.getByRole('button', { name: 'Pay ₱1,500', exact: true }).click()
    await expect(dialog.getByRole('heading', { name: 'Payment successful', exact: true })).toBeVisible()
    expect(model.beginWrites).toEqual([{ p_obligation: rentalObligation, p_request: expect.any(String) }])
    const retry = model.attempts.find(attempt => attempt.id !== pendingAttempt)
    expect(retry?.status).toBe('succeeded')
    expect(model.checkoutWrites).toEqual([{ attempt_id: pendingAttempt, outcome: 'failed' }, { attempt_id: retry.id, outcome: 'succeeded' }])
  })

  test('an interrupted response requires checking the same attempt before continuing', async ({ page }) => {
    const model = makeCheckoutModel()
    model.onResolve = async route => {
      if (model.checkoutWrites.length !== 1) return false
      await route.abort('failed')
      return true
    }
    await mockCheckout(page, model)
    await page.goto(checkoutPath)
    const { dialog } = await openCheckout(page)
    await confirmUsing(dialog)
    await dialog.getByRole('button', { name: 'Pay ₱1,500', exact: true }).click()
    await expect(dialog.getByRole('heading', { name: 'Payment status uncertain', exact: true })).toBeVisible()
    await expect(dialog.getByRole('heading', { name: /payment successful|payment unsuccessful/i })).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: 'Retry payment', exact: true })).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Check payment status', exact: true }).click()
    await expect(dialog.getByRole('heading', { name: 'Confirm payment', exact: true })).toBeVisible()
    await expect(dialog.getByText('Testing options', { exact: true })).toHaveCount(0)
    expect(model.beginWrites).toEqual([])
    expect(model.checkoutWrites).toEqual([{ attempt_id: pendingAttempt, outcome: 'succeeded' }])
    await dialog.getByRole('button', { name: 'Pay ₱1,500', exact: true }).click()
    await expect(dialog.getByRole('heading', { name: 'Payment successful', exact: true })).toBeVisible()
    expect(model.checkoutWrites).toEqual([
      { attempt_id: pendingAttempt, outcome: 'succeeded' },
      { attempt_id: pendingAttempt, outcome: 'succeeded' },
    ])
    expect(model.beginWrites).toEqual([])
  })

  test('a lost begin response resumes the persisted attempt for the original request', async ({ page }) => {
    const model = makeCheckoutModel({ pending: false })
    model.onBegin = async route => { await route.abort('failed'); return true }
    await mockCheckout(page, model)
    await page.goto(checkoutPath)
    const { dialog } = await openCheckout(page, { button: 'Proceed to checkout' })
    await confirmUsing(dialog)
    await dialog.getByRole('button', { name: 'Pay ₱1,500', exact: true }).click()
    await expect(dialog.getByRole('heading', { name: 'Payment status uncertain', exact: true })).toBeVisible()
    expect(model.beginWrites).toEqual([{ p_obligation: rentalObligation, p_request: expect.any(String) }])
    expect(model.checkoutWrites).toEqual([])
    await dialog.getByRole('button', { name: 'Check payment status', exact: true }).click()
    await dialog.getByRole('button', { name: 'Pay ₱1,500', exact: true }).click()
    await expect(dialog.getByRole('heading', { name: 'Payment successful' })).toBeVisible()
    expect(model.beginWrites).toHaveLength(1)
    expect(model.checkoutWrites).toEqual([{ attempt_id: model.attempts[0].id, outcome: 'succeeded' }])
  })

  test('an Edge success cannot show a receipt when the authoritative ledger is withheld', async ({ page }) => {
    const model = makeCheckoutModel()
    model.onResolve = () => { model.balance = false; return false }
    await mockCheckout(page, model)
    await page.goto(checkoutPath)
    const { dialog } = await openCheckout(page)
    await confirmUsing(dialog)
    await dialog.getByRole('button', { name: 'Pay ₱1,500', exact: true }).click()
    await expect(dialog.getByText(/reconcil|could not confirm/i).first()).toBeVisible()
    await expect(dialog.getByRole('heading', { name: 'Payment successful', exact: true })).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: 'View receipt' })).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: 'Retry payment' })).toHaveCount(0)
    expect(model.beginWrites).toEqual([])
    expect(model.checkoutWrites).toEqual([{ attempt_id: pendingAttempt, outcome: 'succeeded' }])
  })

  for (const [status, error, message] of [
    [503, 'Simulator disabled', /unavailable|disabled/i],
    [401, 'Sign in required', /sign in|session/i],
  ]) {
    const recovery = status === 503 ? ' and permits recovery on the same attempt' : ''
    test(`an Edge ${status} denial keeps payment unavailable and funding unchanged${recovery}`, async ({ page }) => {
      const model = makeCheckoutModel()
      const expectedWrite = { attempt_id: pendingAttempt, outcome: 'succeeded' }
      model.onResolve = async route => { await json(route, { error }, status); return true }
      await mockCheckout(page, model)
      await page.goto(checkoutPath)
      const { dialog } = await openCheckout(page)
      await confirmUsing(dialog)
      await dialog.getByRole('button', { name: 'Pay ₱1,500', exact: true }).click()
      await expect(dialog.getByRole('heading', { name: 'Payment unavailable' })).toBeVisible()
      await expect(dialog.getByRole('alert')).toContainText(message)
      await expect(dialog.getByRole('button', { name: /pay ₱|retry payment|view receipt/i })).toHaveCount(0)
      expect(model.beginWrites).toEqual([])
      expect(model.checkoutWrites).toEqual([expectedWrite])
      expect(model.attempts[0].status).toBe('pending')

      if (status === 503) {
        model.onResolve = undefined
        await dialog.getByRole('button', { name: 'Check payment status', exact: true }).click()
        await expect(dialog.getByRole('heading', { name: 'Confirm payment', exact: true })).toBeVisible()
        await expect(dialog.getByText('GCash', { exact: true })).toBeVisible()
        await expect(dialog.getByText('Testing options', { exact: true })).toHaveCount(0)
        expect(model.checkoutWrites).toHaveLength(1)
        await dialog.getByRole('button', { name: 'Pay ₱1,500', exact: true }).click()
        await expect(dialog.getByRole('heading', { name: 'Payment successful', exact: true })).toBeVisible()
        expect(model.beginWrites).toEqual([])
        expect(model.checkoutWrites).toEqual([expectedWrite, expectedWrite])
      }
    })
  }

  test('a verification rejection blocks checkout before an Edge request', async ({ page }) => {
    const model = makeCheckoutModel({ pending: false })
    model.unverified = true
    await mockCheckout(page, model)
    await page.goto(checkoutPath)
    const { dialog } = await openCheckout(page, { button: 'Proceed to checkout' })
    await confirmUsing(dialog)
    await dialog.getByRole('button', { name: 'Pay ₱1,500', exact: true }).click()
    await expect(dialog.getByRole('alert')).toHaveText('Both renter and owner must verify their identity before payment. Return to this rental after verification.')
    expect(model.checkoutWrites).toEqual([])
    expect(model.attempts).toEqual([])
  })

  for (const [label, state] of [
    ['before both participants accept the agreement', { mutual: false, attempts: [] }],
    ['when a cancellation is pending', { cancellation: { booking_id: checkoutBooking } }],
    ['when there is a financial hold', { hold: { booking_id: checkoutBooking } }],
    ['for a cancelled booking', { bookingStatus: 'cancelled' }],
  ]) {
    test(`checkout is withheld ${label}`, async ({ page }) => {
      const model = Object.assign(makeCheckoutModel(), state)
      await mockCheckout(page, model)
      await page.goto(checkoutPath)
      const schedule = paymentSchedule(page)
      await expect(schedule).toBeVisible()
      await expect(schedule.getByRole('button', { name: /checkout|retry payment/i })).toHaveCount(0)
      expect(model.beginWrites).toEqual([])
      expect(model.checkoutWrites).toEqual([])
    })
  }

  test('owner and renter see the same stored funding after refresh and cannot reopen a completed obligation', async ({ page, browser }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const model = await mockCheckout(page)
    await page.goto(checkoutPath)
    await openCheckout(page)
    const ownerContext = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    try {
      const ownerPage = await ownerContext.newPage()
      await mockCheckout(ownerPage, model, 'owner')
      await ownerPage.goto(new URL(checkoutPath, page.url()).toString())
      const ownerPending = obligationRow(ownerPage, 'Rental installment 1')
      await expect(ownerPending.getByText('Awaiting confirmation', { exact: true })).toBeVisible()
      await expect(ownerPending.getByRole('button', { name: /checkout|payment/i })).toHaveCount(0)
      model.attempts[0].status = 'succeeded'
      await page.reload()
      await ownerPage.getByRole('button', { name: 'Refresh rental record', exact: true }).click()
      for (const viewer of [page, ownerPage]) {
        const rental = obligationRow(viewer, 'Rental installment 1')
        await expect(rental.getByText('Held', { exact: true })).toBeVisible()
        await expect(rental.getByRole('button', { name: /checkout|payment/i })).toHaveCount(0)
        await viewer.goto(new URL('/payments', page.url()).toString())
        if (viewer === ownerPage) await viewer.getByRole('tab', { name: 'As owner', exact: true }).click()
        await viewer.getByRole('tab', { name: 'Transaction history', exact: true }).click()
        const history = viewer.getByRole('table', { name: 'Financial records' })
        await expect(history.getByRole('row', { name: new RegExp(checkoutTitle) })).toContainText(receiptReference(rentalObligation))
        await expect(history).toContainText('₱1,500')
      }
      expect(model.beginWrites).toEqual([])
      expect(model.checkoutWrites).toEqual([])
    } finally {
      await ownerContext.close()
    }
  })

  for (const [locale, theme, choose, next, confirm, disclosure] of [
    ['en', 'light', 'Choose payment method', 'Continue to payment', 'Confirm payment', 'This is a demonstration payment. No real money will be charged.'],
    ['fil', 'dark', 'Pumili ng paraan ng pagbabayad', 'Magpatuloy sa pagbabayad', 'Kumpirmahin ang bayad', 'Para sa demo ang pagbabayad na ito. Walang totoong perang sisingilin.'],
  ]) {
    test(`checkout fits six viewport widths in ${locale} and ${theme} appearance`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 390, height: 844 })
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
      await page.addInitScript(language => localStorage.setItem('erental-locale', language), locale)
      await mockCheckout(page)
      await page.goto(checkoutPath)
      await page.getByRole('button', { name: /^(Continue checkout|Ipagpatuloy ang checkout)$/i }).click()
      const dialog = page.getByRole('dialog', { name: 'Checkout', exact: true })
      await expect(dialog.locator('[lang]')).toHaveCount(2)
      await expect(dialog.locator('.checkout-dialog__body')).toHaveAttribute('lang', locale)
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      await dialog.getByRole('button', { name: choose, exact: true }).click()
      await chooseMethod(dialog, 'Maya')
      if (theme === 'dark') await capture(page, testInfo, 'after-methods-mobile-dark-fil')
      for (const width of [360, 390, 768, 1024, 1440, 1920]) {
        await page.setViewportSize({ width, height: 844 })
        const geometry = await dialog.evaluate(node => ({
          left: node.getBoundingClientRect().left,
          right: node.getBoundingClientRect().right,
          overflow: node.scrollWidth - node.clientWidth,
          pageWidth: document.documentElement.scrollWidth,
        }))
        expect(geometry.left).toBeGreaterThanOrEqual(0)
        expect(geometry.right).toBeLessThanOrEqual(width)
        expect(geometry.overflow).toBeLessThanOrEqual(1)
        expect(geometry.pageWidth).toBeLessThanOrEqual(width)
      }
      await page.setViewportSize({ width: 390, height: 844 })
      await dialog.getByRole('button', { name: next, exact: true }).click()
      await expect(dialog.getByRole('heading', { name: confirm, exact: true })).toBeFocused()
      await expect(dialog).toContainText(disclosure)
      if (theme === 'dark') await capture(page, testInfo, 'after-confirmation-mobile-dark-fil')
    })
  }
})
