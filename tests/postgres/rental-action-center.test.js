import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { asUser, disposableDatabase, read, uuid } from './helpers/disposable-database.js'
import { applyLeaseChain } from './helpers/lease-chain.js'

const db = disposableDatabase('erental_action_center')
const [owner, renter, outsider, reviewer, session] = [1, 2, 3, 4, 5].map(uuid)
const [listing, viewing, contract, handover, otherListing, blockedDate] = [10, 11, 12, 13, 14, 15].map(uuid)
const correctedHandover = uuid(16)
const today = "(now() AT TIME ZONE 'Asia/Manila')::date"
const sql = (actor, statement, role) => db.query(asUser(actor, statement, role))
const load = (actor, role, tail = '', pgRole) => sql(actor, `SELECT public.rental_action_center('${role}'${tail})`, pgRole).then(JSON.parse)
const rows = result => [...result.attention, ...result.upcoming, ...result.recent]
const obligation = (booking, slot) => `(SELECT id FROM public.secure_payment_obligations WHERE booking_id='${booking}' AND installment_no=${slot})`
let booking
let nextBooking

async function application(target, start, end) {
  const quote = `public.fixed_term_lease_quote('${target}',${start},${end})`
  return sql(renter, `SELECT public.request_fixed_term_lease('${target}',${start},${end},${quote},NULL,'{}')`)
}

before(async () => {
  await db.start()
  await applyLeaseChain(db.query, '20261203191829_listing_payment_summary.sql')
  await db.query(read('supabase/migrations/20261204095214_rental_action_center.sql'))
  await db.query(`
    INSERT INTO auth.users(id) VALUES ('${owner}'), ('${renter}'), ('${outsider}'), ('${reviewer}');
    INSERT INTO auth.sessions(id,user_id) VALUES ('${session}','${renter}');
    UPDATE public.profiles SET verified_kind='identity',verified_at=now();
    INSERT INTO public.admin_users(user_id) VALUES ('${reviewer}');
    INSERT INTO public.listings(id,owner_id,category_id,title,description,price,price_period,deposit,location_text,rental_arrangement)
      SELECT fixtures.id,'${owner}',category.id,fixtures.title,'Synthetic rental',5000,'month',5000,'Iligan City','fixed_term'
      FROM (VALUES ('${listing}'::uuid,'Synthetic apartment'), ('${otherListing}'::uuid,'Synthetic studio')) AS fixtures(id,title)
      CROSS JOIN public.categories category WHERE category.slug='residential-properties';
  `)
  booking = await application(listing, today, `(${today}+interval '2 months')::date-1`)
  nextBooking = await application(otherListing, `${today}+10`, `(${today}+10+interval '1 month')::date-1`)
  await sql(owner, `SELECT public.create_listing_availability_block('${blockedDate}','${otherListing}',${today}+10,${today}+11,'maintenance',NULL)`)
})

after(db.stop)

test('requires authentication and isolates customer roles and listing ownership', async () => {
  await assert.rejects(load(null, 'renter'), /Action center unavailable/i)
  await assert.rejects(load(null, 'renter', '', 'anon'), /permission denied/)
  await assert.rejects(load(null, 'owner', '', 'service_role'), /permission denied/)
  await assert.rejects(load(owner, 'admin'), /Action center unavailable/i)
  await assert.rejects(load(renter, 'owner', `,'${listing}'`), /Action center unavailable/i)
  await assert.rejects(load(reviewer, 'owner', `,'${listing}'`), /Action center unavailable/i)
  assert.deepEqual(rows(await load(outsider, 'renter')), [])
  assert.deepEqual(rows(await load(renter, 'owner')), [])
  assert.equal(rows(await load(owner, 'owner', `,'${listing}'`))[0].entity_id, booking)
  const calendar = rows(await load(owner, 'owner', `,'${otherListing}','calendar'`))
  assert.deepEqual(calendar.map(row => [row.kind, row.entity_id]), [['availability_conflict', nextBooking]])
  assert.deepEqual(rows(await load(owner, 'owner', `,'${listing}','calendar'`)), [])
})

