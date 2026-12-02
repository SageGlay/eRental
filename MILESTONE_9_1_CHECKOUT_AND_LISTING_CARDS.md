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
