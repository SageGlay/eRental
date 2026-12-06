-- REVIEW CANDIDATE ONLY. Not a deployed migration.
-- Run exclusively in the disposable PostgreSQL rehearsal.
-- Keep existing roles, restrictive/permissive modes, grants and row predicates.
BEGIN;
ALTER POLICY marketplace_visibility_member ON public.listings
  USING (owner_id = (SELECT auth.uid()) OR (SELECT public.is_admin()) OR public.marketplace_listing_visible(id));
ALTER POLICY marketplace_report_read ON public.marketplace_user_reports
  USING (reporter_id = (SELECT auth.uid()) OR ((SELECT public.is_admin())
    AND (SELECT auth.uid()) <> reporter_id AND (SELECT auth.uid()) <> subject_id));
ALTER POLICY agreement_participant_read ON public.rental_agreements
  USING (EXISTS (SELECT FROM public.bookings b WHERE b.id = rental_agreements.booking_id
    AND ((SELECT auth.uid()) = b.owner_id OR (SELECT auth.uid()) = b.renter_id)));
ALTER POLICY rental_application_history_participant ON public.rental_application_events
  USING (EXISTS (SELECT FROM public.bookings b WHERE b.id = rental_application_events.booking_id
    AND ((SELECT auth.uid()) = b.renter_id OR (SELECT auth.uid()) = b.owner_id)));
ALTER POLICY handover_participant_read ON public.rental_handovers
  USING (EXISTS (SELECT FROM public.bookings b WHERE b.id = rental_handovers.booking_id
    AND ((SELECT auth.uid()) = b.owner_id OR (SELECT auth.uid()) = b.renter_id)));
ALTER POLICY checkout_participant_read ON public.secure_checkout_attempts
  USING (EXISTS (SELECT FROM public.secure_payment_obligations o JOIN public.bookings b ON b.id = o.booking_id
    WHERE o.id = secure_checkout_attempts.obligation_id
    AND ((SELECT auth.uid()) = b.renter_id OR (SELECT auth.uid()) = b.owner_id)));
ALTER POLICY secure_funding_participant ON public.secure_funding_events
  USING (EXISTS (SELECT FROM public.secure_payment_obligations o JOIN public.bookings b ON b.id = o.booking_id
    WHERE o.id = secure_funding_events.obligation_id
    AND ((SELECT auth.uid()) = b.renter_id OR (SELECT auth.uid()) = b.owner_id)));
ALTER POLICY secure_obligation_participant ON public.secure_payment_obligations
  USING (EXISTS (SELECT FROM public.bookings b WHERE b.id = secure_payment_obligations.booking_id
    AND ((SELECT auth.uid()) = b.owner_id OR (SELECT auth.uid()) = b.renter_id)));
COMMIT;
