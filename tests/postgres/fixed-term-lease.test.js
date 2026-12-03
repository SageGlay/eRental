import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { asUser, disposableDatabase, literal, read, uuid } from './helpers/disposable-database.js'
import { applyLeaseChain } from './helpers/lease-chain.js'

const { query, start, stop } = disposableDatabase('erental_fixed_term_lease')
const previous = '20261201200623_secure_self_service_sandbox.sql'
const migration = '20261203075416_fixed_term_lease_billing.sql'
const owner = uuid(1), renter = uuid(2), outsider = uuid(3), admin = uuid(4)
const listing = uuid(11), residential = uuid(12), ordinary = uuid(13)
const leaseAgreement = uuid(21), ordinaryAgreement = uuid(22)
const renterSession = uuid(31)
const startDate = "(now() AT TIME ZONE 'Asia/Manila')::date"
const through = `(${startDate} + interval '3 months')::date - 1`
const quote = `public.fixed_term_lease_quote('${listing}', ${startDate}, ${through})`
let booking
let legacy
let legacySnapshot
let legacySchedule

const sql = (actor, statement, role) => query(asUser(actor, statement, role))
const publish = (id, agreement, count, actor = owner) =>
  sql(actor, `SELECT public.publish_secure_contract('${id}', '${agreement}', ${count}, 'Synthetic conditions')`)
const readSnapshot = (id) => query(`SELECT secure_contract FROM public.rental_agreements WHERE booking_id = '${id}'`)
const readSchedule = (id) => query(`SELECT kind, installment_no, amount_centavos, due_date FROM public.secure_payment_obligations
  WHERE booking_id = '${id}' ORDER BY installment_no`)
const calendar = (start, end, monthly = 500000, deposit = 500000, minimum = 1, maximum = 12, advance = 1) =>
  query(`SELECT erental_events.calendar_lease_billing('${start}', '${end}', ${monthly}, ${deposit}, ${minimum}, ${maximum}, ${advance})`).then(JSON.parse)

before(async () => {
  await start()
  await applyLeaseChain(query, previous)
  await query(`
    INSERT INTO auth.users(id) VALUES ('${owner}'), ('${renter}'), ('${outsider}'), ('${admin}');
    INSERT INTO auth.sessions(id, user_id) VALUES ('${renterSession}', '${renter}');
    UPDATE public.profiles SET verified_kind = 'identity', verified_at = now();
    INSERT INTO public.admin_users(user_id) VALUES ('${admin}');
    INSERT INTO public.listings(id, owner_id, category_id, title, description, price, price_period, deposit, location_text, terms)
    SELECT v.id, '${owner}', c.id, v.title, 'Synthetic property listing', 5000, 'month', 5000, 'Iligan City', 'Utilities separate'
    FROM (VALUES ('${ordinary}'::uuid, 'Historical monthly item', 'other'),
                 ('${listing}'::uuid, 'Commercial premises', 'commercial-properties'),
                 ('${residential}'::uuid, 'Residential premises', 'residential-properties')) AS v(id,title,slug)
    JOIN public.categories c ON c.slug = v.slug;
  `)
  legacy = await sql(renter, `INSERT INTO public.bookings(listing_id, renter_id, start_date, end_date)
    VALUES ('${ordinary}', '${renter}', ${startDate} + 20, ${startDate} + 55) RETURNING id`)
  await sql(owner, `UPDATE public.bookings SET status = 'accepted' WHERE id = '${legacy}'`)
  await publish(legacy, ordinaryAgreement, 2)
  for (const actor of [owner, renter]) await sql(actor, `SELECT public.accept_rental_agreement('${legacy}', '${ordinaryAgreement}')`)
  legacySnapshot = await readSnapshot(legacy)
  legacySchedule = await readSchedule(legacy)
  await query(read('supabase/migrations/' + migration))
})
after(stop)

test('preserves standard monthly contracts and the original publisher grant boundary', async () => {
  assert.equal(await readSnapshot(legacy), legacySnapshot)
  assert.equal(await readSchedule(legacy), legacySchedule)
  assert.equal(await query(`SELECT lease_snapshot IS NULL FROM public.bookings WHERE id = '${legacy}'`), 't')
  assert.equal(await publish(legacy, ordinaryAgreement, 2), ordinaryAgreement)
  assert.equal(await query(`SELECT has_function_privilege('authenticated','erental_events.publish_standard_contract(uuid,uuid,integer,text)','EXECUTE')`), 'f')
  await assert.rejects(publish(legacy, ordinaryAgreement, 2, outsider), /Rental unavailable/)
})

