import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { asUser, disposableDatabase, read, uuid } from './helpers/disposable-database.js'
import { applyLeaseChain } from './helpers/lease-chain.js'

const db = disposableDatabase('erental_date_discovery')
const [owner, renter, otherOwner, reviewer] = [1, 2, 3, 4].map(uuid)
const [accepted, blocked, pending, lease, removed, hidden, otherLease] = [11, 12, 13, 14, 15, 16, 17].map(uuid)
const blockId = uuid(21)
const start = "(now() AT TIME ZONE 'Asia/Manila')::date + 7"
const leaseEnd = `((${start}) + interval '2 months')::date - 1`
const actorQuery = (actor, statement, role) => db.query(asUser(actor, statement, role))
const call = (...args) => `public.search_rental_availability(${args.join(', ')})`
const search = async (...args) => JSON.parse(await actorQuery(null, 'SELECT ' + call(...args), 'anon'))
const ids = ({ items }) => items.map(({ id }) => id)
const forDate = (from, until) => [`p_start => ${from}`, `p_end => ${until}`]

before(async () => {
  await db.start()
  await applyLeaseChain(db.query, '20261204095252_admin_automation_overview.sql')
  await db.query(read('supabase/migrations/20261205090010_marketplace_date_discovery.sql'))
  await db.query(read('supabase/migrations/20261205090012_standard_rental_quote.sql'))
  await db.query(`
    INSERT INTO auth.users(id) VALUES ('${owner}'), ('${renter}'), ('${otherOwner}'), ('${reviewer}');
    UPDATE public.profiles SET verified_kind='identity', verified_at=now();
    INSERT INTO public.admin_users(user_id) VALUES ('${reviewer}');
    INSERT INTO public.listings(id, owner_id, category_id, title, description, price, price_period,
                                deposit, location_text, status, removed_by_admin, created_at)
      SELECT f.id, f.owner_id, c.id, f.title, 'Discovery fixture', 15.14, 'week', 7.25, 'Tibanga',
             f.status, f.removed, '2026-01-01'
        FROM (VALUES
          ('${accepted}'::uuid, '${owner}'::uuid, 'Camera Reserved', 'available', false),
          ('${blocked}', '${owner}', 'Camera Blocked', 'available', false),
          ('${pending}', '${owner}', 'Camera Pending', 'available', false),
          ('${removed}', '${owner}', 'Camera Removed', 'removed', true),
          ('${hidden}', '${otherOwner}', 'Camera Hidden', 'available', false)
        ) f(id, owner_id, title, status, removed)
        CROSS JOIN public.categories c WHERE c.slug='electronics-gadgets';
    INSERT INTO public.listings(id, owner_id, category_id, title, description, price, price_period,
                                deposit, location_text, rental_arrangement, lease_min_months, lease_max_months, details)
      SELECT f.id,'${owner}', c.id, f.title, 'Discoverable property', 1000.05, 'month', 600, 'Tibanga',
             'fixed_term', 2, 4, jsonb_build_object('propertyType', f.property_type, 'privateFixture', 'PRIVATE_FIXTURE')
        FROM (VALUES ('${lease}'::uuid, 'Synthetic apartment', 'Apartment'),
                     ('${otherLease}', 'Synthetic house', 'House')) f(id,title,property_type)
        CROSS JOIN public.categories c WHERE c.slug='residential-properties';
  `)
  const reserveId = await actorQuery(renter, `INSERT INTO public.bookings(listing_id,renter_id,start_date,end_date)
    VALUES ('${accepted}','${renter}',${start},${start}) RETURNING id`)
  await actorQuery(owner, `UPDATE public.bookings SET status='accepted' WHERE id='${reserveId}'`)
  await actorQuery(renter, `INSERT INTO public.bookings(listing_id,renter_id,start_date,end_date)
    VALUES ('${pending}','${renter}',${start},${start})`)
  await actorQuery(owner, `SELECT public.create_listing_availability_block(
    '${blockId}','${blocked}',${start},${start},'maintenance','PRIVATE_FIXTURE')`)
  await actorQuery(reviewer, `SELECT public.admin_account_action('${otherOwner}','suspend','Synthetic discovery isolation')`)
})

after(db.stop)

