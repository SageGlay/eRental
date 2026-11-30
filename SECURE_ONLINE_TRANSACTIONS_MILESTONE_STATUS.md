# Secure Online Transactions — Milestone 1, increment 6 (development draft)

## Implementation
- Formal participant and administrator-initiated dispute cases for owner/renter no-show, missing/damaged/unreturned items, overdue installments, failed checkout, handover, refund and other problems. One unresolved case per booking; additional statements retained; optional private JPEG evidence (5 MiB, 20 statements per participant, uploader identity verified against Storage metadata). Evidence is participant/admin-readable and not public. Open cases freeze future releases and checkout attempts; callbacks already in flight still require trusted reconciliation.
- Independent admin recovery: first reviewer proposes resume or exceptional no-transfer full refund; 48-hour response/appeal window; different nonparticipant administrator reviews. New statements/evidence during proposed state invalidate approval and require reopening/reproposal. No automatic resolution at expiry. Case, statements, proposals, decisions, prior hold/cancellation snapshots and audit events retained. Resume clears active hold/cancellation gates after archiving; ordinary verification and payment rules still apply. Neither reviewer can assert payment or handover occurred or specify arbitrary balances.
- Exceptional no-transfer refund after the rental start date has passed, or earlier with recorded mutual cancellation: no renter/owner handover acknowledgment, approved handover or previous release; exact trusted source funding; no unresolved checkout. Both administrators must investigate and substantiate no transfer rather than presume absence of evidence establishes it. Full refund of all confirmed funded obligations only, atomically with terminal cancellation. No refund of unreceived amounts, reversal of past releases or forced deposit deductions.
- Protected /admin/transactions/disputes queue and separate recovery triage. Derived flags for holds, overdue funding, failed checkout, pending checkout older than 24 hours, unverified handover after start, missing return acknowledgment after end. Admin can initiate an investigation and both participants receive in-app alerts. Pending checkout references remain visible in open cases. A trusted sandbox backend must resolve uncertain attempts; admin cannot mark a transaction paid. Flags are not proof of fault, no automatic cancellation, penalty or release. Rental schedule labels due today and overdue by Asia/Manila dates.
- Accepted digital contract downloadable as escaped standalone printable HTML (browser print/save as PDF). Includes immutable listing and party account references, dates, contract terms, payment and dispute policies, exact amounts, installment schedule and both acceptance timestamps. Not a certified digital signature or tax document.
- Append-only transaction audit for status/funding/release/return/cancellation/dispute/settlement and agreement events, with entity, operation, reference, actor identity (null for machine callbacks), state and timestamp. No secrets, raw evidence or contact fields. Participant/admin history paginated, no invented historical backfill.
- Read-only participant/admin reconciliation RPC for open and closed secure bookings, verifies contract source obligations, matching checkout and callback, funding, approved rental release, terminal allocation and status/conservation. Participant contract screen checks its totals against server result and withholds financial actions if inconsistent; dispute/audit remain accessible. Direct closure with unresolved checkout/hold/case blocked, and open cases block releases and terminal settlement separately from existing hold rows.
- In-app dispute lifecycle notifications; email-only preference/provider integration remains milestone 2. No SMS.

## SQL proposal order
After reconciled earlier migrations and PR #8's four proposals, review in order:
1. secure_online_contracts.sql
2. secure_sandbox_checkout.sql
3. secure_handover_evidence.sql
4. secure_handover_payout.sql
5. secure_return_settlement.sql
6. secure_dispute_recovery.sql
7. secure_transaction_audit.sql

All are UNVERSIONED and UNEXECUTED. Never deploy individually or replay on hosted data. Supabase CLI/psql not available; changelog markdown request unsupported; relevant Supabase docs and read-only is_admin/Storage catalog queried. No production database changes. Use disposable DB with reconciled predecessor schema, actual Supabase Storage/Auth and versioned migrations after rehearsal, and check Data API table exposure/grants, RLS, security advisors, migration order and indexes.