test('produces exact anniversary totals, paid-at-start advance and a separate deposit', async () => {
  for (const [months, end] of [[1, '2027-01-31'], [3, '2027-03-31'], [6, '2027-06-30'], [12, '2027-12-31']]) {
    const value = await calendar('2027-01-01', end)
    assert.equal(value.schedule.length, months)
    assert.equal(value.rental_centavos, months * 500000)
    assert.equal(value.initial_centavos, 1000000)
    assert.equal(value.total_centavos, (months + 1) * 500000)
    assert.ok(value.schedule.every(row => row.amount_centavos === 500000 && !row.prorated))
  }
  const longLeap = await calendar('2027-07-01', '2028-06-30')
  assert.equal(longLeap.schedule.length, 12)
  await assert.rejects(calendar('2027-07-01', '2028-07-01'), /calendar-month lease duration/)
  await assert.rejects(calendar('2027-01-01', '2027-02-28', 500000, 0, 3), /calendar-month lease duration/)
  await assert.rejects(calendar('2027-01-01', '2027-01-31', 0), /Invalid fixed-term/)
  await assert.rejects(calendar('infinity', 'infinity'), /Invalid fixed-term/)
})

test('returns to the original month-end anchor and rounds a partial period half up', async () => {
  for (const [year, februaryDay] of [[2027, 28], [2028, 29]]) {
    const value = await calendar(`${year}-01-31`, `${year}-04-01`, 500000)
    assert.deepEqual(value.schedule.map(period => period.due_date), [
      `${year}-01-31`, `${year}-02-${februaryDay}`, `${year}-03-31`,
    ])
    assert.equal(value.schedule[2].amount_centavos, 33333)
    assert.equal(value.schedule[2].prorated, true)
    assert.equal(value.schedule[2].end_date, `${year}-04-01`)
  }
  // 101/2 cents is rounded half up for exactly half of a 30-day period.
  const partial = await calendar('2027-08-01', '2027-09-15', 101, 0)
  assert.equal(partial.schedule[1].amount_centavos, 51)
  assert.equal(partial.rental_centavos, 152)
})

test('enforces owner-configured policy, quote freshness and participant-only snapshots', async () => {
  await assert.rejects(sql(owner, `UPDATE public.listings SET rental_arrangement='fixed_term',
    lease_min_months=2, lease_advance_months=2 WHERE id='${residential}'`), /project policy for residential/)
  await assert.rejects(sql(owner, `UPDATE public.listings SET rental_arrangement='fixed_term',
    deposit=10000.01 WHERE id='${residential}'`), /project policy for residential/)
  await sql(owner, `UPDATE public.listings SET rental_arrangement='fixed_term', lease_min_months=2,
    lease_max_months=6, lease_advance_months=2, details='{"utilities":"Separate meter"}' WHERE id='${listing}'`)
  await assert.rejects(sql(renter, `INSERT INTO public.bookings(listing_id,renter_id,start_date,end_date)
    VALUES ('${listing}','${renter}',${startDate},${through})`), /Review the current fixed-term lease quote/)
  const previousQuote = JSON.parse(await sql(null, `SELECT ${quote}`, 'anon'))
  assert.deepEqual(previousQuote.property_details, { utilities: 'Separate meter' })
  assert.equal(previousQuote.category_slug, 'commercial-properties')
  assert.equal(previousQuote.initial_centavos, 1500000)
  const submit = (json, actor = renter, role) => sql(actor, `SELECT public.request_fixed_term_lease(
    '${listing}', ${startDate}, ${through}, ${literal(JSON.stringify(json))}::jsonb, NULL, '{}'::jsonb)`, role)
  await assert.rejects(submit(previousQuote, null, 'anon'), /permission denied/)
  await assert.rejects(submit({...previousQuote, initial_centavos: 1}), /fresh quote/)
  await sql(owner, `UPDATE public.listings SET deposit=5100 WHERE id='${listing}'`)
  await assert.rejects(submit(previousQuote), /fresh quote/)
  await sql(owner, `UPDATE public.listings SET deposit=5000 WHERE id='${listing}'`)
  booking = await submit(previousQuote)
  assert.equal(await submit(previousQuote), booking)
  await assert.rejects(sql(renter, `UPDATE public.bookings SET lease_snapshot=NULL WHERE id='${booking}'`), /permission denied/)
  assert.equal(await sql(outsider, `SELECT count(*) FROM public.bookings WHERE id='${booking}'`), '0')
  assert.deepEqual(JSON.parse(await sql(owner, `SELECT lease_snapshot FROM public.bookings WHERE id='${booking}'`)), previousQuote)
  await sql(owner, `UPDATE public.listings SET price=6000, lease_min_months=4 WHERE id='${listing}'`)
  await sql(owner, `UPDATE public.bookings SET status='accepted' WHERE id='${booking}'`)
  await assert.rejects(publish(booking, leaseAgreement, 2), /quoted calendar billing schedule/)
  assert.equal(await publish(booking, leaseAgreement, 3), leaseAgreement)
  assert.equal(await publish(booking, leaseAgreement, 3), leaseAgreement)
  for (const actor of [owner, renter]) await sql(actor, `SELECT public.accept_rental_agreement('${booking}', '${leaseAgreement}')`)
  const contract = JSON.parse(await readSnapshot(booking))
  assert.equal(contract.rental_centavos, 1500000)
  assert.equal(contract.deposit_centavos, 500000)
  assert.deepEqual(contract.lease_billing, previousQuote)
  assert.equal((await readSchedule(booking)).split('\n').length, 4)
})

