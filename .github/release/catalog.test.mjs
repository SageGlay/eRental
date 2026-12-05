import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { disposableDatabase } from '../../tests/postgres/helpers/disposable-database.js'
import { applyLeaseChain } from '../../tests/postgres/helpers/lease-chain.js'
import { release } from './common.mjs'
import { stageRelease, validateAutomation, validateCatalog, validateReleaseSecurity, verifyLedger } from './supabase.mjs'

test('the read-only catalog gates accept the exact old and upgraded disposable schemas', async () => {
  const db = disposableDatabase('erental_production_contract')
  const scratch = mkdtempSync(join(tmpdir(), 'erental-catalog-test-'))
  try {
    const { workdir, predecessorVersions } = stageRelease(scratch)
    await db.start()
    await applyLeaseChain(db.query, predecessorVersions.at(-1) + '_listing_payment_summary.sql')
    await db.query('CREATE SCHEMA supabase_migrations; CREATE TABLE supabase_migrations.schema_migrations(version text PRIMARY KEY)')
    const register = version => db.query("INSERT INTO supabase_migrations.schema_migrations VALUES ('" + version + "')")
    for (const version of predecessorVersions) await register(version)
    const readOnly = async name => {
      const sql = readFileSync(new URL(name, import.meta.url), 'utf8').trim().replace(/;$/, '')
      return JSON.parse(await db.query('BEGIN READ ONLY; SELECT to_jsonb(q) FROM (' + sql + ') q; COMMIT'))
    }
    const before = await readOnly('./catalog.sql')
    validateCatalog(before, predecessorVersions, false)
    for (const file of release.migrations) {
      await db.query('SET search_path = public, extensions;\n' + readFileSync(join(workdir, 'supabase/migrations', file), 'utf8'))
      await register(file.slice(0, 14))
    }
    const after = await readOnly('./catalog.sql')
    validateCatalog(after, [...predecessorVersions, ...release.migrations.map(file => file.slice(0, 14))], true)
    validateAutomation(await readOnly('./post-migration.sql'))
    validateReleaseSecurity(await readOnly('./post-release.sql'))
    verifyLedger(before.ledger, after.ledger)
  } finally {
    await db.stop()
    rmSync(scratch, { recursive: true, force: true })
  }
})
