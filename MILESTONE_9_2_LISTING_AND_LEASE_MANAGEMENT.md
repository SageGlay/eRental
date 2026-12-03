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
