-- REVIEW PROPOSAL: secure online-only transactions, phase 1.
-- No real funds; not a versioned migration. Rehearse after PR #8 proposals.
-- Do not install alongside the superseded PR #9 financial proposals.
BEGIN;
DO $$ BEGIN
 IF to_regclass('public.rental_agreements') IS NULL OR to_regclass('public.rental_handovers') IS NULL
 OR to_regprocedure('public.accept_rental_agreement(uuid,uuid)') IS NULL
 OR to_regprocedure('erental_events.emit(uuid,text,text,uuid,uuid)') IS NULL
 OR to_regclass('public.rental_payment_instructions') IS NOT NULL
 THEN RAISE EXCEPTION 'Verify rental predecessors and exclude superseded finance proposals.'; END IF;
END $$;
-- Grandfather existing bookings without inventing payments or signed contracts.
ALTER TABLE public.bookings ADD COLUMN secure_payment_required boolean NOT NULL DEFAULT false;
ALTER TABLE public.bookings ALTER COLUMN secure_payment_required SET DEFAULT true;
ALTER TABLE public.rental_agreements ADD COLUMN secure_contract jsonb
 CHECK(secure_contract IS NULL OR jsonb_typeof(secure_contract)='object');
CREATE TABLE public.secure_payment_obligations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 booking_id uuid NOT NULL REFERENCES public.bookings(id) ON DELETE RESTRICT,
 agreement_id uuid NOT NULL REFERENCES public.rental_agreements(id) ON DELETE RESTRICT,
 kind text NOT NULL CHECK(kind IN('rental','deposit')),
 installment_no integer NOT NULL CHECK(installment_no BETWEEN 0 AND 12),
 amount_centavos bigint NOT NULL CHECK(amount_centavos BETWEEN 1 AND 999999999999),
 due_date date NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(booking_id,kind,installment_no),
 CHECK((kind='deposit' AND installment_no=0) OR (kind='rental' AND installment_no>=1))
);
-- One immutable simulated funding event per obligation. This is not a balance
-- that clients can update. Later phases add append-only release/refund events.
CREATE TABLE public.secure_funding_events (
 obligation_id uuid PRIMARY KEY REFERENCES public.secure_payment_obligations(id) ON DELETE RESTRICT,
 sandbox_reference uuid NOT NULL UNIQUE,
 amount_centavos bigint NOT NULL CHECK(amount_centavos BETWEEN 1 AND 999999999999),
 funded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.secure_payment_obligations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.secure_funding_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.secure_payment_obligations,public.secure_funding_events FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.secure_payment_obligations,public.secure_funding_events TO authenticated;
CREATE POLICY secure_obligation_participant ON public.secure_payment_obligations FOR SELECT TO authenticated
 USING(EXISTS(SELECT FROM public.bookings b WHERE b.id=booking_id AND auth.uid() IN(b.owner_id,b.renter_id)));
CREATE POLICY secure_funding_participant ON public.secure_funding_events FOR SELECT TO authenticated
 USING(EXISTS(SELECT FROM public.secure_payment_obligations o JOIN public.bookings b ON b.id=o.booking_id
 WHERE o.id=obligation_id AND auth.uid() IN(b.owner_id,b.renter_id)));
GRANT SELECT(secure_payment_required) ON public.bookings TO authenticated;
GRANT SELECT(secure_contract) ON public.rental_agreements TO authenticated;

-- All new bookings require the new mode, even if a caller tries to pass false.
-- Earlier status guards remain authoritative; these are additional restrictions.
CREATE FUNCTION erental_events.guard_secure_booking() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='INSERT' THEN NEW.secure_payment_required:=true; RETURN NEW; END IF;
 IF NEW.secure_payment_required IS DISTINCT FROM OLD.secure_payment_required THEN
  RAISE EXCEPTION 'Payment mode cannot change.' USING ERRCODE='42501'; END IF;
 IF NOT OLD.secure_payment_required THEN RETURN NEW; END IF;
 IF (NEW.price,NEW.deposit,NEW.price_period,NEW.start_date,NEW.end_date,NEW.owner_id,NEW.renter_id,NEW.listing_id)
 IS DISTINCT FROM (OLD.price,OLD.deposit,OLD.price_period,OLD.start_date,OLD.end_date,OLD.owner_id,OLD.renter_id,OLD.listing_id)
 THEN RAISE EXCEPTION 'Secure rental terms are immutable.' USING ERRCODE='42501'; END IF;
 IF OLD.status='pending' AND NEW.status='accepted' AND
 (SELECT count(*) FROM public.profiles p WHERE p.id IN(OLD.owner_id,OLD.renter_id) AND p.verified_at IS NOT NULL AND p.verified_kind IS NOT NULL)<>2
 THEN RAISE EXCEPTION 'Both parties must be verified before approval.' USING ERRCODE='42501'; END IF;
 -- Deliberately fail closed until verified handover, refund and settlement
 -- functions exist. Funding does not authorize handover or completion.
 IF NEW.status='completed' AND OLD.status<>'completed' THEN RAISE EXCEPTION 'Verified return and settlement are not enabled in this increment.'; END IF;
 IF NEW.status='cancelled' AND OLD.status<>'cancelled' AND EXISTS(
 SELECT FROM public.secure_payment_obligations o JOIN public.secure_funding_events f ON f.obligation_id=o.id WHERE o.booking_id=OLD.id)
 THEN RAISE EXCEPTION 'Funded rental requires reviewed refund resolution.'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER zz_secure_booking_guard BEFORE INSERT OR UPDATE ON public.bookings FOR EACH ROW EXECUTE FUNCTION erental_events.guard_secure_booking();

CREATE FUNCTION erental_events.guard_secure_legacy_payment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE managed boolean;
BEGIN
 SELECT secure_payment_required INTO managed FROM public.bookings WHERE id=NEW.booking_id FOR UPDATE;
 IF managed THEN RAISE EXCEPTION 'Use secure online funding, not legacy simulation.' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER secure_no_legacy_payment BEFORE INSERT ON public.simulated_payments
 FOR EACH ROW EXECUTE FUNCTION erental_events.guard_secure_legacy_payment();
CREATE TRIGGER secure_no_legacy_handover BEFORE INSERT ON public.rental_handovers
 FOR EACH ROW EXECUTE FUNCTION erental_events.guard_secure_legacy_payment();

CREATE FUNCTION erental_events.guard_secure_contract() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE managed boolean;
BEGIN
 SELECT secure_payment_required INTO managed FROM public.bookings WHERE id=NEW.booking_id FOR UPDATE;
 IF NOT managed THEN
  IF NEW.secure_contract IS NOT NULL THEN RAISE EXCEPTION 'Invalid contract mode.'; END IF;
  RETURN NEW;
 END IF;
 IF TG_OP='INSERT' AND (NEW.secure_contract IS NULL OR NEW.version<>1 OR NEW.document_path IS NOT NULL OR
 EXISTS(SELECT FROM public.rental_agreements WHERE booking_id=NEW.booking_id))
 THEN RAISE EXCEPTION 'Use the structured secure contract workflow.'; END IF;
 IF TG_OP='UPDATE' AND (NEW.booking_id,NEW.id,NEW.version,NEW.terms,NEW.document_path,NEW.secure_contract,NEW.created_at)
 IS DISTINCT FROM (OLD.booking_id,OLD.id,OLD.version,OLD.terms,OLD.document_path,OLD.secure_contract,OLD.created_at)
 THEN RAISE EXCEPTION 'Signed contract snapshot cannot be edited.'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER secure_contract_guard BEFORE INSERT OR UPDATE ON public.rental_agreements
 FOR EACH ROW EXECUTE FUNCTION erental_events.guard_secure_contract();

CREATE FUNCTION public.publish_secure_contract(p_booking uuid,p_contract uuid,p_count integer,p_terms text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings; a public.rental_agreements; days integer; units numeric; total bigint; dep bigint; i integer; note text:=btrim(p_terms); snapshot jsonb;
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking AND owner_id=auth.uid() FOR UPDATE;
 IF NOT FOUND OR NOT b.secure_payment_required OR b.status<>'accepted' THEN RAISE EXCEPTION 'Rental unavailable.' USING ERRCODE='42501'; END IF;
 IF p_contract IS NULL OR p_count IS NULL OR p_count NOT BETWEEN 1 AND 12 OR note IS NULL OR char_length(note) NOT BETWEEN 1 AND 4000
 THEN RAISE EXCEPTION 'Invalid contract terms or payment plan.'; END IF;
 SELECT * INTO a FROM public.rental_agreements WHERE booking_id=b.id;
 IF FOUND THEN
  IF a.id=p_contract AND a.terms=note AND (a.secure_contract->>'installment_count')::integer=p_count THEN RETURN a.id; END IF;
  RAISE EXCEPTION 'Contract already published; no revisions in this increment.';
 END IF;
 IF (SELECT count(*) FROM public.profiles p WHERE p.id IN(b.owner_id,b.renter_id) AND p.verified_at IS NOT NULL AND p.verified_kind IS NOT NULL)<>2
 THEN RAISE EXCEPTION 'Both participants must be verified.' USING ERRCODE='42501'; END IF;
 days:=b.end_date-b.start_date+1;
 units:=CASE b.price_period WHEN 'hour' THEN days*24 WHEN 'day' THEN days WHEN 'week' THEN ceil(days/7.0)
 WHEN 'month' THEN ceil(days/30.0) WHEN 'year' THEN ceil(days/365.0) END;
 IF days<1 OR days>366 OR units IS NULL OR b.price<=0 OR b.price*units>9999999999.99
 THEN RAISE EXCEPTION 'Unsupported rental charge.'; END IF;
 total:=(b.price*units*100)::bigint; dep:=(coalesce(b.deposit,0)*100)::bigint;
 IF p_count>days OR p_count>total OR dep<0 OR dep>999999999999 THEN RAISE EXCEPTION 'Invalid installment count or deposit.'; END IF;
 snapshot:=jsonb_build_object('schema_version',1,'currency','PHP','mode','sandbox_only','booking_id',b.id,'owner_id',b.owner_id,'renter_id',b.renter_id,
 'listing_id',b.listing_id,'listing_title',(SELECT title FROM public.listings WHERE id=b.listing_id),'start_date',b.start_date,'end_date',b.end_date,
 'rental_centavos',total,'deposit_centavos',dep,'installment_count',p_count,
 'payment_policy','Online only. First rental installment and full required deposit before handover. Rental funds held until authorized verification; deposit held until return settlement.',
 'dispute_policy','Freeze applicable held funds during disputes. No unilateral deduction. Cancellation, release and refund require reviewed resolution.');
 INSERT INTO public.rental_agreements(id,booking_id,version,terms,secure_contract) VALUES(p_contract,b.id,1,note,snapshot);
 FOR i IN 1..p_count LOOP
  INSERT INTO public.secure_payment_obligations(booking_id,agreement_id,kind,installment_no,amount_centavos,due_date)
  VALUES(b.id,p_contract,'rental',i,total/p_count+CASE WHEN i<=total%p_count THEN 1 ELSE 0 END,
   b.start_date+CASE WHEN p_count=1 THEN 0 ELSE ((i-1)*(days-1))/(p_count-1) END);
 END LOOP;
 IF dep>0 THEN INSERT INTO public.secure_payment_obligations(booking_id,agreement_id,kind,installment_no,amount_centavos,due_date)
 VALUES(b.id,p_contract,'deposit',0,dep,b.start_date); END IF;
 PERFORM erental_events.emit(b.renter_id,'renter','rental_agreement_published',b.id,p_contract);
 RETURN p_contract;
END $$;

-- Internal sandbox fixture operation ONLY. No client/admin payment assertion
-- RPC; no real gateway, network call, or money transfer. Staging operator may
-- execute this as a database owner against synthetic bookings only.
CREATE FUNCTION erental_events.record_sandbox_funding(p_obligation uuid,p_reference uuid,p_amount bigint)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE o public.secure_payment_obligations; b public.bookings; a public.rental_agreements; f public.secure_funding_events;
BEGIN
 SELECT * INTO o FROM public.secure_payment_obligations WHERE id=p_obligation;
 IF NOT FOUND OR p_reference IS NULL OR p_amount IS DISTINCT FROM o.amount_centavos THEN RAISE EXCEPTION 'Funding amount or reference invalid.'; END IF;
 SELECT * INTO b FROM public.bookings WHERE id=o.booking_id FOR UPDATE;
 SELECT * INTO a FROM public.rental_agreements WHERE id=o.agreement_id AND booking_id=b.id;
 IF NOT FOUND OR NOT b.secure_payment_required OR b.status<>'accepted' OR a.secure_contract IS NULL
 OR a.owner_accepted_at IS NULL OR a.renter_accepted_at IS NULL THEN RAISE EXCEPTION 'Mutually accepted contract required.'; END IF;
 IF (SELECT count(*) FROM public.profiles p WHERE p.id IN(b.owner_id,b.renter_id) AND p.verified_at IS NOT NULL AND p.verified_kind IS NOT NULL)<>2
 THEN RAISE EXCEPTION 'Participant verification required.'; END IF;
 SELECT * INTO f FROM public.secure_funding_events WHERE obligation_id=o.id;
 IF FOUND THEN
  IF f.sandbox_reference=p_reference AND f.amount_centavos=p_amount THEN RETURN; END IF;
  RAISE EXCEPTION 'Obligation already funded.';
 END IF;
 INSERT INTO public.secure_funding_events(obligation_id,sandbox_reference,amount_centavos) VALUES(o.id,p_reference,p_amount);
END $$;
REVOKE ALL ON FUNCTION erental_events.guard_secure_booking(),erental_events.guard_secure_legacy_payment(),erental_events.guard_secure_contract(),erental_events.record_sandbox_funding(uuid,uuid,bigint),public.publish_secure_contract(uuid,uuid,integer,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.publish_secure_contract(uuid,uuid,integer,text) TO authenticated;
COMMIT;
