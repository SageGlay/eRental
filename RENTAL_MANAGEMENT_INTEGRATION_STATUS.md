# Complete Rental Management — integration status (2026-11-30)

PR #8 is a development draft, not a release candidate.

## Executed evidence
On Node 22.16.0, 14/14 pure JavaScript tests passed (0 failed, 0 skipped) using locally reconstructed files whose Git blob SHA values matched all ten current repository source and test files:
- Availability calendar: 4 cases.
- Application screening: 4 cases.
- Agreement progress and PDF input validation: 2 cases.
- Renter evaluation payload validation: 2 cases.
- Owner monthly schedule: 2 cases.

Run `npm run test:unit` in a checkout. The 14 results do not establish browser, SQL, native Auth, Storage, Realtime or hosted behavior. The working environment could not resolve github.com for git clone; the connected GitHub API allowed individual source edits. PostgreSQL and Supabase CLI are unavailable here. No npm install/build or full Playwright or database suite was run.

## Pending integration
The four SQL proposals in supabase/proposals are not migrations. Do not apply these files to production. Verify the connected target and authoritative source contracts, reconcile the six earlier pending migrations, generate versioned migration files using a supported Supabase CLI, and rehearse them on an isolated database. Test RLS and direct API bypass, concurrent approvals, immutable agreement versions, private PDF access and upload reconciliation, managed completion, renter evaluation authorization and aggregate disclosure. Inspect existing policies and grants and run Security Advisor on designated staging. Adapt synthetic browser fixtures to new columns and RPCs. Run npm ci, npm run test:unit, npm test, npm run test:db and npm run build. Review all five increment documents and complete RM-01–RM-22 hosted acceptance.

## Remaining product decisions and gaps
PB-014 guest calendar and owner-wide monthly schedule code added; PB-020 participant-scoped application history code and proposed status trigger added (no fabricated historical events); PB-023 currently three predefined screening fields rather than arbitrary custom questions; PB-024 opt-in agreements and owner-only condition recording; PB-025 author-only individual ratings and scoped aggregate proposal; PB-031 booking events reused and five new agreement/handover templates awaiting schema. Existing hosted schema has not been changed. No claim of fully implemented or tested backlog items.

## Latest safety changes
Public availability RPC proposal restricts source listing visibility before returning accepted date ranges. Application history is append-only for ordinary clients. Neither is deployed. Owner schedule is based on the loaded booking queue; verify query pagination/record limits before release.

Restored draft PR status. Storage waits bounded and ambiguous upload recovery uses the same immutable path; publication checks the private object. Anonymous Storage boundary avoids private booking subqueries for anon. Native Storage behavior still requires testing. No actual financial transaction or deposit deduction is introduced.