test('confirmed bookings and owner blocks exclude the inclusive date while pending requests leave it open', async () => {
  const result = await search(...forDate(start, start), "p_query => 'Cam'")
  assert.deepEqual(ids(result), [pending])
  assert.equal(result.items[0].estimated_total_centavos, 2239)
  assert.equal(result.items[0].deposit, 7.25)
  assert.equal(result.total_count, 1)
  assert.deepEqual(ids(await search(...forDate(`(${start}) + 1`, `(${start}) + 1`), "p_query => 'Camera'")), [accepted, blocked, pending])
  const longer = await search(...forDate(`(${start}) + 1`, `(${start}) + 8`), "p_query => 'Camera Pending'")
  assert.equal(longer.items[0].estimated_total_centavos, 3753)

  await actorQuery(owner, `SELECT public.remove_listing_availability_block('${blocked}','${blockId}')`)
  try {
    assert.deepEqual(ids(await search(...forDate(start, start), "p_query => 'Camera'")), [blocked, pending])
  } finally {
    await actorQuery(owner, `SELECT public.create_listing_availability_block(
      '${uuid(22)}','${blocked}',${start},${start},'maintenance','PRIVATE_FIXTURE')`)
  }
})

test('applies fixed-term calendar boundaries and computes the exact charge estimate without private details', async () => {
  assert.deepEqual(ids(await search(...forDate(start, `(${leaseEnd}) - 1`), "p_query => 'Synthetic apartment'")), [])
  const result = await search(...forDate(start, leaseEnd), "p_query => 'Synthetic apartment'")
  assert.deepEqual(ids(result), [lease])
  const quote = JSON.parse(await actorQuery(null, `SELECT public.fixed_term_lease_quote('${lease}',${start},${leaseEnd})`, 'anon'))
  assert.equal(result.items[0].estimated_total_centavos, quote.total_centavos)
  assert.equal(result.items[0].estimated_total_centavos, 260010)
  const publicItemKeys = Object.keys(result.items[0]).sort()
  assert.deepEqual(publicItemKeys, [
    'category_name', 'category_slug', 'cover_path', 'created_at', 'deposit', 'estimated_total_centavos',
    'id', 'location_text', 'price', 'price_period', 'status', 'title',
  ])
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_FIXTURE/)
})

test('paginates deterministically and retains the count on a page exhausted by a changing catalog', async () => {
  const from = `(${start}) + 1`
  const query = [...forDate(from, from), "p_query => 'Camera'", 'p_limit => 1']
  for (const [offset, expected] of [[0, [accepted]], [1, [blocked]], [2, [pending]], [3, []]]) {
    const result = await search(...query, `p_offset => ${offset}`)
    assert.deepEqual(ids(result), expected)
    assert.equal(result.total_count, 3)
  }
})

test('filters only known enumerated category attributes; validates dates and does not expand private access', async () => {
  const category = "(SELECT id FROM public.categories WHERE slug='residential-properties')"
  const result = await search(`p_category => ${category}`, "p_attribute => 'House'")
  assert.deepEqual(ids(result), [otherLease])
  await assert.rejects(search(`p_category => ${category}`, "p_attribute => 'PRIVATE_FIXTURE'"), /supported attribute/)
  await assert.rejects(search("p_attribute => 'House'"), /supported attribute/)
  await assert.rejects(search(`p_start => ${start}`), /date range/)
  await assert.rejects(search(...forDate(start, `(${start}) - 1`)), /date range/)
  await assert.rejects(search(...forDate("'infinity'", "'infinity'")), /date range/)
  await assert.rejects(search("p_query => repeat('a', 121)"), /Invalid rental search filters/)
  assert.equal((await search("p_query => '%'")).total_count, 0)
  await assert.rejects(actorQuery(null, 'SELECT ' + call(), 'service_role'), /permission denied/)
  await assert.rejects(actorQuery(null, 'SELECT * FROM public.listing_availability_blocks', 'anon'), /permission denied/)
})

test('the standard quote returns exact cents for the listed period and rejects blocked and private results', async () => {
  const quote = (id, actor = renter, role = 'authenticated') => actorQuery(actor,
    "SELECT public.standard_rental_quote('" + id + "'," + start + ",(" + start + ") + 7)", role)
  const value = JSON.parse(await quote(pending))
  assert.equal(value.currency, 'PHP')
  assert.equal(value.rental_centavos, 3028)
  assert.equal(value.deposit_centavos, 725)
  assert.equal(value.total_centavos, 3753)
  await assert.rejects(quote(accepted), /Dates unavailable/)
  await assert.rejects(quote(blocked), /Dates unavailable/)
  await assert.rejects(quote(hidden), /Rental quote unavailable/)
  await assert.rejects(quote(lease), /Rental quote unavailable/)
  await assert.rejects(quote(pending, null, 'anon'), /permission denied/)
})
