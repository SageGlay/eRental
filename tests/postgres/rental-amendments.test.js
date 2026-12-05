import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { asUser, disposableDatabase, literal, uuid } from './helpers/disposable-database.js'
import { applyLeaseChain } from './helpers/lease-chain.js'

const db = disposableDatabase('erental_rental_amendments')
const owner = uuid(1)
const renter = uuid(2)
const stranger = uuid(3)
const standard = uuid(11)
const fixedTerm = uuid(12)
const day = offset => "((now() AT TIME ZONE 'Asia/Manila')::date + " + offset + ')'
const quoted = value => literal(value)
const run = (actor, sql, role) => db.query(asUser(actor, sql, role))
const windowOf = booking => db.query("SELECT start_date, end_date FROM public.bookings WHERE id=" + quoted(booking))

const quoteSql = (booking, start, end) => 'public.rental_amendment_quote(' + [quoted(booking), start, end].join(',') + ')'
const quote = (actor, booking, start, end) => run(actor, 'SELECT ' + quoteSql(booking, start, end)).then(JSON.parse)
const history = (actor, booking) => run(actor, 'SELECT public.rental_amendments(' + quoted(booking) + ')').then(JSON.parse)
const proposeSql = (booking, id, start, end, values) => 'SELECT public.propose_rental_amendment(' +
  [quoted(booking), quoted(id), start, end, values ? quoted(JSON.stringify(values)) + '::jsonb' : quoteSql(booking, start, end)].join(',') + ')'
const decision = (booking, id, value) => 'SELECT public.decide_rental_amendment(' + [booking, id, value].map(quoted).join(',') + ')'

async function book(start, end, listing = standard) {
  const dates = start + ',' + end
  let id
  if (listing === fixedTerm) {
    const request = 'public.fixed_term_lease_quote(' + quoted(listing) + ',' + dates + ')'
    id = await run(renter, 'SELECT public.request_fixed_term_lease(' +
      [quoted(listing), dates, request, 'NULL', "'{}'::jsonb"].join(',') + ')')
  } else {
    id = await run(renter, 'INSERT INTO public.bookings(listing_id,renter_id,start_date,end_date) VALUES (' +
      [quoted(listing), quoted(renter), dates].join(',') + ') RETURNING id')
  }
  await run(owner, "UPDATE public.bookings SET status='accepted' WHERE id=" + quoted(id))
  return id
}

before(async () => {
  await db.start()
  await applyLeaseChain(db.query, '20261205090000_rental_amendments.sql')
  await db.query(
    'INSERT INTO auth.users(id) VALUES ' + [owner, renter, stranger].map(id => '(' + quoted(id) + ')').join(',') + ';' +
    "UPDATE public.profiles SET verified_kind='identity',verified_at=now();" +
    'INSERT INTO public.listings(id,owner_id,category_id,title,description,price,price_period,deposit,location_text,rental_arrangement) ' +
    'SELECT v.id::uuid,' + quoted(owner) + ",c.id,'Synthetic rental','Synthetic rental details',v.rate,v.period,v.deposit,'Iligan City',v.arrangement " +
    'FROM public.categories c CROSS JOIN (VALUES (' + quoted(standard) + ",50.03,'day',100.75,'standard'), (" +
    quoted(fixedTerm) + ",1250.19,'month',750.03,'fixed_term')) v(id,rate,period,deposit,arrangement) " +
    "WHERE c.slug='residential-properties';"
  )
})
after(db.stop)

