# Milestone 7 — Integration and release readiness

## Recorded evidence (1 December 2026)

Baseline draft PR #15 commit 78bac3eb72cc9ecf70210edc3a29b89b95af4840, Actions run 46583044694:
- npm ci: passed.
- Node unit suite: 102/102 passed, no skips.
- PostgreSQL fixture suite: 58/58 passed, no skips. This is isolated fixture evidence, not a full deployed Supabase authorization or Storage test.
- Playwright: 31/185 passed, 154 failed. The repeated unhandled requests for my_marketplace_restriction, promoted_listing_ids and marketplace_catalog expose fixture drift. One independent known failure expected the old HTTP/HTTPS validation error. This run does not establish the number of independent application defects.
- Vite production build: passed in 2.50 seconds on CI. Main emitted JS chunk was 579.30 kB minified / 171.04 kB gzip, above the configured 500 kB warning threshold. These are build artifact measurements, not browser loading timings. Build reporter was skipped in this failed run.

Baseline logs: https://github.com/SageGlay/eRental/actions/runs/46583044694

## Fixes in this batch

- Strict shared browser fixture now explicitly models restriction status, optional directory, promoted IDs, analytics view recording, private evaluation reads and screening's singular response shape. Override handlers still run before default responses; unknown routes still throw.
- Removed an out-of-scope translation reference in screening's invalid-response path; it continues to fail closed.
- Updated configuration expectation for the new HTTPS policy and added remote HTTP rejection coverage.
- Added three browser cases for screening retry/retained dates, English-to-Filipino application data retention and canonical values, and a rejected restricted-account mutation. These use fake API responses, not real authorization.
- CI cancels superseded runs from the same event/ref and emits build-size reports when dist exists even if browser tests failed.

The new browser cases and updated suite must be rerun before marking this milestone complete. Do not treat committed tests as passed tests.

## User acceptance testing plan

Use a disposable staging environment with a synthetic catalog, fixture accounts (two renters, two owners, one administrator, one restricted account), fictional names and documents, simulated payments only, and external email/scheduled reminders disabled. Assign a facilitator and recorder. Use the team's approved questionnaire separately for subjective usability feedback; do not invent respondents, scores or observations.

Record build commit, test date, browser/device, tester role/code, scenario, actual outcome, pass/fail/blocked, evidence reference, and issue ID. Never record credentials, private documents or tokens. Use fresh fixture records per scenario where needed. Do not use the live marketplace to generate test transactions.

| ID | Role / task | Acceptance criteria |
| --- | --- | --- |
| UAT-01 | Guest / browse and filter | Public listings, valid filters, honest empty and failure states; no private data. |
| UAT-02 | Renter / sign in, account settings | Correct identity and account state; protected routes require authentication; account switch exposes no prior account data. |
| UAT-03 | Owner / create and edit listing | Required fields, photo limits and retry work; one listing after uncertain response; another owner cannot edit. |
| UAT-04 | Renter / application | Dates, purpose, requirements and optional message preserved; unavailable or conflicting dates blocked; no duplicate pending request. |
| UAT-05 | Owner / application decision | Only rightful owner can accept or reject; history and renter status agree; conflicting concurrent acceptance prevented. |
| UAT-06 | Renter and owner / contract | Correct terms and version, both parties accept, private PDF access restricted; later version requires fresh acceptance. |
| UAT-07 | Renter / simulated funding | Payment schedule and amounts correct; duplicate or failed responses do not double-fund; no real transfer or card data. |
| UAT-08 | Owner and renter / handover | Authorized evidence and approvals required; blocked actions remain blocked; funds remain held until eligible release. |
| UAT-09 | Both / return and settlement | Record conditions; agreement/dispute paths and refunds/deductions reconcile exactly; no duplicate release. Noncooperative return/reversal cases remain explicit gates. |
| UAT-10 | Both / messages and notifications | Correct participant, thread scope, retry/read state and no cross-account exposure; notification links resolve. |
| UAT-11 | Owner / dashboard and analytics | Correct role/date scopes; unavailable balances withheld; CSV values match recorded simulated events. |
| UAT-12 | Administrator / oversight | Unauthorized roles cannot query or mutate protected resources; valid actions require reasons and produce audit entries; no direct money override. |
| UAT-13 | Restricted account / recovery | New prohibited actions denied by server; existing rental history and recovery available. |
| UAT-14 | All / mobile and accessibility | Navigation, labels, keyboard focus, error recovery, light/dark and locale switch are usable; untranslated controls documented. |
| UAT-15 | All / network failure | Honest offline message, no queued payments, interrupted request reconciliation, private pages never shown to another account. |

For each row record PASS only after executing the scenario with the required role(s) and observing both UI and backend outcomes. Fixture Playwright success alone is insufficient for live access control or lifecycle assertions. No human UAT has been executed by this batch.

## Triage and release gates

P0: unauthorized access, personal data exposure, ledger mismatch, duplicate money events or irreversible data loss. Stop tests and release; isolate affected fixture records.
P1: main lifecycle blocked, invalid authorization/error recovery, failed required CI. Resolve and rerun.
P2: nonblocking usability, language or responsive issues. Fix or explicitly accept with recorded scope.

Current known blockers:
- P1: baseline Playwright suite failed; updated run must pass.
- P0/P1 validation: deployed authorization, concurrent lifecycle and financial reconciliation remain unverified. Verification security and email delivery were previously deferred; keep external email/scheduler disabled and do not activate real payments.
- P1: backup/restore drill on disposable target not executed.
- P1: human acceptance testing not yet conducted.
- P2: 579.30 kB initial/main JS chunk warning; measure first-load costs before changing chunk boundaries. Localization remains partial, and native-speaker review is outstanding.

All stacked PRs were checked open, draft, unmerged and reported mergeable on 1 December. Dependency order: #8 -> #11 -> #12 -> #13 -> #14 -> #15. Verify each base/head and migration history before any integration; mergeability does not prove safe migration or test status. Re-evaluate final CI against the actual integration commit. No merge/deployment or production database writes in this batch.
