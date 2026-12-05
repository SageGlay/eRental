import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createEmailHandler, resendTransport } from '../../supabase/functions/erental-transactional-email/worker.mjs'
import { escapeHtml, renderEmail } from '../../supabase/functions/erental-transactional-email/templates.mjs'
import { notificationDisplay } from '../../src/lib/notifications.js'
import { notificationEventCopy } from '../../src/lib/notificationCopy.js'

const id = '00000000-0000-4000-8000-000000000001'
const token = 'synthetic-email-worker-token-for-tests'
const job = { id, claim_token: id }
const mail = { template: 'booking_requested', recipient_role: 'owner', entity_id: id, locale: 'en', recipient: 'verified@example.test' }
const request = (body, secret = token, method = 'POST') => new Request('https://worker.example.test', {
  method, headers: { 'x-erental-email-worker-token': secret }, body,
})

function makeWorker(mode, options = {}) {
  const calls = []
  const rpc = async (name, args) => {
    calls.push([name, args])
    if (name === 'claim_transactional_email_batch') return [job]
    if (name === 'prepare_transactional_email') return mail
    if (name === 'finish_transactional_email') return args.p_outcome
    throw Error('unexpected RPC')
  }
  return { handler: createEmailHandler({ mode, token, rpc, ...options }), calls }
}

test('disabled, invalid and unapproved delivery modes stop before any worker RPC', async () => {
  for (const mode of [undefined, 'disabled', 'typo', 'provider_test', 'real']) {
    const { handler, calls } = makeWorker(mode)
    const result = await handler(request())
    assert.equal(result.status, mode === 'provider_test' || mode === 'real' ? 503 : 200)
    assert.deepEqual(calls, [])
  }
})

test('worker rejects unauthorized invocations and caller-supplied recipient input', async () => {
  const { handler, calls } = makeWorker('mock')
  assert.equal((await handler(request(undefined, 'short-token'))).status, 403)
  assert.equal((await handler(request('{"recipient":"other@example.test"}'))).status, 400)
  assert.equal((await handler(request(undefined, token, 'GET'))).status, 405)
  assert.deepEqual(calls, [])
})

test('mock worker prepares each claimed job immediately before accepting it without network access', async () => {
  const { handler, calls } = makeWorker('mock', { fetcher: async () => assert.fail('unexpected HTTP call') })
  const result = await handler(request('{}'))
  assert.equal(result.status, 200)
  assert.deepEqual(await result.json(), { mode: 'mock', claimed: 1, outcomes: { accepted: 1 } })
  assert.deepEqual(calls.map(([name]) => name), ['claim_transactional_email_batch', 'prepare_transactional_email', 'finish_transactional_email'])
  assert.equal(calls[2][1].p_provider_id, id)
  assert.equal(calls[2][1].p_outcome, 'accepted')
})

test('a suppressed or deferred preparation never reaches the provider or records a provider outcome', async () => {
  const jobs = [1, 2, 3].map(number => ({ ...job, id: id.replace(/1$/, number) }))
  const preparations = [{ suppressed: true }, { deferred: true }, null]
  const handler = createEmailHandler({
    mode: 'mock', token,
    rpc: async name => {
      if (name === 'claim_transactional_email_batch') return jobs
      if (name === 'prepare_transactional_email') return preparations.shift()
      assert.fail('unexpected completion call')
    },
    fetcher: async () => assert.fail('unexpected HTTP call'),
  })
  assert.deepEqual(await (await handler(request())).json(),
    { mode: 'mock', claimed: 3, outcomes: { suppressed: 1, retry_scheduled: 1, unavailable: 1 } })
})