test('permits handover only after each exact advance and the separate deposit have settled checkout', async () => {
  const id = uuid(41), path = `${booking}/${id}.jpg`
  const gate = () => sql(owner, `SELECT public.can_upload_secure_handover('${path}')`)
  const issued = async (slot, requestNumber) => sql(renter, `SELECT public.begin_sandbox_checkout(
    (SELECT id FROM public.secure_payment_obligations WHERE booking_id='${booking}' AND installment_no=${slot}), '${uuid(requestNumber)}')`)
  const fund = (attempt, outcome = 'succeeded') => sql(null, `SELECT public.complete_self_service_sandbox(
    '${renter}', '${renterSession}', '${attempt}', '${outcome}')`, 'service_role')

  assert.equal(await gate(), 'f')
  const firstAttempt = await issued(1, 45)
  assert.equal(await fund(firstAttempt, 'failed'), 'failed')
  assert.equal(await gate(), 'f')
  await assert.rejects(issued(2, 46), /earlier installments/)
  assert.equal(await fund(await issued(1, 47)), 'succeeded')
  assert.equal(await fund(await issued(0, 48)), 'succeeded')
  assert.equal(await gate(), 'f')
  assert.equal(await query(`SELECT erental_events.secure_handover_funded('${booking}')`), 'f')
  const secondAdvance = await issued(2, 49)
  assert.equal(await fund(secondAdvance), 'succeeded')
  assert.equal(await fund(secondAdvance), 'succeeded')
  assert.equal(await gate(), 't')
  assert.equal(await query(`SELECT erental_events.secure_handover_funded('${booking}')`), 't')
  const totals = JSON.parse(await sql(renter, `SELECT public.secure_transaction_reconciliation('${booking}')`))
  assert.equal(totals.funded_centavos, 1500000)
  assert.equal(totals.held_centavos, 1500000)
  assert.equal(totals.released_centavos, 0)
  await query(`INSERT INTO storage.objects(bucket_id, name, metadata, owner_id)
    VALUES ('secure-handover-photos','${path}','{"mimetype":"image/jpeg","size":12}'::jsonb, '${owner}')`)
  await sql(owner, `SELECT public.submit_secure_handover('${booking}','${id}','good','Synthetic inspection')`)
  const code = await sql(renter, `SELECT public.issue_secure_handover_code('${booking}','${id}')`)
  await sql(owner, `SELECT public.confirm_secure_handover('${booking}','${id}','${code}')`)
  await sql(admin, `SELECT public.review_secure_handover('${booking}','${id}','approved','Synthetic authorized review')`)
  const secondObligation = await query(`SELECT obligation_id FROM public.secure_checkout_attempts WHERE id='${secondAdvance}'`)
  await assert.rejects(sql(admin, `SELECT public.release_secure_installment('${booking}',
    '${secondObligation}', '${id}', 'Future advance')`), /Release blocked or not due/)
  const approved = JSON.parse(await sql(renter, `SELECT public.secure_transaction_reconciliation('${booking}')`))
  assert.equal(approved.released_centavos, 500000)
  assert.equal(approved.held_centavos, 1000000)
})

test('off affects new property viewing requests and preserves existing appointments', async () => {
  const appointment = uuid(51)
  const choose = id => sql(renter, `SELECT public.request_viewing('${id}','${listing}',date_trunc('day',now()) + interval '2 days',NULL)`)
  assert.equal(await choose(appointment), appointment)
  await sql(owner, `UPDATE public.listings SET viewing_preference='off' WHERE id='${listing}'`)
  assert.equal(await choose(appointment), appointment)
  await assert.rejects(sql(outsider, `SELECT public.request_viewing('${uuid(52)}','${listing}',now() + interval '2 days',NULL)`), /does not offer new viewings/)
})
