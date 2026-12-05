import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { after, before, beforeEach, test } from 'node:test'
import { asUser, disposableDatabase, literal, read, uuid } from './helpers/disposable-database.js'
import { applyLeaseChain } from './helpers/lease-chain.js'

const db = disposableDatabase('erental_transactional_email')
const owner = uuid(1)
const renter = uuid(2)
const admin = uuid(3)
const ownerAddress = 'verified-owner@example.test'
const renterAddress = 'verified-renter@example.test'
const outbox = 'erental_events.transactional_email_outbox'
const settings = 'erental_events.transactional_email_settings'
const migration = '20261204095217_transactional_email_outbox.sql'
const beforeSecureRentals = '20261201085417_rental_availability_history.sql'
let legacyBooking
const user = (actor, statement) => db.query(asUser(actor, statement))
const service = statement => db.query(asUser(null, statement, 'service_role'))
const setMode = mode => db.query(`UPDATE ${settings} SET mode=${literal(mode)}`)
const saveSql = (mask, revision = 0, enabled = true, locale = 'en') =>
  `SELECT public.save_notification_delivery_preferences(${mask},${revision},${enabled},${literal(locale)})`
const save = (actor, mask, revision, enabled, locale) => user(actor, saveSql(mask, revision, enabled, locale)).then(JSON.parse)
const claimSql = (mode = 'mock', count = 5) => `SELECT public.claim_transactional_email_batch(${literal(mode)},${count})`
const claim = (mode, count) => service(claimSql(mode, count)).then(JSON.parse)
const claimArgs = job => `${literal(job.id)},${literal(job.claim_token)}`
const prepareSql = (job, mode = 'mock') => `SELECT public.prepare_transactional_email(${claimArgs(job)},${literal(mode)})`
const prepare = (job, mode) => service(prepareSql(job, mode)).then(rows => rows ? JSON.parse(rows) : null)
const finish = (job, outcome, error = null, provider = null, delay = 'null') =>
  service(`SELECT public.finish_transactional_email(${claimArgs(job)},${literal(outcome)},${literal(error)},${literal(provider)},${delay})`)
const state = job => db.query(`SELECT state,coalesce(error_code,''),attempt_count FROM ${outbox} WHERE id=${literal(job.id)}`)
const countJobs = () => db.query(`SELECT count(*) FROM ${outbox}`)
const makeDue = job => db.query(`UPDATE ${outbox} SET next_attempt_at=clock_timestamp() WHERE id=${literal(job.id)}`)
const expireLease = job => db.query(`UPDATE ${outbox} SET lease_expires_at=clock_timestamp() WHERE id=${literal(job.id)}`)

async function resetConsent(mask = 2) {
  await db.query('DELETE FROM public.notifications; DELETE FROM public.notification_preferences')
  await save(owner, mask)
}

async function requestBooking(number) {
  const id = uuid(number)
  await db.query(`INSERT INTO public.listings(id,owner_id,category_id,title,description,price,price_period,location_text)
    SELECT '${id}','${owner}',id,'Synthetic email rental','Isolated outbox fixture',1000,'day','Iligan City'
    FROM public.categories WHERE slug='other'`)
  return user(renter, `INSERT INTO public.bookings(listing_id,renter_id,start_date,end_date)
    VALUES ('${id}','${renter}',current_date+10,current_date+12) RETURNING id`)
}

async function onlyClaim(mode) {
  const jobs = await claim(mode)
  assert.equal(jobs.length, 1)
  return jobs[0]
}

before(async () => {
  await db.start()
  await applyLeaseChain(db.query, beforeSecureRentals)
  await db.query(`
    ALTER TABLE auth.users ADD COLUMN is_anonymous boolean DEFAULT false,
      ADD COLUMN deleted_at timestamptz, ADD COLUMN banned_until timestamptz, ADD COLUMN email_change text;
    INSERT INTO auth.users(id,email,email_confirmed_at) VALUES
      ('${owner}','${ownerAddress}',now()), ('${renter}','${renterAddress}',now()), ('${admin}','admin@example.test',now());
    UPDATE public.profiles SET verified_kind='identity',verified_at=now();
    INSERT INTO public.admin_users(user_id) VALUES ('${admin}');
  `)
  legacyBooking = await requestBooking(99)
  await user(owner, `UPDATE public.bookings SET status='accepted' WHERE id='${legacyBooking}'`)
  const remaining = readdirSync(new URL('../../supabase/migrations', import.meta.url)).filter(name =>
    /^\d{14}_.+\.sql$/.test(name) && name > beforeSecureRentals).sort()
  const outboxIndex = remaining.indexOf(migration)
  for (const name of remaining.slice(0, outboxIndex)) {
    await db.query('SET search_path = public, extensions;\n' + read(`supabase/migrations/${name}`))
  }
  await user(owner, 'SELECT public.save_notification_preferences(2,0)')
  await requestBooking(100)
  assert.equal(await db.query('SELECT count(*) FROM erental_events.notification_delivery_previews'), '1')
  for (const name of remaining.slice(outboxIndex)) {
    await db.query('SET search_path = public, extensions;\n' + read(`supabase/migrations/${name}`))
  }
})
after(db.stop)

