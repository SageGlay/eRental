import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { asUser, disposableDatabase, read, uuid } from './helpers/disposable-database.js'
import { applyLeaseChain } from './helpers/lease-chain.js'

const db = disposableDatabase('erental_lease_continuation')
const owner = uuid(101), renter = uuid(102), outsider = uuid(103), admin = uuid(104)
const source = uuid(110), successor = uuid(111), listing = uuid(112), session = uuid(113)
const originalAgreement = uuid(114), newAgreement = uuid(115), physicalEvidence = uuid(116)
const continuity = uuid(118)
const today = "(now() AT TIME ZONE 'Asia/Manila')::date"
const sql = (actor, statement, role) => db.query(asUser(actor, statement, role))
const status = (actor, booking = successor) => sql(actor, "SELECT public.lease_continuation_status('" + booking + "')").then(JSON.parse)
const confirm = (evidence, booking = successor) => "SELECT public.acknowledge_lease_continuation('" + booking + "','" + evidence + "')"
const review = "SELECT public.review_secure_handover('" + successor + "','" + continuity + "','approved','Both confirmations verified')"
const reconciliation = booking => sql(renter, "SELECT public.secure_transaction_reconciliation('" + booking + "')").then(JSON.parse)

async function contract(booking, agreement) {
  const periods = await db.query("SELECT jsonb_array_length(lease_snapshot->'schedule') FROM public.bookings WHERE id='" + booking + "'")
  await sql(owner, "SELECT public.publish_secure_contract('" + booking + "','" + agreement + "'," + periods + ",'Separate lease terms')")
  for (const actor of [owner, renter]) await sql(actor, "SELECT public.accept_rental_agreement('" + booking + "','" + agreement + "')")
}

async function fund(booking, key, initialOnly = false) {
  const ids = (await db.query("SELECT id FROM public.secure_payment_obligations WHERE booking_id='" +
    booking + "'" + (initialOnly ? ' AND installment_no IN (0,1)' : '') + ' ORDER BY installment_no')).split('\n')
  for (let index = 0; index < ids.length; index += 1) {
    const attempt = await sql(renter, "SELECT public.begin_sandbox_checkout('" + ids[index] + "','" + uuid(key + index) + "')")
    assert.equal(await sql(null, "SELECT public.complete_self_service_sandbox('" + renter + "','" +
      session + "','" + attempt + "','succeeded')", 'service_role'), 'succeeded')
  }
}

