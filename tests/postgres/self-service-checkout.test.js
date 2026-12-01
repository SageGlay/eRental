import assert from 'node:assert/strict'
import {after,before,test} from 'node:test'
import {disposableDatabase,read,uuid} from './helpers/disposable-database.js'
const {start,stop,query,race}=disposableDatabase('erental_self_service')
const renter=uuid(1),owner=uuid(2),other=uuid(3),session=uuid(4),ownerSession=uuid(5),otherSession=uuid(6),b=uuid(10),a=uuid(11),o=uuid(12)
const call=(actor,session,attempt,outcome='succeeded')=>`SET ROLE service_role; SELECT public.complete_self_service_sandbox('${actor}','${session}','${attempt}','${outcome}');`
const begin=async(request)=>query(`SET ROLE authenticated; SET request.jwt.claim.sub='${renter}'; SELECT public.begin_sandbox_checkout('${o}','${request}');`)
before(async()=>{
 await start()
 // Minimal isolated schema for the actual checkout migration, actual funding
 // implementation and proposed wrapper. Not a full Supabase replay or Auth API.
 await query(`
 CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
 CREATE SCHEMA auth; CREATE SCHEMA erental_events;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
 GRANT USAGE ON SCHEMA auth TO authenticated,service_role;
 CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid NOT NULL,not_after timestamptz);
 CREATE TABLE public.profiles(id uuid PRIMARY KEY,verified_at timestamptz,verified_kind text);
 CREATE TABLE public.bookings(id uuid PRIMARY KEY,renter_id uuid,owner_id uuid,secure_payment_required boolean,status text);
 CREATE TABLE public.rental_agreements(id uuid PRIMARY KEY,booking_id uuid,secure_contract jsonb,owner_accepted_at timestamptz,renter_accepted_at timestamptz);
 CREATE TABLE public.secure_payment_obligations(id uuid PRIMARY KEY,booking_id uuid,agreement_id uuid,kind text,installment_no integer,amount_centavos bigint);
 CREATE TABLE public.secure_funding_events(obligation_id uuid PRIMARY KEY,sandbox_reference uuid UNIQUE,amount_centavos bigint);
 CREATE TABLE public.secure_transaction_settlements(booking_id uuid);
 CREATE TABLE public.secure_cancellation_requests(booking_id uuid);
 CREATE TABLE public.secure_dispute_cases(booking_id uuid,status text);
 CREATE TABLE public.secure_release_holds(booking_id uuid);
 CREATE TABLE erental_events.account_suspensions(user_id uuid);
 CREATE FUNCTION erental_events.marketplace_suspended(p_user uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS(SELECT FROM erental_events.account_suspensions WHERE user_id=p_user) $$;
 INSERT INTO public.profiles VALUES ('${renter}',now(),'identity'),('${owner}',now(),'identity'),('${other}',now(),'identity');
 INSERT INTO auth.sessions VALUES ('${session}','${renter}',NULL),('${ownerSession}','${owner}',NULL),('${otherSession}','${other}',NULL);
 INSERT INTO public.bookings VALUES ('${b}','${renter}','${owner}',true,'accepted');
 INSERT INTO public.rental_agreements VALUES ('${a}','${b}','{"mode":"sandbox_only"}',now(),now());
 INSERT INTO public.secure_payment_obligations VALUES ('${o}','${b}','${a}','rental',1,10025);
 `)
 const source=read('supabase/migrations/20261201085421_secure_online_contracts.sql')
 const startAt=source.indexOf('CREATE FUNCTION erental_events.record_sandbox_funding(')
 const endAt=source.indexOf('END $$;',startAt)
 assert.ok(startAt>=0&&endAt>startAt)
 await query(source.slice(startAt,endAt+'END $$;'.length))
 await query(read('supabase/migrations/20261201085425_secure_sandbox_checkout.sql'))
 await query(read('supabase/proposals/secure_self_service_sandbox.sql'))
})
after(stop)
test('wrapper stays service-only and owner/outsider or mismatched session cannot fund',async()=>{
 const privilege=await query("SELECT has_function_privilege('anon','public.complete_self_service_sandbox(uuid,uuid,uuid,text)','EXECUTE'),has_function_privilege('authenticated','public.complete_self_service_sandbox(uuid,uuid,uuid,text)','EXECUTE'),has_function_privilege('service_role','public.complete_self_service_sandbox(uuid,uuid,uuid,text)','EXECUTE')")
 assert.equal(privilege,'f|f|t')
 const attempt=await begin(uuid(20))
 for(const [actor,sess] of [[owner,ownerSession],[other,otherSession],[renter,otherSession],[renter,uuid(99)]])await assert.rejects(query(call(actor,sess,attempt)))
 assert.equal(await query('SELECT count(*) FROM public.secure_funding_events'),'0')
})
test('expired session, verification loss, holds, cancellation, dispute and suspension reject pending confirmation',async()=>{
 const attempt=await begin(uuid(20))
 const gates=[
  ["UPDATE auth.sessions SET not_after=now()-interval '1 second' WHERE id='"+session+"'","UPDATE auth.sessions SET not_after=NULL WHERE id='"+session+"'"],
  ["UPDATE public.profiles SET verified_at=NULL WHERE id='"+owner+"'","UPDATE public.profiles SET verified_at=now() WHERE id='"+owner+"'"],
  ["INSERT INTO public.secure_release_holds VALUES ('"+b+"')","DELETE FROM public.secure_release_holds"],
  ["INSERT INTO public.secure_cancellation_requests VALUES ('"+b+"')","DELETE FROM public.secure_cancellation_requests"],
  ["INSERT INTO public.secure_dispute_cases VALUES ('"+b+"','open')","DELETE FROM public.secure_dispute_cases"],
  ["INSERT INTO erental_events.account_suspensions VALUES ('"+owner+"')","DELETE FROM erental_events.account_suspensions"]
 ]
 for(const [setup,reset] of gates){await query(setup);try{await assert.rejects(query(call(renter,session,attempt)))}finally{await query(reset)}}
 assert.equal(await query('SELECT count(*) FROM public.secure_funding_events'),'0')
})
test('failure is idempotent, retry creates new attempt and concurrent success creates one exact funding event',async()=>{
 const old=await begin(uuid(20))
 assert.equal(await query(call(renter,session,old,'failed')),'failed')
 assert.equal(await query(call(renter,session,old,'failed')),'failed')
 await assert.rejects(query(call(renter,session,old)))
 const attempt=await begin(uuid(21));assert.notEqual(attempt,old)
 assert.equal(await race(call(renter,session,attempt),call(renter,session,attempt)),null)
 assert.equal(await query(call(renter,session,attempt)),'succeeded')
 await assert.rejects(query(call(renter,session,attempt,'failed')))
 assert.equal(await query("SELECT count(*)||'|'||sum(amount_centavos) FROM public.secure_funding_events"),'1|10025')
 assert.equal(await query("SELECT count(*) FROM erental_events.sandbox_checkout_callbacks"),'2')
})