test('ordinary rental changes require two parties and preserve prior dates and centavos', async () => {
  const booking = await book(day(10), day(12))
  const amendment = uuid(20)
  const proposed = await quote(renter, booking, day(10), day(14))
  assert.deepEqual([proposed.rental_centavos, proposed.deposit_centavos, proposed.total_centavos], [25015, 10075, 35090])
  await assert.rejects(history(stranger, booking), /Rental unavailable/)
  await assert.rejects(run(null, 'SELECT ' + quoteSql(booking, day(10), day(14)), 'anon'), /permission denied/)
  await assert.rejects(run(renter, 'UPDATE public.bookings SET end_date=' + day(14) + ' WHERE id=' + quoted(booking)), /permission denied/)
  await assert.rejects(run(renter, proposeSql(booking, amendment, day(10), day(14), { ...proposed, total_centavos: 0 })), /updated quote/)
  assert.equal(await run(renter, proposeSql(booking, amendment, day(10), day(14), proposed)), amendment)
  assert.equal(await run(renter, proposeSql(booking, amendment, day(10), day(14), proposed)), amendment)
  assert.equal((await history(owner, booking)).proposals[0].status, 'pending')
  await assert.rejects(run(renter, decision(booking, amendment, 'accepted')), /cannot make that decision/)
  await assert.rejects(run(stranger, decision(booking, amendment, 'accepted')), /Rental unavailable/)
  await assert.rejects(run(owner, 'SELECT * FROM erental_events.rental_amendment_proposals'), /permission denied/)
  assert.equal(await windowOf(booking), proposed.start_date + '|' + (await history(owner, booking)).proposals[0].original_quote.end_date)
  assert.equal(await run(owner, decision(booking, amendment, 'accepted')), 'accepted')
  assert.equal(await run(owner, decision(booking, amendment, 'accepted')), 'accepted')
  const result = await history(renter, booking)
  assert.equal(result.end_date, proposed.end_date)
  assert.equal(result.proposals[0].original_quote.rental_centavos, 15009)
  assert.equal(result.proposals[0].proposed_quote.total_centavos, 35090)
  assert.equal(result.proposals[0].status, 'accepted')
  assert.equal(await db.query('SELECT count(*) FROM public.secure_payment_obligations WHERE booking_id=' + quoted(booking)), '0')
  await assert.rejects(db.query('UPDATE public.bookings SET end_date=' + day(15) + ' WHERE id=' + quoted(booking)), /terms are immutable/)
  await run(owner, 'SELECT public.publish_secure_contract(' + [quoted(booking), quoted(uuid(25)), 2, "'Revised rental terms'"].join(',') + ')')
  assert.equal(await db.query('SELECT sum(amount_centavos) FROM public.secure_payment_obligations WHERE booking_id=' + quoted(booking)), String(proposed.total_centavos))
})

test('concurrent proposals and decisions, expiry, reject and withdraw never leave a duplicate or changed booking', async () => {
  const booking = await book(day(20), day(22))
  const first = uuid(21)
  const second = uuid(22)
  const third = uuid(23)
  const expiry = uuid(24)
  const proposed = await quote(renter, booking, day(20), day(24))
  const before = await windowOf(booking)
  const conflict = await db.race(asUser(renter, proposeSql(booking, first, day(20), day(24))),
    asUser(owner, proposeSql(booking, second, day(20), day(24))))
  assert.match(conflict?.message ?? '', /Resolve the existing proposal first/)
  const decisionRace = await db.race(asUser(owner, decision(booking, first, 'rejected')),
    asUser(renter, decision(booking, first, 'withdrawn')))
  assert.match(decisionRace?.message ?? '', /already has a decision/)
  assert.equal(await run(owner, decision(booking, first, 'rejected')), 'rejected')
  assert.equal(await run(owner, proposeSql(booking, third, day(20), day(24))), third)
  assert.equal(await run(owner, decision(booking, third, 'withdrawn')), 'withdrawn')
  await db.query('INSERT INTO erental_events.rental_amendment_proposals VALUES (' +
    [expiry, booking, renter].map(quoted).join(',') + ',' + quoted(JSON.stringify(proposed)) + ',' +
    quoted(JSON.stringify(proposed)) + ", now()-interval '4 days', now()-interval '1 day')")
  assert.ok((await history(owner, booking)).proposals.some(item => item.id === expiry && item.status === 'expired'))
  await assert.rejects(run(owner, decision(booking, expiry, 'accepted')), /has expired/)
  assert.equal(await windowOf(booking), before)
})