before(async () => {
  await db.start()
  await applyLeaseChain(db.query, '20261205090002_rental_record_timeline.sql')
  await db.query(read('supabase/migrations/20261206090001_secure_handover_eligibility.sql'))
  await db.query(
    "INSERT INTO auth.users(id) VALUES ('" + owner + "'),('" + renter + "'),('" + outsider + "'),('" + admin + "');" +
    "INSERT INTO auth.sessions(id,user_id) VALUES ('" + session + "','" + renter + "');" +
    "UPDATE public.profiles SET verified_kind='identity',verified_at=now();" +
    "INSERT INTO public.admin_users(user_id) VALUES ('" + admin + "');" +
    "INSERT INTO public.listings(id,owner_id,category_id,title,description,price,price_period,deposit,location_text,rental_arrangement) " +
    "SELECT '" + listing + "','" + owner + "',id,'Test residence','Synthetic residential lease',5000,'month',4200,'Iligan City','fixed_term' " +
    "FROM public.categories WHERE slug='residential-properties';"
  )

  // Only the historical booking is seeded directly so the test clock can be
  // after its valid booking and physical-handover dates. Both quotes, both
  // signed agreements, owner approval, funding and release use normal rules.
  const previousStart = "(" + today + " - interval '1 month')::date"
  const previousEnd = today + ' - 1'
  const nextEnd = "(" + today + " + interval '1 month')::date - 1"
  await db.query(
    "SET session_replication_role=replica;" +
    "INSERT INTO public.bookings(id,listing_id,owner_id,renter_id,start_date,end_date,price,price_period,deposit,status,secure_payment_required,lease_snapshot) " +
    "SELECT '" + source + "',l.id,l.owner_id,'" + renter + "'," + previousStart + "," + previousEnd +
    ",l.price,l.price_period,l.deposit,'accepted',true,erental_events.fixed_term_offer(l," + previousStart + "," + previousEnd +
    ") FROM public.listings l WHERE l.id='" + listing + "';" +
    "RESET session_replication_role;"
  )
  await contract(source, originalAgreement)
  await fund(source, 200)
  await db.query(
    "INSERT INTO public.secure_handover_evidence(id,booking_id,agreement_id,photo_path,condition,notes,renter_ack_at,owner_confirmed_at,review_status) " +
    "VALUES ('" + physicalEvidence + "','" + source + "','" + originalAgreement + "','" + source + '/' + physicalEvidence +
    ".jpg','good','Fixture historical condition',now()-interval '2 days',now()-interval '2 days','approved');" +
    "INSERT INTO public.secure_handover_decisions(evidence_id,reviewer_id,decision,reason) VALUES ('" +
    physicalEvidence + "','" + admin + "','approved','Fixture historical review');"
  )
  const originalRent = (await db.query("SELECT id FROM public.secure_payment_obligations WHERE booking_id='" +
    source + "' AND kind='rental' ORDER BY installment_no")).split('\n')
  for (const obligation of originalRent) await sql(admin, "SELECT public.release_secure_installment('" +
    source + "','" + obligation + "','" + physicalEvidence + "','Reconciled historical rent')")
  await db.query(
    "SET request.jwt.claim.sub = '" + renter + "';" +
    "INSERT INTO public.bookings(id,listing_id,renter_id,start_date,end_date,lease_snapshot,renewal_of,renewal_request_id) " +
    "SELECT '" + successor + "',l.id,'" + renter + "'," + today + "," + nextEnd + ",erental_events.fixed_term_offer(l," + today +
    "," + nextEnd + "),'" + source + "','" + uuid(117) + "' FROM public.listings l WHERE l.id='" + listing + "'"
  )
  await sql(owner, "UPDATE public.bookings SET status='accepted' WHERE id='" + successor + "'")
  await contract(successor, newAgreement)
})
after(db.stop)

test('requires actual custody provenance, separate funding, and current participant consent', async () => {
  assert.equal((await status(owner)).eligible, false)
  await assert.rejects(status(outsider), /continuation unavailable/i)
  await assert.rejects(sql(outsider, confirm(continuity)), /continuation unavailable/i)
  await assert.rejects(sql(null, confirm(continuity), 'anon'), /permission denied/i)
  await assert.rejects(sql(owner, confirm(continuity)), /fully reconciled/i)
  await fund(successor, 210, true)
  assert.equal((await status(renter)).eligible, true)
  const physical = JSON.parse(await sql(owner, "SELECT public.secure_handover_eligibility('" + successor + "')"))
  assert.equal(physical.status, 'continued_occupancy')
  assert.equal(physical.action, null)
  await assert.rejects(sql(renter, confirm(continuity)), /current acknowledgment/i)
  await assert.rejects(sql(owner, "SELECT public.submit_secure_handover('" + successor + "','" + uuid(119) +
    "','good','No physical transfer')"), /dates must qualify/i)
  assert.equal(await sql(owner, "SELECT public.can_upload_secure_handover('" + successor + '/' + uuid(119) + ".jpg')"), 'f')

  const concurrent = await db.race(asUser(owner, confirm(continuity)), asUser(owner, confirm(uuid(120))))
  assert.match(concurrent?.message ?? '', /acknowledgment already exists/i)
  assert.equal(await sql(owner, confirm(continuity)), continuity, 'same request can recover after losing its response')
  await assert.rejects(sql(admin, review), /both acknowledgments/i)
  await assert.rejects(sql(renter, "SELECT public.issue_secure_handover_code('" + successor + "','" + continuity + "')"), /handover unavailable/i)
  assert.equal(await sql(renter, confirm(continuity)), continuity)
  assert.equal(await sql(renter, confirm(continuity)), continuity, 'a retry preserves the first consent')
  await assert.rejects(sql(owner, review), /review unavailable/i)
})

