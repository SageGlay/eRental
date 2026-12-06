import { expect } from '@playwright/test'
import { apiError, json, mockMarketplace, test } from './fixtures.js'

const logoutPath = '/auth/v1/logout'
const revokeName = 'Sign out other devices'
const uncertain = 'We haven’t received confirmation. You can keep using eRental while this request finishes.'
const rejected = 'Could not revoke the other sessions. Try again.'

function gate() {
  let release
  const pending = new Promise(resolve => { release = resolve })
  return { pending, release }
}

async function mockLogout(page, respond) {
  const scopes = []
  await mockMarketplace(page, async (route, { url, method }) => {
    if (url.pathname !== logoutPath || method !== 'POST') return false
    scopes.push(url.searchParams.get('scope'))
    await respond(route, scopes.length)
    return true
  })
  return scopes
}

for (const [status, feedback] of [
  [403, rejected],
  [503, 'Could not confirm sign-out. Check your other devices before trying again.'],
]) {
  test(`a logout response with HTTP ${status} reports the actual outcome and keeps this session`, async ({ page }) => {
    const scopes = await mockLogout(page, route => apiError(route, 'Synthetic upstream detail', status))
    await page.goto('/profile')
    const opener = page.getByRole('button', { name: revokeName })
    await opener.click()
    await page.getByRole('dialog').getByRole('button', { name: 'Confirm sign out' }).click()

    await expect(page.getByRole('alert')).toHaveText(feedback)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(opener).toBeFocused()
    await expect(page.getByText('Other sessions were revoked.')).toHaveCount(0)
    await expect(page.getByText('Synthetic upstream detail')).toHaveCount(0)
    await expect(page).toHaveURL(/\/profile$/)
    expect(scopes).toEqual(['others'])
  })
}

test('a stalled request allows keyboard dismissal without starting another request and reports late success', async ({ page }) => {
  await page.clock.install()
  const response = gate()
  const scopes = await mockLogout(page, async route => {
    await response.pending
    await json(route, {})
  })

  try {
    await page.goto('/profile')
    const opener = page.getByRole('button', { name: revokeName })
    await opener.click()
    const dialog = page.getByRole('dialog', { name: revokeName })
    await dialog.getByRole('button', { name: 'Confirm sign out' }).evaluate(button => {
      button.click()
      button.click()
    })
    await expect.poll(() => scopes).toEqual(['others'])
    await expect(dialog).toHaveAttribute('aria-busy', 'true')
    await page.clock.fastForward(15_100)
    await expect(dialog.getByRole('alert')).toHaveText(uncertain)
    await expect(dialog.getByRole('button', { name: 'Close' })).toBeEnabled()

    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(opener).toBeFocused()
    await opener.press('Enter')
    await expect(dialog.getByRole('button', { name: 'Confirm sign out' })).toBeDisabled()
    await page.keyboard.press('Escape')
    await expect(opener).toBeFocused()
    expect(scopes).toEqual(['others'])

    response.release()
    await expect(page.getByRole('status').filter({ hasText: 'Other sessions were revoked.' })).toBeVisible()
    await expect(page).toHaveURL(/\/profile$/)
    expect(scopes).toEqual(['others'])
  } finally {
    response.release()
  }
})

test('navigation retains the request lock and localized recovery handles a late rejection', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('erental-locale', 'fil'))
  await page.clock.install()
  const response = gate()
  const scopes = await mockLogout(page, async (route, attempt) => {
    if (attempt === 1) {
      await response.pending
      await apiError(route, 'Synthetic late denial', 403)
    } else {
      await json(route, {})
    }
  })

  try {
    await page.goto('/help')
    const openAccount = page.getByRole('main').getByRole('link', { name: 'Account at mga kagustuhan' })
    await openAccount.click()
    const opener = page.getByRole('button', { name: 'Mag-sign out sa ibang device' })
    const dialog = page.getByRole('dialog')
    const accept = dialog.getByRole('button', { name: 'Kumpirmahin ang pag-sign out' })
    await opener.click()
    await accept.click()
    await expect.poll(() => scopes).toEqual(['others'])

    await page.goBack()
    await expect(page).toHaveURL(/\/help$/)
    await page.clock.fastForward(15_100)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await openAccount.click()
    await opener.click()
    await expect(dialog.getByRole('alert')).toHaveText('Wala pang kumpirmasyon. Maaari mo pa ring gamitin ang eRental habang hinihintay ang resulta.')
    await expect(accept).toBeDisabled()
    expect(scopes).toEqual(['others'])

    response.release()
    await expect(page.getByRole('alert')).toHaveText('Hindi mabawi ang ibang mga session. Subukang muli.')
    await expect(dialog).toHaveCount(0)
    await expect(opener).toBeFocused()
    await opener.click()
    await accept.click()
    await expect(page.getByRole('status').filter({ hasText: 'Binawi ang ibang mga session.' })).toBeVisible()
    await expect(page).toHaveURL(/\/profile#account-settings$/)
    expect(scopes).toEqual(['others', 'others'])
  } finally {
    response.release()
  }
})
