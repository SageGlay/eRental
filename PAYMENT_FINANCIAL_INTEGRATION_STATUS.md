# Payment and Financial Management — integration gate
Development branch codex/payment-financial-management; PR #9 stacked on PR #8. Do not merge or deploy either branch yet.

## Scope and evidence
Initial frontend and SQL proposal code covers PB-026 proof review; PB-027 simulated obligations, balances and deposit settlement; PB-028 due dates, schedule and overdue display; PB-029 stable receipt references, printable HTML and CSV; PB-032 notification preferences, preview-only channel events and proposed reminder worker. PB-032 actual scheduled reminders and email provider delivery remain incomplete. Existing in-app notifications are retained. No production changes. Prior increments report 29 passing financial JS unit tests; increment 7 has five revised email-only tests that passed on Node 22.16.0 with exact source/test Git blob verification. Prior channel test evidence is superseded. Total 34 passing financial unit cases across separate runs. No database, browser, build or hosted acceptance claim.

## Proposal order (review, not runnable deployment instructions)
After reconciling the previous six migrations and PR #8's four proposals (screening, agreements/handover, renter evaluations, availability/history), review these financial proposals:
1. rental_payment_proofs.sql
2. rental_installment_ledger.sql
3. rental_deposit_settlement.sql
4. rental_payment_schedule.sql
5. rental_financial_records.sql
6. notification_preferences.sql

Use a disposable database and the supported Supabase CLI to generate versioned migrations only after testing. Do not replay the base schema on the hosted target. Verify actual table types, grants, trigger definitions and notification vocabulary. Review prior proposal preflights, function signatures, lock order, effective privileges and all cross-mode invariants. Apply and verify in isolated staging first, not production.

## Required acceptance scenarios
F01 legacy payment and refunds remain correct; F02 proof-enabled booking cannot bypass review; F03 owner/renter/unrelated/admin access isolation; F04 proof storage access, MIME/size and orphan cleanup; F05 simultaneous proof review, retry and cancellation; F06 exact installment totals including down payment; F07 concurrent plan activation and legacy payment; F08 payment history and completion gates; F09 deposit cancellation and post-completion full return; F10 deduction authorization, dispute and waiver; F11 concurrent settlement decisions; F12 due dates in Manila across midnight; F13 pagination and role switches; F14 reminder eligibility, deduplication, batch progress and cancellation; F15 receipt identity and preservation after refund; F16 owner-only export, range limits, formula injection and escaping; F17 notification preference default-off, RLS, revision conflicts and concurrent updates; F18 preview role/event mapping, no duplicate or replay and clearing after preference change; F19 actual external delivery remains disabled; F20 mobile/light/dark, accessibility and regression. Update browser fixtures and run npm ci, npm run test:unit, npm test, npm run test:db, npm run build. Run security advisors on designated staging and record real results.

## Explicit remaining decisions
Per-booking one immutable payment method and plan, no plan revision or mutual plan acceptance. Proofs are synthetic PDF only. Deposit dispute can be waived by owner but no administrative arbitration. Receipt IDs nonsequential and printable HTML, no native XLSX. Export bounded; source-charge reconciliation audit required. Email delivery preview is not a provider queue and cannot be replayed as real messages. Actual email needs verified contact enrollment, consent, provider selection, idempotent sends, opt-out, retention, retries, monitoring and approved operating cost. Cron worker must be explicitly configured after staging review. No scheduled job or provider calls enabled. Backlog status unchanged.

## References
PAYMENT_FINANCIAL_INCREMENT_1.md through PAYMENT_FINANCIAL_INCREMENT_7.md. PR #8 RENTAL_MANAGEMENT_INTEGRATION_STATUS.md. Keep both pull requests as drafts until validated.

Scope decision: email is the sole optional external notification channel. SMS is excluded from PB-032 per project owner direction; in-app alerts remain. The backlog wording needs alignment; no spreadsheet status changed.
