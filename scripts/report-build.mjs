import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { gzipSync } from 'node:zlib'

const root = 'dist'
async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true })
  return (await Promise.all(entries.map(entry => entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)]))).flat()
}
const files = await walk(root)
const assets = []
for (const file of files) {
  if (!/\.(?:js|css|html|woff2?)$/i.test(file)) continue
  const bytes = await readFile(file)
  assets.push({ path: relative(root, file).replaceAll('\\', '/'), bytes: bytes.length, gzip: gzipSync(bytes).length })
}
if (!assets.some(asset => asset.path.endsWith('.js'))) throw new Error('No JavaScript build assets found; run npm run build first.')
assets.sort((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path))
const totals = {}
for (const asset of assets) {
  const type = asset.path.split('.').pop()
  const total = totals[type] ??= { count: 0, bytes: 0, gzip: 0 }
  total.count++
  total.bytes += asset.bytes
  total.gzip += asset.gzip
}
console.log(JSON.stringify({ totals, largest: assets.slice(0, 15) }, null, 2))
