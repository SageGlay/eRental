# Milestone 9.1 checkout and listing cards

## Starting point and scope

Milestone 9 merged through PR #19. `a6075159cb15b0d5ffe9fa9d4b902eb004498151` was the latest remote `main` when this branch was created. Work uses a separate checkout from the earlier milestone. The approved work is the demonstration checkout and the shared marketplace card boundary. React, Vite, Supabase and the navy and orange identity provide the existing foundation.

The locked package install passed. The baseline browser subset passed 24 tests covering rental, finance, marketplace, bookmark and responsive behavior. Unit, database, build, visual and native results are recorded below as they complete.

## Existing patterns and intended changes

| Area | Pattern to follow | Milestone 9.1 work |
| --- | --- | --- |
| Listing cards | A shared `ListingCard` in Home, Browse, Saved, recommendations and owner profile. The bookmark is a sibling control. `listings.css` defines a bordered card, but `discovery.css` sets the shared marketplace card to a transparent borderless surface and strips body padding. | Restore the themed boundary and surface with compact padding. Retain the 3:2 media, fallback and focus indicators. |
| Checkout | Rental record shows the participant and agreement. Existing native `Dialog`, semantic form controls, route locale, accessible status and compact action patterns are the checkout reference. | Show one obligation, four explicit fictional demonstration methods, confirmation, processing, receipt and recoverable results in the existing rental record. |
| Financial flow | `begin_sandbox_checkout` reuses a unique request or the existing pending attempt. The Edge function authorizes the user and validates each attempt. The database records funding, and reconciliation establishes the current state. | Wait for the matching stored attempt, funding event and canonical receipt in a reconciled read. Retain the same request and outcome during uncertain recovery. The deposit remains a separate obligation. |
| Method metadata | The existing attempt and request schema contain attempt identity, amount, currency and outcome. | Keep the selected demonstration method in the open checkout. Receipt and export values come from existing server records. |

The implementation order is card refinement, checkout dialog, transaction integration, then combined responsive, automated and local native checks. The user approved execution without another design approval round. UI Consistency guided the shared card and dialog patterns and the independent review. Playwright supplies synthetic visual and browser evidence. Native tests use the dedicated loopback Supabase rehearsal.

## Implemented increments

| Commit | Result |
| --- | --- |
| `523cf02` | Scope, existing conventions and architecture recorded. |
| `2d4ad82` | A themed 1px border, elevated surface and 12px horizontal body padding restore the card boundary. The existing 3:2 image and independent 44px bookmark stay within the shared marketplace grid. |
| `37446d2` | Integrated checkout review, method selection, confirmation, processing, unsuccessful and uncertain recovery, and confirmed receipt. The shared dialog handles focus restoration even if a refreshed schedule removes its opener. |
| `4b23dc2` | Checkout fixture and browser coverage, including revised Milestone 9 rental selectors and eleven reviewed checkout captures. |

In the baseline, the marketplace CSS removes the base card border, radius and surface, so image and text appear as separate blocks. The resulting card surrounds the original 3:2 media and the padded category, title, rate, location and status. Placeholders, verification badges, the existing grid and separate bookmark navigation all use the same card. [Card comparisons](docs/milestone-9-1/cards/README.md)

The old checkout used separate small confirmation prompts and returned the renter to the schedule. The new dialog keeps the selected obligation and amount in view through review, demonstration method selection, confirmation and the result. GCash, Maya, Debit/Credit Card and Online Banking use fixed masked examples and native radio controls. The selected method lives in the dialog only. The request still sends the attempt ID and outcome. Receipts and CSV continue to use the existing authoritative record. [Checkout comparisons](docs/milestone-9-1/checkout/README.md)

## Payment states and integrity

1. **Review and confirm.** The dialog presents the accepted agreement, rental dates and exact payable obligation in PHP. The confirmation names the demonstration method and repeats that no real money will be charged. The intentional failure action is in Testing options.
2. **Process.** The renter uses an existing pending attempt when available. The authoritative begin RPC otherwise creates or reuses one through a stable request ID. The authenticated Edge call sends that attempt ID and the chosen outcome. Controls stay locked while the actual request and readback are in flight.
3. **Reconcile.** Success requires the exact stored attempt, a matching funding event and amount, the checked ledger, and the canonical receipt. The result shows the stored checkout reference, the receipt reference and the recorded timestamp. It identifies held, released, refunded or settled funds from the current records. The separate deposit keeps its own payment obligation and checkout.
4. **Recover.** A verified failure allows a fresh attempt. An interrupted request first offers a status check. A still-pending attempt resumes only the same outcome after that check. Session, simulator, verification and eligibility problems have distinct recovery copy where the server response supplies the cause. Release holds and other existing restrictions gate the UI, and the server keeps authority over all writes.

