import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { asUser, disposableDatabase, uuid } from './helpers/disposable-database.js'
import { applyLeaseChain } from './helpers/lease-chain.js'

const db = disposableDatabase('erental_handover_eligibility')
const [owner, renter, outsider, admin, session] = [1, 2, 3, 4, 5].map(uuid)
const today = "(now() AT TIME ZONE 'Asia/Manila')::date"
const user = (actor, sql, role) => db.query(asUser(actor, sql, role))
const eligibility = (actor, booking, role) =>
  user(actor, `SELECT public.secure_handover_eligibility('${booking}')`, role).then(JSON.parse)
let active
let future

async function createRental(number, starts, ends) {
  const listing = uuid(number)
  const agreement = uuid(number + 100)
  await db.query(`INSERT INTO public.listings (id, owner_id, category_id, title, description, price, price_period, deposit, location_text)
    SELECT '${listing}', '${owner}', id, 'Handover fixture', 'Synthetic private rental', 100, 'day', 50, 'Iligan City'
    FROM public.categories WHERE slug = 'other'`)
  const booking = await user(renter, `INSERT INTO public.bookings (listing_id, renter_id, start_date, end_date)
    VALUES ('${listing}', '${renter}', ${starts}, ${ends}) RETURNING id`)
  await user(owner, `UPDATE public.bookings SET status = 'accepted' WHERE id = '${booking}'`)
  await user(owner, `SELECT public.publish_secure_contract('${booking}', '${agreement}', 1, 'Synthetic rental terms')`)
  for (const participant of [owner, renter])
    await user(participant, `SELECT public.accept_rental_agreement('${booking}', '${agreement}')`)
  return booking
}

async function fund(booking, slot, number) {
  const obligation = await db.query(`SELECT id FROM public.secure_payment_obligations WHERE booking_id = '${booking}' AND installment_no = ${slot}`)
  const attempt = await user(renter, `SELECT public.begin_sandbox_checkout('${obligation}', '${uuid(number)}')`)
  assert.equal(await user(null, `SELECT public.complete_self_service_sandbox('${renter}', '${session}', '${attempt}', 'succeeded')`, 'service_role'), 'succeeded')
}

before(async () => {
  await db.start()
  await applyLeaseChain(db.query, '20261206090001_secure_handover_eligibility.sql')
  await db.query(`
    INSERT INTO auth.users (id) VALUES ('${owner}'), ('${renter}'), ('${outsider}'), ('${admin}');
    INSERT INTO auth.sessions (id, user_id) VALUES ('${session}', '${renter}');
    UPDATE public.profiles SET verified_kind = 'identity', verified_at = now();
    INSERT INTO public.admin_users (user_id) VALUES ('${admin}');
  `)
  active = await createRental(10, today, `${today} + 2`)
  future = await createRental(11, `${today} + 1`, `${today} + 3`)
})
after(db.stop)

test('private eligibility read requires a participant and a trusted search path', async () => {
  await assert.rejects(eligibility(outsider, active), /Handover unavailable/)
  await assert.rejects(eligibility(admin, active), /Handover unavailable/)
  await assert.rejects(eligibility(null, active, 'anon'), /permission denied/)
  await assert.rejects(eligibility(null, active, 'service_role'), /permission denied/)
  assert.equal(await db.query(`SELECT prosecdef AND proconfig = ARRAY['search_path=""']
    FROM pg_proc WHERE oid = 'public.secure_handover_eligibility(uuid)'::regprocedure`), 't')
})

