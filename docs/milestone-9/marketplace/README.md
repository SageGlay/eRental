# Marketplace visual checks

The browser captures use synthetic listings and crops of the bundled marketplace photograph. No live Supabase account or marketplace inventory was used.

| View | Before | After |
| --- | --- | --- |
| Homepage, 1440 px, light | [Before](./before-marketplace-home-desktop-light.webp) | [After](./after-marketplace-home-desktop-light.webp) |
| Browse, 390 px, dark | [Before](./before-marketplace-browse-mobile-dark.webp) | [After](./after-marketplace-browse-mobile-dark.webp) |
| Browse with filters expanded, 390 px, dark | [Before](./before-marketplace-browse-mobile-filters-dark.webp) | [After](./after-marketplace-browse-mobile-filters-dark.webp) |
| Listing detail, 1440 px, light | [Before](./before-marketplace-listing-desktop-light.webp) | [After](./after-marketplace-listing-desktop-light.webp) |

The compact homepage brings the featured listing’s rate and availability into view sooner. The mobile Browse view shows the first listing’s metadata under the compact search form. The expanded form keeps the filter actions visible above the mobile navigation. The listing page brings the rate, deposit and availability into view earlier.

Playwright covered Filipino filter labels, layout at 320, 390, 768, 1024 and 1440 px, focus after a filter commit, the bookmark target, and keyboard operation of gallery navigation. Existing marketplace tests covered result pagination, favorites, discovery history, booking availability, and viewing requests. The existing viewing request dialog has English copy. Filipino changes received fixture-based checks and await native-speaker review.
