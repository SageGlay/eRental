# Milestone 9.2 listing and lease management

## Starting point

GitHub confirmed that `6185d4523ad274dc739bdc288130e31f2fbafc52`, the merge of PR #20, was the latest `main` before work began. The feature branch uses a separate worktree. The locked install passed. At the same starting tree, 127 unit tests and 15 targeted default browser cases passed. The browser run skipped 16 cases that require enabling the self-service checkout flag.

## Approved scope and existing patterns

The marketplace uses one listing and one independently rentable item or property per record. A new rental arrangement is explicit. Existing standard rentals, including monthly-priced rentals, retain their stored pricing and terms. The owner workspace reuses shared page headings, actions, retry and confirmation states, normal routes, semantic status labels and the existing themes. Playwright uses fixture data. Database work uses disposable PostgreSQL and unlinked Supabase only.

| Area | Starting architecture | Implementation and verification target |
| --- | --- | --- |
| Inventory | My Listings already queries the signed-in owner and has a guarded status update and remove confirmation. | Add owner-scoped totals, table/card presentation, filters, and a per-listing destination. Verify independent availability and reservation labels, status recovery and removal safety. |
| Individual listing | Owner request, schedule, analytics and Financial Center features already exist in separate views. Financial Center scopes results to owner or renter and paginates them. | Scope the listing before accessing its records. Reuse the finance rows and ledger checks with a listing parameter, and keep legacy clients compatible. Label booking coverage and report denominators. |
| Listing form and application | Create and edit share form utilities. Category details live in JSONB. Booking/application validation snapshots listing price, deposit, screening answers and terms. | Add typed fixed-term configuration, preserve descriptive details, and show a server quote before submitting a lease application. |
| Contracts and payment | Standard monthly estimates use rounded 30-day units. Secure agreements distribute due dates across the requested duration. Ledger, receipts, release, return and settlement already require authoritative rows. | Snapshot a versioned, anchored calendar schedule for new leases only. Use exactly calculated centavos, a separate deposit and tagged advance obligations. Preserve old records and the existing checkout. |
| Dates and availability | Booking start and end are inclusive. PostgreSQL excludes overlapping accepted bookings. Pending applications do not reserve dates. | Calculate terms using internal exclusive end boundaries, and serialize owner blocks with booking writes at the database. Public date queries expose ranges only. |
| Renewal | Existing bookings have no predecessor link. Handover and return records represent physical actions independently of payments. | Use a linked successor application with existing owner approval and mutual acceptance. Keep physical lifecycle, existing agreement, ledger and deposit independent. Document the continuous-occupancy activation limitation. |

UI Consistency is applied to the existing owner and booking patterns. The work proceeds in independently checkable increments, with checkout and legacy regression runs and a new draft PR. Hosted changes require a separate owner-reviewed release.

## Lease billing and policy

`20261203075416_fixed_term_lease_billing.sql` adds typed arrangement, term, advance and viewing settings. The stored quote is compared against the current offer before application and the agreed snapshot is protected at approval. The same cents and dates flow through agreement publication and the existing ledger. Each anniversary is calculated from the commencement date. Months missing the anchor day use their last day and following months return to the original anchor. The final partial period uses its actual days divided by the full anchored period’s days, rounded half up to the nearest centavo. Stored booking end dates are inclusive. The maximum is twelve calendar months, including a 366-day term where applicable. A partial period whose charge would round to zero is rejected. Ordinary rentals continue with the prior publisher.

The advance funds the first agreed installment or installments. This amount is included in contractual rent. The separate deposit is due on commencement. The handover gate verifies the exact confirmed funding for all initial obligations. Handover approval releases only the first rental installment. Later accepted advance funding remains held until its existing due-date and authorization checks permit release. The six-period example totals ₱30,000 rent, a ₱5,000 deposit and ₱10,000 required initially. Lease and receipt screens consume those stored values.

