import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { applyLeaseChain } from './helpers/lease-chain.js'
import { asUser, disposableDatabase, literal, read, uuid } from './helpers/disposable-database.js'

const db = disposableDatabase('erental_owner_choices')
const [owner, other, renter] = [1, 2, 3].map(uuid)
const revision = 'supabase/migrations/20261206090002_owner_portfolio_listing_choices.sql'

function seed(actor, listings) {
  const rows = listings.map(({ id, title }) => '(' + literal(id) + '::uuid,' + literal(title) + ')')
  return db.query(
    'INSERT INTO public.listings (id, owner_id, category_id, title, description, price, location_text) ' +
    "SELECT v.id, '" + actor + "', c.id, v.title, 'Synthetic catalog fixture', 25, 'Private fixture location' " +
    'FROM (VALUES ' + rows.join(',') + ") v(id, title) CROSS JOIN public.categories c WHERE c.slug='other'",
  )
}

const run = (actor, query, role) => db.query(asUser(actor, query, role))
const choices = (query = '', after = null) =>
  'SELECT public.owner_portfolio_listing_choices(' +
  literal(query) + ',' + literal(after?.title ?? null) + ',' + literal(after?.id ?? null) + ')'
const get = async (...args) => JSON.parse(await run(owner, choices(...args)))

before(async () => {
  await db.start()
  await applyLeaseChain(db.query, '20261205090030_private_support.sql')
  await db.query(
    "INSERT INTO auth.users (id) VALUES ('" + owner + "'),('" + other + "'),('" + renter + "')",
  )
  await seed(other, [{ id: uuid(10), title: 'Foreign listing' }])
  await db.query(read(revision))
})
after(db.stop)

test('options remain complete for 0, 1, 48, 49 and more listings through bounded keysets', async () => {
  assert.deepEqual(await get(), { rows: [], has_more: false })
  const inventory = Array.from({ length: 100 }, (_, index) => ({
    id: uuid(index + 1000),
    title: index === 47 || index === 48 ? 'Camera 048' : 'Camera ' + String(index + 1).padStart(3, '0'),
    can_manage: true,
  }))
  await seed(owner, inventory.slice(0, 1))
  assert.deepEqual(await get(), { rows: inventory.slice(0, 1), has_more: false })
  await seed(owner, inventory.slice(1, 48))
  assert.deepEqual(await get(), { rows: inventory.slice(0, 48), has_more: false })
  await seed(owner, inventory.slice(48, 49))
  const first = await get()
  assert.deepEqual(first, { rows: inventory.slice(0, 48), has_more: true })
  assert.deepEqual(await get('', first.rows.at(-1)), { rows: inventory.slice(48, 49), has_more: false })
  await seed(owner, inventory.slice(49))
  const second = await get('', first.rows.at(-1))
  assert.deepEqual(second, { rows: inventory.slice(48, 96), has_more: true })
  assert.deepEqual(await get('', second.rows.at(-1)), { rows: inventory.slice(96), has_more: false })
  assert.deepEqual(await get('CAMERA 048'), { rows: inventory.slice(47, 49), has_more: false })
  assert.deepEqual(await get('  camera 049  '), { rows: [], has_more: false })
  assert.deepEqual(await get('%_'), { rows: [], has_more: false })
  assert.deepEqual(await get('Foreign listing'), { rows: [], has_more: false })
})

test('owners can select retired listings with their bookings or date blocks, without privilege expansion', async () => {
  const booked = uuid(20)
  const blocked = uuid(21)
  const empty = uuid(22)
  await seed(owner, [
    { id: booked, title: 'Retired booked listing' },
    { id: blocked, title: 'Retired blocked listing' },
    { id: empty, title: 'Retired empty listing' },
  ])
  const day = "(now() AT TIME ZONE 'Asia/Manila')::date + 2"
  await run(renter,
    "INSERT INTO public.bookings (listing_id, renter_id, start_date, end_date) VALUES ('" +
    booked + "','" + renter + "'," + day + ',' + day + ')',
  )
  await run(owner, "SELECT public.create_listing_availability_block('" + uuid(23) + "','" + blocked + "'," +
    day + ',' + day + ",'maintenance','Private fixture note')")
  await run(owner, "UPDATE public.listings SET status='removed' WHERE id IN ('" + booked + "','" + blocked + "','" + empty + "')")

  const result = await get('retired')
  assert.deepEqual(result, { rows: [
    { id: blocked, title: 'Retired blocked listing', can_manage: false },
    { id: booked, title: 'Retired booked listing', can_manage: false },
  ], has_more: false })
  assert.deepEqual(JSON.parse(await run(other, choices('retired'))), { rows: [], has_more: false })
  assert.deepEqual(JSON.parse(await run(renter, choices('retired'))), { rows: [], has_more: false })
  await assert.rejects(run(null, choices(), 'anon'), /permission denied/)
  await assert.rejects(run(null, choices(), 'service_role'), /permission denied/)
  await assert.rejects(run(null, choices()), /Owner listing options unavailable/)
  await assert.rejects(run(owner, choices('a'.repeat(121))), /Invalid listing filter/)
  await assert.rejects(run(owner, choices('', { id: booked })), /Invalid listing filter/)
})
