# eRental production release controller

This controller provides a manual, approval-gated release path for the current eRental application and hosted Supabase project. It is deliberately separate from normal application CI and does not deploy on every push.

## Current release scope

The QA frontend calls RPCs introduced by this release. Before an authorized merge, arrange to keep the verified baseline frontend live through the database stage. This can require a separately authorized hold on the Cloudflare production deployment. The runner verifies the served assets against the reviewed deployments. It stops when the new frontend is live and migrations are pending. If that happens, arrange an authorized rollback to the verified frontend, then run preflight again. Preserve the release branch and existing data during recovery.

The manifest pins the 51-version predecessor and compatible frontend `fd5fa61a6d2161dd7a00175aa1e73f52d48fdfb4`, the Supabase project `bxduvuhplhjznddieacr`, and the names and SHA-256 digests of the four reviewed forward migrations. Preflight confirms the current hosted state against these exact checkpoints.

| Hosted state | Migrations already applied from this release | Expected pending |
| --- | ---: | ---: |
| 51-version predecessor | 0 | 4 |
| Completed QA schema | 4 | 0 |

The runner applies these four migrations in order.

- `20261206090000_authoritative_rental_pricing.sql`
- `20261206090001_secure_handover_eligibility.sql`
- `20261206090002_owner_portfolio_listing_choices.sql`
- `20261206090003_support_ticket_closure.sql`

Any partial or unexpected migration history stops the workflow for manual recovery review. The database stage applies only the exact pending suffix. It never edits migration history, runs seed files, or changes Vault settings.

## Required GitHub protection

The runner refuses to execute unless these controls are active:

1. Protect `main` with a branch ruleset that requires pull requests and at least one approving review. Review the ruleset bypass list and remove unnecessary bypass access.
2. Create a GitHub environment named `production`.
3. Configure **Required reviewers** for that environment. Keep self-review disabled where another authorized reviewer can approve.
4. Set deployment branches to **Selected branches and tags**, with exactly one **branch** rule named `main`. Do not allow arbitrary branches or tags.
5. Do not permit administrators to bypass the environment protection rules.

The runner checks the active main ruleset, the production environment, the main-only deployment policy, the approval recorded for each run, the exact current main SHA, and the successful browser and database checks for that SHA. If main advances between stages, the next stage rejects the old prerequisite run; restart from preflight using the new main SHA.

## Required production environment variables and secrets

Set these on the GitHub **production environment**, not at repository-wide scope:

| Name | Type | Purpose |
| --- | --- | --- |
| `SUPABASE_PROJECT_REF` | Variable | Must equal `bxduvuhplhjznddieacr`. |
| `SUPABASE_ACCESS_TOKEN` | Secret | Supabase operator access token with the required project, backup, function and deployment permissions. |
| `SUPABASE_DB_PASSWORD` | Secret | Database password used by the official Supabase CLI. |
| `SUPABASE_ANON_KEY` | Optional secret | Public legacy anon JWT for this project, only if the Supabase API metadata endpoint does not return it. Never use a service-role key here. |
| `ERENTAL_SMOKE_ACCOUNTS` | Secret | JSON containing separate `owner` and `renter` objects, each with `email` and `password`. Use dedicated synthetic accounts. |
| `ERENTAL_SMOKE_FIXTURES` | Variable | JSON containing an existing `listing_id` and `booking_id` for a fixed-term rental owned by the smoke owner and rented by the smoke renter. |

The smoke accounts must be distinct and must already have the appropriate access to the fixed-term rental fixture. Do not use personal accounts or real customer credentials. The smoke process signs in and signs out both accounts and performs read-only participant and ledger checks. It does not create or modify bookings.

The release runner installs the locked official Supabase CLI version 3.5.0. Tokens, database passwords, smoke credentials and the generated worker token are never written to the repository or printed in workflow summaries.

## Release sequence

Each stage is a separate **Run workflow** dispatch from `main`. Every stage enters the protected `production` environment and requires approval.

