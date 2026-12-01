# eRental — merge readiness and integration contract

Status: **not approved for merge or deployment**. This document consolidates the six stacked draft PRs and the development/staging gates. No production schema or records were changed.

## Code stabilization checkpoint (1 December 2026)

Previous complete CI run: [46585396095](https://github.com/SageGlay/eRental/actions/runs/46585396095), commit dd5ffef8afa12e63d292afa7796055e7e091735d.
- 102/102 unit tests passed, database fixture job passed, production build and asset-size report passed.
- 171/189 browser tests passed; 18 failed (10 missing notification-preferences fixture, 7 listing/editor tests using categories without the active flag, 1 linked-viewing retry focus failure). These are observed failure groups, not proof all product defects are resolved.
- Main JS chunk 579.30 kB minified, 171.05 kB gzip; measure real route-level timing before optimization.
- Subsequent commits: 4d8a5a9e61e3be87677717a8d4ce5b1f94210b4b supplies active category and notification preference fixtures; ab88558fd099ace20880d42199bf35c5d895648c restores linked viewing focus after explicit retry; dc451f7c4b537650a980f2204827a57110999103 and 1cb3b8848718417f2429e94e9a05c8354c41a455 correct obsolete secure rental copy; 62a006cc318bab6999826087003ac837935c644d adds notification preference revision-conflict coverage. No test assertions disabled.
- A complete CI run on the final integration head is still required. Intermediate runs may be cancelled by newer commits. Do not infer a pass from a commit, a queued run or GitHub mergeability.

## Database integration — mandatory before merge

Only one connected Supabase project was listed, the existing eRental project. No designated isolated target was available. The current repository README explicitly identifies missing authoritative later baseline definitions (bookings, messaging, reviews, reports, simulated payments and RPCs); the verification and other existing test fixtures cannot substitute for this deployed schema.

1. Establish a disposable staging clone/local Supabase stack with the authoritative schema, synthetic fixture accounts and records, and no real payment or external email operations. Keep customer data, credentials, and secrets out of the repo. Preserve the source and target identities and actual schema/history in the operator's restricted evidence store.
2. Compare the base schema and migration history. Existing predecessor review order from repository deployment runbooks:
   - Verification hardening `20261119184647` (subject to the previously deferred verification decision).
   - Marketplace essentials `20261125190326`.
   - Communication and trust `20261127090000`, `20261127090001`, `20261127095438`, `20261127095520`.
   Confirm actual deployed history, guards, source definitions and prerequisites. Do not replay foundation or repair a version merely to suppress drift.
3. Review the following **unversioned proposals**, in the order documented by their originating milestones, on the reconciled disposable baseline. These are source review inputs, NOT migration history or deploy instructions. Use final stacked versions rather than older PR versions (several functions were repaired or expanded by successor PRs). Each of these files has its own transaction boundary; an outer wrapper cannot guarantee whole-chain rollback. Stop at the first error, record the exact failing proposal and restore the disposable baseline before retesting.

| Order | File in supabase/proposals | Verified source Git blob SHA |
| --- | --- | --- |
| 1 | rental_application_screening.sql | 1fc7b9303f36bab5c2624bcc29ce77a763bb5980 |
| 2 | rental_agreements_handover.sql | b66bec3b39c6b9baa6fd3f4975877f20f083919a |
| 3 | renter_evaluations.sql | 648e0e4cb1f63320261b37f4451b78642686718e |
| 4 | rental_availability_history.sql | b30b69b458f6c6a4f328ec2c292f124bf5b3748c |
| 5 | secure_online_contracts.sql | 440ab4dde6f8c7791754a711c0a11d162d4fd44c |
| 6 | secure_sandbox_checkout.sql | cf5a80705f59b4a6900c86626113efa95a5755dd |
| 7 | secure_handover_evidence.sql | 326d63b1bb8cfb51de21700060dd3df53cc3a545 |
| 8 | secure_handover_payout.sql | 193946a04a38d232ca8f079a1e5a603d594e5ae3 |
| 9 | secure_return_settlement.sql | 6be1ac2ae588beccb1ab552ade125f939cd191ee |
| 10 | secure_dispute_recovery.sql | 5e078eda7610358097dbfd6ee1f98a98674f9d04 |
| 11 | secure_transaction_audit.sql | 5f93f3d458bd1d62f0cfe1c2e52bfa9e315a8bbb |
| 12 | secure_dashboards_analytics.sql | fa7afd435670e96a01a2200d37b4974462b94e21 |
| 13 | platform_admin_controls.sql | e793261477a4f2c3252444c94906437895331018 |
| 14 | platform_admin_workspace.sql | de3535fab871cc4fd85242fb21a1d4923e15192a |
| 15 | secure_financial_center.sql | 08f7e9396573ebb3d841ca3321b1c171661d129a |
| 16 | secure_email_preferences.sql | 4cfc1d678cc3fc24a6d895fc1c189402228f75db |

All sixteen source files were retrieved and matched the recorded Git blob identifiers, and contain BEGIN/COMMIT lines. That is source inventory evidence only, not SQL syntax or execution verification. The optional cron rehearsal and checkout/edge-function files are separate; do not activate external email, live money or cron by default.

4. Validate the final schema, direct API access, effective grants/RLS, private Storage access, role transitions, Auth and Realtime. Exercise concurrently applied booking acceptance, checkout callbacks, handover, dispute freeze, return, refund, negotiated closure, post-settlement review and ledger reconciliation. Include denial and duplicate-operation scenarios. Test native Storage evidence boundaries, not only fixture responses. Use at least two independent authorized test admins and another if required for post-settlement review. Preserve holds for contested nonreturn and disputed compensation; no invented forced deductions or irreversible payout reversal. Keep the verification and external email decisions explicit.
5. Generate versioned migrations with supported Supabase CLI in the isolated environment only after verification; inspect CLI help and version, compare migration lists, review diffs, test a clean replay against the authoritative baseline and actually rehearse backup/restore. No fabricated history or unreviewed copying of proposals into migrations.
6. Complete the UAT cases in INTEGRATION_RELEASE_READINESS.md and document actual outcomes, including browser/mobile, account isolation, simulator and release constraints. No invented tester results.

## Git integration checklist

- [ ] Final integration commit passes installation, unit suite, all browser regressions, build, asset report and DB fixture suite.
- [ ] SQL rehearsal, authoritative base, versioned migration chain and full staging lifecycle evidence complete; no critical access or financial integrity defect.
- [ ] Confirm scope of deferred verification, email and contested financial recovery; do not present these as enabled or complete if deferred.
- [ ] Complete essential usability acceptance, rollback/recovery drill and sign-off.
- [ ] Review actual PR head/base and check runs. Stack order: #8 -> #11 -> #12 -> #13 -> #14 -> #15. #9 and #10 are superseded. Successor PRs contain fixes to prior proposals, so do not deploy intermediate states.
- [ ] Agree integration approach and prevent automatic deployment of intermediate commits. Prefer validating a single final integration candidate with the exact proposed merge tree. Do not force push, dismiss reviews, bypass branch protection, or merge a draft on failed checks.
- [ ] Merge only after explicit approval and all relevant gates. Production deployment, migration execution, external email and real money each require separate scope and authorization.

Links: [PR #15](https://github.com/SageGlay/eRental/pull/15), [Security and recovery](SECURITY_PERFORMANCE_RELIABILITY.md), [UAT and testing](INTEGRATION_RELEASE_READINESS.md), [Predecessor essentials](MARKETPLACE_ESSENTIALS_DEPLOYMENT.md), [Communication/trust](COMMUNICATION_TRUST_DEPLOYMENT.md).
