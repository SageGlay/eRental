# Milestone 13 owner workspace

- **Private drafts.** Open **List an item**, fill in any fields, and choose **Save private draft**. Resume it from **My listings → Private drafts**. Each draft belongs to the signed-in owner. A revision check rejects stale edits and keeps the saved revision recoverable.
- **Duplicate a listing.** In **My listings → More actions**, choose **Duplicate as draft**. The copy starts unavailable and receives a separate identity when the owner chooses **Publish listing**. The draft copies predefined editable fields and active public directory selections. It contains no copied photos, moderation state, bookings, documents or financial records.
- **Photos.** Owners select files they have permission to reuse. Private draft saves cover text and settings. Upload tasks remain in the editor until publication. Each object and photo row has a stable ID for in-session retry. A published draft links to the listing editor after an interruption. Keep successfully attached photos and reselect any unfinished files there.
- **Owner calendar and rental history.** Both views under **My listings** use inclusive Philippine dates, a 366-day range limit and 50 rows per page. Calendar entries combine confirmed and pending reservations with active date blocks. A pending overlap is advisory. **Manage dates** opens the existing availability workspace, where authoritative conflict checks still apply.
- **History privacy.** Each row belongs to the signed-in owner's listing and includes only the renter's display name. Use the authorized rental record for details. Private notes and contact information remain in their original workflows.
- **Inventory export.** The CSV contains up to 250 displayed listings with IDs, titles, categories, rental arrangements, status, advertised rates and rate periods. It escapes spreadsheet formulas.
- **Business analytics.** The existing secure analytics RPC remains authoritative. Funding, release, refund and compensation activity counts once on recorded Philippine dates. The finance export preserves exact centavos and stays unavailable when reconciliation is required. Reservation utilization divides reserved listing-days by eligible listing-days since creation for current nonremoved inventory. Cancelled rentals are excluded. The result estimates reservations rather than verified physical occupancy.

## Migration and verification

Apply the following additive migrations after the prior milestone schema.

1. `20261205090020_owner_listing_drafts.sql`
2. `20261205090021_owner_portfolio_schedule.sql`

The drafts table grants owner-scoped reads and limits mutations to authenticated RPCs. Publication and its marker commit in one transaction. The listing insert still uses the existing category, moderation, and lease constraints. Portfolio queries scope both bookings and listings to the caller. Existing availability and finance functions continue to decide writes and report values.

Regression coverage includes interrupted saves and copies, concurrent draft changes and publication, invalid publication, source media isolation, access denial, inclusive overlap, range limits, private data boundaries, exact exports, and mobile Filipino navigation. Use synthetic data in a disposable or approved staging project for smoke tests.