The existing operator request remains available on a build with self-service off. Renter and owner views refresh from stored records. Confirmation, demo choices and result copy are available in English and Filipino. Native-speaker and assistive-technology reviews are pending. Keyboard order, focus return, motion preference, both themes and narrow layouts were exercised with Chromium.

## Files and compatibility

- `CheckoutDialog.jsx`, `Dialog.jsx`, `checkout-dialog.css` and `checkoutCopy.js` implement the display, controls, focus and localization.
- `SecureRentalContract.jsx`, `RentalRecordPage.jsx`, `checkoutSession.js`, `selfServiceCheckout.js`, `rentalRecordCopy.js` and `secure-agreement.css` connect the approved checkout to existing reads, writes and disclosures.
- `discovery.css` restores the shared listing card boundary. Browser and unit fixtures cover checkout, card presentation, bookable states and the affected previous rental cases. `verify-local-checkout-browser.mjs` uses the new controls and preserves the ledger and receipt assertions.
- The checked Git diff contains the frontend, tests and this evidence. It adds no Supabase migrations, function source changes, dependency changes or provider integration. [Changed files](https://github.com/SageGlay/eRental/pull/20/files)

## Validation

| Verification | Observed result |
| --- | --- |
| Locked install | `npm ci` passed. |
| Baseline | 123 unit and 24 targeted browser tests passed before the changes. |
| Unit | `npm run test:unit` passed all 127 tests, including four new checkout integrity cases. |
| PostgreSQL | `npm run test:db` passed all 61 tests against disposable PostgreSQL. |
| Full default browser suite | `npm test` passed 226 Chromium tests. The 16 self-service-only cases skipped under the default flag and passed in the enabled run below. |
| Card browser subset | Ten passed across six viewport widths and both themes. A test on a disposable CSS copy detected a planted border removal. The separate reviewer inspected the restored boundary and keyboard focus. |
| Checkout browser subsets | Flag-on ran 24 passes with the one flag-off case skipped. Flag-off ran nine passes with 16 flag-on cases skipped. Both themes and languages were checked at 360, 390, 768, 1024, 1440 and 1920px. |
| Production build and report | `npm run build` passed in both default and self-service builds. `npm run report:build` passed. Vite emitted the existing large-chunk advisory. |
| Native checkout | Passed on commit `37446d2` with the dedicated local Supabase stack and all 31 migrations. Auth/session and participant restrictions, failure and retry, concurrent exact confirmation, one funding record, a separate ₱100 deposit, mobile receipt and exact ₱500 held/₱0 released ledger passed. |

Storage exhaustion interrupted the first local PostgreSQL and build attempts. Removing regenerable dependency and Playwright caches from stopped test checkouts restored workspace space. Native screenshots and browser data use synthetic fixtures.

## Deployment requirements

An approved release requires a new Cloudflare Pages frontend build using `npm ci`, `npm run build` and the existing `dist` output. The milestone adds no Supabase migration or Edge Function deployment. The frontend uses the existing public Supabase URL and publishable key.

To make the demonstration checkout available, build with `VITE_ERENTAL_SELF_SERVICE_SANDBOX=true` against an environment that already has migration `20261201200623` and the `sandbox-self-service` Edge Function. The server must independently have `ENABLE_ERENTAL_SELF_SERVICE_SANDBOX=true` and include each intended exact frontend origin in `ERENTAL_SANDBOX_ALLOWED_ORIGINS`. Verify these prerequisites in the target environment as part of the approved rollout. With the build flag off, the existing operator request remains available. Hosted configuration was outside this verification.

## Release readiness

- [x] Checkout and card changes are scoped to the approved views and preserve the existing financial contract.
- [x] Both flag settings, the confirmed funding and receipt path, failure and retry, and recovery from uncertain responses have browser coverage.
- [x] The independent review and 19 synthetic screenshot files cover the targeted layouts, with results and limitations recorded above.
- [x] Locked dependencies, the production build, the full default browser suite, enabled checkout cases, PostgreSQL and native browser checkout were verified.
- [x] The work is delivered for owner review and merge through [draft PR #20](https://github.com/SageGlay/eRental/pull/20).
