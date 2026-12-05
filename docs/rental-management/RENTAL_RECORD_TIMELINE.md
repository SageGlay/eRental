# Rental record timeline

The rental record includes a participant-only event timeline for both original and secure rental flows. The timeline loads on demand and paginates using the exact recorded timestamp and an event key. The existing audit view and transaction receipts remain available for detailed review.

| Record | Source |
| --- | --- |
| Booking creation and application transitions | Booking creation time and recorded application events |
| Agreement publication and individual acknowledgments | Rental agreement version and acknowledgment timestamps |
| Simulated funding, release and legacy refunds | Existing immutable finance records and legacy simulated payments |
| Checkout attempts and release holds | Existing secure transaction audit |
| Handover, continued possession, return and review | The appropriate physical or continuing-possession record and its recorded review |
| Cancellation, settlement and disputes | Stored statements, case timestamps, and settlement records |

The timeline preserves the existing record reference and displays timestamps in Philippine time. Recorded pending states describe the event when it was logged. The current status appears in the appropriate booking, contract, finance or review section. Older rentals show the events supported by existing source records.

The read RPC uses the caller's privileges and verifies booking participation. It omits photo paths, payment secrets, private notes, and actor identifiers. Private evidence still opens through the authenticated Storage flow. The category inspection prompts guide the owner to describe observations in the existing condition record. Photos, notes and acknowledgments continue to use the existing immutable workflow.

## Local verification

Run the following against disposable fixtures.

```sh
node --test tests/unit/rental-timeline.test.js tests/postgres/rental-record-timeline.test.js
npx playwright test tests/e2e/rental-record-timeline.spec.js
```

The DB suite applies the migration chain and exercises recorded application, contract, simulated checkout, handover, return, and settlement events, as well as cross-account denial and cursor ties. The browser suite checks the Filipino inspection and evidence labels on a narrow screen, keyboard opening, recoverable errors, and navigation between event pages.
