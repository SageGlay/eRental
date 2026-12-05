import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

export const release = Object.freeze(JSON.parse(readFileSync(new URL('./milestone-10.json', import.meta.url))))
export const workflowFiles = {
  preflight: 'production-preflight.yml',
  database: 'production-database.yml',
  edge: 'production-edge.yml',
  'premerge-smoke': 'production-smoke.yml',
  'postmerge-smoke': 'production-smoke.yml',
}
export const shaPattern = /^[a-f0-9]{40}$/

export function requireCondition(condition, message) {
  if (!condition) throw new Error(message)
}

export function sameList(actual, expected) {
  return Array.isArray(actual) && actual.length === expected.length &&
    actual.every((value, index) => value === expected[index])
}

export function git(...args) {
  try {
    return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 }).trim()
  } catch {
    throw new Error('Could not verify the reviewed Git source.')
  }
}

export function safeJson(output) {
  // The CLI may write the target and progress before the JSON object.
  const lines = output.trim().split(/\r?\n/)
  const first = lines.findIndex(line => line.startsWith('{'))
  requireCondition(first >= 0, 'Expected a JSON result from the Supabase CLI.')
  try {
    return JSON.parse(lines.slice(first).join('\n'))
  } catch {
    throw new Error('The Supabase CLI returned an unreadable JSON result.')
  }
}

export async function request(label, url, options = {}, allowed = [200]) {
  let result
  try {
    result = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(25_000) })
  } catch {
    throw new Error(label + ' could not be reached.')
  }
  requireCondition(allowed.includes(result.status), label + ' returned HTTP ' + result.status + '.')
  return result
}

export async function jsonRequest(label, url, options) {
  try {
    return await (await request(label, url, options)).json()
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error(label + ' returned invalid JSON.')
    throw error
  }
}
