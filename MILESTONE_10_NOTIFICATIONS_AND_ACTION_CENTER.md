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