beforeEach(async () => {
  await setMode('disabled')
  await db.query(`UPDATE auth.users SET email='${ownerAddress}', is_anonymous=false, banned_until=null,
    deleted_at=null, email_change=null, email_confirmed_at=clock_timestamp() WHERE id='${owner}';
    DELETE FROM erental_events.account_suspensions WHERE user_id='${owner}'`)
})

test('default opt-out and activation never convert a historical notification or legacy preview into an email', async () => {
  assert.equal(await user(owner, 'SELECT email_mask,revision,email_delivery_enabled,email_locale FROM public.notification_preferences'), '2|1|f|en')
  assert.equal(await countJobs(), '0')
  assert.deepEqual(await claim(), [])
  await setMode('mock')
  await requestBooking(101)
  assert.equal(await db.query('SELECT count(*) FROM erental_events.notification_delivery_previews'), '2')
  assert.equal(await countJobs(), '0')
  assert.deepEqual(await save(owner, 2, 1, true, 'fil'), { email_mask: 2, revision: 2, email_delivery_enabled: true, email_locale: 'fil' })
  assert.equal(await countJobs(), '0')
  await setMode('disabled')
  await requestBooking(102)
  assert.equal(await countJobs(), '0')
  await setMode('mock')
  await requestBooking(103)
  const job = await onlyClaim()
  assert.deepEqual(Object.keys(job).sort(), ['claim_token', 'id'])
  assert.equal(await finish(job, 'accepted', null, uuid(200)), 'unavailable')
  assert.equal(await prepare({ ...job, claim_token: uuid(999) }), null)
  const prepared = await prepare(job)
  assert.deepEqual(Object.keys(prepared).sort(), ['entity_id', 'locale', 'recipient', 'recipient_role', 'template'])
  assert.equal(prepared.recipient, null)
  assert.equal(prepared.locale, 'fil')
  assert.equal(prepared.template, 'booking_requested')
  assert.equal(await prepare(job), null)
  assert.equal(await finish(job, 'accepted', null, uuid(200)), 'accepted')
  assert.equal(await state(job), 'accepted||1')
  assert.equal(await finish(job, 'failed', 'provider_rejected'), 'unavailable')

  const legacySave = (mask, revision) => user(owner, `SELECT public.save_notification_preferences(${mask},${revision})`).then(JSON.parse)
  assert.deepEqual(await legacySave(2, 2), { email_mask: 2, revision: 2 })
  await assert.rejects(legacySave(1, 2), /Use the current notification preferences/)
  assert.equal(await user(owner, 'SELECT email_mask,revision,email_delivery_enabled,email_locale FROM public.notification_preferences'), '2|2|t|fil')
  await save(owner, 2, 2, false, 'fil')
  assert.deepEqual(await legacySave(1, 3), { email_mask: 1, revision: 4 })
  assert.equal(await user(owner, 'SELECT email_mask,revision,email_delivery_enabled,email_locale FROM public.notification_preferences'), '1|4|f|fil')
})

