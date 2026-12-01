# Milestone 5 — Increment 2: shared responsive layout and keyboard navigation

Development draft, on PR #15 after the PWA foundation. No new dependencies, migrations, live deployments, email tests or changes to payment behavior.

## Existing contract and scope
Read DESIGN.md, UX-CONTRACT.md, Layout, Navbar, Dialog, ThemeControl, NotificationBell, AdminNavigation and shared base/app/dashboard/admin/verification styles. Keep the handover-tag identity, Bricolage/DM Sans typography, semantic palette, 44px controls, native dialogs, document scrolling and independently scrollable labeled report tables. This increment is shared-shell and report-layout hardening, not a redesign or accessibility certification.

## Changes
- Layout moves focus to main on pathname changes without a hash; query-only filter edits retain focus. Skip link moves focus directly without changing the router hash. Skip link remains fixed and reachable when scrolled.
- Decode valid fragment IDs, use literal getElementById rather than selectors, reject malformed fragments, skip hidden/inert/nonrendered targets, temporarily focus static sections without adding a permanent tab stop. Lazy fragment lookup observes main for at most ten seconds, cancels on user pointer/keyboard input or navigation, and cleans up listeners. Actual focus and scroll behavior in browser remains to be tested.
- Long desktop account menus receive a viewport-bounded, scrollable panel. Narrow guest and signed-in theme controls use the same compact presentation. Mobile menu and dock allow wrapping rather than forcing text offscreen.
- Financial center, dashboards and analytics share responsive filter fields, shrinkable flex/fieldset geometry, wrapped long values and button labels, internally scrolling report tables, and shrinkable chart labels. At <=480px filters become full width.
- Moderation tab/actions wrap and retain long labels. Existing permission checks and control semantics unchanged.

## Actual verification
Node v22.16.0: combined focused route helper and PWA worker suite, 9/9 passed (5 new, 4 rerun), zero failures/skips. Tests exercise decoded fragments, invalid or missing targets, temporary tabindex cleanup, preservation of existing tabindex, hidden/inert/nonrendered targets, and existing network-only PWA behavior. Exact local/GitHub blob matches for routeFocus.js f012dd153651b3e5d0218d535587544e0e3a07bc and route-focus.test.js 7cfaf9b3c0889a58ad502f1152273b47cfcf96d4; previously verified worker/test blobs fa5079b918e4524525e18646d150842c207c1c3e and 3fbba7123a4a3b13c605e5a0cf910ec420c378cd rerun without modification.
These are pure helper/VM tests, not React/browser integration, computed layout, CSS visual verification, complete project audit or WCAG conformance. No full checkout/build, strict design audit, independent UI checker or browser available/executed in this increment.

## Browser acceptance plan
At 320, 390, 768, 1024 and 1440 CSS px, and 200% zoom: guest/member/admin shell, long menu with short viewport, Tab/Shift+Tab/Escape, skip link from scrolled position, route focus after navigation, query filter focus preservation, delayed and malformed fragments, native dialogs, date/role controls, long listing title/UUID/reason, horizontally scrollable financial/analytics tables and wrapping admin actions. Check keyboard focus not obscured by sticky header or dock, touch targets, screen-reader names/status, both themes, forced colors and reduced motion. Test PWA installation, update, authentication redirects and offline transitions separately. Other accessibility criteria not assessed.

## Next work
English/Filipino localization and onboarding, measured performance, privacy/authorization and storage hardening, query/index review, backup and restore rehearsal, complete integration tests. Email verification remains deferred per user; latest smoke response 403, no real delivery verified and no production scheduler. No real-money transactions. Earlier recovery and database integration gates remain. Do not merge/deploy yet.
