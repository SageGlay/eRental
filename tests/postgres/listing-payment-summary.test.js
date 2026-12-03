import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { asUser, disposableDatabase, uuid } from './helpers/disposable-database.js'
import { applyLeaseChain } from './helpers/lease-chain.js'

const db = disposableDatabase('erental_listing_payment_summary')
const migration = '20261203191829_listing_payment_summary.sql'
const [owner, renter, outsider, reviewer, renterSession] = [1, 2, 3, 4, 5].map(uuid)
const [listing, anotherListing, foreignListing, evidence] = [10, 11, 12, 13].map(uuid)
const today = "(now() AT TIME ZONE 'Asia/Manila')::date"
const sql = (actor, statement, role) => db.query(asUser(actor, statement, role))
const summaryQuery = (id, bookings) => `SELECT public.listing_payment_summary('${id}'${bookings ? `,ARRAY[${bookings.map(booking => `'${booking}'`).join(',')}]::uuid[]` : ''})`
const summary = (id, bookings, actor = owner, role) => sql(actor, summaryQuery(id, bookings), role).then(JSON.parse)
let firstBooking
let secondBooking
let anotherBooking

async function agree({ property, start, months, agreement }) {
  const end = `(${start} + interval '${months} months')::date - 1`
  const quote = `public.fixed_term_lease_quote('${property}', ${start}, ${end})`
  const booking = await sql(renter, `SELECT public.request_fixed_term_lease('${property}', ${start}, ${end}, ${quote}, NULL, '{}'::jsonb)`)
  await sql(owner, `UPDATE public.bookings SET status='accepted' WHERE id='${booking}'`)
  await sql(owner, `SELECT public.publish_secure_contract('${booking}','${agreement}',${months},'Synthetic lease')`)
  for (const actor of [owner, renter]) await sql(actor, `SELECT public.accept_rental_agreement('${booking}','${agreement}')`)
  return booking
}

before(async () => {
  await db.start()
  await applyLeaseChain(db.query, migration)
  await db.query(`
    INSERT INTO auth.users(id) VALUES ('${owner}'), ('${renter}'), ('${outsider}'), ('${reviewer}');
    INSERT INTO auth.sessions(id,user_id) VALUES ('${renterSession}','${renter}');
    UPDATE public.profiles SET verified_kind='identity',verified_at=now();
    INSERT INTO public.admin_users(user_id) VALUES ('${reviewer}');
    INSERT INTO public.listings(id,owner_id,category_id,title,description,price,price_period,deposit,location_text,rental_arrangement)
      SELECT v.id,v.owner,c.id,v.title,'Synthetic fixed-term lease',v.price,'month',5000,'Iligan City','fixed_term'
      FROM (VALUES ('${listing}'::uuid,'${owner}'::uuid,'Apartment',5000),
                   ('${anotherListing}'::uuid,'${owner}'::uuid,'Studio',9000),
                   ('${foreignListing}'::uuid,'${outsider}'::uuid,'Other owner',6000)) v(id,owner,title,price)
      CROSS JOIN public.categories c WHERE c.slug='residential-properties';
  `)
  firstBooking = await agree({ property: listing, start: today, months: 3, agreement: uuid(20) })
  secondBooking = await agree({ property: listing, start: `(${today} + interval '3 months')::date`, months: 1, agreement: uuid(21) })
  anotherBooking = await agree({ property: anotherListing, start: today, months: 1, agreement: uuid(22) })
})

after(db.stop)

test('summarizes every signed lease for one listing independently of selected tenant rows', async () => {
  const date = await db.query(`SELECT ${today}`)
  const result = await summary(listing, [firstBooking])
  assert.deepEqual(result, {
    listing_id: listing,
    balanced: true,
    summary: {
      contracted_centavos: 2000000, outstanding_centavos: 3000000, overdue_centavos: 0,
      upcoming_centavos: 2000000, held_centavos: 0, released_centavos: 0,
      refunded_centavos: 0, deposit_held_centavos: 0,
    },
    rentals: [{ booking_id: firstBooking, outstanding_centavos: 2000000, next_due_date: date, next_due_centavos: 1000000 }],
  })
  assert.deepEqual(await summary(listing), { ...result, rentals: [] })
  assert.equal((await summary(anotherListing, [anotherBooking])).summary.contracted_centavos, 900000)
})

test('denies access outside the owner and listing scope, including tenant and admin sessions', async () => {
  for (const actor of [renter, outsider, reviewer]) {
    await assert.rejects(summary(listing, [firstBooking], actor), /Listing payment summary unavailable/)
  }
  await assert.rejects(summary(listing, [firstBooking], null, 'anon'), /permission denied/)
  await assert.rejects(summary(listing, [firstBooking], null, 'service_role'), /permission denied/)
  await assert.rejects(summary(foreignListing), /Listing payment summary unavailable/)
  await assert.rejects(summary(listing, [anotherBooking]), /Listing payment summary unavailable/)
  await assert.rejects(summary(listing, Array.from({ length: 13 }, (_, index) => uuid(index + 100))), /Invalid booking selection/)
})