| Order | Workflow | Inputs | What it verifies or changes |
| --- | --- | --- | --- |
| 1 | **Hosted Supabase preflight** | `release_sha` = exact current full main SHA | Read-only project and frontend checks; current migration checkpoint; exact CLI dry-run pending order; managed backup/PITR candidates; table-size summary; inactive related Cron jobs. No database write. |
| 2 | **Deploy production database** | `release_sha`, successful preflight `predecessor_run_id`, selected `recovery_point`, `restore_verified=true` | Rechecks the recovery point, prior live frontend and dry run. Applies the reviewed migrations with `--skip-vault` and verifies all 55 versions, disabled automation, private owner/support policies, RPC grants and non-decreasing immutable ledger counts. |
| 3 | **Deploy production Edge Function** | `release_sha`, successful database `predecessor_run_id`, the same approved recovery point and attestation | Rechecks the complete database and recovery point; deploys only `erental-transactional-email` with gateway JWT verification, a newly generated independent worker token and delivery mode set to disabled; verifies unauthorized requests are rejected and the authorized disabled response claims zero messages. |
| 4 | **Production smoke testing** | `release_sha`, successful Edge deployment `predecessor_run_id` | Verifies the exact new frontend assets and routes, public discovery, Auth sign-in/out, owner/renter scope, notification isolation, ledger reconciliation, Action Center scope, finance and renewal details. |

To start, open the repository's **Actions** tab, select **Hosted Supabase preflight**, choose **Run workflow**, leave the branch as `main`, and enter the exact full SHA shown at the top of the current `main` branch. Approve the production environment deployment when the guard succeeds.

Use the successful preflight run ID as the database stage's predecessor. Select one recovery point from that run's summary:

- `backup:<id>` for a completed managed backup.
- `pitr:YYYY-MM-DDTHH:MM:SSZ` for a UTC timestamp inside the currently reported PITR window.

Before setting `restore_verified=true`, an authorized operator must verify restore access, the restore procedure, recovery coverage, and the acceptable data-loss window. A completed-backup status is metadata, not proof of a successful restore. Storage objects have separate backup and recovery requirements; verify those independently. A schema-only export is not a data backup. If there is no suitable recoverable point, stop and establish and verify one before any database write.

After the database stage succeeds, use its run ID for the Edge Function stage. After Edge verification, allow the authorized Cloudflare deployment of the new frontend. Wait for a successful Cloudflare check on the exact release SHA before running smoke testing with the Edge run ID. Each prerequisite must be a successful first-attempt workflow run from the exact same current main commit and must have completed the protected release step.

## Safety boundaries

- Preflight is read-only. The database stage is the only stage that applies SQL migrations.
- The database stage uses the official CLI with `--remote --skip-vault`. It does not push Vault settings, seed data, roles, or unrelated project configuration.
- The runner accepts the exact 51-version predecessor and the complete 55-version chain. A partial chain stops for operator investigation and a separately reviewed recovery plan.
- Existing immutable funding and release row counts must not decrease.
- Rental reminders and transactional email remain disabled. User email consent defaults off. No scheduler is activated and no real email is sent.
- Payments remain simulated. No payment provider, payout, or live charge is invoked.
- The Edge Function stage deploys only the named function and keeps its delivery mode disabled.
- Smoke checks are read-only apart from temporary Auth sessions, which are explicitly signed out.
- The controller does not pause/resume Cloudflare Pages, restore a database, restore Storage, alter GitHub settings, or activate reminders or email. Those remain explicit operator actions.
- A failed migration or partial application requires investigation and a separately reviewed recovery plan. Do not manually delete migration history or rerun arbitrary SQL to make the checks pass.

## Credential-free validation

The **Validate production workflows without credentials** workflow runs actionlint, verifies the locked CLI version, and runs the release guard and disposable PostgreSQL contract tests. It does not connect to hosted Supabase and does not need production secrets. The normal eRental browser and database CI workflows remain required.

No hosted migration, Edge Function deployment, production smoke run, backup restore, or production setting change is performed by creating or reviewing this infrastructure PR.
