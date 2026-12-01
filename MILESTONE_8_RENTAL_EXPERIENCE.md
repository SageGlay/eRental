# Milestone 8 — Rental experience and sandbox completion

Baseline: main d318b13 (PR #17). Scope: academic simulated payments only. No hosted writes, secrets, migrations, email activation or live provider in this increment.

## Increment 1: next-action guidance
- Secure rental record displays booking dates, participant role, sandbox label, five-stage orientation and verified next-action guidance.
- Distinguish unavailable records, application/booking decision, agreement preparation/acknowledgment, pending initial checkout, initial funding, dispute/cancellation review and settlement.
- Do not infer physical possession, return, payout, or completion from initial funding. Existing evidence panels remain authoritative. A stage highlight is not a permission grant.
- No mutation paths changed. Unit cases cover precedence, incomplete data, roles and no false funding confirmation. Full CI and preview acceptance still required.

## Increment 2: self-service sandbox funding
The existing service-only resolve_sandbox_checkout RPC and signed operator callback remain unchanged. Do not expose the service role, signing secret, arbitrary amount, event ID or privileged resolver to the browser. Existing begin_sandbox_checkout already checks renter, accepted booking, both verified participants and mutual acceptance. Confirmed funding currently requires the operator callback. A new simulator must explicitly distinguish a simulated outcome from real money.

Proposed design: authenticate a normal user server-side; validate renter identity and exact pending attempt under the booking lock, check current verification, agreement, cancellation/dispute/restriction and ordered funding rules, derive the amount/currency exclusively from stored obligations, and resolve using the existing ledger transaction with a deterministic event identity. Review the service-only wrapper and locks in disposable staging first; no public resolver grant, no direct ledger inserts, no weakening existing protections. Feature disabled by default; do not deploy until local SQL/edge integration, concurrency and authorization tests pass. Preserve operator flow until explicitly retired.

Acceptance: wrong role/foreign attempt/forged amount/unsigned/expired session denied, stale/held/cancelled/invalid attempt denied, duplicate requests return same confirmed result or truthful reconciliation state, concurrent calls never double fund, verified funding visible after reload, failure retry only after authoritative failed state. No secret exposed; no real payment details requested. Test both success and failure with synthetic accounts. Record exact results.

## Further increments
- Expand guidance to actual handover, active rental, return and settlement using confirmed child evidence records, including administrative reviews and interrupted operations.
- Improve contract/receipt presentation and booking navigation; preserve existing legal/sandbox limitations.
- Full hosted preview smoke, UAT evidence, accessibility and responsive checks. Keep draft PR until agreed gates pass.

## Increment 2 implementation checkpoint
Committed proposal: service-only complete_self_service_sandbox, separate sandbox-self-service Edge Function, opt-in frontend controls for pending attempts, and five request-handler regression cases. The browser cannot set actor, amount, currency or event identity. The server authenticates via Auth, uses exact allowed origins, reads credentials only in its runtime, and calls the service-only wrapper. The wrapper serializes on booking then attempt, checks verified participants, accepted sandbox agreement, restrictions, settlement/cancellation/hold/dispute and installment order, and calls the existing resolver with stored amount and stable attempt event ID. Exact terminal replays are read-only; conflicting outcomes require reconciliation. UI reloads the ledger and does not assume money held from an HTTP response. Both server ENABLE_ERENTAL_SELF_SERVICE_SANDBOX and build VITE_ERENTAL_SELF_SERVICE_SANDBOX default off. Set ERENTAL_SANDBOX_ALLOWED_ORIGINS to explicit disposable origins; never use wildcard. No live deployment. Existing signed operator callback remains unchanged. The proposal is NOT a migration; use the CLI in disposable local/staging after reviewing and testing. No SQL/runtime concurrency evidence yet. Before promoting, exercise parallel exact/conflicting requests, outsider and owner attempts, expired/revoked identities, verification/suspension races, holds/cancellation/dispute, installment ordering, lost responses, failure retry and exact ledger reconciliation. Verify direct RPC ACLs and operator interoperability. Unit tests mock adapters, not database authorization.

## Payment copy convention
Use familiar payment labels on the secure rental record (Proceed to checkout, Complete payment, Funds held, Download receipt). Consolidate the academic simulation disclosure in a visible Payment information panel at the bottom of the secure contract. Retain explicit no-real-money disclosure before confirmation, the clearly labeled intentional failure-testing control, and simulated markings in exported receipts/agreements. Do not represent a pending transaction as successful. No backend changes or feature activation in this copy update; other financial pages retain their existing disclosure until reviewed separately.
