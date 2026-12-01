import test from 'node:test'
import assert from 'node:assert/strict'
import { privateFetch, recoveryFetch } from '../../src/lib/privateFetch.js'
import { validateSupabaseConfig } from '../../src/lib/supabaseConfig.js'

const settings = url => ({ VITE_SUPABASE_URL: url, VITE_SUPABASE_ANON_KEY: 'sb_publishable_browser_fixture' })

test('remote project URLs require HTTPS', () => {
  assert.ok(validateSupabaseConfig(settings('http://project.supabase.co')).error)
  assert.ok(validateSupabaseConfig(settings('http://localhost.evil.test')).error)
  assert.ok(validateSupabaseConfig(settings('http://192.168.1.20:54321')).error)
  assert.equal(validateSupabaseConfig(settings('https://project.supabase.co')).url, 'https://project.supabase.co')
})

test('HTTP loopback remains available for local development', () => {
  for (const host of ['localhost','127.0.0.1','[::1]']) {
    const url = 'http://' + host + ':54321'
    assert.equal(validateSupabaseConfig(settings(url)).url, url)
  }
})

test('transport preserves request fields while overriding unsafe cache settings', async () => {
  const controller = new AbortController()
  const request = new Request('https://project.supabase.co/rest/v1/bookings', { method: 'POST', body: '{}', signal: controller.signal })
  const headers = { Authorization: 'Bearer fixture' }
  const init = { method: 'POST', body: '{}', headers, credentials: 'omit', cache: 'force-cache', referrerPolicy: 'unsafe-url', signal: controller.signal }
  const result = await privateFetch(request, init, async (input, options) => {
    assert.equal(input, request)
    assert.equal(options.cache, 'no-store')
    assert.equal(options.referrerPolicy, 'no-referrer')
    assert.equal(options.headers, headers)
    assert.equal(options.method, 'POST')
    assert.equal(options.body, '{}')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.signal, controller.signal)
    return 'response'
  })
  assert.equal(result, 'response')
  assert.equal(init.cache, 'force-cache')
})

test('recovery transport preserves caller cancellation and no-store policy', async () => {
  const controller = new AbortController()
  await recoveryFetch('https://project.supabase.co/auth/v1/token', { signal: controller.signal }, async (_, options) => {
    assert.equal(options.cache, 'no-store')
    assert.equal(options.referrerPolicy, 'no-referrer')
    assert.equal(options.signal.aborted, false)
    controller.abort()
    assert.equal(options.signal.aborted, true)
  })
})

test('recovery transport preserves cancellation from a Request object', async () => {
  const controller = new AbortController()
  const request = new Request('https://project.supabase.co/auth/v1/token', { signal: controller.signal })
  await recoveryFetch(request, {}, async (_, options) => {
    controller.abort()
    assert.equal(options.signal.aborted, true)
  })
})
