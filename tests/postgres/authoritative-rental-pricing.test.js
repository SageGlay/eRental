import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { asUser, disposableDatabase, literal, read, uuid } from './helpers/disposable-database.js'
import { applyLeaseChain } from './helpers/lease-chain.js'

const db = disposableDatabase('erental_pricing')
const migration = 'supabase/migrations/20261206090000_authoritative_rental_pricing.sql'
const [owner, renter, outsider, session, zero, zeroAccepted, zeroPaused, signed, raceListing, legacy, capped, fundingListing] =
  Array.from({ length: 12 }, (_, index) => uuid(index + 1))
const reviewer = uuid(41)
const businessDay = "(clock_timestamp() AT TIME ZONE 'Asia/Manila')::date"
const start = businessDay + ' + 7'
const end = businessDay + ' + 8'
const category = "(SELECT id FROM public.categories WHERE slug='electronics-gadgets')"
const run = (actor, statement, role) => db.query(asUser(actor, statement, role))
let pendingZero
let acceptedZero
let signedRental
let snapshot

const create = (listing, price, { status = 'available', deposit = '0', period = 'day',
  arrangement = 'standard', minimum = 1 } = {}) =>
  "INSERT INTO public.listings(id,owner_id,category_id,title,description,price,price_period,deposit,location_text,status,rental_arrangement,lease_min_months) " +
  "VALUES ('" + listing + "','" + owner + "'," + category + ",'Synthetic camera','Synthetic fixture listing'," + price +
  ",'" + period + "'," + deposit + ",'Iligan City','" + status + "','" + arrangement + "'," + minimum + ")"
const direct = (listing, actor, from = start, through = end) =>
  "INSERT INTO public.bookings(listing_id,renter_id,start_date,end_date) VALUES ('" + listing + "','" +
  actor + "'," + from + "," + through + ") RETURNING id"
const approve = booking => "UPDATE public.bookings SET status='accepted' WHERE id='" + booking + "' RETURNING status"
const currentQuote = (listing, from = start, through = end) =>
  "SELECT public.standard_rental_quote('" + listing + "'," + from + "," + through + ")"
const request = (listing, quote, id, from = start, through = end) =>
  "SELECT public.request_standard_rental('" + listing + "'," + from + "," + through + "," +
  (quote === null ? 'NULL' : literal(JSON.stringify(quote)) + '::jsonb') + ",NULL,'{}'::jsonb,'" + id + "')"
const agreement = (booking, id) =>
  "SELECT public.publish_secure_contract('" + booking + "','" + id + "',1,'Synthetic pricing fixture terms')"
const acceptAgreement = (booking, id) =>
  "SELECT public.accept_rental_agreement('" + booking + "','" + id + "')"
const stored = (table, column, value) => db.query(
  "SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.id),'[]') FROM public." + table + " t WHERE " + column + "='" + value + "'",
)

before(async () => {
  await db.start()
  await applyLeaseChain(db.query, '20261205090030_private_support.sql')
  await db.query(
    "INSERT INTO auth.users(id) VALUES ('" + owner + "'),('" + renter + "'),('" + outsider + "'),('" + reviewer + "');" +
    "INSERT INTO auth.sessions(id,user_id) VALUES ('" + session + "','" + renter + "');" +
    "INSERT INTO public.admin_users(user_id) VALUES ('" + reviewer + "');" +
    "UPDATE public.profiles SET verified_kind='identity',verified_at=now();",
  )
  await run(owner, [create(zero, '0'), create(zeroAccepted, '0'), create(zeroPaused, '0', {status:'unavailable'}),
    create(signed, '123.45'), create(raceListing, '10'), create(legacy, '32.15'),
    create(capped, '8000000000.00'), create(fundingListing, '33.33')].join(';'))
  pendingZero = await run(renter, direct(zero, renter))
  acceptedZero = await run(renter, direct(zeroAccepted, renter))
  assert.equal(await run(owner, approve(acceptedZero)), 'accepted', 'reproduce acceptance on the 51-migration baseline')
  await assert.rejects(run(owner, agreement(acceptedZero, uuid(25))), /Unsupported rental charge/)
  signedRental = await run(renter, direct(signed, renter))
  await run(owner, approve(signedRental))
  await run(owner, agreement(signedRental, uuid(26)))
  await run(owner, acceptAgreement(signedRental, uuid(26)))
  await run(renter, acceptAgreement(signedRental, uuid(26)))
  snapshot = [
    await stored('bookings', 'id', signedRental),
    await stored('rental_agreements', 'booking_id', signedRental),
    await stored('secure_payment_obligations', 'booking_id', signedRental),
  ]

  await db.query(read(migration))
})
after(db.stop)

