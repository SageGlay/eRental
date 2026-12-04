import { isEventId, parseSiteOrigin, renderEmail, renderProviderTestEmail } from './templates.mjs'

const modes = ['mock', 'provider_test', 'real']
const finalStates = ['accepted', 'failed', 'retry_scheduled', 'suppressed', 'unknown', 'unavailable']
const providerUrl = 'https://api.resend.com/emails'
const formatAddress = value => typeof value === 'string' && value.length <= 254 && /^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/u.test(value)
const unknown = code => ({ outcome: 'unknown', code })

function parseRetryAfter(value, now) {
  if (!value) return undefined
  const delay = /^\d+$/.test(value) ? Number(value) : Math.ceil((Date.parse(value) - now()) / 1000)
  if (Number.isNaN(delay)) return undefined
  // The database fails retries that cannot occur during the 12-hour queue lifetime.
  return Math.min(86400, Math.max(0, delay))
}

export async function resendTransport({ apiKey, jobId, payload, fetcher = fetch, now = Date.now }) {
  let response
  try {
    response = await fetcher(providerUrl, {
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': `erental-transactional-v1/${jobId}` },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8_000),
    })
  } catch {
    return unknown('request_unknown')
  }
  if (response.ok) {
    const result = await response.json().catch(() => null)
    return isEventId(result?.id) ? { outcome: 'accepted', providerId: result.id } : unknown('request_unknown')
  }
  if (response.status === 429) return { outcome: 'retry', code: 'rate_limited', retryAfterSeconds: parseRetryAfter(response.headers.get('retry-after'), now) }
  if ([500, 503].includes(response.status)) {
    const result = await response.json().catch(() => null)
    if (['api_error', 'application_error', 'internal_server_error'].includes(result?.name)) {
      return { outcome: 'retry', code: 'provider_temporary' }
    }
  }
  if (response.status === 409) return unknown('idempotency_conflict')
  if ([400, 404, 405, 422].includes(response.status)) return { outcome: 'failed', code: 'provider_rejected' }
  if ([401, 403].includes(response.status)) return { outcome: 'failed', code: 'invalid_configuration' }
  // A timeout or generic gateway failure may have occurred after provider acceptance.
  return unknown('request_unknown')
}

async function authorized(expected, supplied) {
  if (typeof expected !== 'string' || expected.length < 32 || expected.length > 128 || supplied?.length !== expected.length) return false
  const encoder = new TextEncoder()
  const digests = await Promise.all([expected, supplied].map(token => crypto.subtle.digest('SHA-256', encoder.encode(token))))
  const [left, right] = digests.map(value => new Uint8Array(value))
  let difference = 0
  for (let index = 0; index < left.length; index += 1) difference |= left[index] ^ right[index]
  return difference === 0
}

const reply = (status, data) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } })

export function createEmailHandler({ mode, token, rpc, apiKey, fromAddress, siteOrigin, providerTestApproved, realApproved, fetcher = fetch }) {
  const activeMode = modes.includes(mode) ? mode : 'disabled'
  const appOrigin = parseSiteOrigin(siteOrigin)
  async function deliver(job, prepared) {
    if (activeMode === 'mock') {
      try { renderEmail(prepared) } catch { return { outcome: 'failed', code: 'invalid_template' } }
      return { outcome: 'accepted', providerId: job.id }
    }
    if (activeMode === 'provider_test') {
      return resendTransport({ apiKey, jobId: job.id, fetcher, payload: {
        ...renderProviderTestEmail(), from: 'eRental <onboarding@resend.dev>', to: ['delivered@resend.dev'],
      } })
    }
    let content
    try { content = renderEmail(prepared, appOrigin) } catch { return { outcome: 'failed', code: 'invalid_template' } }
    if (!formatAddress(prepared.recipient)) return { outcome: 'failed', code: 'invalid_configuration' }
    return resendTransport({ apiKey, jobId: job.id, fetcher, payload: { ...content, from: `eRental <${fromAddress}>`, to: [prepared.recipient] } })
  }

  return async function handle(request) {
    if (request.method !== 'POST') return reply(405, { error: 'method_not_allowed' })
    if (!await authorized(token, request.headers.get('x-erental-email-worker-token'))) return reply(403, { error: 'forbidden' })
    // The endpoint processes database-approved jobs only. It has no recipient or message inputs.
    let body
    try { body = await request.text() } catch { return reply(400, { error: 'invalid_body' }) }
    if (body !== '' && body !== '{}') return reply(400, { error: 'invalid_body' })
    if (activeMode === 'disabled') return reply(200, { mode: activeMode, claimed: 0, outcomes: {} })
    if (typeof rpc !== 'function' || (activeMode !== 'mock' && (!apiKey?.trim()
      || (activeMode === 'provider_test' && providerTestApproved !== 'yes')
      || (activeMode === 'real' && (realApproved !== 'yes' || !appOrigin
        || !formatAddress(fromAddress) || /@(?:[^@]+\.)?resend\.dev$/i.test(fromAddress)))))) {
      return reply(503, { mode: activeMode, error: 'worker_not_configured' })
    }

    try {
      const jobs = await rpc('claim_transactional_email_batch', { p_mode: activeMode, p_limit: 5 })
      if (!Array.isArray(jobs) || jobs.length > 5) throw Error('Invalid email claim')
      const outcomes = {}
      for (const job of jobs) {
        if (!isEventId(job.id) || !isEventId(job.claim_token)) throw Error('Invalid email claim')
        const claim = { p_id: job.id, p_claim_token: job.claim_token }
        const prepared = await rpc('prepare_transactional_email', { ...claim, p_mode: activeMode })
        let state = 'unavailable'
        if (prepared?.suppressed) state = 'suppressed'
        else if (prepared?.deferred) state = 'retry_scheduled'
        else if (prepared) {
          const result = await deliver(job, prepared)
          state = await rpc('finish_transactional_email', { ...claim, p_outcome: result.outcome,
            p_error_code: result.code ?? null, p_provider_id: result.providerId ?? null,
            p_retry_after_seconds: result.retryAfterSeconds ?? null })
        }
        if (!finalStates.includes(state)) throw Error('Invalid email outcome')
        outcomes[state] = (outcomes[state] ?? 0) + 1
      }
      return reply(200, { mode: activeMode, claimed: jobs.length, outcomes })
    } catch {
      // API and transport error objects can include sensitive data. Return the class only.
      return reply(503, { mode: activeMode, error: 'worker_unavailable' })
    }
  }
}
