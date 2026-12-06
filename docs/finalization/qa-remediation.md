# Final QA remediation

Development starts from main revision fd5fa61a6d2161dd7a00175aa1e73f52d48fdfb4 and the 51-migration baseline reported in the production handoff. The QA branch adds four forward-only migrations for a 55-version chain. The baseline SQL files remain byte-identical. The app uses simulated payments and requires separate operating authorization for reminders and live email.

## Workflow corrections

| Issue | Root cause and correction | Regression evidence |
| --- | --- | --- |
| 1 · Accepted rentals with no supported charge | Listing writes could round or accept an invalid amount. The earlier request path checked availability without validating the secure contract charge. The listing editor, publishing and availability transitions now validate positive prices and precision. Standard requests use a server quote with a stable request ID and compare it with the listing under lock. The database validates exact centavo charges at listing, request and approval boundaries. | Authoritative pricing PostgreSQL and browser cases cover exact money, zero deposits, invalid historic snapshots, stale rate edits, replay, confirmation, simulated funding and recovery. |
| 2 · Premature physical handover | Financial readiness was also used as action eligibility. The participant-scoped eligibility RPC distinguishes scheduled, open, ended, paused and continued occupancy. Handover controls recheck the authoritative action immediately before writing. Existing evidence remains readable. | The baseline Chromium case reproduces the early prompt. The handover eligibility tests cover date boundaries, funding, authorization, holds, evidence and mid-session eligibility changes. Existing renewal cases cover the separate continuation mode. |
| 3 · Owner selector limited to the first 48 inventory rows | Calendar and history reused the inventory list. The selector now searches only the owner's eligible listings using a lightweight 48-row keyset query and preserves the selected listing during searches, date changes and schedule paging. Historical choices retain their label and read-only status. | The 49th listing appears in the new filter. Cases cover empty, single and multi-page inventories, duplicate titles, historical listings, search and ownership denial. |
| 4 · Stalled session revocation | A blocked Auth response kept the dialog busy indefinitely. The same-tab revocation remains single-flight across navigation. After 15 seconds the dialog can close and the app reports an unconfirmed result. A delayed authoritative response reconciles the state without signing out the current device. | The account sessions browser suite covers success, provider rejection, timeouts, late replies, navigation, keyboard dismissal, focus and current-session preservation. |
| 5 · Ticket stuck at the 100-message cap | Closing required an ordinary reply; the cap rejected it. A qualified administrator may add one terminal message. The audited message and status update commit together. Exact retries reuse the same message ID, and history includes message 101. | The upgraded PostgreSQL fixture covers an existing full thread, actor and time, read scope, own-ticket denial, replay and races around closure. Chromium covers the localized closure action and its history. |
| 6 · Conflicting standard rental dates | The ordinary date picker used device time, while the quote used Manila time and some database guards used UTC. The client shares a Manila date helper, updates open pages at midnight, and revalidates when submitting. Affected database transitions use the Philippine calendar while keeping event timestamps in UTC. | Deterministic browser and unit cases cover Manila, UTC, Los Angeles and Auckland. PostgreSQL checks inclusive ranges, bookings, fixed-term rules and the timezone boundary. |
| 7 · Help describes nonexistent inbox preferences | The Help topic conflated inbox display filters and email settings. Both locales explain inbox category filters and email categories, language, consent and service availability. The Help link opens the Email preferences section directly. | Unit and Chromium cases cover search, wording, keyboard navigation and inbox behavior after changing email opt-in. The existing Reviews-heading focus regression also passes in the focused run. |

## Compatibility and recovery decisions

Older frontend clients retain the ordinary booking endpoint during the database-first window. Their legacy insert still validates and snapshots a fresh server-calculated charge under the listing lock. The new frontend requires an explicitly displayed quote and the new RPC rejects a changed offer. Both participants must acknowledge the resulting agreement before funding.

Existing zero-price records remain unchanged. Existing invalid pending requests can be declined or withdrawn through the normal process. A previously accepted zero-price rental can use reviewed pre-handover cancellation only when both participants confirm that possession never transferred. If possession or evidence exists, use the existing investigation and hold process. Any special financial disposition or support for free rentals requires separate policy approval.

Pricing, handover, the owner selector and ticket closure preserve existing Auth separation, RLS and private Storage. The new RPCs are scoped to authenticated participants or owners and their authority is checked in release validation. Signed agreements, existing simulated payments and evidence retain their original values. No workflow introduces a real payment or a change to the production automation modes.

## Migration and release evidence

| Version | Scope |
| --- | --- |
| 20261206090000 | Authoritative rental pricing and Manila business dates |
| 20261206090001 | Participant-scoped physical handover eligibility |
| 20261206090002 | Lightweight owner calendar and history listing choices |
| 20261206090003 | Atomic terminal support closure at the cap |

The release controller verifies exactly 51 baseline versions or all 55 versions. Only the four listed files can be pending. The existing protection, exact SHA, manual approvals, backup and recovery requirements still apply. Preflight and database stages can verify the known prior frontend while it remains live. Production smoke requires the exact upgraded frontend. [Production release runbook](../../PRODUCTION_RELEASE.md)

Full run results and their final tested revision are recorded in the pull request checks. The native rehearsal uses the local Supabase PostgreSQL, Auth and PostgREST images plus a Storage schema adapter. Hosted Storage transport, Realtime, Edge Runtime and Cloudflare settings require the designated release environment.
