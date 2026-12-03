import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { asUser, disposableDatabase, literal, read, uuid } from './helpers/disposable-database.js'

const { start, stop, query } = disposableDatabase('erental_listing_finance')
const owner = uuid(1)
const renter = uuid(2)
const otherOwner = uuid(3)
const apartment = uuid(4)
const studio = uuid(5)
const otherListing = uuid(6)
const apartmentBooking = uuid(7)
const studioBooking = uuid(8)
const apartmentAgreement = uuid(9)
const studioAgreement = uuid(10)
const apartmentObligation = uuid(11)
const studioObligation = uuid(12)

function records(actor, { role = 'owner', view = 'schedule', listing = null } = {}) {
  const scope = listing === null ? '' : `,${literal(listing)}::uuid`
  return query(asUser(actor, `SELECT public.secure_finance_records('${role}','2027-01-01','2027-01-31','${view}',0,false${scope})`))
    .then(output => JSON.parse(output))
}

before(async () => {
  await start()
  // The broad fixture grants deliberately require the actual finance RPC to
  // enforce its actor and listing predicates, independently of table RLS.
  await query(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    GRANT USAGE ON SCHEMA auth TO authenticated;
    CREATE TABLE public.listings(id uuid PRIMARY KEY,owner_id uuid,title text);
    CREATE TABLE public.bookings(id uuid PRIMARY KEY,listing_id uuid,owner_id uuid,renter_id uuid,status text,secure_payment_required boolean,balanced boolean);
    CREATE TABLE public.rental_agreements(id uuid PRIMARY KEY,booking_id uuid,secure_contract jsonb,owner_accepted_at timestamptz,renter_accepted_at timestamptz);
    CREATE TABLE public.secure_payment_obligations(id uuid PRIMARY KEY,booking_id uuid,agreement_id uuid,kind text,installment_no int,amount_centavos bigint,due_date date);
    CREATE TABLE public.secure_funding_events(obligation_id uuid,funded_at timestamptz);
    CREATE TABLE public.secure_rental_releases(obligation_id uuid,released_at timestamptz);
    CREATE TABLE public.secure_terminal_allocations(obligation_id uuid,refund_centavos bigint,deduction_centavos bigint);
    CREATE TABLE public.secure_transaction_settlements(booking_id uuid,settled_at timestamptz);
    CREATE TABLE public.secure_checkout_attempts(obligation_id uuid,status text);
    CREATE TABLE public.secure_release_holds(booking_id uuid);
    CREATE TABLE public.secure_dispute_cases(booking_id uuid,status text);
    CREATE FUNCTION public.secure_transaction_reconciliation(p_booking uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
      SELECT jsonb_build_object('balanced',b.balanced) FROM public.bookings b WHERE b.id=p_booking
    $$;
    GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;
    INSERT INTO public.listings VALUES
      ('${apartment}','${owner}','Apartment'), ('${studio}','${owner}','Studio'), ('${otherListing}','${otherOwner}','Other owner');
    INSERT INTO public.bookings VALUES
      ('${apartmentBooking}','${apartment}','${owner}','${renter}','accepted',true,true),
      ('${studioBooking}','${studio}','${owner}','${renter}','accepted',true,false);
    INSERT INTO public.rental_agreements VALUES
      ('${apartmentAgreement}','${apartmentBooking}','{"lease_billing":{"schedule":[{"start_date":"2027-01-01","end_date":"2027-01-31"}]}}',now(),now()),
      ('${studioAgreement}','${studioBooking}','{"mode":"sandbox_only"}',now(),now());
    INSERT INTO public.secure_payment_obligations VALUES
      ('${apartmentObligation}','${apartmentBooking}','${apartmentAgreement}','rental',1,500000,'2027-01-01'),
      ('${studioObligation}','${studioBooking}','${studioAgreement}','rental',1,200000,'2027-01-01');
    INSERT INTO public.secure_funding_events VALUES ('${apartmentObligation}','2027-01-01T01:00:00Z');
  `)
  const beforeMilestone = read('supabase/migrations/20261201085504_secure_financial_center.sql')
  const first = beforeMilestone.indexOf('CREATE FUNCTION public.secure_finance_records(')
  const last = beforeMilestone.indexOf('GRANT EXECUTE ON FUNCTION public.secure_finance_records(text,date,date,text,integer,boolean) TO authenticated;')
  assert.ok(first >= 0 && last > first)
  await query(beforeMilestone.slice(first, beforeMilestone.indexOf(';', last) + 1))
  await query(read('supabase/migrations/20261203075628_listing_scoped_finance_records.sql'))
})

after(stop)

test('owner listing finance retains the period and stays independent of another listing under review', async () => {
  const schedule = await records(owner, { listing: apartment })
  assert.equal(schedule.listing_id, apartment)
  assert.equal(schedule.balanced, true)
  assert.deepEqual(schedule.rows.map(row => [row.reference, row.amount_centavos, row.state, row.period_start, row.period_end]), [
    [apartmentObligation, 500000, 'held', '2027-01-01', '2027-01-31'],
  ])
  const studioSchedule = await records(owner, { listing: studio })
  assert.equal(studioSchedule.balanced, false)
  assert.deepEqual(studioSchedule.rows, [])
  const events = await records(owner, { view: 'events', listing: apartment })
  assert.deepEqual(events.rows.map(row => [row.reference, row.amount_centavos, row.event_type]), [
    ['ER-SIM-FUNDING-' + apartmentObligation.toUpperCase(), 500000, 'funding'],
  ])
})

test('listing scope enforces ownership even when the fixture grants broader table visibility', async () => {
  await assert.rejects(records(renter, { role: 'renter', listing: apartment }), /Listing financial record scope unavailable/)
  await assert.rejects(records(renter, { role: 'owner', listing: apartment }), /Listing financial record scope unavailable/)
  await assert.rejects(records(owner, { listing: otherListing }), /Listing financial record scope unavailable/)
  assert.equal(await query(`SELECT has_function_privilege('anon','public.secure_finance_records(text,date,date,text,integer,boolean,uuid)','EXECUTE'),
    has_function_privilege('authenticated','public.secure_finance_records(text,date,date,text,integer,boolean,uuid)','EXECUTE'),
    has_function_privilege('service_role','public.secure_finance_records(text,date,date,text,integer,boolean,uuid)','EXECUTE')`), 'f|t|f')
})

test('six-argument finance callers keep their original response and reconciliation scope', async () => {
  const unbalanced = await records(owner)
  assert.equal(unbalanced.balanced, false)
  assert.deepEqual(unbalanced.rows, [])
  await query(`UPDATE public.bookings SET balanced=true WHERE id='${studioBooking}'`)
  try {
    const schedule = await records(owner)
    assert.equal(schedule.balanced, true)
    assert.equal(Object.hasOwn(schedule, 'listing_id'), false)
    assert.equal(schedule.rows.length, 2)
    assert.deepEqual(Object.keys(schedule.rows[0]).sort(), [
      'amount_centavos', 'booking_id', 'day', 'event_type', 'installment_no', 'kind', 'recorded_at', 'reference', 'restricted', 'state', 'title',
    ])
  } finally {
    await query(`UPDATE public.bookings SET balanced=false WHERE id='${studioBooking}'`)
  }
})
