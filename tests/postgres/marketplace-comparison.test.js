import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { asUser, disposableDatabase, literal, read, uuid } from './helpers/disposable-database.js'
import { applyLeaseChain } from './helpers/lease-chain.js'

const db = disposableDatabase('erental_marketplace_comparison')
const [owner, suspendedOwner, admin] = [1, 2, 3].map(uuid)
const [source, samePeriod, differentPeriod, unavailable, moderated, suspended, otherCategory] = [10, 11, 12, 13, 14, 15, 16].map(uuid)
const sql = (query, actor = null, role = actor ? 'authenticated' : 'anon') => db.query(asUser(actor, query, role))
const compare = ids => 'public.marketplace_listing_comparison(ARRAY[' + ids.map(literal).join(',') + ']::uuid[])'

before(async () => {
  await db.start()
  await applyLeaseChain(db.query, '20261204095252_admin_automation_overview.sql')
  await db.query(read('supabase/migrations/20261205090011_marketplace_comparison_and_suggestions.sql'))
  await db.query('INSERT INTO auth.users(id) VALUES ' + [owner, suspendedOwner, admin].map(id => '(' + literal(id) + ')').join(','))
  await db.query('INSERT INTO public.admin_users(user_id) VALUES (' + literal(admin) + ')')
  const fixtures = [
    [source, owner, 'Camera Source', 'day', 0, 'available', false, 'electronics-gadgets'],
    [samePeriod, owner, 'Camera Daily', 'day', null, 'available', false, 'electronics-gadgets'],
    [differentPeriod, owner, 'Camera Weekly', 'week', 100, 'available', false, 'electronics-gadgets'],
    [unavailable, owner, 'Camera Unavailable', 'day', 100, 'unavailable', false, 'electronics-gadgets'],
    [moderated, owner, 'Camera Removed', 'day', 100, 'removed', true, 'electronics-gadgets'],
    [suspended, suspendedOwner, 'Camera Suspended', 'day', 100, 'available', false, 'electronics-gadgets'],
    [otherCategory, owner, 'Camera Case', 'day', null, 'available', false, 'other'],
  ]
  for (const [id, account, title, period, deposit, status, removed, category] of fixtures) {
    await db.query(
      'INSERT INTO public.listings(id,owner_id,category_id,title,description,price,price_period,deposit,location_text,status,removed_by_admin) ' +
      "SELECT " + [id, account].map(literal).join(',') + ",id," + literal(title) + ",'Synthetic fixture description',215.10," +
      literal(period) + ',' + deposit + ",'Fixture-only sensitive text'," + literal(status) + ',' + removed +
      ' FROM public.categories WHERE slug=' + literal(category))
  }
  await db.query('INSERT INTO erental_events.account_suspensions(user_id,actor_id,reason) VALUES (' +
    [suspendedOwner, admin, 'Synthetic fixture suspension'].map(literal).join(',') + ')')
})

after(db.stop)

test('anonymous suggestions are short, scoped, literal, and exclude hidden and paused listings', async () => {
  const get = query => sql("SELECT coalesce(json_agg(x.title ORDER BY x.title),'[]') FROM " + query + ' x').then(JSON.parse)
  assert.deepEqual(await get("public.marketplace_listing_suggestions('Cam',(SELECT id FROM public.categories WHERE slug='electronics-gadgets'))"),
    ['Camera Daily', 'Camera Source', 'Camera Weekly'])
  assert.deepEqual(await get("public.marketplace_listing_suggestions('Cam')"),
    ['Camera Case', 'Camera Daily', 'Camera Source', 'Camera Weekly'])
  assert.deepEqual(await get("public.marketplace_listing_suggestions('Ca%')"), [])
  assert.deepEqual(await get("public.marketplace_listing_suggestions(repeat('C',61))"), [])
  assert.deepEqual(await get("public.marketplace_listing_suggestions('C')"), [])
})

test('comparisons preserve selection order and exclude unauthorized listing data even for admins', async () => {
  const rows = await sql('SELECT json_agg(x) FROM ' + compare([samePeriod, source, unavailable]) + ' x').then(JSON.parse)
  assert.deepEqual(rows.map(row => row.id), [samePeriod, source, unavailable])
  assert.equal(rows[0].deposit, null)
  assert.equal(rows[1].deposit, 0)
  assert.equal(rows[1].price, 215.10)
  assert.equal(rows[2].status, 'unavailable')
  assert(!Object.keys(rows[0]).some(key => ['location_text', 'owner_id', 'address', 'booking_id', 'renter_id'].includes(key)))

  assert.equal(await sql('SELECT count(*) FROM ' + compare([source, samePeriod, differentPeriod, unavailable])), '0')
  assert.equal(await sql('SELECT count(*) FROM ' + compare([source, source, source])), '1')
  assert.equal(await sql('SELECT count(*) FROM ' + compare([moderated, suspended]), admin), '0')
  assert.equal(await sql('SELECT count(*) FROM ' + compare([suspended]), suspendedOwner), '0')
  await assert.rejects(sql('SELECT count(*) FROM ' + compare([source]), null, 'service_role'), /permission denied/)
})

test('similar listings are public, available, same-category and prefer the same rate period', async () => {
  const rows = await sql('SELECT json_agg(x) FROM public.marketplace_similar_listings(' + literal(source) + ') x').then(JSON.parse)
  assert.deepEqual(rows.map(row => row.id), [samePeriod, differentPeriod])
  assert(rows.every(row => row.status === 'available' && !Object.hasOwn(row, 'location_text')))
  assert.equal(await sql('SELECT count(*) FROM public.marketplace_similar_listings(' + literal(suspended) + ')', admin), '0')
})