The residential project policy sets one advance period and a deposit ceiling of two monthly rents. Other eligible arrangements allow one or two advance periods, bounded by the minimum lease duration. The legal reference for owner review is the Philippine Rent Control Act of 2009, RA 9653, particularly its residential coverage and advance/deposit provisions. Current applicability depends on the type, location, rent, and subsequent rent-control issuances. The Cloud proxy returned HTTP 403 on the Official Gazette, legislative records, LawPhil and the current housing authority research. The project policy is conservative. Current statutory coverage, subsequent effective rules and real deposit handling requirements require independent verification before real-world use. [Official Gazette RA 9653](https://www.officialgazette.gov.ph/2009/07/14/republic-act-no-9653/) · [Senate copy](https://legacy.senate.gov.ph/republic_acts/ra%209653.pdf) · [DHSUD](https://dhsud.gov.ph/)

The lease core passed six discrete PostgreSQL tests against all 31 predecessor migrations, including one, three, six and twelve months, leap dates, stale quote denial, immutable legacy terms and two-advance funding gates. Baseline PostgreSQL passed all 61 cases. [Draft PR #21](https://github.com/SageGlay/eRental/pull/21)

## Implemented changes

| Area | Delivered behavior | Main implementation and evidence |
| --- | --- | --- |
| Owner inventory | Owner-scoped search, filters, summary counts, table and cards, separate request availability and occupancy, and links to the existing listing actions. | [My Listings](src/pages/MyListings.jsx) · [Before and after](docs/milestone-9-2/inventory/README.md) |
| Individual listing | Overview, Rentals, Payments, Calendar and Settings share one owner-only route. Applications, confirmed reservations, current rentals, history and renewals keep their existing workflows. | [Listing workspace](src/pages/ListingManagementPage.jsx) · [Workspace screenshots](docs/milestone-9-2/manage/README.md) |
| Property configuration | Create and edit reuse category fields for residential, commercial and land listings. Explicit fixed-term terms and optional or encouraged viewing feed the public property details and application. | [Listing terms](src/lib/listingLease.js) · [Lease fields](src/components/LeaseTerms.jsx) · [Property screenshots](docs/milestone-9-2/properties/README.md) |
| Lease agreement | The renter’s existing rental record presents the snapshot, initial funding, scheduled installments and next action. The contract and printable record use the same amounts and billing periods. | [Rental record](src/pages/RentalRecordPage.jsx) · [Contract](src/components/SecureRentalContract.jsx) · [Agreement screenshots](docs/milestone-9-2/lease-record/README.md) |
| Availability | Owner blocks support maintenance and personal use. Owners see block details. Public requests receive date ranges only. The existing accepted-rental exclusion still protects inclusive date boundaries. | [Owner calendar](src/components/ListingAvailabilityBlocks.jsx) · [Calendar screenshots](docs/milestone-9-2/availability/README.md) |
| Finance | Existing secure obligations, settlement and receipts supply the listing’s payment schedule, balances and event history. Listing-wide reconciled amounts cover all dates. Current tenant cards show the earliest unpaid due date and remaining obligations. Page totals are labelled as page totals. Philippine business dates and checkout confirmation determine the obligation state. | [Financial Center](src/pages/SecureFinancePage.jsx) · [Finance validation](src/lib/secureFinanceCenter.js) |
| Renewal and maintenance | A tenant can request an adjoining term. The owner can approve or decline it in the existing application queue. Approval leads to independent agreement acceptance and financial records. Maintenance uses the existing conversation thread. | [Renewal](src/components/LeaseRenewal.jsx) · [Renewal screenshots](docs/milestone-9-2/renewal/README.md) |

The UI follows existing navy and orange tokens, shared headings and actions, labelled loading and error states, and responsive cards when a table is too wide. UI Consistency was used to identify established patterns and review the rendered screens. The screenshots use synthetic records in both themes and include Filipino UI coverage. The build and browser checks cover keyboard operation on selected paths. A fluent Filipino review and a full assistive-technology review remain open.

The Overview performance calculation reports confirmed reservation utilization. It divides confirmed reservation days by eligible calendar days since listing creation within the selected interval, including dates blocked by the owner in the denominator. The result measures reserved days. The occupancy display uses the booking’s handover and return records. Financial performance uses reconciled, date-windowed ledger events.

## Schema, RPCs and compatibility

| Migration | Review focus |
| --- | --- |
| [`20261203075416_fixed_term_lease_billing.sql`](supabase/migrations/20261203075416_fixed_term_lease_billing.sql) | Typed listing configuration and protected booking and agreement terms. `fixed_term_lease_quote` and `request_fixed_term_lease` check eligibility and stale quotes. The existing agreement publisher accepts the versioned schedule for new leases and retains the original publisher for ordinary rentals. |
| [`20261203075551_owner_listing_availability_blocks.sql`](supabase/migrations/20261203075551_owner_listing_availability_blocks.sql) | Owner-scoped availability blocks with RLS. `listing_booked_ranges` returns only eligible listing date ranges. Listing and availability locks serialize competing status changes, accepted bookings and blocks. The original overlap exclusion remains in place. |
| [`20261203075628_listing_scoped_finance_records.sql`](supabase/migrations/20261203075628_listing_scoped_finance_records.sql) | `secure_finance_records` adds a seven-argument overload with mandatory `p_listing` for the listing scope. The six-argument overload preserves its established response. The owner-scope check and existing participant RLS govern access. Result rows and exports remain subject to reconciliation. |
| [`20261203075854_linked_fixed_term_lease_renewals.sql`](supabase/migrations/20261203075854_linked_fixed_term_lease_renewals.sql) | `lease_renewal_details` and `request_lease_renewal` enforce predecessor eligibility and owner/renter scope. One live successor is allowed. Replaying the exact request returns the same result. Approval rechecks the predecessor, listing and dates. No payment or agreement rows are moved. |
| [`20261203191829_listing_payment_summary.sql`](supabase/migrations/20261203191829_listing_payment_summary.sql) | `listing_payment_summary` uses the current participant RLS and explicitly verifies listing ownership and every requested booking. It returns reconciled all-date totals and can project the next unpaid due date for at most 12 selected rentals. It withholds all amounts if the scoped ledger fails reconciliation. |

Only accepted bookings and owner blocks reserve dates. Pending applications and renewals are informative. Concurrent conflicting writes may fail and require the owner to refresh before retrying. Owners cannot remove listings with open rentals. Existing admin moderation, receipt paths, dispute holds, deposit deductions, refunds and settlements retain their existing authorization and reconciliation paths.

Agreed rent includes rent from historical mutually accepted secure agreements. Outstanding, upcoming and overdue values are based on accepted bookings and unfunded obligations. Payments awaiting checkout confirmation count as outstanding and are excluded from overdue. Held deposits are a subset of held funds. Rent paid in advance remains part of the agreed rent. Tenant cards can display multiple outstanding obligations on the same earliest due date as one amount.

The renewal supports a separately accepted agreement for the adjoining term. The prior physical return, settlement and deposit remain independent. Activating the successor uses the ordinary verified handover. A continuous-occupancy lifecycle transition and deposit carryover require separate design and review. Overdue obligations are visible in the workspace and Financial Center. External reminders and automated late fees are outside this release.

Inventory search and filtering operate on the loaded batches and identify that scope. The owner can load more inventory in the same view. Renewal review accepts or declines the quoted financial terms. A change in price requires a fresh quote and renter acceptance.

## Native integration

The disposable Supabase rehearsal used the full 36-migration chain, real local Auth, PostgREST, Storage and the existing sandbox Edge function. The standard rental checkout passed in Chromium. The synthetic fixed-term residential lease passed this sequence.

1. The owner offered ₱5,000 monthly rent and a ₱5,000 deposit. The renter obtained and submitted a six-calendar-month quote, the owner approved it, and both accepted the agreement.
2. The six agreed periods totalled ₱30,000. The sandbox browser checkout funded exactly ₱10,000 of initial obligations, including the separate deposit, and downloaded the receipt. The test checked wrong-actor access, a failed payment and retry, revoked credentials, and duplicate confirmation.
3. Real local Storage accepted the owner’s synthetic evidence and denied an outsider’s access. The participants acknowledged handover and a separate reviewer approved it. Both participants received the active lease record. Public availability returned only the reserved dates. The ledger released ₱5,000 rent and retained the ₱5,000 deposit.
4. A subsequent installment used the next agreed calendar date. The scoped Financial Center showed it held, and the owner-only summary returned the remaining obligations and exact next payment. The original ledger reconciled ₱15,000 funded, ₱10,000 held and ₱5,000 released.
5. An exact replay returned the same renewal request. The owner accepted the adjacent successor, and both parties accepted its separate agreement. The successor had zero confirmed funding, and the predecessor agreement and ledger matched the pre-renewal records.

Rehearse from an unlinked local clone with the existing `erental-rehearsal` configuration, local Auth and Storage, and the sandbox Edge function running. Pipe local status to the runner so the credentials stay out of terminal output.

For the local Edge serve session, set `ENABLE_ERENTAL_SELF_SERVICE_SANDBOX=true` and `ERENTAL_SANDBOX_ALLOWED_ORIGINS=http://localhost:5173` in a local environment file. Run `npx --yes supabase@2.122.1 functions serve sandbox-self-service --env-file /path/to/local-sandbox.env` in a separate terminal.

```bash
npx --yes supabase@2.122.1 migration up --local
npx --yes supabase@2.122.1 migration list --local
npx --yes supabase@2.122.1 status -o json | node scripts/verify-local-self-service.mjs --browser
npx --yes supabase@2.122.1 status -o json | node scripts/verify-local-self-service.mjs --lease --browser
```

## Verification evidence

| Check | Result |
| --- | --- |
| Locked install, unit suite, production build and build report | The install and both build commands passed. All 132 unit cases passed. |
| PostgreSQL regression and scoped finance | The full suite through the fourth migration passed all 77 cases. A fresh full-chain fixture then passed all eight targeted finance cases, including five new listing summary cases. Availability and renewal checks used actual concurrent transactions. |
| Browser checks with sandbox checkout enabled | 24 passed, with the one flag-off-only case skipped. |
| Updated owner workspace and marketplace paths | 12 management and availability tests passed, plus 19 property and marketplace reliability tests. These runs cover the corrected return-pending state and overlap feedback. |
| Visual review | 23 rendered synthetic screenshots, including My Listings before and after, the payment schedule, and a 360 px dark tenant view. |
| Native schema and security | The final listing summary migration applied to the disposable stack, bringing the chain to 36. The local security inventory and catalog checks found no new RLS-disabled tables, mutable search paths, definer views or invalid indexes. |

The local Supabase advisors reported ten policy warnings, all on existing tables and identical before and after the listing-summary migration. SQL lint flagged unused variables and the billing function’s `IMMUTABLE` declaration because PostgreSQL marks generic JSON building as `STABLE`. The same month-end quote returned identical JSON in local tests using different `DateStyle` and time zone settings. Record any later release-check results on [draft PR #21](https://github.com/SageGlay/eRental/pull/21).

## Owner-reviewed hosted release sequence

The draft can be reviewed through GitHub. Hosted database migration and production deployment require separate authorization. Keep checkout in simulation mode.

1. Confirm the approved commit and local regression evidence, review the migration SQL in date order, and verify legacy records on a disposable copy. Resolve the legal applicability and deposit-handling review before enabling real-world fixed-term offers.
2. Confirm the hosted schema and migration history from a clean release checkout. Obtain and verify a recoverable backup or point-in-time recovery position. Rehearse restore or forward repair before scheduling the release. Earlier migrations already expose legacy client contracts. The new columns and functions are additive, with selected existing guards updated. Rolling the frontend back alone leaves the new schema and any records written through it in place.
3. Coordinate Cloudflare production deployment so the old frontend stays active while the schema is applied. From the owner-approved release checkout, link to the intended project and inspect the dry run. Stop if the project or pending migrations differ from the reviewed release list.

   ```bash
   npx --yes supabase@2.122.1 link --project-ref bxduvuhplhjznddieacr
   npx --yes supabase@2.122.1 migration list --linked
   npx --yes supabase@2.122.1 db push --linked --dry-run
   ```

4. In the authorized release window, apply the reviewed migrations, check the migration list and verify schema objects, grants, owner and renter access, and the legacy client before promoting the frontend. This milestone reuses the existing Edge functions. Preserve existing checkout configuration and origins.

   ```bash
   npx --yes supabase@2.122.1 db push --linked
   npx --yes supabase@2.122.1 migration list --linked
   ```

5. Use the existing Cloudflare Pages Git integration. A release build uses `npm ci`, `npm run build` and the `dist` output with the existing approved environment bindings. Promote only the owner-approved commit. Run a controlled smoke covering ordinary rentals, owner listing scope, lease terms, the calendar, and scoped finance. Keep sandbox testing on approved test accounts. Resume normal deployment behavior after checking errors and reviewing the release.

Review the draft PR checks and the latest screenshots before approving the commit. Hosted readiness also requires verified backup and recovery, verified applicable rental rules and a coordinated database-first release window.