## Actual tests
Combined secure-transaction helper suite executed on Node v22.16.0: 37 passed, 0 failed, 0 skipped/cancelled (30 prior secure cases rerun plus 7 new). All 15 local files matched exact repository Git blob hashes before execution. This is not the entire repo test suite, SQL execution, browser or full build. New tests: reviewer separation and time gate, appeal/inconsistent source/pending checkout restrictions, bounded notes, Manila calendar date status, exact contract amounts and timestamps, HTML escaping, unsigned or inconsistent contract refusal.

Verified blobs:
- secureContract.js 593e8aeb69f0e8b5b71b765a847ffc0fd99460a0
- secureCheckout.js e151882dc970a8b933c6dcc02d4bf26c28468950
- secureHandover.js 65172ba0aa3576d29ed95b31e839e89c1adc1f53
- secureRelease.js a14b17f113202b1154f07ef90f6274cc34915b6f
- secureSettlement.js 13ce92a986fe50976aaa343a885c7439fcd9cea0
- sandbox-checkout/handler.mjs 45d6ee1eeefc75a6503a165854a2ffd21659ff72
- sandbox-checkout/verify.mjs 0395eed52930aac0ff3b8ec12f82ecad0e2e3a68
- secure-contract.test.js b1bbd1bd32ef8d7e505fbc3618a904902646ff31
- secure-checkout.test.js 3bf3311b29846d8623d0b710e159effa14d685d8
- secure-handover.test.js 4fa79b2c7eb951b0bd7e6ba92b783e58fce9bd81
- secure-release.test.js 4b0ba009d7e4c72f88d6b202d73538d54f31ff76
- secure-settlement.test.js dc48c0eabd0f3ab1bcb04114eeb0e48390814db1
- secureDispute.js 29c4cebbf82c8fa5c8faa56610e2bc34437c7702
- secureContractDownload.js b327777814538f6bebae6790770e4e498d87a30e
- secure-dispute-recovery.test.js 0ca27ed03c1a66d5c717677337d58b9b18116fa9

## Remaining blockers and policy decisions
Milestone has substantial initial implementation but is NOT release complete. Missing/unreturned item or disputed actual transfer cases can be investigated and held, not automatically closed. No forced contested deductions, termination with unpaid rent/post-handover partial refunds, reversal of released payouts, external collection or chargebacks. Those outcomes need evidence-based policy, legally appropriate procedure, financial treatment and further recovery implementation. Appeals are pre-effect (48-hour period), not post-settlement reopening. Independent reviewer requires at least two authorized admin accounts; current project may have one. No actual email, real payment gateway, custody, provider payouts/refunds, payment credential collection, production writes or real funds. Pending callbacks require trusted test operator, no fabricated recovery. No permanent dispute closure merely for silence. No admin decisions based on absence of evidence alone. Direct photo reads not individually audited; malware/EXIF, retention, quotas/orphan cleanup and verified identity enrollment/retention gates remain. Contract download is browser-printable HTML, not cryptographically signed PDF. Original booking/rental status after terminal transition may require page refresh; parallel reads fail closed on mismatch. SQL and UI behavior still need real integration and test fixtures. No provider or legal authorization claim.

## Required acceptance rehearsal
D01 owner/renter/unrelated/anon/admin access and no self-review; D02 unique open case and retry identity; D03 private evidence upload, uploader binding, unlinked/orphan files, MIME/size; D04 response/appeal race and renewed proposal; D05 second reviewer and 48-hour server clock; D06 exact source/checkout/release and refund allocation, zero or partial funding; D07 no-transfer exception and early cancellation boundary; D08 concurrent callback/hold/approval/refund, atomic rollback; D09 normal settlement blocked during open case; D10 resume clears only active gates and preserves history; D11 failed/overdue/missing handover and return triage, pagination; D12 terminal and mixed-mode reconciliation, false positives and snapshot consistency; D13 audit scope, no secret exposure and history preservation; D14 contract downloads/XSS, role and account switches; D15 missing-return and noncooperation manual recovery; D16 browser end-to-end and full build, accessibility, regression; D17 review real provider legal/financial obligations separately. Reconcile PR #8/#11 dependencies; PR #9 and #10 superseded as written. Do not merge or deploy.
