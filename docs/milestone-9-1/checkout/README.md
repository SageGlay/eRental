# Demonstration checkout in Chromium

These captures use the synthetic Fujifilm camera kit rental. The payable installment is ₱1,500, with a separate ₱500 security deposit. The desktop captures use a 1440px light viewport. The phone captures use a 390px dark viewport. The previous phone capture is in English and the new phone captures exercise Filipino.

| Checkout view | Previous experience | Milestone 9.1 |
| --- | --- | --- |
| Method selection | The old confirmation opened directly. | [Desktop methods](after-methods-desktop-light.webp) and [phone methods in Filipino](after-methods-mobile-dark-fil.webp) |
| Confirmation | [Desktop](before-confirmation-desktop-light.webp) and [phone](before-confirmation-mobile-dark.webp) | [Desktop](after-confirmation-desktop-light.webp) and [phone in Filipino](after-confirmation-mobile-dark-fil.webp) |
| Payment in progress | The old confirmation waited during the request. | [Processing](after-processing-desktop-light.webp) |
| Reconciled payment | The previous success feedback appeared on the rental record. | [Recorded payment and separate deposit action](after-success-desktop-light.webp) |
| Demonstration failure | [Confirmation for the test failure](before-failure-desktop-light.webp) | [Confirmed failure with retry and method controls](after-unsuccessful-desktop-light.webp) |
| Receipt | The receipt was accessible from transaction history. | [Receipt opened from the reconciled checkout result](after-receipt-desktop-light.webp) |

The Playwright scenarios exercise inaccessible checkout states, modal focus, all four fictional method options, duplicate activation, an interrupted response, retry, reconciled receipts, and both locales. The processing capture holds the synthetic Edge response open. The success capture shows the distinct transaction and checkout references after the matching funding and reconciliation reads complete. Success and failure show the selected demonstration method during checkout. The historical receipt contains the canonical transaction fields.
