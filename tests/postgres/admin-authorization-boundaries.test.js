import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { asUser, disposableDatabase, literal, uuid } from './helpers/disposable-database.js'
import { applyLeaseChain } from './helpers/lease-chain.js'

const db = disposableDatabase('erental_admin_boundaries')
const [owner, renter, member, administrator, listing, report] =
  Array.from({length: 6}, (_, i) => uuid(i + 1))
const day = "(now() AT TIME ZONE 'Asia/Manila')::date"
let booking

const queueReads = [
  'SELECT public.admin_automation_overview()',
  'SELECT public.admin_marketplace_overview()',
  "SELECT public.admin_marketplace_rows('accounts','',0)",
  "SELECT public.admin_marketplace_rows('transactions','',0)",
  "SELECT public.admin_marketplace_rows('audit','',0)",
  'SELECT public.secure_handover_queue(0)',
  'SELECT public.secure_settlement_queue(0)',
  'SELECT public.secure_dispute_queue(0)',
]

async function denied(actor, statement, role = 'authenticated') {
  // Assert the exact authorization SQLSTATE. An unrelated validation failure
  // must not make the test pass. If a call succeeds, the transaction fails.
  await db.query(asUser(actor, `DO $deny$
    BEGIN
      EXECUTE ${literal(statement)};
      RAISE EXCEPTION 'Expected authorization denial';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END $deny$`, role))
}

before(async () => {
  await db.start()
  await applyLeaseChain(db.query)
  await db.query(`
    INSERT INTO auth.users(id) VALUES ('${owner}'), ('${renter}'), ('${member}'), ('${administrator}');
    INSERT INTO public.admin_users(user_id) VALUES ('${administrator}');
    UPDATE public.profiles SET verified_kind='identity',verified_at=now();
  `)
  await db.query(asUser(owner, `INSERT INTO public.listings
    (id,owner_id,category_id,title,description,price,price_period,deposit,location_text,status)
    VALUES ('${listing}','${owner}',(SELECT id FROM public.categories WHERE slug='electronics-gadgets'),
      'Synthetic camera','Synthetic authorization fixture',100,'day',0,'Iligan City','available')`))
  booking = await db.query(asUser(renter, `INSERT INTO public.bookings
    (listing_id,renter_id,start_date,end_date)
    VALUES ('${listing}','${renter}',${day}+7,${day}+8) RETURNING id`))
  await db.query(asUser(owner, `UPDATE public.bookings SET status='accepted' WHERE id='${booking}'`))
})
after(db.stop)

test('all reviewed administration reads reject guests and ordinary signed-in users', async () => {
  assert.equal(await db.query(asUser(member, 'SELECT public.is_admin()')), 'f')
  assert.equal(await db.query(asUser(administrator, 'SELECT public.is_admin()')), 't')
  for (const statement of queueReads) {
    await denied(null, statement, 'anon')
    await denied(member, statement)
    // Positive control: each reviewed endpoint works for an independent admin.
    const result = await db.query(asUser(administrator, statement))
    assert.ok(result.length > 0, statement)
    assert.doesNotThrow(() => JSON.parse(result), statement)
  }
})

test('ordinary users cannot invoke reviewed moderation or settlement mutations', async () => {
  const before = await db.query(`SELECT jsonb_build_object(
    'listing', (SELECT to_jsonb(l) FROM public.listings l WHERE id='${listing}'),
    'booking', (SELECT to_jsonb(b) FROM public.bookings b WHERE id='${booking}'),
    'suspensions', (SELECT count(*) FROM erental_events.account_suspensions),
    'moderation', (SELECT count(*) FROM erental_events.listing_moderation),
    'settlements', (SELECT count(*) FROM public.secure_transaction_settlements),
    'handover_decisions', (SELECT count(*) FROM public.secure_handover_decisions)
  )`)
  for (const statement of [
    `SELECT public.admin_account_action('${owner}','suspend','Synthetic security test')`,
    `SELECT public.admin_listing_action('${listing}','unpublish','Synthetic security test',NULL)`,
    `SELECT public.admin_review_listing_quality('${listing}','passed','Synthetic security test')`,
    `SELECT public.admin_catalog_action('category',NULL,'Synthetic security test',true,'Synthetic security test')`,
    `SELECT public.admin_resolve_user_report('${report}','dismissed','Synthetic security test')`,
    `SELECT public.review_secure_handover('${booking}','${uuid(20)}','approved','Synthetic security test')`,
    `SELECT public.finalize_secure_transaction('${booking}','cancelled',0,'Synthetic security test')`,
  ]) {
    await denied(member, statement)
    await denied(null, statement, 'anon')
  }
  const after = await db.query(`SELECT jsonb_build_object(
    'listing', (SELECT to_jsonb(l) FROM public.listings l WHERE id='${listing}'),
    'booking', (SELECT to_jsonb(b) FROM public.bookings b WHERE id='${booking}'),
    'suspensions', (SELECT count(*) FROM erental_events.account_suspensions),
    'moderation', (SELECT count(*) FROM erental_events.listing_moderation),
    'settlements', (SELECT count(*) FROM public.secure_transaction_settlements),
    'handover_decisions', (SELECT count(*) FROM public.secure_handover_decisions)
  )`)
  assert.equal(after, before)
})