test('availability changes roll back decisions and approving a change invalidates the earlier quote', async () => {
  const booking = await book(day(30), day(32))
  const amendment = uuid(31)
  const laterQuote = await quote(owner, booking, day(30), day(35))
  await run(renter, proposeSql(booking, amendment, day(30), day(34)))
  const block = uuid(32)
  const createBlock = 'SELECT public.create_listing_availability_block(' +
    [quoted(block), quoted(standard), day(34), day(34), "'maintenance'", 'NULL'].join(',') + ')'
  await db.withHeldTransaction(asUser(owner, createBlock), async release => {
    await assert.rejects(run(owner, decision(booking, amendment, 'accepted')), /Availability changed|unavailable/)
    await release()
  })
  await assert.rejects(run(owner, decision(booking, amendment, 'accepted')), /dates are unavailable/)
  assert.equal((await history(owner, booking)).proposals[0].status, 'pending')
  await run(owner, 'SELECT public.remove_listing_availability_block(' + [standard, block].map(quoted).join(',') + ')')
  await run(owner, decision(booking, amendment, 'accepted'))
  await assert.rejects(run(owner, proposeSql(booking, uuid(33), day(30), day(35), laterQuote)), /updated quote/)
  const another = await book(day(36), day(38))
  assert.ok(another)
  await assert.rejects(quote(owner, booking, day(30), day(36)), /dates are unavailable/)
})

test('fixed-term revisions keep calendar rounding and cannot change published or funded obligations', async () => {
  const start = day(40)
  const end = '(' + start + " + interval '1 month')::date - 1"
  const nextEnd = '(' + start + " + interval '2 months')::date + 8"
  const booking = await book(start, end, fixedTerm)
  const proposed = await quote(owner, booking, start, nextEnd)
  const amendment = uuid(41)
  assert.equal(proposed.schedule.length, 3)
  assert.equal(proposed.rental_centavos, proposed.schedule.reduce((amount, row) => amount + row.amount_centavos, 0))
  await run(owner, proposeSql(booking, amendment, start, nextEnd, proposed))
  assert.equal(await run(renter, decision(booking, amendment, 'accepted')), 'accepted')
  assert.equal((await history(renter, booking)).end_date, proposed.end_date)

  const contract = uuid(42)
  const waiting = uuid(43)
  await run(renter, proposeSql(booking, waiting, start, nextEnd + ' + 2'))
  await run(owner, 'SELECT public.publish_secure_contract(' + [quoted(booking), quoted(contract), 3, "'Synthetic contract'"].join(',') + ')')
  const obligations = await db.query('SELECT count(*), sum(amount_centavos) FROM public.secure_payment_obligations WHERE booking_id=' + quoted(booking))
  assert.equal(obligations, '4|' + proposed.total_centavos)
  assert.equal((await history(renter, booking)).proposals[0].status, 'unavailable')
  for (const actor of [renter, owner]) {
    await run(actor, 'SELECT public.accept_rental_agreement(' + [booking, contract].map(quoted).join(',') + ')')
  }
  await db.query('SELECT erental_events.record_sandbox_funding(id,' + quoted(uuid(44)) + ', amount_centavos) ' +
    'FROM public.secure_payment_obligations WHERE booking_id=' + quoted(booking) + " AND kind='deposit'")
  await assert.rejects(run(owner, decision(booking, waiting, 'accepted')), /cannot be amended/)
  const reconciliation = JSON.parse(await run(renter, 'SELECT public.secure_transaction_reconciliation(' + quoted(booking) + ')'))
  assert.equal(reconciliation.funded_centavos, proposed.deposit_centavos)
  assert.equal(reconciliation.held_centavos, proposed.deposit_centavos)
  assert.equal(await db.query('SELECT count(*), sum(amount_centavos) FROM public.secure_payment_obligations WHERE booking_id=' + quoted(booking)), obligations)
  assert.equal((await history(renter, booking)).end_date, proposed.end_date)
})