test('approval rechecks holds and atomically closes the prior ledger without a fake return', async () => {
  const before = await reconciliation(source)
  const successorBefore = await reconciliation(successor)
  const contractsBefore = await db.query("SELECT jsonb_agg(secure_contract ORDER BY id) FROM public.rental_agreements")
  const queue = JSON.parse(await sql(admin, 'SELECT public.secure_handover_queue(0)'))
  const record = queue.find(row => row.id === continuity)
  assert.equal(record.method, 'continued_occupancy')
  assert.equal(record.continuation_eligible, true)
  assert.equal(record.prior_deposit_centavos, 420000)
  assert.equal(record.photo_path, null)

  await db.query("INSERT INTO public.secure_release_holds(booking_id,requested_by,reason) VALUES ('" +
    source + "','" + renter + "','Fixture unresolved case')")
  await assert.rejects(sql(admin, review), /eligibility or financial reconciliation changed/i)
  assert.equal((await status(renter)).evidence.review_status, 'pending')
  assert.deepEqual(await reconciliation(source), before)
  assert.deepEqual(await reconciliation(successor), successorBefore)
  await db.query("DELETE FROM public.secure_release_holds WHERE booking_id='" + source + "'")

  await sql(admin, review)
  await sql(admin, review)
  const prior = await reconciliation(source)
  const next = await reconciliation(successor)
  assert.equal(prior.balanced, true)
  assert.equal(prior.booking_status, 'completed')
  assert.equal(prior.refunded_centavos, 420000)
  assert.equal(prior.deducted_centavos, 0)
  assert.equal(prior.held_centavos, 0)
  assert.equal(prior.funded_centavos, prior.released_centavos + prior.refunded_centavos)
  assert.equal(next.balanced, true)
  assert.equal(next.booking_status, 'accepted')
  assert.equal(next.refunded_centavos, 0)
  assert.equal(next.held_centavos, 420000)
  assert.equal(next.funded_centavos, next.released_centavos + next.held_centavos)
  assert.equal(await db.query("SELECT jsonb_agg(secure_contract ORDER BY id) FROM public.rental_agreements"), contractsBefore)
  assert.equal(await db.query("SELECT return_id IS NULL AND continuation_id='" + continuity +
    "' FROM public.secure_transaction_settlements WHERE booking_id='" + source + "'"), 't')
  const kinds = booking => sql(renter, "SELECT kind FROM public.rental_record_timeline('" + booking + "')").then(rows => rows.split('\n'))
  assert.ok((await kinds(source)).includes('continuity_settlement'))
  const nextKinds = await kinds(successor)
  for (const kind of ['continuity_submitted', 'continuity_renter_ack', 'continuity_review']) assert.ok(nextKinds.includes(kind))
  assert.ok(!nextKinds.some(kind => /^(handover|return)_/.test(kind)))
  assert.equal(await db.query("SELECT count(*) FROM public.secure_returns"), '0')
  assert.equal(await db.query("SELECT count(*) FROM public.secure_handover_evidence WHERE method='physical'"), '1')
  assert.equal(await sql(outsider, "SELECT count(*) FROM public.secure_handover_evidence WHERE id='" + continuity + "'"), '0')
  assert.equal((await status(owner)).evidence.review_status, 'approved')
  assert.equal(await sql(owner, "SELECT public.can_upload_secure_return('" + successor + '/' + uuid(119) + ".jpg')"), 't')
})

