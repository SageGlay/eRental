# Owner listing inventory

The same four fictional listings and a bundled demonstration photo are used in the Chromium captures. The data shows a manually available property with dates reserved and an independent unavailable listing with a future reservation.

| View | Capture |
| --- | --- |
| Original My listings, desktop light | [Before](before-desktop.webp) |
| New table, desktop light | [Table](after-table-desktop.webp) |
| New cards, desktop dark | [Cards](after-cards-desktop-dark.webp) |
| New cards, 390px mobile light, scrolled to the filters and results | [Mobile](after-cards-mobile.webp) |

The owner inventory previously showed one list and an availability filter. The updated page adds exact account counts, rental arrangement and reservation filters, table and card views, and management actions for each listing. The listing setting and confirmed reservation dates are displayed independently. The reservation labels reflect accepted booking dates in the Philippines. Confirmation of physical occupancy belongs to the rental record and listing workspace.

Each inventory batch loads up to 48 records. The result count and filters apply to the batches currently loaded and the owner can load further batches. Account-wide counts use exact owner-scoped reads. An unavailable count is shown separately from an exact zero. Browser-local view selection is restored after reload. Category, arrangement, reservation, availability and search params remain in the URL.

Chromium verified view switching, filter persistence, the two scopes, safe removal, mutation recovery, image fallback and six viewport widths in English light and Filipino dark. The 13-test run covered the new inventory fixture and the existing owner and navigation cases. The visual review caught a hovered active-view background clash and a crowded first screen on mobile. The final captures reflect the corrected selected surface and compact mobile metrics.