test('unfunded and partially funded rentals cannot act, then first, middle and last Manila days qualify', async () => {
  assert.equal((await eligibility(owner, active)).status, 'requirements')
  await fund(active, 0, 30)
  assert.equal((await eligibility(owner, active)).status, 'requirements')
  assert.equal((await eligibility(owner, active)).action, null)
  await fund(active, 1, 31)
  assert.equal((await eligibility(owner, active)).action, 'submit')
  assert.equal((await eligibility(renter, active)).action, null)

  const evaluate = day => db.query(`SELECT erental_events.physical_handover_status('${active}', ${day})`)
  assert.equal(await evaluate(`${today} - 1`), 'scheduled')
  for (const date of [today, `${today} + 1`, `${today} + 2`]) assert.equal(await evaluate(date), 'open')
  assert.equal(await evaluate(`${today} + 3`), 'ended')

  // Generate timestamps 1 ms before and at Manila midnight from the fixture's
  // typed start date. The session's UTC timezone must not shift either day.
  const boundary = 'b.start_date::timestamp AT TIME ZONE \'Asia/Manila\''
  const states = await db.query(`SET TIME ZONE 'UTC';
    SELECT erental_events.physical_handover_status(b.id, (((${boundary}) - interval '1 millisecond') AT TIME ZONE 'Asia/Manila')::date),
      erental_events.physical_handover_status(b.id, ((${boundary}) AT TIME ZONE 'Asia/Manila')::date)
    FROM public.bookings b WHERE b.id = '${active}'`)
  assert.equal(states, 'scheduled|open')
})

test('a funded future rental gets a date and an upcoming action without submission authority', async () => {
  await fund(future, 0, 40)
  await fund(future, 1, 41)
  const status = await eligibility(owner, future)
  assert.equal(status.status, 'scheduled')
  assert.equal(status.opens_on, await db.query(`SELECT ${today} + 1`))
  assert.equal(status.action, null)
  assert.equal(await user(owner, `SELECT public.can_upload_secure_handover('${future}/${uuid(42)}.jpg')`), 'f')
  await assert.rejects(user(owner, `SELECT public.submit_secure_handover('${future}', '${uuid(42)}', 'good', 'Synthetic handover')`), /rental dates must qualify/)
  const actions = JSON.parse(await user(owner, "SELECT public.rental_action_center('owner')"))
  assert.ok(actions.upcoming.some(row => row.entity_id === future && row.kind === 'handover_scheduled'))
  assert.ok(actions.attention.some(row => row.entity_id === active && row.kind === 'handover_prepare'))
  assert.ok(!actions.attention.some(row => row.entity_id === future && row.kind === 'handover_prepare'))
})

test('private evidence stays readable while verification and holds withhold code actions', async () => {
  const evidence = uuid(50)
  const path = `${active}/${evidence}.jpg`
  assert.equal(await user(owner, `SELECT public.can_upload_secure_handover('${path}')`), 't')
  await db.query(`INSERT INTO storage.objects(bucket_id, name, metadata, owner_id)
    VALUES ('secure-handover-photos', '${path}', '{"mimetype":"image/jpeg","size":12}', '${owner}')`)
  await user(owner, `SELECT public.submit_secure_handover('${active}', '${evidence}', 'good', 'Synthetic handover evidence')`)
  const awaiting = await eligibility(renter, active)
  assert.equal(awaiting.action, 'issue')
  assert.equal(awaiting.evidence_id, evidence)
  const code = await user(renter, `SELECT public.issue_secure_handover_code('${active}', '${evidence}')`)
  const confirming = await eligibility(owner, active)
  assert.equal(confirming.action, 'confirm')
  assert.equal(confirming.evidence_id, evidence)

  await db.query(`UPDATE public.profiles SET verified_kind = NULL, verified_at = NULL WHERE id = '${renter}'`)
  assert.equal((await eligibility(owner, active)).status, 'requirements')
  await assert.rejects(user(owner, `SELECT public.confirm_secure_handover('${active}', '${evidence}', '${code}')`), /Handover unavailable/)
  await db.query(`UPDATE public.profiles SET verified_kind = 'identity', verified_at = now() WHERE id = '${renter}'`)

  await user(renter, `SELECT public.freeze_secure_release('${active}', 'Synthetic unresolved hold')`)
  assert.equal((await eligibility(renter, active)).status, 'paused')
  assert.equal((await eligibility(owner, active)).action, null)
  await assert.rejects(user(renter, `SELECT public.issue_secure_handover_code('${active}', '${evidence}')`), /Handover unavailable/)
  await assert.rejects(user(owner, `SELECT public.confirm_secure_handover('${active}', '${evidence}', '${code}')`), /Handover unavailable/)
  assert.equal(await user(renter, `SELECT id FROM public.secure_handover_evidence WHERE id = '${evidence}'`), evidence)
  assert.equal(await user(outsider, `SELECT id FROM public.secure_handover_evidence WHERE id = '${evidence}'`), '')
})
