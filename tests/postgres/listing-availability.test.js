import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { asUser, disposableDatabase, read, uuid } from './helpers/disposable-database.js'

const { start, stop, query, race, withHeldTransaction } = disposableDatabase('erental_listing_availability')
const owner = uuid(1)
const renter = uuid(2)
const other = uuid(3)
const listing = uuid(10)
const pending = uuid(20)
const firstBlock = uuid(30)
const conflictBlock = uuid(31)
const adjacentBlock = uuid(32)
const date = offset => `((now() AT TIME ZONE 'Asia/Manila')::date + ${offset})`

const create = (id, from, through, actor = owner) => asUser(actor, `SELECT public.create_listing_availability_block(
  '${id}', '${listing}', ${date(from)}, ${date(through)}, 'maintenance', 'Private item preparation'
)`)
const remove = (id, actor = owner) => asUser(actor, `SELECT public.remove_listing_availability_block('${listing}', '${id}')`)
const apply = (id, from, through, actor = renter) => asUser(actor, `INSERT INTO public.bookings(id, listing_id, renter_id, start_date, end_date)
  VALUES ('${id}', '${listing}', '${actor}', ${date(from)}, ${date(through)})`)
const accept = id => asUser(owner, `UPDATE public.bookings SET status = 'accepted' WHERE id = '${id}'`)
const ranges = actor => asUser(actor, `SELECT * FROM public.listing_booked_ranges('${listing}')`, actor ? 'authenticated' : 'anon')

