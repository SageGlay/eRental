import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkMigrationHistory } from '../../scripts/check-migration-history.mjs'

function fixture(t) {
  const repo = mkdtempSync(join(tmpdir(), 'erental-migrations-'))
  t.after(() => rmSync(repo, { recursive: true, force: true }))
  const dir = join(repo, 'supabase', 'migrations')
  mkdirSync(dir, { recursive: true })
  const original = join(dir, '20261204095252_fixture.sql')
  writeFileSync(original, 'SELECT 1;\n')
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' })
  git('init')
  git('add', '.')
  git('-c', 'user.name=eRental fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'fixture')
  return { repo, dir, original }
}

test('migration gate accepts only additive versions above the released history', t => {
  const { repo, dir } = fixture(t)
  const next = join(dir, '20261205090000_next.sql')
  writeFileSync(next, 'SELECT 2;\n')
  assert.deepEqual(checkMigrationHistory(repo, 'HEAD'), { baseline: 1, additive: 1 })
  writeFileSync(join(dir, '20261205090000_duplicate.sql'), 'SELECT 3;\n')
  assert.throws(() => checkMigrationHistory(repo, 'HEAD'), /Duplicate migration version/)
  renameSync(next, join(dir, '20261201110001_late.sql'))
  assert.throws(() => checkMigrationHistory(repo, 'HEAD'), /must follow/)
})

test('migration gate refuses modified or removed release files and unknown bases', t => {
  const { repo, original } = fixture(t)
  writeFileSync(original, 'SELECT 2;\n')
  assert.throws(() => checkMigrationHistory(repo, 'HEAD'), /Changed baseline migration/)
  rmSync(original)
  assert.throws(() => checkMigrationHistory(repo, 'HEAD'), /Missing baseline migration/)
  assert.throws(() => checkMigrationHistory(repo, 'absent'), /baseline is unavailable/)
})
