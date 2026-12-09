-- Milestone 20: reviewed performance changes only. No data or grants modified.
BEGIN;
SET LOCAL lock_timeout = '5s';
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
CREATE INDEX secure_dispute_statements_case_author_idx
  ON public.secure_dispute_statements (case_id, author_id);
CREATE INDEX secure_dispute_proposals_case_time_idx
  ON public.secure_dispute_proposals (case_id, proposed_at DESC);
CREATE INDEX secure_terminal_allocations_booking_idx
  ON public.secure_terminal_allocations (booking_id);
COMMIT;
