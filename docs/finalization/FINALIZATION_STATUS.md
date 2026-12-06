# eRental finalization status

## Current release baseline

As of the December 7, 2026 (Philippine time) development review, main is at
`95e4151122b4462fafd3fad41b1e5c29a09f8af2` after PR #30. The hosted and tracked
migration baseline is 55. PRs #27, #28, #25, #29 and #30 delivered the original QA
corrections, settlement/navigation stabilization, same-browser draft-photo
recovery, duplicate-session UI stabilization and security-boundary regression checks.
PR #29 addresses a verified synthetic reproduction of one possible rendering-loop
cause; the original hosted symptom still requires confirmation.

## Remaining milestones and release gates

Complete one milestone as a coherent release package. Avoid starting unrelated
feature PRs while its necessary fixes and verification remain unresolved. Existing
PRs #31 and #32 are increments of Milestone 20, not independent feature milestones.
Keep separately approved production database rollout gates intact.

| Milestone | Scope | Completion gate | Status at review |
| --- | --- | --- | --- |
| 17 · Workflow stabilization | Original QA corrections, settlement eligibility and actionable failures, rental step navigation, duplicate-session rendering. | Regression suites pass and changes merge; confirm reported hosted UI symptom through acceptance testing. | Implemented and merged; hosted confirmation outstanding. |
| 18 · Owner workspace | Draft photo recovery, upload retry checkpoints, pricing and owner filters. | Draft recovery test, owner inventory/availability regressions and production build pass. | Implemented and merged; intermittent inventory filter test under investigation. |
| 19 · Rental flexibility | Changes to signed/funded agreements, early termination and deposit carryover beyond existing supported flows. | Explicit product and financial policy approval before implementation; ledger and consent tests if authorized. | Deferred; not required for current release. |
| 20 · Security, performance and recovery | Actor-level RPC authorization review; verified RLS optimizations; workload-driven index review; recovery runbook and backup/restore rehearsal; preserve disabled live integrations. | Review and test prioritized RPCs; all applicable policy and permission equivalence tests pass; measured query-plan evidence; any migration generated and rehearsed with current 55-version baseline; separate approved database/Storage recovery point and isolated restore before hosted changes. | Active. PR #30 merged; PR #31 tests authorization; PR #32 rehearses RLS candidate SQL. Neither draft is released. |
| 21 · Product polish and acceptance | Consistent responsive UI, role-aware next actions, keyboard/focus, error recovery and localization, full renter/owner/admin workflow smoke and UAT. | Agreed acceptance checklist, manual screen-reader and Filipino review, hosted smoke with synthetic authorized accounts, all critical defects resolved, release checks recorded. | Pending Milestone 20. |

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