test('upgrade preserves historical prices, signed terms and obligations and retains an authorized recovery path', async () => {
  assert.deepEqual([
    await stored('bookings', 'id', signedRental),
    await stored('rental_agreements', 'booking_id', signedRental),
    await stored('secure_payment_obligations', 'booking_id', signedRental),
  ], snapshot)
  assert.equal(await db.query("SELECT price=0 FROM public.listings WHERE id='" + zero + "'"), 't')
  assert.equal(await db.query("SELECT status FROM public.bookings WHERE id='" + acceptedZero + "'"), 'accepted')
  await assert.rejects(run(owner, approve(pendingZero)), /Unsupported rental charge/)
  assert.equal(await db.query("SELECT status FROM public.bookings WHERE id='" + pendingZero + "'"), 'pending')
  await assert.rejects(run(outsider, direct(zero, outsider)), /Unsupported rental charge/)
  await assert.rejects(run(renter, currentQuote(zero)), /Unsupported rental charge/)
  await assert.rejects(run(owner, "UPDATE public.listings SET status='available' WHERE id='" + zeroPaused + "'"), /positive rental price/)
  const cancellation = "SELECT public.request_secure_cancellation('" + acceptedZero + "','Synthetic no-handover confirmation')"
  const review = "SELECT public.finalize_secure_transaction('" + acceptedZero + "','cancelled',0,'Reviewed synthetic recovery')"
  await assert.rejects(run(outsider, cancellation), /cancellation unavailable/)
  await run(renter, cancellation)
  await assert.rejects(run(reviewer, review), /Mutual no-handover cancellation required/)
  await run(owner, cancellation)
  await run(reviewer, review)
  assert.equal(await db.query("SELECT status FROM public.bookings WHERE id='" + acceptedZero + "'"), 'cancelled')
  assert.equal(await db.query("SELECT count(*) FROM public.secure_payment_obligations WHERE booking_id='" + acceptedZero + "'"), '0')
})

test('published listings require positive exact centavos and permit absent or zero deposits', async () => {
  await assert.rejects(run(owner, create(uuid(27), '0')), /positive rental price/)
  await assert.rejects(run(owner, create(uuid(28), '0', {period:'month', arrangement:'fixed_term'})), /positive rental price|listing_lease_monthly_price/)
  await assert.rejects(run(owner, create(uuid(29), '0.011')), /positive rental price/)
  await assert.rejects(run(owner, create(uuid(30), '1.00', {deposit:'1.111'})), /valid security deposit/)
  await assert.rejects(run(owner, create(uuid(31), '10000000000')), /positive rental price/)
  await assert.rejects(run(owner, create(uuid(32), '9999999999.99', {period:'hour'})), /minimum rental charge/)
  await assert.rejects(run(owner, create(uuid(33), '9999999999.99',
    {period:'month', arrangement:'fixed_term', minimum:2})), /minimum rental charge/)
  await run(owner, create(uuid(34), '0.01', {deposit:'NULL'}))
  await run(owner, create(uuid(35), '0.01'))
  await assert.rejects(run(owner, "UPDATE public.listings SET price=0 WHERE id='" + uuid(35) + "'"), /positive rental price/)
})

test('a recoverable private draft can carry a previous zero price and publication rejects it', async () => {
  const draft = uuid(36)
  const copied = "SELECT public.copy_owner_listing_to_draft('" + draft + "','" + zero + "')"
  assert.equal(JSON.parse(await run(owner, copied)).owner_id, owner)
  await assert.rejects(run(owner, "SELECT public.publish_owner_listing_draft('" + draft + "',1)"), /positive rental price/)
  assert.equal(await db.query("SELECT count(*) FROM public.listings WHERE id='" + draft + "'"), '0')
  assert.equal(await db.query("SELECT published_id IS NULL FROM public.owner_listing_drafts WHERE id='" + draft + "'"), 't')
})

test('ordinary quote and legacy direct insertion reject totals the secure contract cannot represent', async () => {
  await assert.rejects(run(renter, currentQuote(capped)), /shorter rental period/)
  await assert.rejects(run(renter, direct(capped, renter)), /shorter rental period/)
  await assert.rejects(run(renter, direct(legacy, outsider)), /Sign in/)
  const booking = await run(renter, direct(legacy, renter))
  assert.deepEqual(
    JSON.parse(await db.query("SELECT json_build_array(price, deposit) FROM public.bookings WHERE id='" + booking + "'")),
    [32.15, 0],
    'existing client snapshots a compatible authoritative price',
  )
})

