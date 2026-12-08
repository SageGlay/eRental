-- REVIEW CANDIDATE ONLY. Not a migration; never apply to hosted data.
-- These leading keys match participant dispute retrieval, case evidence limits,
-- latest-proposal lookup and booking-scoped settlement reconciliation.
BEGIN;
CREATE INDEX secure_dispute_statements_case_author_idx
  ON public.secure_dispute_statements (case_id, author_id);
CREATE INDEX secure_dispute_proposals_case_time_idx
  ON public.secure_dispute_proposals (case_id, proposed_at DESC);
CREATE INDEX secure_terminal_allocations_booking_idx
  ON public.secure_terminal_allocations (booking_id);
COMMIT;
