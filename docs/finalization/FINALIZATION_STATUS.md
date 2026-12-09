# eRental finalization status

## Current release baseline

As of the December 7, 2026 (Philippine time) development review, main is at
`e6aea8f1ab834484e7350cad559a083595e24707` after PR #36. The hosted and tracked
migration baseline is 55. PRs #27, #28, #25, #29 and #30 delivered the original QA
corrections, settlement/navigation stabilization, same-browser draft-photo
recovery, duplicate-session UI stabilization and security-boundary regression checks.
PR #29 addresses a verified synthetic reproduction of one possible rendering-loop
cause; the original hosted symptom still requires confirmation.

## Remaining milestones and release gates

Complete one milestone as a coherent release package. Avoid starting unrelated
feature PRs while its necessary fixes and verification remain unresolved. PRs #31 and #32 are merged increments of Milestone 20; PRs #33–#36 complete the separately authorized focused UI/UX implementation.
Keep separately approved production database rollout gates intact.

| Milestone | Scope | Completion gate | Status at review |
| --- | --- | --- | --- |
| 17 · Workflow stabilization | Original QA corrections, settlement eligibility and actionable failures, rental step navigation, duplicate-session rendering. | Regression suites pass and changes merge; confirm reported hosted UI symptom through acceptance testing. | Implemented and merged; hosted confirmation outstanding. |
| 18 · Owner workspace | Draft photo recovery, upload retry checkpoints, pricing and owner filters. | Draft recovery test, owner inventory/availability regressions and production build pass. | Implemented and merged; inventory URL-filter regression corrected in PR #32. |
| 19 · Rental flexibility | Changes to signed/funded agreements, early termination and deposit carryover beyond existing supported flows. | Explicit product and financial policy approval before implementation; ledger and consent tests if authorized. | Deferred; not required for current release. |
| 20 · Security, performance and recovery | Actor-level RPC authorization review; verified RLS optimizations; workload-driven index review; recovery runbook and backup/restore rehearsal; preserve disabled live integrations. | Review and test prioritized RPCs; all applicable policy and permission equivalence tests pass; measured query-plan evidence; any migration generated and rehearsed with current 55-version baseline; separate approved database/Storage recovery point and isolated restore before hosted changes. | Active. PRs #30–#32 merged; eight RLS candidates rehearsed but not migrated. Workload index candidates under disposable verification. Hosted backup/restore and separately approved migration rollout remain open. |
| 21 · Product polish and acceptance | Consistent responsive UI, role-aware next actions, keyboard/focus, error recovery and localization, full renter/owner/admin workflow smoke and UAT. | Agreed acceptance checklist, manual screen-reader and Filipino review, hosted smoke with synthetic authorized accounts, all critical defects resolved, release checks recorded. | Broad milestone deferred by owner. Focused desktop/mobile implementation merged in PRs #33–#36; production and full accessibility/UAT acceptance outstanding. |

Do not treat a green preview or test run as proof of live authenticated behavior.
Do not merge unverified revisions. Before production schema changes, establish the
approved backup and restore gate described in [security and recovery](security-and-recovery.md).
Keep payments simulated, live email and scheduled reminders disabled, and existing
records intact. Do not introduce additional paid services or out-of-scope features
without approval.

## Earlier milestone implementation history

The following records summarize Milestones 11–16 and their original outstanding
operating decisions; the current release and remaining milestones above take
precedence over historical status descriptions.

