import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const path = 'supabase/migrations'
const released = 'fd5fa61a6d2161dd7a00175aa1e73f52d48fdfb4'
const migrationName = /^(\d{14})_[a-z0-9_]+\.sql$/

export function checkMigrationHistory(repo, baseRef) {
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: ['ignore', 'pipe', 'pipe'] })
  let commit
  try {
    commit = git('rev-parse', '--verify', '--end-of-options', baseRef + '^{commit}').toString().trim()
  } catch {
    throw new Error('Migration baseline is unavailable. Fetch the reviewed base revision and retry.')
  }

  const baseline = git('ls-tree', '-z', '--name-only', commit + ':' + path).toString().split('\0').filter(Boolean)
  if (!baseline.length || baseline.some(name => !migrationName.test(name))) {
    throw new Error('Migration baseline contains unexpected entries.')
  }

  const entries = readdirSync(join(repo, path), { withFileTypes: true })
  const versions = new Set()
  for (const entry of entries) {
    const match = migrationName.exec(entry.name)
    if (!match || !entry.isFile()) throw new Error('Migration directory contains an unexpected entry: ' + entry.name)
    const version = match[1]
    if (versions.has(version)) throw new Error('Duplicate migration version: ' + version)
    versions.add(version)
  }

  const baselineNames = new Set(baseline)
  const latest = [...baseline].sort().at(-1).slice(0, 14)
  for (const entry of entries) {
    if (!baselineNames.has(entry.name) && entry.name.slice(0, 14) <= latest) {
      throw new Error('New migration must follow the latest baseline version: ' + entry.name)
    }
  }
  const currentNames = new Set(entries.map(entry => entry.name))
  for (const name of baseline) {
    if (!currentNames.has(name)) throw new Error('Missing baseline migration: ' + name)
    const oldBytes = git('show', commit + ':' + path + '/' + name)
    const newBytes = readFileSync(join(repo, path, name))
    if (!oldBytes.equals(newBytes)) throw new Error('Changed baseline migration: ' + name)
  }
  return { baseline: baseline.length, additive: entries.length - baseline.length }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const repo = fileURLToPath(new URL('../', import.meta.url))
    const refs = [released, process.env.ERENTAL_MIGRATION_BASE].filter(Boolean)
    for (const ref of new Set(refs)) {
      const { baseline, additive } = checkMigrationHistory(repo, ref)
      console.log('Migration history verified for ' + baseline + ' existing and ' + additive + ' additive files.')
    }
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