test('business transitions replace agreement, funding and handover tasks in priority order', async () => {
  assert.deepEqual(rows(await load(renter, 'renter')), [])
  await sql(owner, `UPDATE public.bookings SET status='accepted' WHERE id='${booking}'`)
  assert.ok(rows(await load(owner, 'owner')).some(row => row.kind === 'agreement_publish' && row.entity_id === booking))
  await sql(owner, `SELECT public.publish_secure_contract('${booking}','${contract}',2,'Synthetic accepted terms')`)
  const needsAcceptance = result => result.attention.some(row => row.kind === 'agreement_accept' && row.entity_id === booking)
  assert.equal(needsAcceptance(await load(renter, 'renter')), true)
  await sql(renter, `SELECT public.mark_notification_read(id) FROM public.notifications
    WHERE entity_id='${booking}' AND event_type='rental_agreement_published'`)
  assert.equal(needsAcceptance(await load(renter, 'renter')), true)
  await sql(renter, `SELECT public.accept_rental_agreement('${booking}','${contract}')`)
  assert.equal(needsAcceptance(await load(renter, 'renter')), false)
  assert.equal(needsAcceptance(await load(owner, 'owner')), true)
  await sql(owner, `SELECT public.accept_rental_agreement('${booking}','${contract}')`)
  const initial = (await load(renter, 'renter')).attention.filter(row => row.kind === 'payment_initial')
  assert.equal(initial.length, 2)
  assert.ok(initial.every(row => row.priority === 2 && row.amount_centavos === 500000))
  assert.equal(needsAcceptance(await load(owner, 'owner')), false)
  const paymentActions = result => rows(result).filter(row => row.entity_id === booking && row.kind.startsWith('payment_'))
  const ownerPayments = paymentActions(await load(owner, 'owner'))
  assert.ok(initial.every(action => ownerPayments.some(row => row.source_id === action.source_id)))
  for (const participant of [renter, owner]) {
    await sql(reviewer, `SELECT public.admin_account_action('${participant}','suspend','Synthetic checkout restriction')`)
    assert.deepEqual(paymentActions(await load(renter, 'renter')), [])
    assert.deepEqual(paymentActions(await load(owner, 'owner')), ownerPayments)
    await sql(reviewer, `SELECT public.admin_account_action('${participant}','reinstate','Synthetic checkout restriction lifted')`)
    assert.deepEqual(paymentActions(await load(renter, 'renter')), initial)
  }
  const inconsistent = await db.query(`BEGIN;
    ALTER TABLE public.secure_payment_obligations DISABLE TRIGGER USER;
    UPDATE public.secure_payment_obligations SET amount_centavos=amount_centavos+1 WHERE id=${obligation(booking, 0)};
    ${asUser(renter, `SELECT public.rental_action_center('renter')`)} ROLLBACK;`)
  const flagged = rows(JSON.parse(inconsistent)).filter(row => row.entity_id === booking)
  assert.deepEqual(flagged.map(row => [row.kind, row.status, row.amount_centavos]), [['payment_reconciliation', 'under_review', null]])
  const ownerSurfaces = ['overview', 'rentals', 'payments', 'calendar']
  const ownerResults = await db.query(`BEGIN;
    ALTER TABLE public.secure_payment_obligations DISABLE TRIGGER USER;
    UPDATE public.secure_payment_obligations SET amount_centavos=amount_centavos+1 WHERE id=${obligation(booking, 0)};
    ${asUser(owner, `SELECT jsonb_build_array(${ownerSurfaces.map(surface =>
      `public.rental_action_center('owner','${listing}','${surface}')`).join(',')})`)} ROLLBACK;`)
  const bySurface = JSON.parse(ownerResults).map(result =>
    rows(result).map(row => [row.kind, row.listing_id, row.amount_centavos]))
  const review = [['payment_reconciliation', listing, null]]
  assert.deepEqual(bySurface, [review, review, review, []])
  await assert.rejects(sql(owner, `SELECT public.begin_sandbox_checkout(${obligation(booking, 0)},'${uuid(30)}')`), /Checkout unavailable/)
  for (const slot of [0, 1]) {
    const attempt = await sql(renter, `SELECT public.begin_sandbox_checkout(${obligation(booking, slot)},'${uuid(30 + slot)}')`)
    const source = await db.query(`SELECT ${obligation(booking, slot)}`)
    const pending = (await load(renter, 'renter')).attention.find(row => row.source_id === source)
    assert.equal(pending.kind, 'payment_pending')
    if (slot === 0) {
      await sql(reviewer, `SELECT public.admin_account_action('${owner}','suspend','Synthetic pending checkout restriction')`)
      await assert.rejects(sql(null, `SELECT public.complete_self_service_sandbox('${renter}','${session}','${attempt}','succeeded')`, 'service_role'), /Checkout unavailable/)
      assert.deepEqual(paymentActions(await load(renter, 'renter')), [pending])
      await sql(reviewer, `SELECT public.admin_account_action('${owner}','reinstate','Synthetic pending checkout restriction lifted')`)
    }
    assert.equal(await sql(null, `SELECT public.complete_self_service_sandbox('${renter}','${session}','${attempt}','succeeded')`, 'service_role'), 'succeeded')
    assert.equal(rows(await load(renter, 'renter')).some(row => row.source_id === source), false)
  }
  assert.ok(rows(await load(owner, 'owner')).some(row => row.kind === 'handover_prepare' && row.entity_id === booking))
  assert.equal(rows(await load(renter, 'renter')).some(row => row.kind === 'handover_acknowledge'), false)
  await db.query(`INSERT INTO storage.objects(bucket_id,name,metadata,owner_id)
    VALUES ('secure-handover-photos','${booking}/${handover}.jpg','{"mimetype":"image/jpeg","size":12}','${owner}'),
      ('secure-handover-photos','${booking}/${correctedHandover}.jpg','{"mimetype":"image/jpeg","size":12}','${owner}')`)
  await sql(owner, `SELECT public.submit_secure_handover('${booking}','${handover}','good','Synthetic handover')`)
  assert.ok(rows(await load(renter, 'renter')).some(row => row.kind === 'handover_acknowledge' && row.entity_id === booking))
  const code = await sql(renter, `SELECT public.issue_secure_handover_code('${booking}','${handover}')`)
  assert.equal(rows(await load(renter, 'renter')).some(row => row.kind === 'handover_acknowledge'), false)
  assert.ok(rows(await load(owner, 'owner')).some(row => row.kind === 'handover_confirm' && row.entity_id === booking))
  await sql(owner, `SELECT public.confirm_secure_handover('${booking}','${handover}','${code}')`)
  assert.equal(rows(await load(owner, 'owner')).some(row => row.kind === 'handover_confirm'), false)
  await sql(reviewer, `SELECT public.review_secure_handover('${booking}','${handover}','rejected','Synthetic review')`)
  assert.deepEqual(rows(await load(owner, 'owner')).filter(row => row.kind.startsWith('handover_')).map(row => row.kind), ['handover_resubmit'])
  assert.equal(rows(await load(renter, 'renter')).some(row => row.kind.startsWith('handover_')), false)
  await sql(owner, `SELECT public.submit_secure_handover('${booking}','${correctedHandover}','good','Synthetic corrected handover')`)
  assert.equal(rows(await load(owner, 'owner')).some(row => row.kind === 'handover_resubmit'), false)
  assert.ok(rows(await load(renter, 'renter')).some(row => row.kind === 'handover_acknowledge'))
  const correctedCode = await sql(renter, `SELECT public.issue_secure_handover_code('${booking}','${correctedHandover}')`)
  await sql(owner, `SELECT public.confirm_secure_handover('${booking}','${correctedHandover}','${correctedCode}')`)
  await sql(reviewer, `SELECT public.review_secure_handover('${booking}','${correctedHandover}','approved','Synthetic review')`)

  const overdue = await db.query(`BEGIN;
    ALTER TABLE public.secure_payment_obligations DISABLE TRIGGER USER;
    UPDATE public.secure_payment_obligations SET due_date=${today}-1 WHERE id=${obligation(booking, 2)};
    ${asUser(renter, `SELECT public.rental_action_center('renter')`)} ROLLBACK;`)
  assert.deepEqual(JSON.parse(overdue).attention.slice(0, 1).map(row => [row.kind, row.priority, row.status]), [['payment_overdue', 1, 'overdue']])

  await sql(renter, `SELECT public.open_secure_dispute('${booking}','${uuid(50)}','other','Synthetic issue')`)
  const disputed = await load(renter, 'renter')
  assert.equal(disputed.attention[0].kind, 'dispute_review')
  assert.equal(rows(disputed).some(row => row.kind.startsWith('payment_') && row.entity_id === booking), false)
})

