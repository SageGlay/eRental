import { createHash } from 'node:crypto'
import { git, jsonRequest, release, request, requireCondition, sameList } from './common.mjs'

const supabaseOrigin = 'https://' + release.projectRef + '.supabase.co'
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i

export function deploymentPreview(checks, allowAbsent = false) {
  const relevant = checks.filter(check =>
    check.app?.slug === 'cloudflare-workers-and-pages' && check.name === 'Cloudflare Pages')
  if (allowAbsent && relevant.length === 0) return null
  requireCondition(relevant.length === 1 && relevant[0].conclusion === 'success',
    'The exact main revision needs one successful eRental Cloudflare deployment.')
  const urls = new Set()
  for (const match of (relevant[0].output?.summary ?? '').matchAll(/https:\/\/[a-f0-9]{8,32}\.erental\.pages\.dev(?=['"/\s<]|$)/g)) {
    urls.add(match[0])
  }
  requireCondition(urls.size === 1, 'The successful Cloudflare check did not identify one exact eRental deployment.')
  return [...urls][0]
}

export function siteAssets(html) {
  const js = Array.from(html.matchAll(/<script\b[^>]*\bsrc=["'](\/assets\/[A-Za-z0-9_.-]+\.js)["'][^>]*>/gi),
    match => match[1])
  const css = Array.from(html.matchAll(/<link\b[^>]*\bhref=["'](\/assets\/[A-Za-z0-9_.-]+\.css)["'][^>]*>/gi),
    match => match[1])
  requireCondition(js.length > 0, 'The website did not return the eRental app entry assets.')
  return [...new Set([...js, ...css])].sort()
}

export async function checkLiveSite(api, sha, compatibleBaseline) {
  const commits = git('log', '--first-parent', '--format=%H', '-n', '30', sha).split(/\r?\n/).filter(Boolean)
  let preview = null
  for (const commit of commits) {
    const { check_runs: checks } = await api('/commits/' + commit + '/check-runs?filter=latest&per_page=100')
    const relevant = checks.filter(check =>
      check.app?.slug === 'cloudflare-workers-and-pages' && check.name === 'Cloudflare Pages')
    if (!relevant.length) continue
    preview = deploymentPreview(checks)
    break
  }
  if (!preview) {
    const { check_runs: checks } = await api('/commits/' + compatibleBaseline + '/check-runs?filter=latest&per_page=100')
    preview = deploymentPreview(checks)
  }
  const [live, pinned] = await Promise.all([
    request('Canonical Cloudflare origin', release.productionOrigin + '/'),
    request('Cloudflare deployment for the latest verified main revision', preview + '/'),
  ])
  const assets = siteAssets(await live.text())
  requireCondition(sameList(assets, siteAssets(await pinned.text())),
    'The production origin does not have the same entry assets as the latest verified main deployment.')
  const digest = async (origin, path) => {
    const response = await request('Public Cloudflare entry asset', origin + path)
    return createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex')
  }
  for (const path of assets) {
    const [a, b] = await Promise.all([digest(release.productionOrigin, path), digest(preview, path)])
    requireCondition(a === b, 'Production asset content differs from the verified deployment.')
  }
  return assets
}

export async function legacyAnonKey(management, configured) {
  const keys = configured ? [] : await management('Read public project API key metadata', '/api-keys?reveal=false')
  const token = configured ?? keys.find(key => key.name === 'anon' && key.type === 'legacy')?.api_key
  let claims
  try {
    claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'))
  } catch {
    throw new Error('Provide the public legacy anon JWT for the approved Supabase project.')
  }
  requireCondition(claims.ref === release.projectRef && claims.role === 'anon',
    'The public legacy JWT does not identify the approved project and role.')
  return token
}

export async function verifyPublicApi(anon) {
  const categories = await jsonRequest('Read the public marketplace categories',
    supabaseOrigin + '/rest/v1/categories?select=id&limit=1',
    { headers: { apikey: anon, authorization: 'Bearer ' + anon } })
  requireCondition(Array.isArray(categories), 'The public marketplace API did not return a category list.')
}

export async function verifyWorker(management, anon, workerToken) {
  const deployed = await management('Check deployed worker gateway configuration', '/functions/erental-transactional-email')
  requireCondition(deployed.slug === 'erental-transactional-email' && deployed.status === 'ACTIVE' && deployed.verify_jwt === true,
    'The expected Edge Function is not active with JWT verification.')
  const url = supabaseOrigin + '/functions/v1/erental-transactional-email'
  const body = JSON.stringify({})
  const headers = { 'content-type': 'application/json' }
  await request('Edge gateway denies missing JWT', url, { method: 'POST', headers, body }, [401])
  const auth = { ...headers, apikey: anon, authorization: 'Bearer ' + anon }
  await request('Worker denies missing independent authorization', url, { method: 'POST', headers: auth, body }, [403])
  if (workerToken) {
    const response = await jsonRequest('Check disabled worker mode', url, {
      method: 'POST', headers: { ...auth, 'x-erental-email-worker-token': workerToken }, body,
    })
    requireCondition(response.mode === 'disabled' && response.claimed === 0,
      'The worker did not confirm disabled mode with zero claimed messages.')
  }
  return deployed.version
}

function fixtureInputs(env) {
  let accounts, fixtures
  try {
    accounts = JSON.parse(env.ERENTAL_SMOKE_ACCOUNTS)
    fixtures = JSON.parse(env.ERENTAL_SMOKE_FIXTURES)
  } catch {
    throw new Error('Configure designated smoke accounts and fixed-term fixture IDs in production.')
  }
  requireCondition(['owner', 'renter'].every(role =>
    typeof accounts?.[role]?.email === 'string' && accounts[role].email.length > 0 &&
    typeof accounts[role].password === 'string' && accounts[role].password.length > 0) &&
    accounts.owner.email !== accounts.renter.email && uuid.test(fixtures?.listing_id) && uuid.test(fixtures?.booking_id),
  'The smoke run needs distinct owner and renter accounts and valid fixture IDs.')
  return { accounts, fixtures }
}

export async function smokeProduction(env, anon, upgradedFrontend, assets) {
  const { accounts, fixtures: { listing_id: listing, booking_id: booking } } = fixtureInputs(env)
  for (const path of ['/listings', '/listings/' + listing, '/login', '/notifications', '/rentals/' + booking,
    '/listings/' + listing + '/manage', ...(upgradedFrontend ? ['/dashboard'] : [])]) {
    const response = await request('Production frontend route', release.productionOrigin + path)
    requireCondition(sameList(siteAssets(await response.text()), assets), 'A production route served a different frontend.')
  }

  const headers = token => ({ apikey: anon, authorization: 'Bearer ' + token, 'content-type': 'application/json' })
  const rest = (label, path, token, body) => jsonRequest(label, supabaseOrigin + '/rest/v1/' + path, {
    headers: headers(token), ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
  })
  const visible = await rest('Public listing discovery', 'listings?select=id,status&status=eq.available&id=eq.' + listing, anon)
  requireCondition(Array.isArray(visible) && visible.some(item => item.id === listing), 'The designated listing is not discoverable.')
  const sessions = []
  try {
    for (const role of ['owner', 'renter']) {
      const { email, password } = accounts[role]
      const session = await jsonRequest('Production Auth sign-in', supabaseOrigin + '/auth/v1/token?grant_type=password', {
        method: 'POST', headers: headers(anon), body: JSON.stringify({ email, password }),
      })
      requireCondition(typeof session.access_token === 'string' && uuid.test(session.user?.id),
        'Auth did not return the expected synthetic member session.')
      sessions.push({ id: session.user.id, token: session.access_token, role })
    }
    const [owner, renter] = sessions
    requireCondition(owner.id !== renter.id, 'The designated accounts resolved to the same user.')
    for (const session of sessions) {
      const { id, token, role } = session
      const other = role === 'owner' ? renter.id : owner.id
      const rows = await rest('Participant rental record', 'bookings?select=id,listing_id,owner_id,renter_id,lease_snapshot&id=eq.' + booking, token)
      requireCondition(rows.length === 1 && rows[0].listing_id === listing && rows[0].owner_id === owner.id &&
        rows[0].renter_id === renter.id && rows[0].lease_snapshot, 'The fixed-term rental fixture does not match these participants.')
      const finances = await rest('Participant financial reconciliation', 'rpc/secure_transaction_reconciliation', token, { p_booking: booking })
      requireCondition(finances.balanced === true, 'The designated rental ledger is unreconciled.')
      const notices = await rest('Recipient-scoped notification read', 'notifications?select=id,recipient_id&limit=20', token)
      const denied = await rest('Cross-recipient notification query', 'notifications?select=id&recipient_id=eq.' + other + '&limit=1', token)
      requireCondition(Array.isArray(notices) && notices.every(notice => notice.recipient_id === id) &&
        Array.isArray(denied) && denied.length === 0, 'The notification recipient boundary failed.')
      if (upgradedFrontend) {
        const actions = await rest('Participant Action Center', 'rpc/rental_action_center', token, { p_role: role })
        requireCondition(actions.role === role && Array.isArray(actions.attention) && Array.isArray(actions.upcoming),
          'The Action Center did not return the expected role scope.')
      }
    }
    const ledgerArgs = { p_listing: listing, p_bookings: [booking] }
    const summary = await rest('Owner listing finance summary', 'rpc/listing_payment_summary', owner.token, ledgerArgs)
    requireCondition(summary.listing_id === listing && summary.balanced === true, 'The owner listing finances are not reconciled.')
    await request('Renter denied owner listing finance', supabaseOrigin + '/rest/v1/rpc/listing_payment_summary',
      { method: 'POST', headers: headers(renter.token), body: JSON.stringify(ledgerArgs) }, [403])
    await rest('Read-only fixed-term renewal details', 'rpc/lease_renewal_details', renter.token, { p_booking: booking })
  } finally {
    const signOut = await Promise.allSettled(sessions.map(session => request('Production Auth sign-out',
      supabaseOrigin + '/auth/v1/logout?scope=local', { method: 'POST', headers: headers(session.token) }, [204])))
    requireCondition(signOut.every(result => result.status === 'fulfilled'), 'A synthetic smoke session could not be revoked.')
  }
}
