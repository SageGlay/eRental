# Rental date amendments

Either participant can propose new inclusive dates for a confirmed rental before its original start day in Manila. The proposal records the sender’s consent to the exact quote. The other participant can accept or reject it, and the sender can withdraw it. Proposals expire after 72 hours or at midnight in Manila on the earliest affected start date, whichever comes first.

The server uses the booking’s original rate and deposit. Fixed-term leases reuse calendar-month billing and the accepted pricing terms. Standard rentals price inclusive dates using the booking’s rate period. Both quotes show separate simulated rent and deposit amounts in PHP. The existing agreement and payment flows create obligations after an eligible proposal has been applied and an agreement is published.

Past proposals and decisions remain available to both participants in the rental record, including after completion or cancellation. The revised dates and fixed-term billing schedule take effect in the same transaction as acceptance. PostgreSQL locks the booking and rechecks confirmed rentals and owner blocks under the listing availability guard. A conflict or stale quote leaves the booking and proposal untouched. After an interrupted response, **Check amendment status** reloads the recorded result.

Amendments are available before agreement publication, payment, handover, or renewal linking. An open dispute, release hold, cancellation request, or settlement prevents applying a change. Signed and funded rentals follow the established resolution or renewal workflow. Signed or funded amendments require a separately approved contract and simulated financial reconciliation model.

## Verification

Run the targeted checks with disposable fixtures.

```sh
node --test tests/postgres/rental-amendments.test.js tests/unit/rental-amendments.test.js
npm test -- tests/e2e/rental-amendments.spec.js
```

The tests exercise exact quotes, participant consent, concurrent actions, expiry, availability conflicts, financial reconciliation, and interrupted requests. Apply the additive migration before deploying the new rental record UI.