| Milestone | Implemented on the branch | Remaining review or operating decision |
| --- | --- | --- |
| 12 · Rental lifecycle | Participant-only date proposals, exact quotes, immutable consent and decisions, expiry and withdrawal, atomic conflict checks, linked continued occupancy with independent review, separate deposits, no-show and negotiated closure guidance, private evidence and recorded timeline facts. | Date amendments apply before agreement publication, funding and handover. A policy and reconciliation model are required to amend signed or funded obligations. Carryover deposits require separate approval. |
| 11 · Marketplace | Inclusive server availability; stable counts and pages; bounded category facets, suggestions, comparison and related listings; canonical sharing; estimates and current quotes for ordinary and fixed-term dates. Fixed-term requests revalidate the quoted contract on submission. | PR #27 revalidates the authoritative ordinary rental quote at request submission; both parties review the resulting agreement before simulated funding. |
| 13 · Owner tools | Private recoverable listing details, explicit duplication and publication, owner-only calendar and limited renter history, maintenance links, bounded CSV exports, reservation utilization and exact simulated-ledger exports. | PR #25 merged same-browser local recovery for selected draft photos and pending upload progress. Local photo copies remain device-specific and can be lost if browser data is cleared. Reservation utilization is an occupancy proxy. |
| 14 · Support and accounts | Searchable help and safety workflows, private tickets and admin responses, privacy request tracking, retry-safe intake and status history, other-session revocation and existing account preferences. | Owner approval is required for published support contact, terms, retention and privacy policy. Actual privacy disclosures, redactions and deletions follow approved identity and financial retention procedures. |
| 15 · Security and automation | Forward migration validation, full-chain permissions tests, upload prechecks, private preview validation, read-only Storage inventory, simulated scheduler and email tests, responsive image delivery and independent vendor chunks. | Confirm managed backup and isolated restore, hosted role and Storage policies, deployment sequencing and any future automation activation during release review. Cleanup remains subject to retention approval. |
| 16 · Product polish | Route titles and language, keyboard focus and retry, inaccessible fragment safeguards, user-facing recovery pages, reduced-motion and contrast checks, English/Filipino copy for the added workflows. | Complete a manual screen-reader audit and native Filipino copy review before claiming whole-product WCAG or localization approval. |

## Database changes

| Version | Purpose |
| --- | --- |
| 20261205090000 | Immutable date amendments and participant decisions |
| 20261205090001 | Continued occupancy and reviewed predecessor settlement |
| 20261205090002 | Participant-scoped rental timeline |
| 20261205090003 | Dispute submission reconciliation |
| 20261205090010 | Server date availability and category filtering |
| 20261205090011 | Public suggestions, comparison and related listings |
| 20261205090012 | Current ordinary rental quote |
| 20261205090020 | Owner listing drafts and publication |
| 20261205090021 | Owner portfolio calendar and history |
| 20261205090030 | Private support and privacy tickets |

Apply the versions in order after verifying hosted history, a recoverable PostgreSQL backup and a separate Storage backup. Rehearse restore and the currently deployed app against the updated schema in an isolated environment. Then use the approved database-first procedure before a main merge triggers Cloudflare production deployment. Payments remain simulated. Real transactional email, scheduled reminders, destructive cleanup and automatic penalties remain outside this release.

## Build measurements

The original hero photo is 175,600 bytes. Chromium at a 360-pixel viewport loaded the 15,038-byte asset at 1× and used the 64,594-byte asset on desktop. The vendor split permits the React and Supabase assets to stay cached across app-only builds. The aggregate first-load JavaScript still includes both vendor chunks. The new workflows add JavaScript compared with the Milestone 10 baseline.

## Milestone 20 resumed — workload-driven index rehearsal

December 7 hosted read-only review: migration history still reports the 55-version baseline; performance advisors report eight auth RLS initplan findings, 36 unindexed foreign keys and 29 unused indexes. These are advisory observations, not proof of production latency or permission defects. No indexes are removed. Hosted relation estimates show very small dispute and allocation tables; the source paths nevertheless justify testing selective access at larger synthetic scale.

