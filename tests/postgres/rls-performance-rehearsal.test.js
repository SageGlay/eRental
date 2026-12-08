import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { readdirSync } from 'node:fs'
import { asUser, disposableDatabase, read, uuid } from './helpers/disposable-database.js'
import { applyLeaseChain } from './helpers/lease-chain.js'

const db = disposableDatabase('erental_rls_rehearsal')
const [owner, renter, outsider, admin, listing, removed, session, agreement] =
  Array.from({length: 8}, (_, i) => uuid(i + 1))
const start = "(now() AT TIME ZONE 'Asia/Manila')::date + 7"
const run = (actor, statement, role) => db.query(asUser(actor, statement, role))
const tables = [
  ['listings','id'], ['marketplace_user_reports','id'], ['rental_agreements','id'],
  ['rental_application_events','id'], ['rental_handovers','id'],
  ['secure_checkout_attempts','id'], ['secure_funding_events','obligation_id'],
  ['secure_payment_obligations','id'],
]
const catalog = `SELECT jsonb_agg(to_jsonb(p) - 'qual' ORDER BY tablename, policyname)
  FROM pg_policies p WHERE schemaname='public'`
let booking

before(async () => {
  await db.start()
  // Keep the before/after experiment on the reviewed pre-optimization baseline.
  await applyLeaseChain(db.query, '20261206090003_support_ticket_closure.sql')
  await db.query(`
    INSERT INTO auth.users(id) VALUES ('${owner}'), ('${renter}'), ('${outsider}'), ('${admin}');
    INSERT INTO public.admin_users(user_id) VALUES ('${admin}');
    INSERT INTO auth.sessions(id,user_id) VALUES ('${session}','${renter}');
    UPDATE public.profiles SET verified_kind='identity', verified_at=now();
    INSERT INTO public.listings(id,owner_id,category_id,title,description,price,price_period,deposit,location_text,status,removed_by_admin)
    SELECT f.id,'${owner}',c.id,'Synthetic camera','Synthetic fixture listing',100,'day',0,'Iligan City',f.status,f.removed
    FROM (VALUES ('${listing}'::uuid,'available',false), ('${removed}'::uuid,'removed',true)) f(id,status,removed)
    CROSS JOIN public.categories c WHERE c.slug='electronics-gadgets';
  `)
  booking = await run(renter,`INSERT INTO public.bookings(listing_id,renter_id,start_date,end_date)
    VALUES ('${listing}','${renter}',${start},${start}+1) RETURNING id`)
  await run(owner,`UPDATE public.bookings SET status='accepted' WHERE id='${booking}'`)
  await run(owner,`SELECT public.publish_secure_contract('${booking}','${agreement}',1,'Synthetic pricing fixture terms')`)
  await run(owner,`SELECT public.accept_rental_agreement('${booking}','${agreement}')`)
  await run(renter,`SELECT public.accept_rental_agreement('${booking}','${agreement}')`)
  const obligation = await db.query(`SELECT id FROM public.secure_payment_obligations WHERE booking_id='${booking}' AND kind='rental'`)
  const attempt = await run(renter,`SELECT public.begin_sandbox_checkout('${obligation}','${uuid(20)}')`)
  assert.equal(await run(null,`SELECT public.complete_self_service_sandbox('${renter}','${session}','${attempt}','succeeded')`,'service_role'),'succeeded')
  // Seed a separate grandfathered booking to model records from before
  // secure checkout. Only the historical INSERT bypasses current-write guards,
  // inside this network-isolated disposable database; all policy reads are normal.
  const historical = uuid(23)
  await db.query(`
    BEGIN;
    SET LOCAL session_replication_role = replica;
    INSERT INTO public.bookings(id,listing_id,owner_id,renter_id,start_date,end_date,
      price,price_period,deposit,status,secure_payment_required)
    VALUES ('${historical}','${listing}','${owner}','${renter}',(${start})-21,(${start})-20,
      100,'day',0,'completed',false);
    COMMIT;
    INSERT INTO public.rental_handovers(booking_id,stage,condition,notes,recorded_by)
      VALUES ('${historical}','check_in','good','Historical fixture','${owner}');
    INSERT INTO public.marketplace_user_reports(id,reporter_id,subject_id,reason,details)
      VALUES ('${uuid(21)}','${owner}','${renter}','other','Synthetic report'),
             ('${uuid(22)}','${owner}','${admin}','other','Synthetic conflict-of-interest report');
  `)
})
after(db.stop)

async function visible(actor, role='authenticated') {
  const result = {}
  for(const [table,key] of tables) {
    if(role==='anon' && table!=='listings') continue
    result[table] = JSON.parse(await run(actor,`SELECT coalesce(jsonb_agg(${key} ORDER BY ${key}),'[]') FROM public.${table}`,role))
  }
  return result
}

test('eight proposed initplan policies preserve permissions and visible record identities',async()=>{
  const actors = [[owner],[renter],[outsider],[admin],[null],[null,'anon']]
  const prior = []
  for(const [actor,role] of actors) prior.push(await visible(actor,role))
  // Ensure each affected table has actual test rows, so equivalence cannot
  // succeed merely because the fixtures are empty.
  for(const [table] of tables) assert.ok(prior[0][table].length > 0,table)
  assert.ok(prior[0].listings.includes(removed))
  assert.ok(!prior[2].listings.includes(removed))
  assert.ok(!prior[5].listings.includes(removed))
  assert.equal(prior[2].secure_funding_events.length,0)
  assert.equal(prior[2].rental_agreements.length,0)
  assert.equal(prior[3].marketplace_user_reports.length,1)
  assert.equal(prior[4].secure_payment_obligations.length,0)
  const policyMetadata = await db.query(catalog)
  const grants = await db.query("SELECT jsonb_agg(to_jsonb(t) ORDER BY table_name,grantee,privilege_type) FROM information_schema.table_privileges t WHERE table_schema='public'")
  const versions = readdirSync(new URL('../../supabase/migrations', import.meta.url))
    .filter(name => /^\d{14}_m20_rls_and_workload_indexes\.sql$/.test(name))
  assert.ok(versions.length <= 1, 'Only one combined forward migration')
  if (process.env.ERENTAL_M20_REQUIRE_MIGRATION === '1') assert.equal(versions.length, 1)
  if (versions.length) {
    await db.query(read('supabase/migrations/'+versions[0]))
    assert.equal(await db.query(`SELECT count(*) FROM pg_indexes WHERE schemaname='public'
      AND indexname IN ('secure_dispute_statements_case_author_idx','secure_dispute_proposals_case_time_idx','secure_terminal_allocations_booking_idx')`), '3')
  } else {
    await db.query(read('supabase/proposals/rls_initplan_candidate.sql'))
  }
  assert.equal(await db.query(catalog),policyMetadata)
  assert.equal(await db.query("SELECT jsonb_agg(to_jsonb(t) ORDER BY table_name,grantee,privilege_type) FROM information_schema.table_privileges t WHERE table_schema='public'"),grants)
  for(let i=0;i<actors.length;i++) assert.deepEqual(await visible(...actors[i]),prior[i])
  const plan = await run(renter,'EXPLAIN (FORMAT JSON) SELECT id FROM public.secure_payment_obligations')
  assert.match(plan,/InitPlan/)
})