before(async () => {
  await start()
  // Isolate the real original booking migration and the new owner guards.
  // The native rehearsal provides separate evidence for all predecessor migrations.
  await query(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE SCHEMA extensions;
    CREATE SCHEMA erental_events;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    GRANT USAGE ON SCHEMA auth TO anon, authenticated;
    CREATE TABLE public.profiles (id uuid PRIMARY KEY);
    CREATE TABLE public.listings (
      id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES public.profiles(id),
      status text NOT NULL DEFAULT 'available', removed_by_admin boolean NOT NULL DEFAULT false,
      price numeric(12, 2) NOT NULL DEFAULT 100, price_period text NOT NULL DEFAULT 'day'
    );
    GRANT SELECT, UPDATE(status) ON public.listings TO authenticated;
    ALTER TABLE public.listings ENABLE ROW LEVEL SECURITY;
    CREATE POLICY listing_read ON public.listings FOR SELECT TO authenticated USING (true);
    CREATE POLICY listing_update ON public.listings FOR UPDATE TO authenticated
      USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());
    CREATE FUNCTION public.set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
    CREATE TABLE erental_events.suspensions (actor uuid PRIMARY KEY);
    CREATE FUNCTION erental_events.marketplace_suspended(p_actor uuid) RETURNS boolean LANGUAGE sql STABLE AS
      $$ SELECT EXISTS (SELECT FROM erental_events.suspensions WHERE actor = p_actor) $$;
    CREATE FUNCTION public.marketplace_listing_visible(p_listing uuid) RETURNS boolean LANGUAGE sql STABLE AS
      $$ SELECT EXISTS (SELECT FROM public.listings l WHERE l.id = p_listing AND NOT l.removed_by_admin
        AND l.status IN ('available', 'unavailable') AND NOT erental_events.marketplace_suspended(l.owner_id)) $$;
    INSERT INTO public.profiles VALUES ('${owner}'), ('${renter}'), ('${other}');
    INSERT INTO public.listings(id, owner_id) VALUES ('${listing}', '${owner}');
  `)
  await query('SET search_path = public, extensions; ' + read('supabase/migrations/20261103103035_bookings_requests_and_confirmed.sql'))
  // Fixture IDs are user-independent; production clients receive generated IDs.
  await query('GRANT INSERT(id) ON public.bookings TO authenticated')
  await query(read('supabase/migrations/20261203075551_owner_listing_availability_blocks.sql'))
})
after(stop)

test('only the eligible listing owner can write or read private blocks and public reads stay date-only', async () => {
  await assert.rejects(query(create(firstBlock, 30, 31, renter)), /Only an eligible listing owner/)
  await assert.rejects(query(asUser(null, 'SELECT count(*) FROM public.listing_availability_blocks', 'anon')), /permission denied/)
  await assert.rejects(query(asUser(owner, `INSERT INTO public.listing_availability_blocks(id) VALUES ('${firstBlock}')`)), /permission denied/)
  await assert.rejects(query(asUser(owner, `SELECT erental_events.serialize_listing_availability('${listing}')`)), /permission denied/)
  assert.equal(await query(create(firstBlock, 30, 31)), firstBlock)
  assert.equal(await query(create(firstBlock, 30, 31)), firstBlock)
  await assert.rejects(query(create(firstBlock, 30, 32)), /could not be saved/)
  assert.equal(await query(asUser(owner, 'SELECT note FROM public.listing_availability_blocks')), 'Private item preparation')
  assert.equal(await query(asUser(renter, 'SELECT count(*) FROM public.listing_availability_blocks')), '0')
  assert.equal(await query(ranges(null)), await query(`SELECT ${date(30)}, ${date(31)}`))
  await query(`INSERT INTO erental_events.suspensions VALUES ('${owner}')`)
  try {
    await assert.rejects(query(create(firstBlock, 30, 31)), /eligible listing owner/)
    await assert.rejects(query(ranges(null)), /Rental availability unavailable/)
    await assert.rejects(query(ranges(renter)), /Rental availability unavailable/)
    assert.equal(await query(ranges(owner)), await query(`SELECT ${date(30)}, ${date(31)}`))
  } finally {
    await query(`DELETE FROM erental_events.suspensions WHERE actor = '${owner}'`)
  }
  await assert.rejects(query(remove(firstBlock, renter)), /Only the listing owner/)
  await query(remove(firstBlock))
  await query(remove(firstBlock))
  assert.equal(await query(ranges(null)), '')
  assert.equal(await query('SELECT (removed_at IS NOT NULL)::text FROM public.listing_availability_blocks'), 'true')
})

test('pending applications do not reserve dates, blocks reject new requests and acceptance at inclusive edges', async () => {
  await query(apply(pending, 40, 45))
  assert.equal(await query(ranges(null)), '')
  await query(create(conflictBlock, 45, 47))
  await assert.rejects(query(apply(uuid(21), 47, 50, other)), /selected dates are unavailable/)
  await assert.rejects(query(accept(pending)), /selected dates are unavailable/)
  assert.equal(await query(`SELECT status FROM public.bookings WHERE id = '${pending}'`), 'pending')
  await query(remove(conflictBlock))
  await query(accept(pending))
  await assert.rejects(query(create(uuid(33), 45, 46)), error => {
    assert.match(error.stderr, /block overlaps a confirmed rental/)
    assert.ok(error.stderr.includes(pending))
    return true
  })
  assert.equal(await query(create(adjacentBlock, 46, 47)), adjacentBlock)
  assert.equal(await query(ranges(null)), await query(`SELECT ${date(40)}, ${date(45)} UNION ALL SELECT ${date(46)}, ${date(47)}`))
  assert.equal(await query("SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.bookings'::regclass AND contype = 'x'"), '1')
})

test('independent sessions serialize a date block against both new requests and pending approval', async () => {
  const blocked = uuid(22)
  const approved = uuid(23)
  const blockWins = uuid(34)
  const acceptedWins = uuid(35)
  await query(apply(blocked, 70, 73))
  await withHeldTransaction(create(blockWins, 72, 75), async release => {
    await assert.rejects(query(accept(blocked)), /Availability changed while this request was being processed/)
    await assert.rejects(query(apply(uuid(24), 74, 75, other)), /Availability changed while this request was being processed/)
    await release()
  })
  await assert.rejects(query(accept(blocked)), /selected dates are unavailable/)
  await query(asUser(renter, `UPDATE public.bookings SET status = 'cancelled' WHERE id = '${blocked}'`))

  await query(apply(approved, 80, 83))
  await withHeldTransaction(accept(approved), async release => {
    await assert.rejects(query(create(acceptedWins, 83, 85)), /Availability changed while this request was being processed/)
    await release()
  })
  await assert.rejects(query(create(acceptedWins, 83, 85)), /block overlaps a confirmed rental/)
  assert.equal(await query(`SELECT count(*) FROM public.listing_availability_blocks WHERE id = '${acceptedWins}'`), '0')
  assert.equal(await query(`SELECT status FROM public.bookings WHERE id = '${approved}'`), 'accepted')
})

test('a concurrent pause blocks approval after its listing lock, and removal preserves open rentals', async () => {
  const queued = uuid(26)
  await query(apply(queued, 100, 102))
  const paused = await race(asUser(owner, `UPDATE public.listings SET status = 'unavailable' WHERE id = '${listing}'`), accept(queued))
  assert.match(paused.stderr, /This listing is not available for rent/)
  assert.equal(await query(`SELECT status FROM public.bookings WHERE id = '${queued}'`), 'pending')
  await assert.rejects(query(asUser(owner, `UPDATE public.listings SET status = 'removed' WHERE id = '${listing}'`)), /Resolve confirmed rentals/)
  assert.equal(await query(`SELECT status FROM public.listings WHERE id = '${listing}'`), 'unavailable')
  await assert.rejects(query(ranges(null)), /Rental availability unavailable/)
  assert.ok(await query(ranges(owner)))
  await query(`UPDATE public.listings SET status = 'removed', removed_by_admin = true WHERE id = '${listing}'`)
  assert.equal(await query(`SELECT count(*) FROM public.bookings WHERE listing_id = '${listing}' AND status = 'accepted'`), '2')
})
