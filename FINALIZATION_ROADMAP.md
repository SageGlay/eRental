# eRental 1.0 — feature finalization

Baseline: main commit 87dfa781 (Milestone 10 / PR #22). Hosted migration history has 41 versions. Payments remain simulated; live email and automatic reminder activation are separate operational approvals. This document is a development scope and acceptance checklist, not evidence that features have shipped.

## Delivery sequence

Complete Milestone 12 first, then 11, 13, 14, 15 and 16. Small independent improvements may land earlier. Reuse existing React/Vite components, Supabase contracts, RLS, immutable financial records and established English/Filipino copy. Keep backward-compatible migrations additive where possible. Create reviewable feature branches and PRs. Never merge solely because a build passes.

## M12 — Rental lifecycle completion (critical)
- [ ] Amendments and extensions: immutable proposed revisions, explicit consent by both participants, expiry/withdrawal/rejection, authoritative quote, atomic date-conflict recheck, no silent changes to signed agreements or funded obligations. Handle concurrent requests and stale consent. No effective change while financial reconciliation, holds or disputes prohibit it.
- [ ] Continuous-occupancy renewal: extend via existing linked successor workflow; verify adjacency, same parties/listing, eligibility, nonoverlap, consent and initial funding. Do not fabricate physical return or a new handover. Preserve original signed agreement, booking and ledger history; explicitly represent continuing possession.
- [ ] Deposit treatment: default to existing separate deposits until a carryover policy and conservation model are approved. If supported, carry only eligible reconciled amounts with exact consent, no duplicate funding/release, and immutable source-to-successor trace. Never silently net deposits or reverse releases.
- [ ] Early termination, cancellation and no-show: clarify existing workflows, statuses, evidence, consent, investigation and independent review. Do not invent a penalty, automatic forfeiture, compelled deduction, real payment or binding policy. Surface unresolved cases and prohibit bypass of financial controls.
- [ ] Handover and return: category-appropriate checklists, private evidence, actor/time provenance, existing participant acknowledgment and independent review. No assumption that funding proves possession.
- [ ] Rental timeline: consolidate authoritative booking, application, agreement, handover, funding, return, settlement and dispute events where available; distinguish pending/confirmed/unknown, preserve reference and date, never synthesize history. Reuse the existing secure audit and receipts.
- [ ] Test ordinary rentals and fixed-term leases with date conflicts, stale proposals, concurrent decisions, interrupted requests, cross-account denial, held funds, nonreturn, renewal and rollback. Verify exact integer-centavo conservation.

## M11 — Marketplace completion
- [ ] Server-side requested-date availability filtering; inclusive date semantics, accepted bookings and owner blocks, correct pagination/counts; pending requests do not reserve dates. Fixed-term duration constraints and authoritative quote at application. Public responses must not expose occupants, booking IDs or private addresses.
- [ ] Relevant search suggestions and category-specific filters using existing taxonomy and validated attributes; shareable URLs, keyboard/focus behavior and clear zero-result recovery. No unbounded or privacy-sensitive query.
- [ ] Price transparency: rate period, deposit, estimated total and exact authoritative quote where dates are chosen; distinguish estimates and simulated money.
- [ ] Similar listings and lightweight comparison with consistent units and unknown values explicitly shown. Avoid ranking unavailable or removed listings as bookable.
- [x] Public listing link sharing implementation committed on finalization branch (browser tests added; CI not yet verified).
- [ ] Verify discovery, browsing, share, comparisons and mobile/desktop navigation under both locales.

## M13 — Owner business tools
- [ ] Listing duplication and recoverable drafts: clone only permitted editable listing details; never copy private documents, bookings, ledgers, reviews, moderation state, verification or promotion. New listing identity and explicit publish; handle photo rights and partial uploads.
- [ ] Unified owner calendar scoped by authenticated owner, with date ranges, maintenance blocks and conflicts; reuse existing availability management.
- [ ] Tenant/renter and rental history scoped to authorized records; minimal personal information and no public tenant directory.
- [ ] Occupancy and financial summaries with documented denominators, periods, exact centavos and no double counting; existing finance/analytics remain authoritative.
- [ ] Public business profile polish, inventory and export improvements; exports respect scopes, limits and CSV formula-injection protections.

## M14 — Support and accounts
- [ ] Searchable contextual help and safety guide with real routes to existing workflows.
- [ ] Private support tickets, user status/history, admin queue and response, rate limits, access restrictions and minimal data. Distinguish reports/disputes from support; do not copy private identity evidence into tickets.
- [ ] Account security and session management through supported Auth mechanisms; no client-side privileged credentials.
- [ ] Privacy request process for access/correction/deletion, with accountable review and retention/ledger constraints; do not automatically delete financial history.
- [ ] Finalize support contact, retention rules, terms and privacy policy only with project-owner approval; no invented contact or legal guarantee. Complete onboarding and preferences.

## M15 — Security, automation and technical completion
- [ ] Exercise scheduler and email in disposable environments (default disabled), including dedupe, consent withdrawal, retries, timezone and privacy. Separate approval for real delivery or enabling production reminders.
- [ ] Review RLS, grants, SECURITY DEFINER functions, Storage and cross-account denial; investigate warnings, not blanket revokes that break intended RPCs.
- [ ] Secure upload validation, metadata handling and orphan cleanup with dry-run and retention approval; no destructive production cleanup.
- [ ] Sanitized error reporting; performance measurement, responsive image/bundle optimization, bounded queries and indexes. Establish before/after evidence.
- [ ] Repeatable CI, migration parity, release checks and private recovery/backup process; no secrets or backups in source or public artifacts.

## M16 — Final product polish
- [ ] Consistent existing design system, role navigation, forms/dialogs and all empty/loading/error/retry states. No wholesale redesign or new stack.
- [ ] Responsive keyboard and focus, contrast, semantics and reduced motion; target WCAG 2.2 AA, document remaining manual accessibility review.
- [ ] English/Filipino copy audit, preserve canonical enum values and authored content; native-speaker review where available.
- [ ] Remove unreachable placeholders only after checking references. Full guest/renter/owner/admin regression and build; report actual results and limitations.

## Definition of done for every deliverable
1. Inspect current source and tests, establish baseline, and record decisions. Do not duplicate existing modules.
2. Implement UI plus authoritative backend where required, with migrations checked against the full history.
3. Add unit, PostgreSQL, and Playwright coverage proportional to risk. Run locked install, npm run test:unit, npm run test:db, npm test and npm run build; record failures and skips honestly. For native Supabase workflows use a disposable unlinked project with synthetic accounts and data.
4. Verify authorization, recovery, concurrent writes, accessibility, both themes/locales and responsive layouts where applicable.
5. Update documentation and open a reviewable PR. Keep production Supabase/Cloudflare unchanged during development; reconcile and deploy only after explicit release authorization.
6. Stop only for material product-policy or safety decisions. Complete independent work even if one decision is pending. No real money, automatic penalties, live email, external delivery integrations, AI, native apps, insurance or major stack changes in this cycle.

Finalization is achieved when every approved development item is implemented and validated or explicitly deferred with owner approval. User testing and production activation are separate; don't claim that fixture tests prove hosted behavior.
