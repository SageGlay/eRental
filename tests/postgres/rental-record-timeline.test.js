import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { asUser, disposableDatabase, literal, uuid } from './helpers/disposable-database.js'
import { applyLeaseChain } from './helpers/lease-chain.js'

const db = disposableDatabase('erental_record_timeline')
const [owner, renter, outsider, reviewer, session, listing, agreement, handover, returned] = Array.from({ length: 9 }, (_, i) => uuid(i + 1))
const today = "(now() AT TIME ZONE 'Asia/Manila')::date"
const sql = (actor, statement, role) => db.query(asUser(actor, statement, role))
let booking

const timeline = (actor, cursor = '', role) => sql(actor, `SELECT coalesce(json_agg(t),'[]') FROM public.rental_record_timeline('${booking}'${cursor}) t`, role).then(JSON.parse)

before(async () => {
  await db.start()
  await applyLeaseChain(db.query, '20261205090002_rental_record_timeline.sql')
  await db.query(`
    INSERT INTO auth.users(id) VALUES ('${owner}'), ('${renter}'), ('${outsider}'), ('${reviewer}');
    INSERT INTO auth.sessions(id,user_id) VALUES ('${session}','${renter}');
    UPDATE public.profiles SET verified_kind='identity',verified_at=now();
    INSERT INTO public.admin_users(user_id) VALUES ('${reviewer}');
    INSERT INTO public.listings(id,owner_id,category_id,title,description,price,price_period,deposit,location_text)
      SELECT '${listing}','${owner}',id,'Synthetic camera','Synthetic rental evidence fixture',500,'day',375,'Iligan City'
      FROM public.categories WHERE slug='electronics-gadgets';
  `)
  booking = await sql(renter, `INSERT INTO public.bookings(listing_id,renter_id,start_date,end_date,message)
    VALUES ('${listing}','${renter}',${today},${today},'Private fixture message') RETURNING id`)
})

after(db.stop)

test('returns participant-scoped application records without unpublished history or private notes', async () => {
  const pending = await timeline(renter)
  assert.deepEqual(pending.map(({ kind, state, actor_role, reference }) => [kind, state, actor_role, reference]),
    [['application_submitted', 'pending', 'renter', booking]])
  assert.ok(Number.isFinite(Date.parse(pending[0].happened_at)))
  assert.deepEqual(await timeline(owner), pending)
  assert.doesNotMatch(JSON.stringify(pending), /Private fixture message/)
  await assert.rejects(timeline(outsider), /Rental record unavailable/)
  await assert.rejects(timeline(reviewer), /Rental record unavailable/)
  await assert.rejects(timeline(null, '', 'anon'), /permission denied/)
  await assert.rejects(timeline(null, '', 'service_role'), /permission denied/)
  await assert.rejects(timeline(renter, ", now(), NULL"), /Invalid rental timeline cursor/)
})

test('records confirmed events from existing sources without treating funding as possession', async () => {
  await sql(owner, `UPDATE public.bookings SET status='accepted' WHERE id='${booking}'`)
  await sql(owner, `SELECT public.publish_secure_contract('${booking}','${agreement}',1,'Private synthetic terms')`)
  await sql(renter, `SELECT public.accept_rental_agreement('${booking}','${agreement}')`)
  assert.deepEqual((await timeline(renter)).map(row => row.kind), [
    'renter_accepted', 'agreement_published', 'booking_status', 'application_submitted',
  ])
  await sql(owner, `SELECT public.accept_rental_agreement('${booking}','${agreement}')`)
  for (const slot of [0, 1]) {
    const attempt = await sql(renter, `SELECT public.begin_sandbox_checkout(
      (SELECT id FROM public.secure_payment_obligations WHERE booking_id='${booking}' AND installment_no=${slot}),'${uuid(15 + slot)}')`)
    assert.equal(await sql(null, `SELECT public.complete_self_service_sandbox('${renter}','${session}','${attempt}','succeeded')`, 'service_role'), 'succeeded')
  }
  const funded = await timeline(owner)
  assert.equal(funded.filter(row => row.kind === 'funding').length, 2)
  assert.ok(funded.some(row => row.kind === 'checkout' && row.state === 'pending'))
  assert.ok(funded.every(row => !row.kind.startsWith('handover') && !row.kind.startsWith('return')))
  assert.doesNotMatch(JSON.stringify(funded), /Private synthetic terms/)

  await db.query(`INSERT INTO storage.objects(bucket_id,name,metadata,owner_id)
    VALUES ('secure-handover-photos','${booking}/${handover}.jpg','{"mimetype":"image/jpeg","size":12}','${owner}'),
           ('secure-return-photos','${booking}/${returned}.jpg','{"mimetype":"image/jpeg","size":12}','${owner}');`)
  await sql(owner, `SELECT public.submit_secure_handover('${booking}','${handover}','good','Private handover evidence')`)
  const code = await sql(renter, `SELECT public.issue_secure_handover_code('${booking}','${handover}')`)
  await sql(owner, `SELECT public.confirm_secure_handover('${booking}','${handover}','${code}')`)
  await sql(reviewer, `SELECT public.review_secure_handover('${booking}','${handover}','approved','Private review reason')`)
  await sql(owner, `SELECT public.submit_secure_return('${booking}','${returned}','good','Private return evidence',0,NULL)`)
  await sql(renter, `SELECT public.respond_secure_return('${booking}','${returned}','accept',NULL)`)
  assert.deepEqual((await timeline(renter)).slice(0, 2).map(row => row.kind), ['return_response', 'return_submitted'])
  await sql(reviewer, `SELECT public.finalize_secure_transaction('${booking}','completed',0,'Private settlement reason')`)
  const settled = await timeline(owner)
  assert.ok(settled.some(row => row.kind === 'settlement' && row.actor_role === 'reviewer' && row.state === 'completed'))
  assert.ok(settled.some(row => row.kind === 'handover_review' && row.reference === handover))
  assert.ok(settled.some(row => row.kind === 'release' && row.state === 'rental'))
  assert.doesNotMatch(JSON.stringify(settled), /Private|[.]jpg|photo_path|actor_id/)
})

test('uses an exact server cursor for events at the same time', async () => {
  await db.query(`INSERT INTO public.secure_transaction_audit(booking_id,entity,action,reference,state,recorded_at)
    SELECT '${booking}','secure_checkout_attempts','UPDATE',n::text,'failed', '9999-01-01'::timestamptz
    FROM generate_series(1,31) n;`)
  const first = await timeline(renter)
  assert.equal(first.length, 26)
  const lastShown = first[24]
  const second = await timeline(owner, `, ${literal(lastShown.happened_at)}, ${literal(lastShown.event_key)}`)
  assert.equal(second[0].event_key, first[25].event_key)
  assert.equal(new Set([...first.slice(0, 25), ...second].map(row => row.event_key)).size, 25 + second.length)
})
