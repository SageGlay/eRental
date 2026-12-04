# Milestone 10 notifications and Action Center

## Baseline and scope

GitHub `main` and the clean milestone checkout started at `257012e04a1b056b57dc98049b16f9c3e7204f05`, the merge of PR #21. The lockfile install passed. All 132 unit cases and 19 focused baseline Chromium cases passed. GitHub CI passed on the same tree. The owner’s hosted migration transcript matched all 36 approved Milestone 9.2 versions. Hosted catalog, production alias and checkout smoke checks are separate from that migration evidence.

The approved scope is rental reminders, actionable dashboards, notification history and refresh, opt-in transactional email, and administration monitoring. Payments remain simulated. This work uses disposable test infrastructure and a draft pull request.

## Existing contracts

| Area | Existing path and implementation boundary |
| --- | --- |
| In-app activity | `public.notifications` has recipient RLS, typed event constraints, read RPCs, and stable source-event deduplication through `erental_events.emit`. The notification catalog owns localized copy and internal destinations. Extend its allowed types and preserve old records. |
| Refresh | The bell shares a recipient-scoped count, visible-page polling, cancellation and focus recovery. Messaging provides an established filtered Realtime and cross-tab invalidation pattern. Use targeted invalidation and re-read authorized rows. |
| Rentals | Bookings, agreement acceptances, verified handover, return, hold, dispute and renewal states already own rental transitions. Action Center entries navigate to these workflows. Agreement acceptance and read status are independent. |
| Payments | The service-only payment reminder function already checks the Philippine date, signed agreement, eligible unfunded obligations and reconciliation. Retain this entry point and use stored due dates. The Financial Center and per-listing summaries remain the authoritative balance views. |
| Email | The six-category preference mask defaults to zero. Delivery previews are historical demonstration records. The existing smoke function uses fixed synthetic recipients. A new outbox requires its own opt-in and mode controls. |
| Administration | The existing overview and review queues already enforce administration scope and link to verification, reports, evidence, disputes and settlement screens. Operational monitoring can reuse the overview layout and limit its output to aggregate status. |

## Interface checklist

- Dashboard and management use existing section headings, labelled regions, compact bordered records, icon-plus-text statuses, internal workflow links and the existing responsive navigation. A short action list identifies its scope.
- Notification history keeps existing behavior for loading, recovery, unread count, pagination, timestamps and safe routes. New filtering and refresh preserve keyboard focus and account boundaries.
- Automation status uses the existing administration details and metric patterns. Missing configuration and unknown results have explicit labels. Existing user and admin actions continue to route through existing guards.
- Check the rendered light and dark views, focus order and visible text at desktop and narrow mobile widths. New user-facing labels have English and Filipino copy. Use synthetic fixture evidence.

