-- REVIEW PROPOSAL ONLY. Apply only in a disposable rehearsal after financial proposals.
BEGIN;
CREATE FUNCTION public.user_rental_dashboard(p_role text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); d date:=(now() AT TIME ZONE 'Asia/Manila')::date; result jsonb;
BEGIN
 IF actor IS NULL OR p_role IS NULL OR p_role NOT IN('owner','renter')
 THEN RAISE EXCEPTION 'Dashboard unavailable.' USING ERRCODE='42501'; END IF;
 WITH scoped AS (
  SELECT b.id,b.listing_id,b.status,b.start_date,b.end_date,b.created_at,b.price,b.price_period,b.deposit,l.title
  FROM public.bookings b LEFT JOIN public.listings l ON l.id=b.listing_id
  WHERE (p_role='owner' AND b.owner_id=actor) OR (p_role='renter' AND b.renter_id=actor)
 ), expected AS (
  SELECT b.*,(b.price*100*CASE b.price_period WHEN 'hour' THEN (end_date-start_date+1)*24
    WHEN 'day' THEN end_date-start_date+1 WHEN 'week' THEN ceil((end_date-start_date+1)/7.0)
    WHEN 'month' THEN ceil((end_date-start_date+1)/30.0) WHEN 'year' THEN ceil((end_date-start_date+1)/365.0) END) AS rent_cents,
   coalesce(b.deposit,0)*100 AS deposit_cents
  FROM scoped b WHERE b.status IN('accepted','completed','cancelled')
 ), ledger AS (
  SELECT b.*,o.n AS managed,p.n AS legacy,o.rent,o.dep,o.paid_rent,o.unpaid,o.overdue,o.bad AS managed_bad,
   p.paid_rent AS legacy_rent,p.paid AS legacy_paid,p.bad AS legacy_bad,p.rent AS legacy_charge,p.dep AS legacy_deposit
  FROM expected b
  CROSS JOIN LATERAL (
   SELECT count(*) n,coalesce(sum(amount_centavos) FILTER(WHERE kind='rental'),0) rent,
    coalesce(sum(amount_centavos) FILTER(WHERE kind='deposit'),0) dep,
    coalesce(sum(amount_centavos) FILTER(WHERE kind='rental' AND paid_at IS NOT NULL AND refunded_at IS NULL),0) paid_rent,
    coalesce(sum(amount_centavos) FILTER(WHERE paid_at IS NULL AND voided_at IS NULL),0) unpaid,
    coalesce(sum(amount_centavos) FILTER(WHERE paid_at IS NULL AND voided_at IS NULL AND due_date<d),0) overdue,
    count(*) FILTER(WHERE (b.status='cancelled' AND refunded_at IS NULL AND voided_at IS NULL)
     OR (b.status<>'cancelled' AND (refunded_at IS NOT NULL OR voided_at IS NOT NULL))
     OR (b.status='completed' AND paid_at IS NULL)) bad
   FROM public.rental_payment_obligations WHERE booking_id=b.id
  ) o
  CROSS JOIN LATERAL (
   SELECT count(*) n,coalesce(sum(amount*100) FILTER(WHERE kind='rental' AND status='simulated_paid'),0) paid_rent,
    coalesce(sum(amount*100) FILTER(WHERE status='simulated_paid'),0) paid,
    coalesce(sum(amount*100) FILTER(WHERE kind='rental'),0) rent,
    coalesce(sum(amount*100) FILTER(WHERE kind='deposit'),0) dep,
    count(*) FILTER(WHERE status NOT IN('simulated_paid','simulated_refunded')
     OR (status='simulated_refunded')<>(b.status='cancelled')) bad
   FROM public.simulated_payments WHERE booking_id=b.id
  ) p
 ), checked AS (
  SELECT *,rent_cents IS NULL OR rent_cents<0 OR deposit_cents<0 OR start_date>end_date
   OR (managed>0 AND legacy>0) OR managed_bad>0 OR legacy_bad>0
   OR (managed>0 AND (rent<>rent_cents OR dep<>deposit_cents))
   OR (legacy>0 AND (legacy_charge<>rent_cents OR legacy_deposit<>deposit_cents)) AS bad
  FROM ledger
 ), finances AS (
  SELECT coalesce(bool_or(bad),false) AS bad,
    coalesce(sum(CASE WHEN managed>0 THEN paid_rent ELSE legacy_rent END),0) AS collected,
    coalesce(sum(CASE WHEN status='accepted' THEN CASE WHEN managed>0 THEN unpaid ELSE rent_cents+deposit_cents-legacy_paid END ELSE 0 END),0) AS outstanding,
    coalesce(sum(CASE WHEN status='accepted' THEN overdue ELSE 0 END),0) AS overdue,
    count(*) FILTER(WHERE status='accepted' AND managed=0 AND legacy=0) AS unscheduled
  FROM checked
 ), inventory AS (
  SELECT count(*) AS eligible,count(*) FILTER(WHERE EXISTS(SELECT FROM scoped b WHERE b.listing_id=l.id AND b.status='accepted' AND d BETWEEN b.start_date AND b.end_date)) AS occupied
  FROM public.listings l WHERE p_role='owner' AND l.owner_id=actor AND NOT l.removed_by_admin AND l.status IN('available','unavailable')
 ), recent AS (
  SELECT id,title,status,start_date,end_date FROM scoped ORDER BY created_at DESC,id DESC LIMIT 8
 )
 SELECT jsonb_build_object('role',p_role,'as_of',d,'pending',(SELECT count(*) FROM scoped WHERE status='pending'),
 'current',(SELECT count(*) FROM scoped WHERE status='accepted' AND d BETWEEN start_date AND end_date),
 'confirmed',(SELECT count(*) FROM scoped WHERE status='accepted'),
 'eligible_listings',CASE WHEN p_role='owner' THEN i.eligible ELSE 0 END,'occupied_listings',CASE WHEN p_role='owner' THEN i.occupied ELSE 0 END,
 'collected_centavos',CASE WHEN f.bad THEN NULL ELSE f.collected END,
 'outstanding_centavos',CASE WHEN f.bad THEN NULL ELSE f.outstanding END,
 'overdue_centavos',CASE WHEN f.bad THEN NULL ELSE f.overdue END,'unscheduled',f.unscheduled,
 'reconcile',f.bad,'recent',coalesce((SELECT jsonb_agg(to_jsonb(recent)) FROM recent),'[]'::jsonb))
 INTO result FROM finances f CROSS JOIN inventory i;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.user_rental_dashboard(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.user_rental_dashboard(text) TO authenticated;
COMMIT;
