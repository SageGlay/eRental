import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { asUser, disposableDatabase, literal, read, uuid } from './helpers/disposable-database.js'
import { applyLeaseChain } from './helpers/lease-chain.js'

const db = disposableDatabase('erental_lease_renewal')
const migration = '20261203075854_linked_fixed_term_lease_renewals.sql'
const owner = uuid(1), renter = uuid(2), outsider = uuid(3), admin = uuid(4)
const listing = uuid(11), agreement = uuid(12), evidence = uuid(13), session = uuid(14)
const now = "(now() AT TIME ZONE 'Asia/Manila')::date"
const end = `(${now} + interval '1 month')::date - 1`
const continuation = `(${end}) + 1`
const nextEnd = `((${continuation}) + interval '1 month')::date - 1`
const note = 'Please review an adjoining lease term.'
let source
let pending

const sql = (actor, statement, role) => db.query(asUser(actor, statement, role))
const quote = (start, end) => `public.fixed_term_lease_quote('${listing}', ${start}, ${end})`
const renewal = (key, terms = note, answers = '{"purpose":"personal","rules_acknowledged":true,"rules_text":"Utilities separate"}') =>
  `SELECT public.request_lease_renewal('${source}','${key}',${nextEnd},${quote(continuation, nextEnd)},${literal(terms)},${literal(answers)}::jsonb)`
const details = actor => sql(actor, `SELECT public.lease_renewal_details('${source}')`).then(JSON.parse)
const actions = (actor, role) => sql(actor, `SELECT public.rental_action_center('${role}')`).then(JSON.parse)

before(async () => {
  await db.start()
  await applyLeaseChain(db.query, migration)
  await db.query(read('supabase/migrations/20261204095214_rental_action_center.sql'))
  await db.query(`
    INSERT INTO auth.users(id) VALUES ('${owner}'), ('${renter}'), ('${outsider}'), ('${admin}');
    INSERT INTO auth.sessions(id, user_id) VALUES ('${session}', '${renter}');
    UPDATE public.profiles SET verified_kind = 'identity', verified_at = now();
    INSERT INTO public.admin_users(user_id) VALUES ('${admin}');
    INSERT INTO public.listings(id, owner_id, category_id, title, description, price, price_period, deposit, location_text, terms)
      SELECT '${listing}', '${owner}', id, 'Synthetic residential unit', 'Unit with separate utilities', 5000, 'month', 5000, 'Iligan City', 'Utilities separate'
      FROM public.categories WHERE slug = 'residential-properties';
  `)
  await sql(owner, `UPDATE public.listings SET rental_arrangement='fixed_term' WHERE id='${listing}'`)
  source = await sql(renter, `SELECT public.request_fixed_term_lease('${listing}', ${now}, ${end}, ${quote(now, end)}, NULL, '{}'::jsonb)`)
  await sql(owner, `UPDATE public.bookings SET status='accepted' WHERE id='${source}'`)
  await sql(owner, `SELECT public.publish_secure_contract('${source}','${agreement}',1,'Synthetic conditions')`)
  for (const actor of [owner, renter]) await sql(actor, `SELECT public.accept_rental_agreement('${source}','${agreement}')`)
})
after(db.stop)

test('limits renewal to the tenant of a verified active fixed-term lease', async () => {
  assert.equal((await details(renter)).can_request, false)
  assert.ok((await actions(owner, 'owner')).upcoming.some(row => row.kind === 'lease_expiration' && row.entity_id === source))
  assert.ok((await actions(renter, 'renter')).upcoming.some(row => row.kind === 'lease_expiration' && row.entity_id === source))
  await assert.rejects(sql(renter, renewal(uuid(20))), /renewal unavailable/i)
  await assert.rejects(details(outsider), /renewal unavailable/i)
  await assert.rejects(sql(owner, renewal(uuid(21))), /renewal unavailable/i)
  await assert.rejects(sql(null, renewal(uuid(22)), 'anon'), /permission denied/i)
  assert.equal(await db.query(`SELECT has_column_privilege('authenticated','public.bookings','renewal_of','INSERT') OR has_column_privilege('authenticated','public.bookings','renewal_of','UPDATE')`), 'f')

  for (const [slot, requestId] of [[1, uuid(23)], [0, uuid(24)]]) {
    const attempt = await sql(renter, `SELECT public.begin_sandbox_checkout(
      (SELECT id FROM public.secure_payment_obligations WHERE booking_id='${source}' AND installment_no=${slot}), '${requestId}')`)
    assert.equal(await sql(null, `SELECT public.complete_self_service_sandbox('${renter}', '${session}', '${attempt}', 'succeeded')`, 'service_role'), 'succeeded')
  }
  const photo = `${source}/${evidence}.jpg`
  await db.query(`INSERT INTO storage.objects(bucket_id,name,metadata,owner_id) VALUES
    ('secure-handover-photos','${photo}','{"mimetype":"image/jpeg","size":12}'::jsonb,'${owner}')`)
  await sql(owner, `SELECT public.submit_secure_handover('${source}','${evidence}','good','Synthetic condition check')`)
  const code = await sql(renter, `SELECT public.issue_secure_handover_code('${source}','${evidence}')`)
  await sql(owner, `SELECT public.confirm_secure_handover('${source}','${evidence}','${code}')`)
  await sql(admin, `SELECT public.review_secure_handover('${source}','${evidence}','approved','Synthetic approved handover')`)
  assert.equal((await details(renter)).can_request, true)
  assert.equal((await details(owner)).can_request, false)
  assert.deepEqual((await actions(renter, 'renter')).upcoming.filter(row => row.entity_id === source).map(row => row.kind), ['renewal_request'])
})