UI Consistency guided the dashboard, history and administrative adjustments. The relevant Supabase connector and Context7 were unavailable. Reviewed the repository’s RLS, migration and checkout patterns and used the Supabase CLI, disposable PostgreSQL, and official reference source for scheduling and Realtime. [Supabase Cron](https://supabase.com/docs/guides/cron/quickstart) · [Supabase Postgres Changes](https://supabase.com/docs/guides/realtime/postgres-changes)

## Implementation

| Migration | Change |
| --- | --- |
| `20261204095212_rental_reminder_automation.sql` | Extends the event registry and shared payment reminder evaluator, adds private scheduler settings and run records, and installs the operator RPCs in a disabled state. |
| `20261204095214_rental_action_center.sql` | Reads current participant and owner-listing actions from existing workflow records. |
| `20261204095216_notification_realtime.sql` | Adds notification invalidations to the existing insert/update publication after checking its configuration and recipient RLS. |
| `20261204095217_transactional_email_outbox.sql` | Adds explicit delivery consent, a private outbox, restricted queue RPCs, preference revisions and event eligibility checks. |
| `20261204095252_admin_automation_overview.sql` | Reads scheduler and outbox activity, plus review queue counts, for application administrators. |

### Rental events and timing

The event registry defines categories, recipient roles, source entities, actionability, identity and internal destinations. All 49 event types in the starting constraint remain valid. This milestone adds 18 types covering the new payment phases, viewing and agreement reminders, handover and return statuses, lease expiration and linked renewal decisions. Linkable renewal events identify the separate renewal booking. Availability conflicts appear in the owner’s Action Center from current listing and booking state, and update after confirmed calendar changes. A rejected transaction creates no event. [Event registry](src/lib/notifications.js) · [English and Filipino copy](src/lib/notificationCopy.js)

| Workflow | Timing and recipients |
| --- | --- |
| Payments | From the stored obligation, the renter gets one due-soon notice in the three-day window and a due-today notice. An older due-soon notification emitted on the due date already covers that day. The renter and owner get an initial overdue notice. Only the renter gets a follow-up, at least seven days after the previous overdue notice. Pending checkout, funding, settlement, holds, cancellation, an active dispute or a reconciliation problem prevent notices. |
| Confirmed viewings | Both participants get a reminder within 24 elapsed hours of the confirmed appointment. The current schedule revision defines the reminder identity. Cancelled, superseded and past appointments are excluded. |
| Agreements | Only missing signers get a reminder after 24 elapsed hours and again after seven elapsed days. A new agreement version starts its own clock. |
| Handover | On the day before and the day of handover, outstanding steps can notify the responsible participant. Agreement, funding, verification, the current evidence version and participant confirmations determine the reminder. |
| Returns | The day before, the day of and the first eligible overdue stage each have a distinct reminder. Approved secure handover or a corresponding legacy check-in is required. A submitted secure return can still require the renter’s response. |
| Fixed-term lease expiration | Both participants get the current eligible 30-, 7- or 1-day stage for a signed, active fixed-term lease. A short lease or missed run starts at the current stage. Terminal and superseded work is excluded. |
| Linked renewal | A committed request, acceptance or decline notifies the other participant about the separate linked rental. The original agreement and ledger retain their own identity. |

Payments, handover, returns and lease-expiration day comparisons use Asia/Manila and become eligible at 08:00 local time. The proposed job runs every 15 minutes. Elapsed appointment and agreement windows use timestamps. Handover uses one reminder per recipient at each of its two calendar stages. A same-day acceptance notice covers an unsigned agreement. An advisory transaction lock serializes runs. The worker locks source records, rechecks state, limits work in each source family, and uses an advancing due-date and ID cursor for payment backlogs. A concurrent invocation returns `busy`. A locked source remains eligible for a subsequent pass. Existing recipient and event-key uniqueness also prevents duplicate notices. The compatibility RPC `enqueue_secure_payment_reminders()` invokes the same, default-disabled implementation with payment scope.

Run history records the job scope, start and completion, outcome, processed and skipped counts, generated notices and a sanitized SQLSTATE when available. A rolled-back run does not retain its notice writes. Cron may still record a failure if the database cannot commit an application run record. Cursor performance was checked against 1,500 synthetic obligations. The candidate query used its due-date index and selected 50 rows in 3.4 ms on the disposable fixture.

### Action Center and notification refresh

The renter and owner dashboards query `rental_action_center` for attention, upcoming and recent activity. Individual listing Overview, Rentals, Payments and Calendar pages use the same query with an owned listing ID and a supported tab. The SQL returns up to six rows per dashboard group or three per listing group, plus overflow indicators. The result has deterministic priority, date and ID ordering. The owner inventory and authorized rental record link back to the appropriate dashboard role. Card links open the existing application, viewing, agreement, handover, return, renewal and payment workflows. Those workflows still authorize and perform their own transitions. Renter payment prompts respect account suspensions and independent reconciliation checks. Read status is independent of action completion.

The Notification Center preserves history and pagination, groups by Manila dates, and provides category and unread filters. A single session-scoped subscription requests recipient-filtered inserts and read updates. PostgreSQL recipient RLS and column permissions remain the security boundary. The client treats each socket event as an invalidation and queries the scoped count or list again. Visible-page polling every 30 seconds covers an unavailable or reconnecting socket. Focus, visibility, connection and same-account cross-tab changes refresh authorized state. Unsubscribing and discarding an old session’s requests prevent stale results after account changes.

### Transactional email

The default consent is off, and the private settings mode is `disabled`. A preview preference or historical notification does not enroll a recipient or backfill a job. The notification preference screen keeps category choices, language and explicit delivery consent together. A previously installed client can still save preview categories while delivery is off. An account with live consent uses the delivery-aware RPC for category changes. Existing preview history and Supabase Auth email remain separate. New jobs derive from committed eligible notifications only. The outbox records the notification ID, consent revision, mode generation and a verified-address fingerprint. It does not store an address or message body.

The service-role queue claims up to five jobs using leases and row locking. Immediately before dispatch it validates the same mode and consent revision, category, recipient, current confirmed address, account status and source state. The Edge Function permits an authenticated worker POST with an empty body. Its caller cannot supply a recipient, message body or booking. The mock mode renders synthetic `example.test` fixtures without network requests. Provider-test mode uses a fixed Resend sandbox address and sample content. Real mode also needs a verified sender and release approval settings.

The queue records `queued`, `processing`, `accepted`, `retry_scheduled`, `failed`, `suppressed` and `unknown`. There are at most three attempts per job and a 12-hour validity window. Explicit rate limits or narrowly recognized transient responses can retry with the same provider idempotency key. Ambiguous responses or an expired lease after dispatch produce an unknown result and require operator investigation. A provider acceptance ID confirms acceptance only. Provider delivery receipts and webhooks are outside this milestone. English and Filipino text and HTML templates use application-owned links and derive narrow content from the original event. They omit private documents, addresses, financial account details and free-form messages.

### Administration

The existing admin overview shows verification and reports, evidence, secure disputes and settlement work, conversation reports and review dispute counts. The automation panel shows the expected Cron job’s configuration and recent run status, and pending, processing and exception counts for delivery. Recent delivery counters cover seven days where indicated. The state labels distinguish paused, unconfigured, awaiting first run, stale, running and needing review. The panel returns no recipient, email content or document records. Application admins have read access to this summary. Database operators and service-only RPCs retain control of scheduling and delivery.

### Main code paths

- Dashboard, inventory and listing actions live in `src/components/ActionCenter.jsx`, `src/lib/actionCenter.js` and the existing dashboard, listing, bookings and rental-record pages.
- Realtime refresh lives in `src/context/NotificationsContext.jsx`. Existing notification and preference views share registry and preference logic in `src/lib`.
- The administrator uses `src/components/AdminAutomationPanel.jsx` and the existing admin workspace.
- The worker, transport and templates live in `supabase/functions/erental-transactional-email`. The disposable integration scripts live in `scripts`. Regression cases live in the existing unit, PostgreSQL and Playwright directories.

## Evidence

Rendered screenshots and synthetic email examples are indexed in the [visual gallery](docs/milestone-10/README.md).

### Automated checks

- The lockfile install completed using the cached package registry artifacts. Local unit verification passed 143 tests with zero failures or skips.
- The GitHub database workflow passed the 114-case PostgreSQL suite. New coverage includes 20 reminder cases, the role-aware Action Center, aggregate admin access, Realtime publication grants and secure email queue behavior. [GitHub implementation checks](https://github.com/SageGlay/eRental/actions/runs/47426796776)
- The flag-enabled checkout and rental Playwright run passed 24 tests, with one flag-off-only test skipped. Targeted Chromium runs passed 29 dashboard, listing and lease cases, 17 discovery and listing management cases and 14 notification cases. These runs overlap and are reported individually.
- The first full local browser run found two Calendar fixture failures, a notification focus assertion for the previous markup and a timing-sensitive discovery case. The corrected cases passed in their targeted reruns. Docker disk exhaustion interrupted the next local full run. A focused rerun passed 46 trust and verification checks, covering the interrupted cases. Across the two recovery runs each of the 272 enabled cases passed and 16 flag-on cases were skipped with checkout disabled. The GitHub browser workflow also passed the default run on a separate runner. [GitHub browser and build checks](https://github.com/SageGlay/eRental/actions/runs/47426796776)
- The production build and build report passed with synthetic browser configuration. Vite reports an entry chunk above 500 kB minified.

### Disposable Supabase evidence

Supabase CLI 2.122.1 applied all 41 migrations on PostgreSQL 17.11 with the 36 predecessor files unchanged. Live local Auth and PostgREST exercised account boundaries, recipient reads and read updates, and disabled email. The production JavaScript handlers ran in process against the native endpoints. The standard and fixed-term rental scenarios verified checkout denial, replay and revoked credentials, exact simulated funding, six immutable lease periods, a subsequent installment, expiration and renewal with the original ledger intact. The automation scenario exercised role-specific actions, service-role scheduler execution, concurrent deduplication, payment suppression, and one synthetic mock acceptance across simultaneous workers. Default opt-out and withdrawn consent prevented delivery.

Local pg_cron 1.6 also invoked the exact proposed command on a short disposable schedule. The application recorded the disabled outcome and the temporary job was removed.

The local Docker storage driver ran out of space while starting Storage and Edge Runtime. The reduced rehearsal used an explicitly synthetic Storage policy fixture for handover. HTTP Storage transfers, browser-to-Edge checkout and deployed Edge ingress remain unverified for this milestone. The native Realtime container reached service health before it was removed to recover disk space. Recipient-scoped socket delivery was exercised in the browser fixture and publication grants were verified in PostgreSQL. Actual socket delivery remains a staging check. Provider testing and hosted checks require separate authorization.

### Local rehearsal commands

Use a separate, disposable, unlinked copy with Supabase CLI 2.122.1 and project ID `erental-m10-rehearsal`. Bind the local Docker project to loopback. Apply the complete tracked chain with `supabase start`. Use a private local Edge environment file with mock mode, a separate worker token and the existing sandbox checkout settings. Start the Edge Functions in that local environment and pass the local status directly to the scripts. Keep database and Edge credentials out of terminal output.

```sh
npx --yes supabase@2.122.1 status -o json | node scripts/verify-local-api.mjs
npx --yes supabase@2.122.1 status -o json | node scripts/verify-local-self-service.mjs --browser
npx --yes supabase@2.122.1 status -o json | node scripts/verify-local-self-service.mjs --browser --lease --automation
```

## Hosted release procedure for a future approved release

The owner’s linked CLI transcript confirms all 36 Milestone 9.2 migration versions. Separately verify the canonical frontend revision, actual hosted schema and RLS, current Cron configuration, and designated test accounts before a production release. Coordinate automatic frontend deployment with the database operator so the approved backend is available first. Establish an approved backup and recovery point. The publication migration deliberately stops if the installed Realtime publication differs from the reviewed insert/update configuration.

From the approved checkout in the operator’s linked release directory, compare the dry run to the five filenames above. Apply them in order only after the release and database update are authorized. Verify version parity and hosted role grants, participant boundaries, the private schema and the administrator overview before continuing.

```sh
npx --yes supabase@2.122.1 migration list --linked
npx --yes supabase@2.122.1 db push --linked --dry-run
npx --yes supabase@2.122.1 db push --linked
npx --yes supabase@2.122.1 migration list --linked
npx --yes supabase@2.122.1 db push --linked --dry-run
```

In Windows PowerShell use `npx.cmd` in place of `npx` and `$env:ERENTAL_APPROVED_PROJECT_REF` for the project reference variable.

Deploy the worker only after approving the Edge Function release. Keep gateway JWT verification at its default and set the worker mode to disabled. Supply the independent high-entropy `ERENTAL_EMAIL_WORKER_TOKEN` using the authorized secret store, with a POST from a controlled operator using a valid service JWT plus the token. Keep credentials out of shell history, output and frontend configuration. The initial worker response should report disabled and zero claims.

```sh
npx --yes supabase@2.122.1 secrets set ERENTAL_EMAIL_DELIVERY_MODE=disabled --project-ref "$ERENTAL_APPROVED_PROJECT_REF"
npx --yes supabase@2.122.1 functions deploy erental-transactional-email --project-ref "$ERENTAL_APPROVED_PROJECT_REF"
```

After a separate scheduling approval, enable Supabase Cron if needed. Inspect `cron.job` and pause competing legacy jobs that invoke `enqueue_secure_payment_reminders()`. The legacy preview-only rehearsal job is separate. Install the new job paused under the database operator, with the exact job name and command read by the admin monitor.

```sql
BEGIN;
SELECT public.set_rental_reminders_enabled(false);
SELECT cron.schedule('erental-rental-reminders', '*/15 * * * *', 'SELECT public.run_rental_reminders()');
SELECT cron.alter_job(
  (SELECT jobid FROM cron.job
   WHERE jobname = 'erental-rental-reminders' AND database = current_database()),
  active := false
);
COMMIT;
```

Activate the job and app scheduler together after approval. Verify a bounded service invocation and monitor designated test records. Check both `cron.job_run_details` and the admin panel because a successful SQL invocation can report an application failure. Publish the approved frontend revision and verify the notification list and count, Realtime recipient isolation and Action Center access with designated test accounts.

```sql
BEGIN;
SELECT cron.alter_job(
  (SELECT jobid FROM cron.job
   WHERE jobname = 'erental-rental-reminders' AND database = current_database()),
  active := true
);
SELECT public.set_rental_reminders_enabled(true);
COMMIT;
```

Keep worker database mode and Edge mode aligned. Use `mock` on an approved synthetic stack before enabling a provider. The operator changes the database mode using `UPDATE erental_events.transactional_email_settings SET mode = 'mock' WHERE singleton;`. The Edge mode is `ERENTAL_EMAIL_DELIVERY_MODE`. Controlled provider testing needs separate authorization, `RESEND_API_KEY`, `ERENTAL_EMAIL_PROVIDER_TEST_APPROVED=yes` and matching `provider_test` modes. Real delivery needs separate explicit authorization, `ERENTAL_EMAIL_REAL_APPROVED=yes`, `RESEND_API_KEY`, the verified `ERENTAL_EMAIL_FROM_ADDRESS`, the canonical HTTPS `ERENTAL_EMAIL_SITE_ORIGIN`, matching `real` modes and an approved invocation schedule or operator. This change does not install a hosted worker schedule or configure Auth SMTP.

For a reminder stop, commit the app gate first. Then pause the Cron job if installed. Remove the job separately with `SELECT cron.unschedule('erental-rental-reminders');` if authorized. For email, first set the private database mode to `disabled`, then set the Edge mode to disabled through the CLI shown above and stop its invoker. The database mode invalidates queued generations. A provider request already in flight can finish. Ordinary in-app events and notifications continue independently.

```sql
SELECT public.set_rental_reminders_enabled(false);
SELECT cron.alter_job(jobid, active := false) FROM cron.job
WHERE jobname = 'erental-rental-reminders' AND database = current_database();

UPDATE erental_events.transactional_email_settings SET mode = 'disabled' WHERE singleton;
```

Record exception codes and aggregate counts during release monitoring. Review the effects on all current application, viewing, secure payment, lease and verification routes before restoring normal automatic deployment configuration.

## Review and activation status

- The approved milestone is delivered through a draft targeting `main`. The database migration chain, UI, screenshots, synthetic email templates, automated verification and disposable rehearsal are available for owner review. [Draft pull request and checks](https://github.com/SageGlay/eRental/pull/22)
- Complete the pending runtime checks and verify the hosted Milestone 9.2 schema and canonical frontend before authorizing release. The existing owner transcript verifies migration version parity. The hosted catalog and production alias were inaccessible from this environment.
- A hosted update, scheduler enablement, controlled provider test and real email rollout each require the separate release steps above. The default database settings leave reminders and transactional delivery disabled.
