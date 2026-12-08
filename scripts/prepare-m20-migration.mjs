import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// Generate exactly one forward migration in a temporary, unlinked project.
// This script never runs migration up, db push, SQL, link or remote commands.
const root = fileURLToPath(new URL('../', import.meta.url))
const migrations = join(root, 'supabase/migrations')
const baseline = readdirSync(migrations).sort()
assert.equal(baseline.length, 55, 'Require the reviewed 55-migration baseline')
assert.equal(baseline.at(-1), '20261206090003_support_ticket_closure.sql')
assert.ok(baseline.every(name => /^\d{14}_[a-z0-9_]+\.sql$/.test(name)))
const name = 'm20_rls_and_workload_indexes'
function candidate(file, verb, count) {
  const raw = readFileSync(join(root, 'supabase/proposals', file), 'utf8')
  const match = raw.match(/^--[^\n]*(?:\n--[^\n]*)*\nBEGIN;\n([\s\S]+)\nCOMMIT;\s*$/)
  assert.ok(match, 'Expected single transaction in '+file)
  const statements = match[1].split(';').map(x=>x.trim()).filter(Boolean)
  assert.equal(statements.length,count)
  assert.ok(statements.every(s=>s.startsWith(verb)), 'Unexpected statement in '+file)
  return match[1]
}
const sql = '-- Milestone 20: reviewed performance changes only. No data or grants modified.\n'
  + 'BEGIN;\nSET LOCAL lock_timeout = \'5s\';\n'
  + candidate('rls_initplan_candidate.sql','ALTER POLICY ',8) + '\n'
  + candidate('workload_index_candidate.sql','CREATE INDEX ',3) + '\nCOMMIT;\n'
const temp = mkdtempSync(join(tmpdir(),'erental-m20-migration-'))
try {
  // Use only the CI-installed, version-pinned CLI; no network or Docker
  // operation is required by migration new. Generate the filename with CLI.
  execFileSync('supabase',['--version'],{cwd:temp,stdio:'inherit'})
  execFileSync('supabase',['migration','new','--help'],{cwd:temp,stdio:'inherit'})
  execFileSync('supabase',['migration','new',name],{cwd:temp,stdio:'inherit'})
  const generated = readdirSync(join(temp,'supabase/migrations'))
  assert.equal(generated.length,1)
  assert.match(generated[0], /^\d{14}_m20_rls_and_workload_indexes\.sql$/)
  assert.ok(generated[0].slice(0,14)>baseline.at(-1).slice(0,14))
  const output = join(migrations,generated[0])
  writeFileSync(output,sql,{flag:'wx'})
  console.log('Generated forward migration for isolated rehearsal: '+generated[0])
} finally {
  rmSync(temp,{recursive:true,force:true})
}