test('each preference revision, category and recipient authorization are enforced with participant grants', async () => {
  await resetConsent()
  const next = await save(owner, 1, 1)
  assert.equal(next.revision, 2)
  await assert.rejects(save(owner, 2, 1), /Preferences changed/)
  await assert.rejects(save(owner, 64, 2), /Invalid notification preferences/)
  assert.equal(await user(renter, 'SELECT count(*) FROM public.notification_preferences'), '0')
  await setMode('mock')
  const unmatched = await requestBooking(104)
  assert.deepEqual(await claim(), [])
  await save(owner, 2, 2)
  const matched = await requestBooking(105)
  assert.equal(await db.query(`SELECT count(*) FROM ${outbox} e JOIN public.notifications n ON n.id=e.notification_id
    WHERE n.entity_id='${unmatched}'`), '0')
  await db.query(`SELECT erental_events.emit('${owner}','owner','booking_requested','${matched}','${matched}')`)
  const job = await onlyClaim()
  await save(owner, 1, 3)
  assert.deepEqual(await prepare(job), { suppressed: true })
  assert.equal(await state(job), 'suppressed|preference_changed|0')
  await save(owner, 2, 4)
  assert.deepEqual(await claim(), [])

  for (const role of ['anon', 'authenticated']) {
    const invoke = statement => db.query(asUser(owner, statement, role))
    for (const statement of [claimSql(), prepareSql(job), `SELECT public.finish_transactional_email(${claimArgs(job)},'unknown')`,
      `SELECT * FROM ${outbox}`, `UPDATE ${settings} SET mode='real'`, 'SELECT email FROM auth.users']) {
      await assert.rejects(invoke(statement), /permission denied/)
    }
  }
  await assert.rejects(service(`SELECT * FROM ${outbox}`), /permission denied/)
  await assert.rejects(service(saveSql(1)), /permission denied/)
  await assert.rejects(db.query(asUser(null, saveSql(2), 'authenticated')), /Sign in/)
})

test('the dispatch check rejects changed addresses, reconfirmed accounts, unverified addresses and suspended members', async () => {
  await resetConsent()
  await setMode('real')
  await requestBooking(106)
  const approved = await onlyClaim('real')
  assert.deepEqual(Object.keys(approved).sort(), ['claim_token', 'id'])
  assert.equal((await prepare(approved, 'real')).recipient, ownerAddress)
  assert.equal(await finish(approved, 'accepted', null, uuid(201)), 'accepted')
  const accountChanges = [
    `UPDATE auth.users SET email='replacement@example.test' WHERE id='${owner}'`,
    `UPDATE auth.users SET email_confirmed_at=clock_timestamp() WHERE id='${owner}'`,
    `UPDATE auth.users SET email_confirmed_at=null WHERE id='${owner}'`,
    `UPDATE auth.users SET email_change='pending@example.test' WHERE id='${owner}'`,
    `UPDATE auth.users SET banned_until=clock_timestamp()+interval '1 day' WHERE id='${owner}'`,
    asUser(admin, `SELECT public.admin_account_action('${owner}','suspend','Synthetic email eligibility test')`),
  ]
  for (const [index, change] of accountChanges.entries()) {
    await requestBooking(110 + index)
    const job = await onlyClaim('real')
    await db.query(change)
    assert.deepEqual(await prepare(job, 'real'), { suppressed: true })
    assert.equal(await state(job), 'suppressed|recipient_unavailable|0')
    if (index === 2) {
      await requestBooking(120)
      assert.deepEqual(await claim('real'), [])
    }
    await db.query(`UPDATE auth.users SET email='${ownerAddress}',email_confirmed_at=clock_timestamp(),banned_until=null,email_change=null
      WHERE id='${owner}'; DELETE FROM erental_events.account_suspensions WHERE user_id='${owner}'`)
  }
  await setMode('mock')
  await db.query(`UPDATE auth.users SET email='verified@outside.invalid' WHERE id='${owner}'`)
  await requestBooking(121)
  assert.deepEqual(await claim(), [])
})

test('obsolete booking events and job generations are suppressed, and actual simulated payment emitters queue', async () => {
  await resetConsent(34)
  await setMode('mock')
  const booking = await requestBooking(130)
  const obsolete = await onlyClaim()
  await user(owner, `UPDATE public.bookings SET status='accepted' WHERE id='${booking}'`)
  assert.deepEqual(await prepare(obsolete), { suppressed: true })
  assert.equal(await state(obsolete), 'suppressed|event_obsolete|0')
  await user(renter, `SELECT count(*) FROM public.simulate_payment('${legacyBooking}')`)
  const payment = await onlyClaim()
  assert.equal((await prepare(payment)).template, 'simulated_payment_recorded')
  assert.equal(await finish(payment, 'accepted', null, uuid(202)), 'accepted')

  await requestBooking(131)
  const claimed = await onlyClaim()
  await requestBooking(132)
  await setMode('disabled')
  assert.deepEqual(await claim(), [])
  assert.deepEqual(await prepare(claimed), { suppressed: true })
  assert.equal(await state(claimed), 'suppressed|delivery_disabled|0')
  await setMode('mock')
  assert.deepEqual(await claim(), [])
  assert.equal(await db.query(`SELECT count(*) FROM ${outbox} WHERE error_code='delivery_disabled'`), '2')
})

