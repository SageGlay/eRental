import { expect } from '@playwright/test'
import { calls, json, test, USER_ID } from './fixtures.js'
import { makeCheckoutModel, mockCheckout } from './checkout-fixture.js'
import {
  actionCenterRpc, actionDashboardOverview, actionsForRole, applicationId, applicationTitle, leaseId, mockActionCenter,
  rentalId, rentalTitle, renewalId, viewingId, viewingTitle,
} from './action-center-fixture.js'

const actionCenter = page => page.getByRole('region', { name: 'Action Center' })
const paymentLink = `/rentals/${rentalId}#secure-payment-schedule`
const applicationLink = `/bookings?tab=incoming#booking-${applicationId}`
const viewingLink = `/viewings#viewing-${viewingId}`
const actionLink = (region, href) => region.getByRole('link').and(region.locator(`a[href="${href}"]`))

test('role switching replaces renter actions with the owner’s application workflow', async ({ page }) => {
  let allowOwner
  const ownerPending = new Promise(resolve => { allowOwner = resolve })
  const model = await mockActionCenter(page, {
    beforeActions: role => role === 'owner' ? ownerPending : undefined,
  })
  await page.goto('/dashboard')
  const center = actionCenter(page)
  await expect(center.getByText(rentalTitle, { exact: true })).toBeVisible({ timeout: 5000 })
  await expect(center.getByText(viewingTitle, { exact: true })).toBeVisible()
  await expect(center.getByText('Overdue', { exact: true })).toBeVisible()
  await expect(actionLink(center, paymentLink)).toBeVisible()
  await expect(actionLink(center, viewingLink)).toBeVisible()
  await expect(center.getByRole('button', { name: /pay|checkout/i })).toHaveCount(0)
  await expect(center.getByText(applicationTitle, { exact: true })).toHaveCount(0)

  const owner = page.getByRole('button', { name: 'As owner' })
  try {
    await owner.focus()
    await page.keyboard.press('Enter')
    await expect(owner).toHaveAttribute('aria-pressed', 'true')
    await expect(center.getByRole('status')).toContainText('Checking your rental actions')
    await expect(center.getByText(rentalTitle, { exact: true })).toHaveCount(0)
    await expect(center.getByText(viewingTitle, { exact: true })).toHaveCount(0)
  } finally {
    allowOwner()
  }
  await expect(actionLink(center, applicationLink)).toBeVisible()
  await expect(center.getByText(applicationTitle, { exact: true })).toBeVisible()
  await expect(actionLink(center, `/bookings?tab=incoming#booking-${renewalId}`)).toBeVisible()
  await expect(actionLink(center, `/rentals/${leaseId}#lease-renewal`)).toBeVisible()
  const requestedScopes = calls(model, actionCenterRpc, 'POST').map(({ body }) => body)
  expect([...new Set(requestedScopes.map(({ p_role }) => p_role))]).toEqual(['renter', 'owner'])
  for (const scope of requestedScopes) {
    const { p_role, p_listing_id = null, ...extraScope } = scope
    expect(p_listing_id).toBeNull()
    expect(extraScope).toEqual({})
  }
})

