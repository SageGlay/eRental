import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { disposableDatabase, read } from './helpers/disposable-database.js'
import { applyLeaseChain } from './helpers/lease-chain.js'

const db = disposableDatabase('erental_index_rehearsal')
const key = "md5('group-42')::uuid"
const queries = [
  { table: 'secure_dispute_statements', index: 'secure_dispute_statements_case_author_idx',
    sql: `SELECT id FROM public.secure_dispute_statements WHERE case_id=${key} AND author_id=md5('author-1')::uuid ORDER BY id` },
  { table: 'secure_dispute_proposals', index: 'secure_dispute_proposals_case_time_idx',
    sql: `SELECT id FROM public.secure_dispute_proposals WHERE case_id=${key} ORDER BY proposed_at DESC LIMIT 1` },
  { table: 'secure_terminal_allocations', index: 'secure_terminal_allocations_booking_idx',
    sql: `SELECT obligation_id,refund_centavos,deduction_centavos FROM public.secure_terminal_allocations WHERE booking_id=${key} ORDER BY obligation_id` },
]

before(async () => {
  await db.start()
  // Keep the before/after experiment on the reviewed pre-optimization baseline.
  await applyLeaseChain(db.query, '20261206090003_support_ticket_closure.sql')
  // Scaled, deliberately non-operational planner fixtures: the isolated
  // PostgreSQL container has no network and no hosted connection settings.
  // Bypass FK/trigger execution only for synthetic INSERTs; CHECK and unique
  // constraints remain active. These are not valid rental lifecycle records.
  // Restore ordinary behavior before measuring any query.
  await db.query(`
    BEGIN;
    SET LOCAL session_replication_role=replica;
    INSERT INTO public.secure_dispute_statements(id,case_id,author_id,kind,note)
      SELECT md5('statement-'||g||'-'||n)::uuid,md5('group-'||g)::uuid,
        md5('author-'||(n%2))::uuid,'statement','Synthetic evidence'
      FROM generate_series(1,2000) g CROSS JOIN generate_series(1,10) n;
    INSERT INTO public.secure_dispute_proposals(id,case_id,reviewer_id,action,reason,proposed_at,review_after)
      SELECT md5('proposal-'||g||'-'||n)::uuid,md5('group-'||g)::uuid,
        md5('reviewer-1')::uuid,'resume','Synthetic proposal',
        timestamptz '2026-01-01 00:00:00+00'+n*interval '1 day',
        timestamptz '2026-01-03 00:00:00+00'+n*interval '1 day'
      FROM generate_series(1,2000) g CROSS JOIN generate_series(1,10) n;
    INSERT INTO public.secure_terminal_allocations(obligation_id,booking_id,refund_centavos,deduction_centavos)
      SELECT md5('obligation-'||g||'-'||n)::uuid,md5('group-'||g)::uuid,10000,0
      FROM generate_series(1,2000) g CROSS JOIN generate_series(1,10) n;
    COMMIT;
    ANALYZE public.secure_dispute_statements;
    ANALYZE public.secure_dispute_proposals;
    ANALYZE public.secure_terminal_allocations;
  `)
})
after(db.stop)

function nodes(plan) {
  return [plan, ...(plan.Plans || []).flatMap(nodes)]
}
async function explain(sql) {
  return JSON.parse(await db.query('EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) '+sql))[0].Plan
}
test('candidate indexes improve selective dispute and settlement access without changing query results', async () => {
  const before = []
  const metadata = "SELECT jsonb_agg(to_jsonb(p) ORDER BY tablename,policyname) FROM pg_policies p WHERE schemaname='public'"
  const grants = "SELECT jsonb_agg(to_jsonb(t) ORDER BY table_name,grantee,privilege_type) FROM information_schema.table_privileges t WHERE table_schema='public'"
  const policies = await db.query(metadata)
  const privileges = await db.query(grants)
  for (const q of queries) {
    const result = await db.query(q.sql)
    assert.ok(result.length > 0, q.table)
    const plan = await explain(q.sql)
    assert.ok(nodes(plan).some(n => n['Node Type'] === 'Seq Scan' && n['Relation Name'] === q.table), q.table + ' baseline')
    before.push({ result, plan })
  }
  await db.query(read('supabase/proposals/workload_index_candidate.sql'))
  assert.equal(await db.query(metadata), policies)
  assert.equal(await db.query(grants), privileges)
  for (let i=0;i<queries.length;i++) {
    const q=queries[i]
    await db.query('ANALYZE public.'+q.table)
    assert.equal(await db.query(q.sql),before[i].result, q.table)
    const plan=await explain(q.sql)
    assert.ok(nodes(plan).some(n=>n['Index Name']===q.index), q.table+' candidate plan')
    assert.ok(plan['Total Cost'] < before[i].plan['Total Cost'],q.table+' estimated cost')
    console.log(JSON.stringify({table:q.table, baselineCost:before[i].plan['Total Cost'],
      candidateCost:plan['Total Cost'], baselineBlocks:before[i].plan['Shared Hit Blocks']+before[i].plan['Shared Read Blocks'],
      candidateBlocks:plan['Shared Hit Blocks']+plan['Shared Read Blocks'], index:q.index}))
  }
})
