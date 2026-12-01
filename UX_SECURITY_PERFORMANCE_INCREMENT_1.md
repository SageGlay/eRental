# Milestone 5 — UX, Security and Performance (increment 1)

Stacked on PR #14 at 59091d10800ec6566665360524935d574ade7c5e. Development draft; not a production deployment.

## PWA foundation (PB-044)
- Existing React route splitting, online/offline notice, skip link and design palette retained.
- Root manifest and square scalable application icon based on the existing eRental mark; standalone display metadata, English/Philippine locale, theme color.
- Production-build-only, nonblocking service-worker registration in secure contexts after page load.
- Network-only same-origin GET document navigation; successful and HTTP error responses are passed through unchanged. If fetch rejects, static offline 503 response with accessible heading, retry-via-home link, light/dark preference, no-store, no referrer, and restrictive CSP. No sensitive request URL reflected.
- No application-controlled Cache Storage, background sync, offline transaction replay, private records, verification evidence or credentials stored by the worker. This is an offline notice, not offline marketplace access. Existing browser HTTP cache behavior is not changed.
- Native install eligibility, SVG icon platform support, PNG icon variants, auth callback/redirect behavior, service-worker lifecycle, browser performance and full accessibility still require verification. Do not assume PWA installability on every browser.

## Actual tests
Node v22.16.0: node --test tests/unit/pwa-offline.test.js — 4 passed, 0 failed. VM harness tests actual worker source for online response pass-through (including 403/500), network-failure 503 and nonreflection/no-store, bypass of writes/API/cross-origin requests, and absence of cache/background-sync/forced activation code. Exact tested blobs verified against this branch: public/sw.js fa5079b918e4524525e18646d150842c207c1c3e; tests/unit/pwa-offline.test.js 3fbba7123a4a3b13c605e5a0cf910ec420c378cd. No real browser, application build, lighthouse or full regression run in this increment.

## Prior milestone status
User requested moving on without further email smoke tests. Latest dashboard screenshot shows 403 forbidden for erental-email-smoke v2; deployed test transport exists but Resend API acceptance and email delivery remain unverified. Live notification queue and scheduler not enabled. Dedicated smoke-test token should be rotated or removed before future testing; no secrets in repository. Financial transactions remain simulated; earlier unexecuted database proposals, contested recovery and full integration remain release gates.

## Remaining milestone 5 work
Responsive and keyboard accessibility review of existing account/admin screens; English/Filipino localization; onboarding and workflow guidance; measured page performance and request optimization; privacy and authorization review including protected records, retention and storage; deployment security headers and backup/restore rehearsal; native browser PWA install/update/offline tests. Do not merge or deploy until dependent proposals and application integration are validated.
