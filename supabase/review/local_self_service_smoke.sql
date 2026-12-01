-- Local disposable database only. Synthetic identities, no external services.
-- psql ON_ERROR_STOP is required. All changes are rolled back.
BEGIN;
SET LOCAL statement_timeout = '30s';
SET LOCAL lock_timeout = '5s';

-- Refuse an incomplete schema before creating fixtures.
DO $$ BEGIN
 IF to_regclass('public.secure_payment_obligations') IS NULL
 OR to_regclass('public.notification_preferences') IS NULL THEN
  RAISE EXCEPTION 'Run the full local schema rehearsal first';
 END IF;
 IF has_function_privilege('authenticated','public.resolve_sandbox_checkout(uuid,uuid,text,bigint,text)','EXECUTE')
 OR has_function_privilege('anon','public.resolve_sandbox_checkout(uuid,uuid,text,bigint,text)','EXECUTE')
 OR NOT has_function_privilege('service_role','public.resolve_sandbox_checkout(uuid,uuid,text,bigint,text)','EXECUTE')
 OR has_table_privilege('authenticated','public.secure_funding_events','INSERT')
 OR has_table_privilege('anon','public.secure_payment_obligations','SELECT')
 THEN RAISE EXCEPTION 'Unsafe financial privileges'; END IF;
END $$;

-- Fixed synthetic identities; any collision stops the test (no overwrite).
INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES
 ('ee000000-0000-4000-8000-000000000001','erental-owner@example.test','{"full_name":"Rehearsal Owner"}'),
 ('ee000000-0000-4000-8000-000000000002','erental-renter@example.test','{"full_name":"Rehearsal Renter"}'),
 ('ee000000-0000-4000-8000-000000000003','erental-other@example.test','{"full_name":"Rehearsal Other"}');
-- Privileged test preparation only: this does not test the verification workflow.
UPDATE public.profiles SET verified_kind='identity',verified_at=now()
 WHERE id IN ('ee000000-0000-4000-8000-000000000001','ee000000-0000-4000-8000-000000000002');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','ee000000-0000-4000-8000-000000000001',true);
INSERT INTO public.listings(id,owner_id,category_id,title,description,price,price_period,deposit,location_text)
SELECT 'ee000000-0000-4000-8000-000000000010','ee000000-0000-4000-8000-000000000001',id,
 'Rehearsal camera','Synthetic camera for rollback-only testing',200,'day',100,'Iligan City'
 FROM public.categories WHERE active ORDER BY id LIMIT 1;

SELECT set_config('request.jwt.claim.sub','ee000000-0000-4000-8000-000000000002',true);
INSERT INTO public.bookings(listing_id,renter_id,start_date,end_date,message)
VALUES('ee000000-0000-4000-8000-000000000010','ee000000-0000-4000-8000-000000000002',
 current_date+3,current_date+4,'Synthetic booking');
SELECT set_config('erental_test.booking',id::text,true)
 FROM public.bookings WHERE listing_id='ee000000-0000-4000-8000-000000000010';

DO $$ DECLARE b uuid:=current_setting('erental_test.booking')::uuid; BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.bookings WHERE id=b AND status='pending' AND secure_payment_required)
 THEN RAISE EXCEPTION 'Secure booking not created'; END IF;
 BEGIN
  UPDATE public.bookings SET status='accepted' WHERE id=b;
  RAISE EXCEPTION 'Renter could accept own request';
 EXCEPTION WHEN OTHERS THEN
  IF SQLERRM='Renter could accept own request' THEN RAISE; END IF;
 END;
END $$;

SELECT set_config('request.jwt.claim.sub','ee000000-0000-4000-8000-000000000001',true);
UPDATE public.bookings SET status='accepted' WHERE id=current_setting('erental_test.booking')::uuid;
SELECT public.publish_secure_contract(current_setting('erental_test.booking')::uuid,
 'ee000000-0000-4000-8000-000000000020',1,'Synthetic two-day rental; no real money.');
SELECT public.accept_rental_agreement(current_setting('erental_test.booking')::uuid,'ee000000-0000-4000-8000-000000000020');

SELECT set_config('request.jwt.claim.sub','ee000000-0000-4000-8000-000000000002',true);
SELECT set_config('erental_test.obligation',id::text,true) FROM public.secure_payment_obligations
 WHERE booking_id=current_setting('erental_test.booking')::uuid AND kind='rental';
DO $$ BEGIN
 BEGIN
  PERFORM public.begin_sandbox_checkout(current_setting('erental_test.obligation')::uuid,'ee000000-0000-4000-8000-000000000030');
  RAISE EXCEPTION 'Unsigned checkout unexpectedly allowed';
 EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
END $$;
SELECT public.accept_rental_agreement(current_setting('erental_test.booking')::uuid,'ee000000-0000-4000-8000-000000000020');
SELECT set_config('erental_test.attempt',public.begin_sandbox_checkout(current_setting('erental_test.obligation')::uuid,
 'ee000000-0000-4000-8000-000000000030')::text,true);
DO $$ BEGIN
 IF public.begin_sandbox_checkout(current_setting('erental_test.obligation')::uuid,'ee000000-0000-4000-8000-000000000030')
 IS DISTINCT FROM current_setting('erental_test.attempt')::uuid THEN RAISE EXCEPTION 'Checkout retry changed identity'; END IF;
