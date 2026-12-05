import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { applyLeaseChain } from './helpers/lease-chain.js'
import { asUser, disposableDatabase, literal, read, uuid } from './helpers/disposable-database.js'

const db = disposableDatabase('erental_owner_business')
const [owner, renter, outsider, source, otherSource] = [1, 2, 3, 11, 12].map(uuid)
const own = sql => db.query(asUser(owner, sql))
const as = (actor, sql) => db.query(asUser(actor, sql))
const status = (actor, statement) => db.query(asUser(actor, statement, 'anon'))
const json = value => literal(JSON.stringify(value)) + '::jsonb'
const date = offset => `((now() AT TIME ZONE 'Asia/Manila')::date + ${offset})`
const readDraft = id => `SELECT to_jsonb(d) FROM public.owner_listing_drafts d WHERE d.id = '${id}'`
const copy = (id, listing = source) => `SELECT public.copy_owner_listing_to_draft('${id}', '${listing}')`
const save = (id, revision, form, details = {}) =>
  `SELECT public.save_owner_listing_draft('${id}', ${revision}, ${json(form)}, ${json(details)})`
const publish = (id, revision) => `SELECT public.publish_owner_listing_draft('${id}', ${revision})`
const schedule = (start, end, listing = null, view = 'calendar', page = 0) =>
  `SELECT public.owner_portfolio_schedule(${date(start)}, ${date(end)}, ${literal(listing)}, '${view}', ${page})`
const parsed = async (actor, sql) => JSON.parse(await as(actor, sql))

before(async () => {
  await db.start()
  await applyLeaseChain(db.query, '20261204095252_admin_automation_overview.sql')
  await db.query(read('supabase/migrations/20261205090020_owner_listing_drafts.sql'))
  await db.query(read('supabase/migrations/20261205090021_owner_portfolio_schedule.sql'))
  await db.query(`
    INSERT INTO auth.users(id, email) VALUES ('${owner}', 'owner@example.invalid'),
      ('${renter}', 'renter@example.invalid'), ('${outsider}', 'outsider@example.invalid');
    INSERT INTO public.listings(id, owner_id, category_id, title, description, price, price_period, deposit, location_text, details)
      SELECT data.id, data.owner_id, c.id, data.title, 'Synthetic test listing description', 12.25, 'day', 5.00, 'Iligan City',
        '{"brandModel":"Synthetic camera","verification_document":"private-ref","photo_paths":["object"]}'::jsonb
      FROM public.categories c CROSS JOIN (VALUES ('${source}'::uuid, '${owner}'::uuid, 'Owner camera'),
        ('${otherSource}'::uuid, '${outsider}'::uuid, 'Unrelated camera')) data(id, owner_id, title)
      WHERE c.slug = 'electronics-gadgets';
    INSERT INTO public.listing_photos(listing_id, storage_path, sort_order)
      VALUES ('${source}', '${owner}/${source}/public-photo.png', 0);
    GRANT INSERT(id) ON public.bookings TO authenticated;
  `)
})
after(db.stop)

test('a private draft drops unexpected metadata and can resume an interrupted save', async () => {
  const id = uuid(40)
  const form = { title: 'An unfinished private draft' }
  const first = await parsed(owner, save(id, 0, form, { owner_id: outsider }))
  assert.equal(first.revision, 1)
  assert.deepEqual(first.details, {})
  assert.deepEqual(await parsed(owner, save(id, 0, form)), first)
  assert.deepEqual(await parsed(owner, readDraft(id)), first)
  assert.equal(await as(outsider, readDraft(id)), '')
  assert.equal(await status(null, "SELECT count(*) FROM public.listings WHERE id = '" + id + "'"), '0')
  await assert.rejects(status(null, readDraft(id)), /permission denied/)
  await assert.rejects(as(outsider, save(id, 1, form)), /Draft unavailable/)
  await assert.rejects(as(outsider, publish(id, 1)), /Draft unavailable/)
  await assert.rejects(own(save(id, 1, { title: ['invalid'] })), /Invalid listing draft/)
  await assert.rejects(own(publish(id, 1)), /Complete the listing/)
  assert.equal((await parsed(owner, readDraft(id))).published_id, null)
})

