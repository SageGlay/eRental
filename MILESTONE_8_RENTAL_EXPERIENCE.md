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