test('independent late review honors in-term confirmations but a new late confirmation is unavailable', async () => {
  const historicalListing = uuid(300), prior = uuid(301), renewed = uuid(302)
  const priorAgreement = uuid(303), renewedAgreement = uuid(304), priorEvidence = uuid(305), confirmation = uuid(306)
  const monthStart = "date_trunc('month', now() AT TIME ZONE 'Asia/Manila')::date"
  const renewedStart = "((" + monthStart + ") - interval '1 month')::date"
  const priorStart = "((" + monthStart + ") - interval '2 months')::date"
  const leaseRow = (booking, start, end, predecessor, request) =>
    "SELECT '" + booking + "',l.id,l.owner_id,'" + renter + "'," + start + ',' + end +
    ",l.price,l.price_period,l.deposit,'accepted',true,erental_events.fixed_term_offer(l," + start + ',' + end +
    '),' + predecessor + ',' + request + " FROM public.listings l WHERE l.id='" + historicalListing + "';"
  const insert = 'INSERT INTO public.bookings(id,listing_id,owner_id,renter_id,start_date,end_date,price,price_period,deposit,' +
    'status,secure_payment_required,lease_snapshot,renewal_of,renewal_request_id) '
  await db.query(
    'INSERT INTO public.listings(id,owner_id,category_id,title,description,price,price_period,deposit,location_text,rental_arrangement) ' +
    "SELECT '" + historicalListing + "',owner_id,category_id,'Historical residence',description,price,price_period,deposit,location_text," +
    "rental_arrangement FROM public.listings WHERE id='" + listing + "';" +
    // Seed the archived dates. All agreements and financial events use normal RPCs.
    'SET session_replication_role = replica;' + insert + leaseRow(prior, priorStart, renewedStart + '-1', 'NULL', 'NULL') +
    insert + leaseRow(renewed, renewedStart, monthStart + '-1', "'" + prior + "'", "'" + uuid(307) + "'") +
    'RESET session_replication_role;'
  )
  await contract(prior, priorAgreement)
  await fund(prior, 320)
  await db.query(
    'INSERT INTO public.secure_handover_evidence(id,booking_id,agreement_id,photo_path,condition,notes,renter_ack_at,owner_confirmed_at,review_status) ' +
    "VALUES ('" + priorEvidence + "','" + prior + "','" + priorAgreement + "','" + prior + '/' + priorEvidence +
    ".jpg','good','Fixture historical condition'," + priorStart + '::timestamptz,' + priorStart + "::timestamptz,'approved');" +
    "INSERT INTO public.secure_handover_decisions(evidence_id,reviewer_id,decision,reason) VALUES ('" +
    priorEvidence + "','" + admin + "','approved','Fixture historical review');"
  )
  const priorRent = await db.query("SELECT id FROM public.secure_payment_obligations WHERE booking_id='" + prior + "' AND kind='rental'")
  await sql(admin, "SELECT public.release_secure_installment('" + prior + "','" + priorRent + "','" + priorEvidence + "','Reconciled historical rent')")
  await contract(renewed, renewedAgreement)
  await fund(renewed, 330, true)
  assert.equal((await status(owner, renewed)).eligible, false)
  await assert.rejects(sql(owner, confirm(confirmation, renewed)), /Both leases must qualify/i)

  // In Manila, the owner confirmed on day one and the renter on the day before the term ended.
  const consentDate = "::timestamp AT TIME ZONE 'Asia/Manila'"
  const ownerAt = '(' + renewedStart + consentDate + ')'
  const renterAt = '((' + monthStart + '-2)' + consentDate + ')'
  await db.query(
    'INSERT INTO public.secure_handover_evidence(id,booking_id,agreement_id,notes,method,continuation_from,submitted_at,owner_confirmed_at,renter_ack_at) ' +
    "VALUES ('" + confirmation + "','" + renewed + "','" + renewedAgreement + "','Fixture continued possession','continued_occupancy','" +
    priorEvidence + "'," + ownerAt + ',' + ownerAt + ',' + renterAt + ')'
  )
  const before = (await status(renter, renewed)).evidence
  const queue = JSON.parse(await sql(admin, 'SELECT public.secure_handover_queue(0)'))
  assert.equal(queue.find(row => row.id === confirmation).continuation_eligible, true)
  assert.equal((await status(renter, renewed)).eligible, true)
  await sql(admin, "SELECT public.review_secure_handover('" + renewed + "','" + confirmation + "','approved','In-term confirmations reviewed after end')")
  const afterReview = (await status(renter, renewed)).evidence
  assert.deepEqual(afterReview, { ...before, review_status: 'approved' })
  const priorLedger = await reconciliation(prior)
  const renewedLedger = await reconciliation(renewed)
  assert.equal(priorLedger.funded_centavos, priorLedger.released_centavos + priorLedger.refunded_centavos)
  assert.equal(priorLedger.refunded_centavos, 420000)
  assert.equal(renewedLedger.funded_centavos, renewedLedger.released_centavos + renewedLedger.held_centavos)
  assert.equal(renewedLedger.held_centavos, 420000)
  assert.equal(await db.query("SELECT count(*) FROM public.secure_returns WHERE booking_id IN ('" + prior + "','" + renewed + "')"), '0')
})