test('copy authorization, concurrent changes and idempotent publication preserve source records', async () => {
  const id = uuid(41)
  await assert.rejects(as(outsider, copy(id)), /Listing unavailable/)
  await assert.rejects(status(null, copy(id)), /permission denied/)
  const original = await parsed(owner, copy(id))
  assert.equal(original.revision, 1)
  assert.deepEqual(original.details, { brandModel: 'Synthetic camera' })
  assert.equal(original.form.availability, 'unavailable')
  assert.deepEqual(await parsed(owner, copy(id)), original)
  assert.equal(await own(`SELECT count(*) FROM public.listings WHERE id = '${id}'`), '0')
  const revision = await db.race(
    asUser(owner, save(id, 1, { ...original.form, title: 'Approved copy' }, original.details)),
    asUser(owner, save(id, 1, { ...original.form, title: 'Competing copy' })),
  )
  assert.match(revision.stderr, /draft changed/i)
  await assert.rejects(own(publish(id, 1)), /draft changed/i)
  assert.equal(await db.race(asUser(owner, publish(id, 2)), asUser(owner, publish(id, 2))), null)
  assert.equal(await own(publish(id, 2)), id)
  await assert.rejects(own(save(id, 2, { ...original.form, title: 'Editing a published draft' })), /draft changed/i)
  assert.equal(await own(`SELECT title || ':' || status || ':' || price FROM public.listings WHERE id = '${id}'`),
    'Approved copy:unavailable:12.25')
  assert.equal(await own(`SELECT title || ':' || status FROM public.listings WHERE id = '${source}'`), 'Owner camera:available')
  assert.equal(await db.query(`SELECT count(*) FROM public.listing_photos WHERE listing_id = '${id}'`), '0')
  assert.equal(await db.query(`SELECT count(*) FROM public.listing_photos WHERE listing_id = '${source}'`), '1')
})

test('calendar scopes inclusive owner ranges and marks pending overlap, while history has only a renter display name', async () => {
  const pending = uuid(51)
  const block = uuid(52)
  const otherBlock = uuid(53)
  await as(renter, `INSERT INTO public.bookings(id, listing_id, renter_id, start_date, end_date)
    VALUES ('${pending}', '${source}', '${renter}', ${date(3)}, ${date(5)})`)
  const blocking = (id, listing) => `SELECT public.create_listing_availability_block(
    '${id}', '${listing}', ${date(5)}, ${date(7)}, 'maintenance', 'private maintenance note')`
  await own(blocking(block, source))
  await as(outsider, blocking(otherBlock, otherSource))
  const result = await parsed(owner, schedule(5, 5))
  assert.equal(result.has_more, false)
  assert.deepEqual(result.rows.map(row => row.id), [pending, block])
  assert.equal(result.rows[0].conflict, true)
  assert.equal(result.rows[0].renter_name, null)
  assert.ok(!JSON.stringify(result).includes('private maintenance note'))
  const history = await parsed(owner, schedule(5, 5, source, 'history'))
  assert.deepEqual(history.rows.map(row => row.renter_name), ['renter'])
  assert.ok(!JSON.stringify(history).includes(renter))
  assert.ok(!JSON.stringify(history).includes('@example'))
  assert.deepEqual((await parsed(renter, schedule(3, 7))).rows, [])
  await assert.rejects(as(outsider, schedule(3, 7, source)), /Owner schedule unavailable/)
  await assert.rejects(status(null, schedule(3, 7)), /permission denied/)
  await assert.rejects(own(schedule(0, 366)), /Choose an inclusive date/)
  await assert.rejects(own(schedule(0, 5, null, 'other')), /Choose an inclusive date/)
  await own(`SELECT public.remove_listing_availability_block('${source}', '${block}')`)
  const clear = await parsed(owner, schedule(5, 5))
  assert.equal(clear.rows.length, 1)
  assert.equal(clear.rows[0].conflict, false)
})