test('uses current screening, supports decline, and serializes concurrent linked requests', async () => {
  await sql(owner, `UPDATE public.listings SET application_requirement_mask=5 WHERE id='${listing}'`)
  await assert.rejects(sql(renter, renewal(uuid(26), note, '{}')), /Select a rental purpose/i)
  await assert.rejects(sql(renter, renewal(uuid(26), note, '{"purpose":"personal","rules_acknowledged":true,"rules_text":"Old rules"}')), /current rental rules/i)
  const declined = await sql(renter, renewal(uuid(26)))
  assert.ok((await actions(owner, 'owner')).attention.some(row => row.kind === 'renewal_review' && row.entity_id === declined))
  await sql(owner, `UPDATE public.bookings SET status='rejected' WHERE id='${declined}'`)
  assert.equal((await actions(owner, 'owner')).attention.some(row => row.entity_id === declined), false)
  assert.equal(await sql(renter, renewal(uuid(26))), declined, 'exact replay does not create a new application after a decline')

  const key = uuid(27)
  const conflict = await db.race(asUser(renter, renewal(key)), asUser(renter, renewal(uuid(28))))
  assert.match(conflict?.message ?? '', /renewal already exists/i)
  pending = await sql(renter, renewal(key))
  const tenant = await details(renter)
  assert.deepEqual(tenant.successors.map(child => child.status), ['pending', 'rejected'])
  assert.equal(tenant.successors[0].id, pending)
  assert.equal(tenant.successors[0].request_id, key)
  assert.equal(tenant.can_request, false)
  assert.equal((await details(owner)).successors[0].request_id, null)
  assert.equal(await sql(outsider, `SELECT count(*) FROM public.bookings WHERE renewal_of='${source}'`), '0')
  await assert.rejects(sql(renter, renewal(key, 'Changed message after response loss.')), /existing renewal/i)
  assert.equal(await db.query(`SELECT start_date = ${continuation} FROM public.bookings WHERE id='${pending}'`), 't')
  assert.equal(await db.query(`SELECT count(*) FROM public.rental_agreements WHERE booking_id='${pending}'`), '0')
})

test('rechecks maintenance and prior-lease eligibility on approval, then keeps a separate contract and ledger', async () => {
  const parentBefore = await db.query(`SELECT secure_contract FROM public.rental_agreements WHERE id='${agreement}'`)
  const fundsBefore = await sql(renter, `SELECT public.secure_transaction_reconciliation('${source}')`)
  const approve = `UPDATE public.bookings SET status='accepted' WHERE id='${pending}'`
  await db.withHeldTransaction(`SELECT id FROM public.bookings WHERE id='${source}' FOR UPDATE;`, async () => {
    await assert.rejects(db.query(`SET lock_timeout='2s'; ${asUser(owner, approve)}`), /original lease changed during approval/i)
    assert.equal(await db.query(`SELECT status FROM public.bookings WHERE id='${pending}'`), 'pending')
  })
  await sql(owner, `SELECT public.create_listing_availability_block('${uuid(30)}','${listing}',${continuation},${continuation},'maintenance',NULL)`)
  await assert.rejects(sql(owner, approve), /selected dates are unavailable/i)
  await sql(owner, `SELECT public.remove_listing_availability_block('${listing}','${uuid(30)}')`)
  await assert.rejects(db.query(`BEGIN;
    INSERT INTO public.secure_release_holds(booking_id,requested_by,reason) VALUES ('${source}','${renter}','Synthetic hold');
    ${asUser(owner, approve)} ROLLBACK;`), /original lease no longer qualifies/i)
  assert.equal(await db.query(`SELECT status FROM public.bookings WHERE id='${pending}'`), 'pending')
  await sql(owner, approve)
  assert.equal((await details(renter)).successors[0].status, 'accepted')
  assert.ok((await actions(renter, 'renter')).recent.some(row => row.kind === 'renewal_approved' && row.entity_id === pending))
  const successorAgreement = uuid(31)
  await sql(owner, `SELECT public.publish_secure_contract('${pending}','${successorAgreement}',1,'Separate renewal conditions')`)
  for (const actor of [owner, renter]) await sql(actor, `SELECT public.accept_rental_agreement('${pending}','${successorAgreement}')`)
  assert.equal(await db.query(`SELECT count(*) FROM public.secure_handover_evidence WHERE booking_id='${pending}'`), '0')
  assert.equal(await db.query(`SELECT count(*) FROM public.secure_payment_obligations WHERE booking_id='${pending}'`), '2')
  const newFunds = JSON.parse(await sql(renter, `SELECT public.secure_transaction_reconciliation('${pending}')`))
  assert.equal(newFunds.funded_centavos, 0)
  assert.equal(newFunds.released_centavos, 0)
  assert.equal(await db.query(`SELECT secure_contract FROM public.rental_agreements WHERE id='${agreement}'`), parentBefore)
  assert.equal(await sql(renter, `SELECT public.secure_transaction_reconciliation('${source}')`), fundsBefore)
})