test('confirmed viewing uses the accepted schedule and cancellation removes it', async () => {
  await sql(renter, `SELECT public.request_viewing('${viewing}','${listing}',now()+interval '2 days','Synthetic private note')`)
  const request = (await load(owner, 'owner')).attention.find(row => row.entity_id === viewing)
  assert.equal(request.kind, 'viewing_request')
  assert.equal(request.priority, 5)
  await sql(owner, `SELECT public.update_viewing('${viewing}',1,'confirm',NULL,'Synthetic private place')`)
  const confirmed = (await load(renter, 'renter')).upcoming.find(row => row.entity_id === viewing)
  assert.equal(confirmed.kind, 'viewing_confirmed')
  assert.ok(Date.parse(confirmed.appointment_at) > Date.now())
  assert.doesNotMatch(JSON.stringify(confirmed), /private/)
  await sql(owner, `SELECT public.update_viewing('${viewing}',2,'propose',now()+interval '4 days','Synthetic private alternative')`)
  assert.equal((await load(renter, 'renter')).attention.find(row => row.entity_id === viewing).kind, 'viewing_proposal')
  assert.equal((await load(owner, 'owner')).upcoming.find(row => row.entity_id === viewing).appointment_at, confirmed.appointment_at)
  await sql(renter, `SELECT public.update_viewing('${viewing}',3,'accept_proposal')`)
  assert.ok(Date.parse((await load(renter, 'renter')).upcoming.find(row => row.entity_id === viewing).appointment_at) > Date.parse(confirmed.appointment_at))
  await sql(renter, `SELECT public.update_viewing('${viewing}',4,'cancel')`)
  assert.equal(rows(await load(renter, 'renter')).some(row => row.entity_id === viewing), false)
})