Candidate indexes cover dispute statements by case and author (evidence retrieval/limits), dispute proposals by case and proposal timestamp (review queue/latest proposal), and terminal allocations by booking (settlement reconciliation). Existing primary/unique indexes do not cover those leading keys. Evidence: SecureDispute.jsx and the secure_dispute_recovery / secure_transaction_audit migrations. The candidate SQL is deliberately outside migrations. The disposable test replays the tracked schema, seeds 20,000 non-operational synthetic rows per table with trigger/FK bypass only inside the local fixture, and compares exact result identities, catalog policy/grant metadata and EXPLAIN ANALYZE plans before/after. This is a planner experiment, not lifecycle fixture validation or a hosted benchmark. Fresh CI must pass before advancing. No production DDL, data mutations, or integrations changed. The eight RLS policy candidates and any selected indexes require CLI-generated forward migration, native Supabase rehearsal and separately authorized recovery gate before hosted rollout.

### Verified rehearsal and forward migration preparation

PR #37 merged at `4c24b6c` after run 47840146361 passed all checks (340 browser tests passed; 16 skipped). The isolated planner test measured these results on 20,000 synthetic rows per table:

| Query | Estimated cost before / after | Shared blocks before / after |
| --- | --- | --- |
| Dispute statements | 586.07 / 22.50 | 289 / 10 |
| Latest dispute proposal | 558.05 / 4.70 | 311 / 3 |
| Settlement allocation by booking | 437.19 / 37.74 | 190 / 15 |

The measured queries returned identical results and preserved policy/grant metadata. These costs and block counts are from an isolated synthetic benchmark, not hosted latency measurements. The remaining 33 reported FK indexes and 29 unused indexes are not automatically changed.

The follow-up draft adds `scripts/prepare-m20-migration.mjs`, which requires the exact 55-file checkpoint and uses the CLI to create a single new filename in an unlinked temporary directory. It combines eight reviewed policy changes and three reviewed index definitions in one transaction with a five-second lock timeout. The branch-only GitHub Actions rehearsal installs the previously used pinned CLI, creates the forward migration in the disposable checkout, checks immutable history, replays the full database suite and retains the generated SQL only if verification passes. The RLS test compares before/after at the historical baseline and exercises the actual combined migration when present. The independent index benchmark also remains anchored to that baseline. The generator does not run link, push, apply or any hosted command. A committed migration, native Supabase Auth/Storage rehearsal and separately approved recoverable backup/isolated restore are still required. The local execution environment lacks the Supabase CLI and cannot resolve the npm registry; runner verification is pending.

The initial PR #38 head passed the ordinary checks (run 48110069137), but its standalone generation workflow was not reported as executed. Generation and artifact retention now run conditionally inside the established database verification job on the preparation branch/PR only; the redundant workflow was removed. This prevents treating an ordinary 55-migration green check as verification of the proposed 56th migration. The actual generated file and a green run containing the new generation and replay steps are required before release preparation advances.

### Combined migration generated and committed

Run 48119842687 at `daec1e0` successfully generated `20261208173439_m20_rls_and_workload_indexes.sql` with pinned CLI 2.122.1. Immutable history checks verified 55 existing migrations and one additive file. The generated migration was replayed in the disposable database suite, including actor visibility and permission equivalence; 340 browser tests passed (16 skipped). Artifact 16195052548 was retrieved and its archive SHA-256 matched GitHub's digest. The SQL was reviewed against the two candidate files and committed as `be46074`. SQL SHA-256: `f3c98d2579309260d14c680a2657708fd05566d4dc740d1bdffc1f202c6bb61d`.

The preparation branch now also runs a native Supabase stack rehearsal: initialize an unlinked runner-local project, set PostgreSQL major version 17, replay the committed 56 migrations, compare exact local migration history, and run the existing synthetic Auth/PostgREST/private Storage HTTP smoke. The job verifies the committed migration hash, uses no hosted credentials, and discards only its disposable stack. Native job execution and committed-head CI remain pending; this is not a hosted backup or production rollout authorization. Do not merge the migration or apply it to hosted Supabase until the separate recovery and release gate is satisfied.
