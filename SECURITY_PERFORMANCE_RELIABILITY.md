# Milestone 6 — security, performance and operational reliability

## Scope and evidence

Development branch only. No production queries, migrations, database writes, payment changes, deployment or external email activation. Verification-security work previously deferred remains deferred. Do not treat this work as a complete security certification.

### Implemented
- Remote Supabase URLs must use HTTPS. HTTP only for explicit local loopback development; existing public-key validation preserved.
- Shared SDK transport requests no browser HTTP caching and no referrer. Password recovery keeps caller cancellation plus its existing 15-second deadline. Existing isolated recovery client and persisted main auth behavior retained.
- SPA navigation in the network-only service worker bypasses HTTP cache; HTML declares a no-referrer policy. No background mutation replay or new persistent cache.
- CI now invokes the unit suite and a build asset-size report. The report counts JS, CSS, HTML and font assets, raw and individually gzipped bytes; it is not initial-route download size or timing.
- Backup/export directories and dump/backup extensions ignored by Git.
- Added read-only metadata inventory at `supabase/review/security_inventory.sql`. It is not a migration and does not read application rows, create indexes or change grants.

## Verification actually performed
Node 22.16.0: `node --test tests/unit/securityTransport.test.js` passed 5/5. Local copies matched committed Git blobs: privateFetch b08b591efbabd3d6e2b0dc9ab05421375effc500; config 4381d3f63a548a518a4e440b460ff562a8648f29; tests 347ef0a847223d7eba1fd4db9676bbc055c1e21c. Build reporter a399d4c3d00f6ff84fa5d1875143ee48f9008cd7 successfully measured a synthetic JS/CSS fixture. No application build-size measurement yet. No full checkout or staging database available in this execution environment; full suite, browser and actual DB tests remain release gates. CI run 46582768795 was queued when checked, not a confirmed pass.

## Staging security and database review
Use a disposable clone or local Supabase instance with fictional users, listings, contracts and ledger records. Confirm the target identity and ensure the external email scheduler and real payment integrations are disabled. Never use a production service credential in the frontend, a shared command, output or fixture.

1. Run the metadata-only inventory with psql on the confirmed staging connection; save output outside the repo in a private location. Review every exposed table for RLS, public/authenticated grants and ownership predicates. Review views for security invoker or restricted grants, and definer routines for explicit caller authorization and search path. Inspect private Storage buckets and object policies separately.
2. Exercise anonymous, renter A, renter B, owner A, owner B, administrator and restricted accounts. Attempt cross-account reads, inserts, updates, deletes, storage downloads and privileged RPC calls; verify denial at the backend, not just hidden buttons. Test forged identity and ownership fields, restricted activity, expired session, sign-out/login account switch, and recovery isolation.
3. Exercise duplicate mutation attempts, interrupted responses, concurrent acceptance, idempotent message submission, simulated funding, handover, return, refunds, disputes and release holds. Reconcile ledger totals before and after every scenario. Noncooperative return and reversal edge cases remain explicit gates.
4. Run EXPLAIN (ANALYZE, BUFFERS) only on safe read queries against representative fictional staging data. Capture filters/order and actual row counts for bookings by owner/renter, unread messages/notifications, available marketplace search, and finance history. Compare existing indexes, then propose targeted migrations only with measured evidence. No speculative indexes or production query changes in this batch.
5. Run npm ci, npm run test:unit, npm run build, npm run report:build, npm test and npm run test:db in the appropriate isolated environment. Compare size reports on identical Node/lockfile/settings; capture route-level request waterfall, slow-network/mobile timings and failures, not just gzip totals.

## Backup and restore rehearsal (not yet executed)
- Choose an authorized source staging instance and a separate disposable restore target. Confirm both by project identity; never restore into production.
- Use provider-supported PostgreSQL backup/export tooling and a matching-version restore procedure. Check CLI help/version and provider docs before selecting commands; do not put passwords on command lines. Preserve a migration manifest, schema/role/grant metadata and fixture data. Store encrypted backups in restricted storage outside this repository; record timestamp, checksum, retention and authorized operators.
- Database backups alone do not restore Storage file bytes. Separately inventory and securely copy the authorized fixture objects, record path and checksum, preserve private/public classification, and verify policies on the restore target. Never expose verification or contract documents to public buckets.
- Restore the schema and data into the disposable target, restore fixture objects, re-establish required Auth/Storage settings and test sign-in with designated fixture accounts. Compare row counts/invariants, permissions, ledger sums and object checksums. Record elapsed restore time and recovery point; do not report an RTO/RPO until measured.
- Smoke-test role access, private downloads, booking/payment lifecycle and reconciliation. If any mismatch, stop, investigate, destroy the failed disposable target only after authorization, and repeat the rehearsal. Document who approves production cutover and rollback. Backup and restore remain unverified until actual drill evidence exists.

## Hosting release checklist
- Enforce HTTPS for the deployed app, HSTS only after validating HTTPS and domain coverage. Configure response headers at the selected host: no-referrer, nosniff, frame-ancestors restriction, and appropriate CSP tested against actual assets, Supabase HTTPS/WebSocket origin, private blob PDF previews and current inline theme bootstrap. Do not copy a restrictive policy blindly or permit arbitrary origins.
- Verify no-store on sensitive server responses and the application shell as appropriate; immutable caching can remain for hashed public static assets. Client no-store is defense in depth, not a replacement for server policy; browser session persistence and back-forward cache behavior need explicit testing.
- No real payments; keep simulator notices and export disclaimers intact. No live Resend or scheduler change. No merge/deploy until staging, full CI, recovery drill and acceptance tests pass.

## References
- Supabase JavaScript initialization: https://supabase.com/docs/reference/javascript/initializing
- Supabase security guide: https://supabase.com/docs/guides/security