test('workers claim separate rows and an expired dispatched claim becomes unknown instead of replaying', async () => {
  await resetConsent()
  await setMode('mock')
  await requestBooking(140)
  await requestBooking(141)
  let second
  await db.withHeldTransaction(asUser(null, claimSql('mock', 1), 'service_role'), async release => {
    second = await onlyClaim()
    await release()
  })
  assert.deepEqual(await claim(), [])
  const first = JSON.parse(await db.query(`SELECT jsonb_build_object('id',id,'claim_token',claim_token) FROM ${outbox}
    WHERE state='processing' AND id<>${literal(second.id)}`))
  await expireLease(first)
  const reclaimed = await onlyClaim()
  assert.equal(reclaimed.id, first.id)
  assert.notEqual(reclaimed.claim_token, first.claim_token)
  assert.equal(await prepare(first), null)
  assert.ok(await prepare(reclaimed))
  await expireLease(reclaimed)
  assert.equal(await finish(reclaimed, 'accepted', null, uuid(203)), 'unavailable')
  assert.deepEqual(await claim(), [])
  assert.equal(await state(reclaimed), 'unknown|lease_expired|1')
  assert.ok(await prepare(second))
  assert.equal(await finish(second, 'unknown', 'request_unknown'), 'unknown')
  assert.deepEqual(await claim(), [])
})

test('parallel preference revocation or a source mutation cannot dispatch a stale leased job', async () => {
  await resetConsent()
  await setMode('mock')
  await requestBooking(150)
  const optedOut = await onlyClaim()
  assert.equal(await db.race(asUser(owner, saveSql(2, 1, false)),
    asUser(null, prepareSql(optedOut), 'service_role')), null)
  assert.equal(await state(optedOut), 'suppressed|preference_changed|0')
  await save(owner, 2, 2)

  const booking = await requestBooking(151)
  const changing = await onlyClaim()
  await db.withHeldTransaction(asUser(owner, `UPDATE public.bookings SET status='accepted' WHERE id='${booking}'`), async release => {
    assert.deepEqual(await prepare(changing), { deferred: true })
    assert.equal(await state(changing), 'retry_scheduled||0')
    await release()
  })
  await makeDue(changing)
  const next = await onlyClaim()
  assert.deepEqual(await prepare(next), { suppressed: true })
  assert.equal(await state(next), 'suppressed|event_obsolete|0')

  await requestBooking(152)
  const duplicate = await onlyClaim()
  assert.equal(await db.race(asUser(null, prepareSql(duplicate), 'service_role'),
    asUser(null, prepareSql(duplicate), 'service_role')), null)
  assert.equal(await state(duplicate), 'processing||1')
  assert.equal(await finish(duplicate, 'failed', 'provider_rejected'), 'failed')
})

test('retry backoff honors provider timing, bounds attempts and expires queued work', async () => {
  await resetConsent()
  await setMode('mock')
  await requestBooking(160)
  let job = await onlyClaim()
  for (const [index, error] of ['rate_limited', 'provider_temporary', 'rate_limited'].entries()) {
    assert.ok(await prepare(job))
    if (index === 0) await assert.rejects(finish(job, 'unknown', 'private recipient details'), /Invalid email outcome/)
    assert.equal(await finish(job, 'retry', error, null, index === 0 ? 220 : 'null'), index < 2 ? 'retry_scheduled' : 'failed')
    if (index < 2) {
      assert.equal(await db.query(`SELECT extract(epoch FROM next_attempt_at-updated_at) >= ${index === 0 ? 220 : 240}
        FROM ${outbox} WHERE id=${literal(job.id)}`), 't')
      assert.deepEqual(await claim(), [])
      await makeDue(job)
      job = await onlyClaim()
    }
  }
  assert.equal(await state(job), 'failed|retry_exhausted|3')
  await requestBooking(161)
  const old = await onlyClaim()
  await db.query(`UPDATE ${outbox} SET expires_at=clock_timestamp() WHERE id=${literal(old.id)}`)
  assert.deepEqual(await prepare(old), { suppressed: true })
  assert.equal(await state(old), 'suppressed|queue_expired|0')
})
