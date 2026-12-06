# Security verification and recovery

## Migration and access checks

The release starts from the 41 migrations in Milestone 10's main branch. The history check compares those filenames and bytes, rejects duplicate or earlier versions, and checks the reviewed pull request base in GitHub Actions. The PostgreSQL parity test applies every tracked migration in order to an isolated PostgreSQL 17 fixture. It checks the new rental, support, owner, and public discovery grants, empty function search paths, and row-level security. Separate workflow tests cover participant, owner, administrator, and cross-account access.

Run the history check and the database suite from the release checkout:

```sh
node scripts/check-migration-history.mjs
npm run test:db
```

The PostgreSQL fixture supplies synthetic Auth and Storage schemas. A database replay verifies migration order and policy expressions. Before a release, rehearse in a disposable, unlinked native Supabase project to check Auth sessions, PostgREST shape, Storage authentication and HTTP content checks, and migration parity with the installed service versions.

## Private uploads and object inventory

Verification attachments, agreement PDFs, and rental evidence use private buckets and authorized object reads. Upload checks use the supported content type, size, and file signature. Evidence readers check the expected key structure and file signature before opening a temporary browser URL. Private downloads opt out of browser caching. Evidence uploads use immutable object keys and a zero-age cache policy. Preview URLs are revoked when closed or unmounted.

The file signature check is a format check. Original evidence bytes, including embedded EXIF or PDF metadata, are retained for review. Users should upload only the material required for the workflow and avoid unrelated identifying information. No content scanning service is configured in this milestone.

Use the read-only Storage dry run in a disposable environment with synthetic data. An authorized database operator can run the same inventory during the separately approved release verification. It reports counts for five private buckets, including linked objects, newer or older unreferenced objects, and references with a missing object. It emits bucket names and counts only. The seven-day reporting threshold makes interrupted uploads easier to distinguish, and has no effect on retention. An unreferenced object can still belong to an interrupted client retry. Treat a missing referenced object as a recovery incident. [Private Storage inventory](../../supabase/diagnostics/private_storage_inventory.sql)

Keep deletion disabled until the owner has approved retention periods, missing-object recovery, and handling of open disputes, account requests, and incomplete uploads. Any later cleanup needs an approved candidate review, a fresh reference check, and a verified private backup.

## Automation

The database continues to ship with rental reminders and transactional email disabled. The operator and service-role grants are separate from app-user grants. The rental reminder and outbox suites use synthetic fixtures and assert concurrency, deduplication, withdrawal of consent, retry timing, and Asia/Manila date handling. Real email remains subject to separate approval and the worker stays in disabled mode in production. Payments remain simulated. Before enabling reminders, verify the active job schedule and update handover wording for continued occupancy. [Milestone 10 automation runbook](../../MILESTONE_10_NOTIFICATIONS_AND_ACTION_CENTER.md)

## Approved release and restore sequence

1. Record the reviewed commit, migration status, and deployment owner. Confirm the database backup or recovery point and record when it was taken. Store backups in access-controlled private storage outside the repo, workstation logs and public CI artifacts. Keep credentials in the operator's approved secret store.
2. Validate the logical database archive with a restore listing and an isolated restore rehearsal. Back up Supabase Storage objects separately with exact bucket names and keys. Check counts, sizes and checksums before treating the backup set as recoverable. The database archive covers Storage metadata.
3. On a separately authorized release, use the linked project and the approved release checkout to run a dry run. Compare the proposed versions with the reviewed manifest, check the prior frontend against the new backend, and apply only the reviewed migrations in order. Confirm version parity, Auth/Storage authorization, disabled automation, and financial conservation before publishing the frontend.
4. Rehearse recovery before approving release. If the frontend needs reverting, use the last approved build against the additive schema and verify it. Use a reviewed forward database fix or an authorized recovery point if a migration or data check fails. Restore database and Storage into an isolated project before switching traffic. Supabase role topology and Storage policies must be checked in the restored project.
5. Keep the draft open until production rollout is authorized and the deployment owner has confirmed the recovery and release checks.

[Supabase database backups](https://supabase.com/docs/guides/platform/backups) · [Supabase Storage S3 authentication](https://supabase.com/docs/guides/storage/s3/authentication)

## Milestone 20 access-boundary baseline

The read-only [access boundary audit](../../supabase/diagnostics/access_boundary_audit.sql) checks public-table RLS, private schema table and column grants, direct client TRUNCATE, exposed views, privileged-function search paths, the exact guest-callable SECURITY DEFINER signatures and private bucket configuration. Run it as a database operator; a reviewed baseline returns an empty JSON array. The disposable PostgreSQL test also injects synthetic permission regressions to verify detection.

An empty result is a catalog baseline, not proof that every RPC enforces actor and object-level permissions. Changes to the guest allowlist must be individually reviewed with tests for hidden listings and private records. Review authenticated RPCs individually; do not revoke all privileged RPC grants or add permissive policies to private tables just to silence advisor warnings.

The December 7, 2026 Philippine-time hosted audit found no boundary exceptions and the private Storage inventory reported ten linked objects, zero missing references and zero unreferenced metadata rows across the five private buckets. Object bytes and authenticated HTTP access were not independently verified. Prioritize leaked-password protection, individual privileged RPC authorization, RLS expression optimization and frequently used foreign-key indexes. Keep data and indexes until workload evidence and reviewed changes justify modification. Backup and isolated restoration remain separate requirements.