test('reconciles funded deposits, pending installments and separately released rent', async () => {
  const obligation = slot => `(SELECT id FROM public.secure_payment_obligations WHERE booking_id='${firstBooking}' AND installment_no=${slot})`
  async function begin(slot) {
    return sql(renter, `SELECT public.begin_sandbox_checkout(${obligation(slot)},'${uuid(30 + slot)}')`)
  }
  for (const slot of [0, 1]) {
    const attempt = await begin(slot)
    assert.equal(await sql(null, `SELECT public.complete_self_service_sandbox('${renter}','${renterSession}','${attempt}','succeeded')`, 'service_role'), 'succeeded')
  }
  const path = `${firstBooking}/${evidence}.jpg`
  await db.query(`INSERT INTO storage.objects(bucket_id,name,metadata,owner_id)
    VALUES ('secure-handover-photos','${path}','{"mimetype":"image/jpeg","size":12}'::jsonb,'${owner}')`)
  await sql(owner, `SELECT public.submit_secure_handover('${firstBooking}','${evidence}','good','Synthetic lease handover')`)
  const code = await sql(renter, `SELECT public.issue_secure_handover_code('${firstBooking}','${evidence}')`)
  await sql(owner, `SELECT public.confirm_secure_handover('${firstBooking}','${evidence}','${code}')`)
  await sql(reviewer, `SELECT public.review_secure_handover('${firstBooking}','${evidence}','approved','Synthetic independent review')`)
  const pending = await begin(2)

  const result = await summary(listing, [firstBooking, secondBooking])
  assert.equal(result.balanced, true)
  assert.deepEqual(result.summary, {
    contracted_centavos: 2000000, outstanding_centavos: 2000000, overdue_centavos: 0,
    upcoming_centavos: 1500000, held_centavos: 500000, released_centavos: 500000,
    refunded_centavos: 0, deposit_held_centavos: 500000,
  })
  assert.deepEqual(result.rentals.find(row => row.booking_id === firstBooking), {
    booking_id: firstBooking, outstanding_centavos: 1000000,
    next_due_date: await db.query(`SELECT (${today} + interval '1 month')::date`), next_due_centavos: 500000,
  })
  assert.equal(result.rentals.find(row => row.booking_id === secondBooking).next_due_centavos, 1000000)

  // Move only a synthetic obligation's due date inside a rollback-only probe.
  const reportAtOverdueDate = async () => JSON.parse(await db.query(`BEGIN;
    ALTER TABLE public.secure_payment_obligations DISABLE TRIGGER USER;
    UPDATE public.secure_payment_obligations SET due_date=${today}-1 WHERE id=${obligation(2)};
    ALTER TABLE public.secure_payment_obligations ENABLE TRIGGER USER;
    ${asUser(owner, summaryQuery(listing, [firstBooking]))} ROLLBACK;`))
  assert.equal((await reportAtOverdueDate()).summary.overdue_centavos, 0)
  assert.equal(await sql(null, `SELECT public.complete_self_service_sandbox('${renter}','${renterSession}','${pending}','failed')`, 'service_role'), 'failed')
  assert.equal((await reportAtOverdueDate()).summary.overdue_centavos, 500000)
})

test('withholds amounts and next payments when a linked ledger cannot reconcile', async () => {
  const report = await db.query(`BEGIN;
    ALTER TABLE public.secure_payment_obligations DISABLE TRIGGER USER;
    UPDATE public.secure_payment_obligations SET amount_centavos=amount_centavos+1
      WHERE booking_id='${secondBooking}' AND kind='rental';
    ALTER TABLE public.secure_payment_obligations ENABLE TRIGGER USER;
    ${asUser(owner, summaryQuery(listing, [firstBooking]))} ROLLBACK;`)
  assert.deepEqual(JSON.parse(report), { listing_id: listing, balanced: false, summary: null, rentals: [] })
  assert.equal((await summary(anotherListing)).balanced, true)
})

test('retains signed rent and reports refunded deposit after reviewed cancellation', async () => {
  const attempt = await sql(renter, `SELECT public.begin_sandbox_checkout(
    (SELECT id FROM public.secure_payment_obligations WHERE booking_id='${anotherBooking}' AND kind='deposit'), '${uuid(40)}')`)
  assert.equal(await sql(null, `SELECT public.complete_self_service_sandbox('${renter}','${renterSession}','${attempt}','succeeded')`, 'service_role'), 'succeeded')
  for (const actor of [renter, owner]) await sql(actor, `SELECT public.request_secure_cancellation('${anotherBooking}','Synthetic cancellation')`)
  await sql(reviewer, `SELECT public.finalize_secure_transaction('${anotherBooking}','cancelled',0,'Synthetic cancellation review')`)
  const result = await summary(anotherListing, [anotherBooking])
  assert.equal(result.balanced, true)
  assert.deepEqual(result.summary, {
    contracted_centavos: 900000, outstanding_centavos: 0, overdue_centavos: 0,
    upcoming_centavos: 0, held_centavos: 0, released_centavos: 0,
    refunded_centavos: 500000, deposit_held_centavos: 0,
  })
  assert.deepEqual(result.rentals, [{ booking_id: anotherBooking, outstanding_centavos: 0, next_due_date: null, next_due_centavos: 0 }])
})
