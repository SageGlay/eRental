# Payment and Financial Management — increment 1
## Scope
PB-027 read-only financial summary based on canonical booking snapshots and existing simulated_payments. Integer centavo calculations preserve inclusive day rates (24 hours/day, 7 days/week, 30 days/month, 365 days/year). Existing database limits and uniqueness are respected; conflicting or malformed records fail closed. Cancelled records show refunds without presenting a new payable balance. PB-028 installment planning preview splits rental amount exactly over distinct calendar dates, with deposit separate. The preview does not persist obligations, generate actual due dates or enable partial payment. No payment action changed and no real money is handled.

## Dependency
Stacked development branch codex/payment-financial-management based on PR #8 commit 1c3fc0f51dd0ae181c053dbbabcc8229d4d7aee6. Target PR #8's branch, not main. PR #8 remains a draft with four unexecuted SQL proposals and earlier hosted migration dependencies. Do not merge or deploy either branch before staging validation. This increment introduces no SQL or hosted changes.

## Remaining scope
PB-026 owner payment method configuration, private proof and simulated decisions; PB-027 persisted charge/payment/installment ledger, deposit settlement, concurrency and reconciliation; PB-028 authoritative schedules and overdue flags; PB-029 numbered simulated receipts and owner-scoped CSV export; PB-032 scheduled alerts, channel preferences and actual provider integration. Plan a single canonical managed financial mode with explicit compatibility for legacy simulate_payment and existing cancellation/refund triggers. No double counting or bypass of partial payment obligations. Proposed financial changes need reviewed migrations and authorization tests.

## Tests
Six of six new Node unit tests passed on Node 22.16.0. Both locally reconstructed source and test files matched the repository Git blob hashes exactly. This is not an execution of the entire repository suite. Run npm run test:unit and full existing suites in a checkout. Manual: verify accepted unpaid, simulated paid, cancelled refunded and malformed ledger states, exact totals, installment rounding and month boundaries, mobile and themes. Verify no information beyond existing participant-scoped booking data. Full build, browser, SQL and hosted acceptance not established.