test('approved real mode delegates only the authorized, prepared address and uses the configured site', async () => {
  const outbound = []
  const options = {
    apiKey: 'synthetic-api-key', realApproved: 'yes', fromAddress: 'notify@example.test',
    fetcher: async (url, init) => {
      outbound.push(JSON.parse(init.body))
      return Response.json({ id })
    },
  }
  for (const siteOrigin of [undefined, 'http://app.example.test', 'https://app.example.test/elsewhere', 'https://user@app.example.test']) {
    const { handler, calls } = makeWorker('real', { ...options, siteOrigin })
    assert.equal((await handler(request())).status, 503)
    assert.deepEqual(calls, [])
  }
  const { handler } = makeWorker('real', { ...options, siteOrigin: 'https://app.example.test' })
  const response = await handler(request())
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { mode: 'real', claimed: 1, outcomes: { accepted: 1 } })
  assert.deepEqual(outbound[0].to, ['verified@example.test'])
  assert.match(outbound[0].text, /https:\/\/app\.example\.test\/bookings\?tab=incoming#booking-/)
  assert.match(outbound[0].text, /https:\/\/app\.example\.test\/notifications#notification-preferences/)
})

test('controlled provider testing uses a fixed synthetic recipient and unrelated sample data', async () => {
  const outbound = []
  const { handler } = makeWorker('provider_test', {
    providerTestApproved: 'yes', apiKey: 'synthetic-api-key', fetcher: async (url, init) => {
      outbound.push({ url, init })
      return Response.json({ id })
    },
  })
  assert.equal((await handler(request())).status, 200)
  const [{ url, init }] = outbound
  const payload = JSON.parse(init.body)
  assert.equal(url, 'https://api.resend.com/emails')
  assert.deepEqual(payload.to, ['delivered@resend.dev'])
  assert.match(payload.subject, /^eRental test/)
  assert.doesNotMatch(init.body, /verified@example\.test|00000000-0000-4000-8000-000000000001/)
  assert.equal(init.headers['Idempotency-Key'], `erental-transactional-v1/${id}`)
})

test('Resend outcomes distinguish backoff, explicit rejection, ambiguity and provider acceptance', async () => {
  const check = (fetcher) => resendTransport({ apiKey: 'test', jobId: id, payload: {}, fetcher, now: () => 0 })
  assert.deepEqual(await check(async () => Response.json({}, { status: 429, headers: { 'Retry-After': '120' } })), { outcome: 'retry', code: 'rate_limited', retryAfterSeconds: 120 })
  assert.deepEqual(await check(async () => Response.json({ name: 'application_error' }, { status: 500 })), { outcome: 'retry', code: 'provider_temporary' })
  assert.deepEqual(await check(async () => Response.json({ name: 'api_error' }, { status: 500 })), { outcome: 'retry', code: 'provider_temporary' })
  assert.deepEqual(await check(async () => Response.json({}, { status: 504 })), { outcome: 'unknown', code: 'request_unknown' })
  assert.deepEqual(await check(async () => Response.json({}, { status: 403 })), { outcome: 'failed', code: 'invalid_configuration' })
  assert.deepEqual(await check(async () => Response.json({ private: 'never return this' }, { status: 422 })), { outcome: 'failed', code: 'provider_rejected' })
  assert.deepEqual(await check(async () => Response.json({}, { status: 409 })), { outcome: 'unknown', code: 'idempotency_conflict' })
  assert.deepEqual(await check(async () => { throw Error('recipient@example.test') }), { outcome: 'unknown', code: 'request_unknown' })
  assert.deepEqual(await check(async () => Response.json({ id: 'private response' })), { outcome: 'unknown', code: 'request_unknown' })
  assert.deepEqual(await check(async () => Response.json({ id, private: 'never return this' })), { outcome: 'accepted', providerId: id })
})

test('templates use localized HTML and text, escape content and allow only application-owned links', () => {
  assert.equal(escapeHtml('<a href="x">&\''), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;')
  const rendered = renderEmail({ ...mail, template: 'secure_payment_due_today', recipient_role: 'renter', locale: 'fil' })
  assert.match(rendered.html, /<html lang="fil">/)
  assert.match(rendered.text, /Walang totoong pera/)
  assert.match(rendered.html, new RegExp(`https://erental\\.pages\\.dev/rentals/${id}`))
  assert.doesNotMatch(rendered.html, /verified@example\.test/)
  assert.throws(() => renderEmail({ ...mail, entity_id: '//evil.example.test' }), /Invalid email event/)
  assert.throws(() => renderEmail({ ...mail, template: 'constructor' }), /Invalid email event/)
})

test('the final lease reminder reads correctly on the last day and during the day before', () => {
  for (const [locale, title] of [['en', 'Your lease is near its end date'], ['fil', 'Nalalapit na ang pagtatapos ng lease mo']]) {
    const { subject, text, html } = renderEmail({ ...mail, locale, template: 'lease_expiration_1_day' })
    assert.equal(subject, 'eRental · ' + title)
    assert.ok(text.includes(title))
    assert.ok(html.includes(title))
    assert.doesNotMatch(text, /\b(tomorrow|bukas)\b/i)
  }
})

test('rental-start reminders cover physical handover and continued occupancy in both channels', () => {
  const template = 'rental_handover_evidence_required'
  const notification = notificationDisplay({ event_type: template, recipient_role: 'owner', entity_id: id })
  for (const [locale, phrase] of [['en', 'continued occupancy'], ['fil', 'pagpapatuloy ng paninirahan']]) {
    const email = renderEmail({ ...mail, locale, template })
    const copy = notificationEventCopy(locale, template, notification)
    assert.ok(email.text.includes(phrase))
    assert.ok(copy.description.includes(phrase))
  }
})
