# eRental finalization status

Draft PR #24 targets main at the Milestone 10 baseline. The development branch adds ten forward migrations to the 41 baseline versions. Development verification uses synthetic accounts and disposable databases. Production deployment requires a separate release review.

| Milestone | Implemented on the branch | Remaining review or operating decision |
| --- | --- | --- |
| 12 · Rental lifecycle | Participant-only date proposals, exact quotes, immutable consent and decisions, expiry and withdrawal, atomic conflict checks, linked continued occupancy with independent review, separate deposits, no-show and negotiated closure guidance, private evidence and recorded timeline facts. | Date amendments apply before agreement publication, funding and handover. A policy and reconciliation model are required to amend signed or funded obligations. Carryover deposits require separate approval. |
| 11 · Marketplace | Inclusive server availability; stable counts and pages; bounded category facets, suggestions, comparison and related listings; canonical sharing; estimates and current quotes for ordinary and fixed-term dates. Fixed-term requests revalidate the quoted contract on submission. | Ordinary quotes show the current listed rate and availability. The existing request snapshots the rate at booking time, and both parties review the resulting agreement before simulated funding. |
| 13 · Owner tools | Private recoverable listing details, explicit duplication and publication, owner-only calendar and limited renter history, maintenance links, bounded CSV exports, reservation utilization and exact simulated-ledger exports. | An interrupted upload can resume in the current editor session. Saved drafts restore listing fields and selected photo files from same-browser IndexedDB storage; pending upload progress is retained so a reopened editor can reconcile an already-uploaded object or metadata row. Local photo copies are device-specific, are not uploaded until publication/save, and can be lost if browser data is cleared. Reservation utilization is an occupancy proxy. |
| 14 · Support and accounts | Searchable help and safety workflows, private tickets and admin responses, privacy request tracking, retry-safe intake and status history, other-session revocation and existing account preferences. | Owner approval is required for published support contact, terms, retention and privacy policy. Actual privacy disclosures, redactions and deletions follow approved identity and financial retention procedures. |
| 15 · Security and automation | Forward migration validation, full-chain permissions tests, upload prechecks, private preview validation, read-only Storage inventory, simulated scheduler and email tests, responsive image delivery and independent vendor chunks. | Confirm managed backup and isolated restore, hosted role and Storage policies, deployment sequencing and any future automation activation during release review. Cleanup remains subject to retention approval. |
| 16 · Product polish | Route titles and language, keyboard focus and retry, inaccessible fragment safeguards, user-facing recovery pages, reduced-motion and contrast checks, English/Filipino copy for the added workflows. | Complete a manual screen-reader audit and native Filipino copy review before claiming whole-product WCAG or localization approval. |

## Database changes

| Version | Purpose |
| --- | --- |
| 20261205090000 | Immutable date amendments and participant decisions |
| 20261205090001 | Continued occupancy and reviewed predecessor settlement |
| 20261205090002 | Participant-scoped rental timeline |
| 20261205090003 | Dispute submission reconciliation |
| 20261205090010 | Server date availability and category filtering |
| 20261205090011 | Public suggestions, comparison and related listings |
| 20261205090012 | Current ordinary rental quote |
| 20261205090020 | Owner listing drafts and publication |
| 20261205090021 | Owner portfolio calendar and history |
| 20261205090030 | Private support and privacy tickets |

Apply the versions in order after verifying hosted history, a recoverable PostgreSQL backup and a separate Storage backup. Rehearse restore and the currently deployed app against the updated schema in an isolated environment. Then use the approved database-first procedure before a main merge triggers Cloudflare production deployment. Payments remain simulated. Real transactional email, scheduled reminders, destructive cleanup and automatic penalties remain outside this release.

## Build measurements

The original hero photo is 175,600 bytes. Chromium at a 360-pixel viewport loaded the 15,038-byte asset at 1× and used the 64,594-byte asset on desktop. The vendor split permits the React and Supabase assets to stay cached across app-only builds. The aggregate first-load JavaScript still includes both vendor chunks. The new workflows add JavaScript compared with the Milestone 10 baseline.