END $$;

-- Full-schema self-service regression. Synthetic session only; rollback.
RESET ROLE;
INSERT INTO auth.sessions(id,user_id) VALUES
 ('ee000000-0000-4000-8000-000000000040','ee000000-0000-4000-8000-000000000002');
DO $$ BEGIN
 IF has_function_privilege('anon','public.complete_self_service_sandbox(uuid,uuid,uuid,text)','EXECUTE')
 OR has_function_privilege('authenticated','public.complete_self_service_sandbox(uuid,uuid,uuid,text)','EXECUTE')
 OR NOT has_function_privilege('service_role','public.complete_self_service_sandbox(uuid,uuid,uuid,text)','EXECUTE')
 THEN RAISE EXCEPTION 'Unsafe simulator privileges'; END IF;
END $$;
-- Service-role checkout confirmation is a local synthetic callback, not a real payment.
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claim.sub','',true);
DO $$ BEGIN
 BEGIN
  PERFORM public.resolve_sandbox_checkout(current_setting('erental_test.attempt')::uuid,
   'ee000000-0000-4000-8000-000000000031','succeeded',1,'PHP');
  RAISE EXCEPTION 'Wrong amount accepted';
 EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
END $$;
DO $$ BEGIN
 IF public.complete_self_service_sandbox('ee000000-0000-4000-8000-000000000002','ee000000-0000-4000-8000-000000000040',current_setting('erental_test.attempt')::uuid,'succeeded') IS DISTINCT FROM 'succeeded'
 THEN RAISE EXCEPTION 'Self-service funding failed'; END IF;
 IF public.complete_self_service_sandbox('ee000000-0000-4000-8000-000000000002','ee000000-0000-4000-8000-000000000040',current_setting('erental_test.attempt')::uuid,'succeeded') IS DISTINCT FROM 'succeeded'
 THEN RAISE EXCEPTION 'Self-service replay failed'; END IF;
 BEGIN
 PERFORM public.complete_self_service_sandbox('ee000000-0000-4000-8000-000000000002','ee000000-0000-4000-8000-000000000040',current_setting('erental_test.attempt')::uuid,'failed');
 RAISE EXCEPTION 'Conflicting outcome allowed';
 EXCEPTION WHEN SQLSTATE '40001' THEN NULL; END;
END $$;

RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','ee000000-0000-4000-8000-000000000002',true);
DO $$ DECLARE b uuid:=current_setting('erental_test.booking')::uuid; j jsonb; BEGIN
 j:=public.secure_transaction_reconciliation(b);
 IF (j->>'balanced')::boolean IS DISTINCT FROM true OR (j->>'funded_centavos')::bigint IS DISTINCT FROM 40000
 OR (j->>'held_centavos')::bigint IS DISTINCT FROM 40000 OR (j->>'released_centavos')::bigint IS DISTINCT FROM 0
 OR (SELECT count(*) FROM public.secure_funding_events WHERE obligation_id=current_setting('erental_test.obligation')::uuid)<>1
 THEN RAISE EXCEPTION 'Ledger reconciliation failed: %',j; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.notifications WHERE recipient_id=auth.uid())
 THEN RAISE EXCEPTION 'Expected renter notification missing'; END IF;
END $$;
SELECT public.save_notification_preferences(1,0);
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.notification_preferences WHERE user_id=auth.uid() AND email_mask=1 AND revision=1)
 THEN RAISE EXCEPTION 'Preference did not persist'; END IF;
 BEGIN
  PERFORM public.save_notification_preferences(2,0);
  RAISE EXCEPTION 'Stale preference write unexpectedly accepted';
 EXCEPTION WHEN SQLSTATE '40001' THEN NULL; END;
END $$;

SELECT set_config('request.jwt.claim.sub','ee000000-0000-4000-8000-000000000003',true);
DO $$ DECLARE b uuid:=current_setting('erental_test.booking')::uuid; BEGIN
 IF EXISTS(SELECT 1 FROM public.bookings WHERE id=b)
 OR EXISTS(SELECT 1 FROM public.rental_agreements WHERE booking_id=b)
 OR EXISTS(SELECT 1 FROM public.secure_payment_obligations WHERE booking_id=b)
 OR EXISTS(SELECT 1 FROM public.secure_funding_events WHERE obligation_id=current_setting('erental_test.obligation')::uuid)
 OR EXISTS(SELECT 1 FROM public.notification_preferences WHERE user_id='ee000000-0000-4000-8000-000000000002')
 OR EXISTS(SELECT 1 FROM public.notifications WHERE recipient_id='ee000000-0000-4000-8000-000000000002')
 THEN RAISE EXCEPTION 'Cross-account data exposure'; END IF;
 BEGIN
  PERFORM public.secure_transaction_reconciliation(b);
  RAISE EXCEPTION 'Foreign reconciliation unexpectedly allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.begin_sandbox_checkout(current_setting('erental_test.obligation')::uuid,gen_random_uuid());
  RAISE EXCEPTION 'Foreign checkout unexpectedly allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;

RESET ROLE;
ROLLBACK;
SELECT 'LOCAL SELF-SERVICE SMOKE PASSED (SQL roles; rolled back)';
