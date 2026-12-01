# eRental — consolidated development milestones

Work in complete deliverable groups rather than requesting approval after every page. Existing development stack: PR #15 (codex/ux-security-performance), based on the earlier draft milestones. Do not merge or deploy without release evidence and authorization.

## Milestone A — product usability and feature completeness
Status: implementation in progress; validation not complete.

### Protected-workspace batch (implemented)
- Bookings and owner schedule, rental record shell and legacy agreement/condition flows, renter/owner dashboard, business analytics, financial center, administration workspace and navigation.
- English/Filipino catalog now has 791 keys per language, with indexed known-message lookup and explicit financial event/state display mappings. Canonical values, role scopes, references and export format retained.
- No new dependencies, SQL, production data writes or real transactions.
- Still partial localization: secure contract internals, specialized admin/review/report/viewing dialogs, listing editor, profile/settings/verification, notification/theme controls, backend messages, some dynamic statuses and metric methodology, legal content and exports. Do not advertise full localization.
- Actual verification: fetched committed helper e8449000b9345fce943d419f1c0ae75c94629a4f and test file 787498e566f268524a0bf0d3dd52be79ae9e830f. Executed all 12 existing localization test bodies with an in-tool JavaScript assertion harness (not Node's test runner); 12 passed. Static check found no unmapped literal tr() calls in eight modified UI files. Literal .rpc/.from call-name sequences matched pre-batch commit f08ef5c678fe852697bdbeb3642c6c2786084978 in all eight files. This is not proof of authorization or behavioral equivalence. Build, browser, Node suite and independent review not run.

### Remaining acceptance criteria
- Finish remaining core UX and user onboarding for guests, renters, owners and admins; prioritize successful end-to-end tasks over optional visual features.
- Resolve partial locale scope, confirm native-speaker copy and consistency, preserve authoritative user-authored/legal/financial content.
- Mobile and desktop navigation, keyboard/focus, empty/loading/error/permission states; both themes and locales.
- Complete full production build and browser smoke tests before marking complete.

## Milestone B — security, privacy, performance and operational reliability
Status: security transport and operational tooling batch implemented; staging validation remains open. See [Milestone 6 evidence and recovery runbook](SECURITY_PERFORMANCE_RELIABILITY.md).

- HTTPS-only remote backend configuration, no-store SDK transport, no-referrer policy, recovery cancellation, network-only navigation, and Git backup exclusions implemented.
- Five focused Node regression tests passed; build reporter validated against fixture assets. Unit suite and build reporting added to CI. Real application build measurements, full CI and database/recovery drills are not yet verified.
- [Read-only database metadata review](supabase/review/security_inventory.sql) added; no production queries, migrations, real payments or external email changes performed.

- Review authorization/RLS and private Storage with representative role and cross-account denial cases. Verify migrations in a disposable staging DB, not production. Respect deferred verification and external email decisions.
- Audit sensitive caches, PWA offline behavior, mutation retries/idempotency, session handling, input and file validation.
- Reconcile simulated ledger invariants, concurrency, and noncooperative return/dispute/compensation limitations; do not enable actual money.
- Measure before/after bundle size, loading and interaction performance; investigate query plans and indexes on safe representative data.
- Prepare and actually exercise backup/restore in a nonproduction environment. Document runbook, failures and rollback.

## Milestone C — integration, user acceptance and release readiness
Status: CI baseline reviewed and first integration regression fixes committed. See [integration evidence and UAT plan](INTEGRATION_RELEASE_READINESS.md). Baseline: 102 unit and 58 database fixture tests passed, production build passed, 154 of 185 Playwright tests failed (mostly fixture drift). Updated suite and real staging/UAT remain release gates.

- Run dependency installation, unit suite, production build, Playwright suite and staged DB tests; record actual results and reproducible commands.
- Verify full renter-owner-admin scenarios: listing, booking, contract, simulated funding, handover, return/refund/dispute, notifications and moderation, including denied access and failure recovery.
- Run user acceptance sessions using the existing test questionnaire, triage issues by severity, fix and retest; do not invent feedback.
- Review all stacked PRs and migration order, verify staged environment and rollback plan, confirm outstanding release blockers. No merging, deployment, real payments or external email activation by default.

## Checkpoint reporting
At a milestone boundary report implemented scope, commits/PR, actual test evidence, unresolved blockers, and readiness. Avoid splitting reports by individual page. Stop for decisions only when a material business rule, risk or missing environment/authorization prevents safe progress.