test('Action Center retries independently of the existing dashboard', async ({ page }) => {
  const state = { unavailable: true }
  await mockActionCenter(page, state)
  await page.goto('/dashboard')
  const center = actionCenter(page)
  await expect(center.getByRole('alert')).toContainText('Your rental actions could not be checked.')
  await expect(page.getByRole('region', { name: 'At a glance' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Rental activity' })).toBeVisible()
  await expect(center.getByText('Nothing needs your attention right now.')).toHaveCount(0)

  state.unavailable = false
  await center.getByRole('button', { name: 'Try again' }).press('Enter')
  await expect(center).toBeFocused()
  await expect(center.getByText(rentalTitle, { exact: true })).toBeVisible()
  await expect(center.getByRole('alert')).toHaveCount(0)
})

test('the owner inventory shortcut opens and focuses the owner Action Center', async ({ page }) => {
  const model = await mockActionCenter(page)
  await page.goto('/dashboard?role=owner#rental-actions')
  const center = actionCenter(page)
  await expect(center).toBeFocused()
  await expect(page.getByRole('button', { name: 'As owner' })).toHaveAttribute('aria-pressed', 'true')
  await expect(actionLink(center, applicationLink)).toBeVisible()
  expect(calls(model, actionCenterRpc, 'POST').map(({ body }) => body.p_role)).toEqual(['owner'])
})

test('an application deep link finds the owned application outside the initial bookings list', async ({ page }) => {
  const model = await mockActionCenter(page)
  await page.goto('/dashboard?role=owner')
  await actionLink(actionCenter(page), applicationLink).click()
  await expect(page).toHaveURL(applicationLink)
  const application = page.locator(`#booking-${applicationId}`)
  await expect(application.getByRole('heading', { name: applicationTitle })).toBeVisible()
  await expect(application).toBeFocused()
  const requests = calls(model, '/rest/v1/bookings', 'GET').map(({ search }) => new URLSearchParams(search))
  expect(requests.map(params => params.get('id'))).toEqual([null, 'eq.' + applicationId])
  expect(requests.every(params => params.get('owner_id') === 'eq.' + USER_ID)).toBe(true)
})

test('marking a notification as read preserves the action until its rental state changes', async ({ page }) => {
  const state = {}
  const model = await mockActionCenter(page, state)
  await page.goto('/dashboard')
  const center = actionCenter(page)
  await expect(actionLink(center, viewingLink)).toBeVisible()
  await page.goto('/notifications')
  const mark = page.getByRole('button', { name: /mark viewing confirmed as read/i })
  await mark.click()
  await expect(mark).toHaveCount(0)
  await page.goto('/dashboard')
  await expect(actionLink(center, viewingLink)).toBeVisible()
  await expect(actionLink(center, paymentLink)).toBeVisible()

  state.funded = true
  state.viewingCancelled = true
  await page.getByRole('button', { name: 'Refresh dashboard' }).click()
  await expect(center.getByText('Nothing needs your attention right now.')).toBeVisible()
  await expect(center.getByRole('link')).toHaveCount(0)
  expect(calls(model, '/rest/v1/rpc/mark_notification_read', 'POST')).toHaveLength(1)
  expect(calls(model, '/rest/v1/rpc/begin_sandbox_checkout', 'POST')).toHaveLength(0)
  expect(calls(model, '/functions/v1/sandbox-self-service', 'POST')).toHaveLength(0)
})

test('a viewing deep link focuses the exact appointment in the existing workspace', async ({ page }) => {
  await mockActionCenter(page)
  await page.goto('/dashboard')
  await actionLink(actionCenter(page), viewingLink).click()
  await expect(page).toHaveURL(viewingLink)
  const viewing = page.getByRole('list', { name: 'My viewings' }).getByRole('listitem')
  await expect(viewing).toContainText(viewingTitle)
  await expect(viewing).toBeFocused()
})

test('the payment action opens the real schedule without starting checkout', async ({ page }) => {
  const checkout = await mockCheckout(page, makeCheckoutModel({ pending: false, installments: 2 }))
  await page.route(`**${actionCenterRpc}`, route => route.request().method() === 'POST'
    ? json(route, actionsForRole(route.request().postDataJSON())) : route.fallback())
  await page.route('**/rest/v1/rpc/secure_user_dashboard', route => route.request().method() === 'POST'
    ? json(route, actionDashboardOverview(route.request().postDataJSON().p_role)) : route.fallback())
  await page.goto('/dashboard')
  const review = actionLink(actionCenter(page), paymentLink)
  await review.click()
  await expect(page).toHaveURL(paymentLink)
  await expect(page.getByRole('heading', { name: 'Payment schedule' })).toBeFocused()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(checkout.beginWrites).toEqual([])
  expect(checkout.checkoutWrites).toEqual([])
})

test('Filipino dark mode keeps localized actions readable at supported viewport widths', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('erental-theme', 'dark')
    localStorage.setItem('erental-locale', 'fil')
  })
  await page.setViewportSize({ width: 360, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await mockActionCenter(page)
  await page.goto('/dashboard')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  const center = page.getByRole('region', { name: 'Mga Kailangang Gawin' })
  await expect(center.getByText(rentalTitle, { exact: true })).toBeVisible()
  await expect(center.getByText('Overdue', { exact: true })).toHaveCount(0)
  await expect(center.getByText('Review an overdue payment', { exact: true })).toHaveCount(0)
  const payment = actionLink(center, paymentLink)
  await expect(payment).toBeVisible()
  await expect(center.getByRole('heading', { name: 'Mga Kailangang Gawin' })).toBeVisible()

  for (const width of [360, 390, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 844 })
    const pageWidth = await page.evaluate(() => document.documentElement.scrollWidth)
    expect(pageWidth, `horizontal overflow at ${width}px`).toBeLessThanOrEqual(width)
    const target = await payment.boundingBox()
    expect(target.width, `payment link width at ${width}px`).toBeGreaterThanOrEqual(44)
    expect(target.height, `payment link height at ${width}px`).toBeGreaterThanOrEqual(44)
  }

  await payment.focus()
  await expect(payment).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(actionLink(center, viewingLink)).toBeFocused()
})
