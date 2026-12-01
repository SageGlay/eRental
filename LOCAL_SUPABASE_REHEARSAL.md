# Free local Supabase release rehearsal

This is a local-only test path for PR #15. It does not require a paid hosted branch, a Supabase access token, a linked project, production credentials or customer data. The full local stack is for development only, not internet-facing deployment.

## Current evidence (1 December 2026)

The previous final frontend stabilization CI run [46590022713](https://github.com/SageGlay/eRental/actions/runs/46590022713) passed all 190 Playwright tests, all 102 unit tests, the PostgreSQL fixture job, production build and build reporting. These are fixture/build results, not actual local or hosted Supabase acceptance. New migration recovery and rehearsal commits require their own CI.

Seven original SQL migrations were recovered read-only from `supabase_migrations.schema_migrations.statements` and committed with their exact recorded version/name and SQL. Each recovered file was compared against the source and matched exactly. The existing foundation file has two extra explanatory comments; no other line differences were found. No application rows, Auth accounts, production files or credentials were copied. This restores the tracked historical chain; it does not prove that no manual deployed schema drift exists. The six later predecessor migrations still need rehearsal, as do the sixteen newer unversioned proposals.

## Windows prerequisites

Install [Docker Desktop](https://docs.docker.com/desktop/setup/install/windows-install/) for personal/educational use and start its local Linux-container engine (WSL 2). Git and Node.js 22+ are needed. Supabase CLI 2.122.1 is the version recorded in the prior migration runbooks; use that pinned version rather than changing the application dependency lockfile. See [Supabase local development](https://supabase.com/docs/guides/local-development/cli/getting-started).

Use a fresh separate checkout so the original application folder, hosted .env and any existing local stack remain untouched. Run in PowerShell:

```powershell
git clone --branch codex/ux-security-performance https://github.com/SageGlay/eRental.git erental-rehearsal
cd erental-rehearsal
node --version
docker version
npx.cmd --yes supabase@2.122.1 --version
npx.cmd --yes supabase@2.122.1 init --help
npx.cmd --yes supabase@2.122.1 init
```

Check `supabase/config.toml`: the project_id must be exactly `erental-rehearsal`. If the generated default differs, edit only this local file to use that ID. Set the local database major version to 17 if the generated configuration has a different value, after checking availability of that CLI's compatible images. Do not reuse an existing Docker project with this name. Do not run supabase link, db push, or any remote reset/repair. Do not expose the local ports to external traffic.

```powershell
npx.cmd --yes supabase@2.122.1 start --help
npx.cmd --yes supabase@2.122.1 start
```

The first run downloads Docker images and starts the local services. It should apply the 14 tracked predecessor versions; if any migration fails, STOP and preserve the first error. Never skip a failed migration or weaken a grant/RLS guard just to get the stack started. The historical verification hardening is included in the disposable rehearsal because later predecessor migrations require it; this is not authorization to enable it on the hosted database.

## Rehearse the new schema

```powershell
node scripts/rehearse-local-db.mjs --plan
node scripts/rehearse-local-db.mjs --apply
```

The plan prints 16 file names and SHA-256 digests. Apply requires an unlinked checkout, the dedicated project ID, a local Docker context, its exact local database container, and all fourteen predecessor versions present with no key proposal objects. It pipes each source file to the local container's psql with ON_ERROR_STOP=1. A proposal's own transaction is atomic, but earlier successful files remain applied if a later one fails. Preserve the failing file and error; after a reviewed fix, repeat from a clean disposable database. Never point this script at a hosted database or reuse a partially applied stack.

If a disposable reset is necessary, save local test evidence first and verify the CLI's local-only reset flag using `npx.cmd --yes supabase@2.122.1 db reset --help`. Reset only the dedicated local stack (for CLI 2.x, `npx.cmd --yes supabase@2.122.1 db reset --local`); it destroys local test records. Start over with the proposal runner. Do not mark proposal versions as applied; new versions must be generated and reviewed after successful rehearsal. A successful DDL/catalog run alone does not prove RLS, native Storage behavior, transaction correctness, recovery, or clean versioned replay.

## Run the frontend against the isolated stack

After schema rehearsal succeeds, use the local API URL and **local public publishable or anon key** displayed by Supabase CLI. In this fresh checkout only, set the Vite values to the local URL and matching local key. Do not copy the existing hosted .env.

```powershell
npm.cmd ci
$env:VITE_SUPABASE_URL = 'http://127.0.0.1:54321'
$env:VITE_SUPABASE_ANON_KEY = Read-Host 'Paste the local public publishable or anon key'
npm.cmd run dev
```

Open http://localhost:5173. Local Studio defaults to http://127.0.0.1:54323 and local email capture to http://127.0.0.1:54324. Use synthetic emails, listing images, documents and accounts only. No real money, external email, hosted secrets or scheduler activation. Separate admin identities are needed for independent review. Run the user acceptance scenarios in INTEGRATION_RELEASE_READINESS.md and the security/recovery gates in MERGE_READINESS.md, recording actual results. Stop the local stack when finished:

```powershell
npx.cmd --yes supabase@2.122.1 stop
```

## Release decision

Do not merge the development stack on the strength of green fixture CI alone. First record a successful clean local baseline/proposal rehearsal, convert proposals to CLI-generated reviewed migrations, confirm clean replay, exercise actual Auth/PostgREST/Storage and role-denial/financial reconciliation tests, and complete the relevant UAT/recovery gates. This local environment is not yet executed or verified by the assistant (Docker, psql and Supabase CLI unavailable in the execution container). No hosted schema writes or paid branch creation occurred.

## Recorded local rehearsal evidence — 1 December 2026

Operator-provided terminal output from the dedicated Windows Docker stack shows:

- All 14 predecessor migrations applied successfully after LF SQL checkout normalization. Optional analytics, vector and Studio services excluded; startup succeeded.
- All 16 SQL proposals applied via the guarded local runner; catalog presence check passed.
- Rollback-only SQL role/funding smoke passed on branch commit `30fd2f9f245b776a45c7684e7ad3082071a6c34f`.
- Native password Auth/profile creation, ordinary role checks, PostgREST account isolation/preference revision, private Storage owner access and foreign/anonymous denial passed; synthetic fixture cleanup reported success on commit `77c3ada5b163f655d27d778f45b2198915cccef8`.
- npm ci reported two moderate vulnerabilities; advisory details and disposition are pending. Do not run npm audit fix --force blindly.

These are operator-reported local results, not hosted tests or comprehensive transaction/UAT/restore acceptance. No hosted schema modifications or paid branch creation were performed. The new migration finalization helper generates 16 timestamped files through the pinned CLI and copies the proposal bytes unchanged. Run it only once in the unlinked disposable clone, review the filename/digest output, then replay all 30 migrations from an empty local database. Repeat the SQL and native API tests; the SQL runner distinguishes unversioned rehearsal from exact versioned replay. Do not push migrations to hosted Supabase or repair remote migration history. Commit only reviewed migration files, not local configuration, credentials, dumps or test data.