test('quoted submission validates actor, deposit and the exact rate even when total is unchanged under a race', async () => {
  const quote = JSON.parse(await run(renter, currentQuote(raceListing)))
  const id = uuid(37)
  assert.equal(quote.rental_centavos, 2000)
  assert.equal(quote.price_period, 'day')
  await assert.rejects(run(renter, request(raceListing, null, id)), /check the rental quote/)
  await assert.rejects(run(null, request(raceListing, quote, id), 'anon'), /permission denied/)
  await assert.rejects(run(null, request(raceListing, quote, id), 'service_role'), /permission denied/)
  await assert.rejects(run(owner, request(raceListing, quote, id)), /own listing/)
  const stale = await db.race(asUser(owner, "UPDATE public.listings SET price=20, price_period='week' WHERE id='" + raceListing + "'"),
    asUser(renter, request(raceListing, quote, id)))
  assert.match(stale?.stderr ?? '', /Rental charges changed/)
  assert.equal(await db.query("SELECT count(*) FROM public.bookings WHERE id='" + id + "'"), '0')
  const latest = JSON.parse(await run(renter, currentQuote(raceListing)))
  assert.equal(latest.rental_centavos, quote.rental_centavos)
  await run(owner, "UPDATE public.listings SET deposit=50 WHERE id='" + raceListing + "'")
  await assert.rejects(run(renter, request(raceListing, latest, id)), /Rental charges changed/)
})

test('exact quote and request reference are idempotent through acceptance and simulated funding', async () => {
  const id = uuid(38)
  const contract = uuid(39)
  const quote = JSON.parse(await run(renter, currentQuote(fundingListing)))
  assert.deepEqual([quote.unit_price_centavos, quote.rental_centavos, quote.deposit_centavos], [3333, 6666, 0])
  assert.equal(await run(renter, request(fundingListing, quote, id)), id)
  assert.equal(await run(renter, request(fundingListing, quote, id)), id)
  await run(owner, approve(id))
  assert.equal(await run(renter, request(fundingListing, quote, id)), id)
  await assert.rejects(run(outsider, request(fundingListing, quote, id)), /already booked|duplicate key/i)
  await run(owner, agreement(id, contract))
  await run(renter, acceptAgreement(id, contract))
  await run(owner, acceptAgreement(id, contract))
  const attempt = await run(renter, "SELECT public.begin_sandbox_checkout((SELECT id FROM public.secure_payment_obligations WHERE booking_id='" +
    id + "'),'" + uuid(40) + "')")
  assert.equal(await run(null, "SELECT public.complete_self_service_sandbox('" + renter + "','" + session + "','" +
    attempt + "','succeeded')", 'service_role'), 'succeeded')
  assert.equal(await db.query("SELECT count(*),sum(amount_centavos) FROM public.secure_funding_events WHERE sandbox_reference='" +
    attempt + "'"), '1|6666')
})

test('fixed Philippine date conversion is independent of SQL session time zone and preserves inclusive boundaries', async () => {
  const timestamps = [
    '2024-02-28 15:59:59+00', '2024-02-28 16:00:00+00', '2024-02-29 16:00:00+00',
    '2026-12-31 15:59:59+00', '2026-12-31 16:00:00+00',
  ]
  const expected = ['2024-02-28', '2024-02-29', '2024-03-01', '2026-12-31', '2027-01-01']
  const values = timestamps.map(instant => "('" + instant + "'::timestamptz)").join(',')
  for (const zone of ['Asia/Manila', 'UTC', 'America/Los_Angeles', 'Pacific/Auckland']) {
    const result = await db.query("SET TIME ZONE '" + zone +
      "'; SELECT erental_events.manila_rental_date(s) FROM (VALUES " + values + ") dates(s);")
    assert.deepEqual(result.split('\n'), expected)
  }
  const expiredDate = businessDay + ' - 1'
  await assert.rejects(run(renter, currentQuote(legacy, expiredDate, businessDay)), /Invalid rental dates/)
  await assert.rejects(run(outsider, direct(legacy, outsider, expiredDate, businessDay)), /past/)
  await assert.rejects(run(renter, currentQuote(legacy, "'infinity'", "'infinity'")), /Invalid rental dates/)
  const sameDay = JSON.parse(await run(outsider, currentQuote(legacy, businessDay, businessDay)))
  assert.equal(sameDay.rental_centavos, 3215, 'inclusive one-day quote')
})
