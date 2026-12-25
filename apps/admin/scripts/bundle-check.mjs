// The admin app's bundle budgets (console-own-app plan §9): the Dashboard's first load (gzipped
// JS + CSS) stays under the budget and Sign-in's is printed (as the web app's is), every route
// chunk stays under its own, the WebAuthn code
// and My account's security cards stay out of the first loads, and none of the customer app's
// heavy libraries is anywhere in the build. `pnpm bundle:check` builds with hidden sourcemaps into
// node_modules/.bundle-check first; pass another build folder as the argument.
// Sizes use 1 KB = 1000 bytes, the same as Vite's build output. Fonts are not counted.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { chunkClosure } from '../../../scripts/bundle/chunk-closure.mjs'

const out = (text) => process.stdout.write(`${text}\n`)
const fail = (text, code = 1) => {
  process.stderr.write(`\nbundle-check: ${text}\n`)
  process.exit(code)
}
const BUDGET_KB = Number(process.env.BUNDLE_BUDGET_KB) || 200
const ROUTE_BUDGET_KB = 80
const dist = process.argv[2]
  ? join(process.cwd(), process.argv[2])
  : join(import.meta.dirname, '..', 'dist')
const manifest = JSON.parse(readFileSync(join(dist, '.vite', 'manifest.json'), 'utf8'))
const kb = (bytes) => (bytes / 1000).toFixed(1)
const gzipped = (file) => gzipSync(readFileSync(join(dist, file))).length

/** The sources a built file came from, read off its sourcemap (null for the bundler's helpers). */
function sourcesOf(file) {
  try {
    return JSON.parse(readFileSync(join(dist, `${file}.map`), 'utf8')).sources ?? []
  } catch {
    if (file.includes('rolldown-runtime') || file.includes('preload-helper')) return []
    fail(`no sourcemap for ${file}. Build with --sourcemap (pnpm bundle:check does).`, 2)
  }
}

const FIRST_LOADS = [
  {
    name: 'Dashboard',
    budget: true,
    roots: [
      'index.html',
      'src/routes/_console.tsx?tsr-split=component',
      'src/routes/_console/index.tsx?tsr-split=component---errorComponent---loader',
    ],
  },
  {
    name: 'Sign-in',
    roots: [
      'index.html',
      'src/routes/_auth.tsx?tsr-split=component',
      'src/routes/_auth/sign-in.tsx?tsr-split=component',
    ],
  },
]
// Loaded only when someone starts a passkey action, opens My account or meets "Confirm it's you".
const NOT_IN_FIRST_LOAD = [
  '@simplewebauthn/browser',
  '@better-auth/passkey',
  'packages/ui/src/account/security/',
  'packages/ui/src/account/passkey-client.ts',
  'admin/src/features/access/confirm-its-you',
  'packages/ui/src/account/session-expired-dialog',
  'packages/ui/src/test/',
]
const leaks = []
for (const first of FIRST_LOADS) {
  const missing = first.roots.find((root) => !manifest[root])
  if (missing) fail(`"${missing}" is not in the manifest. Did a route move? Update FIRST_LOADS.`, 2)
  const files = [...chunkClosure(manifest, first.roots).keys()]
  const rows = files
    .map((file) => ({ file, bytes: gzipped(file) }))
    .sort((a, b) => b.bytes - a.bytes)
  const total = rows.reduce((sum, row) => sum + row.bytes, 0)
  out(`${first.name} first load, gzipped:`)
  for (const row of rows) out(`  ${kb(row.bytes).padStart(7)} KB  ${row.file}`)
  const budget = first.budget ? `, budget ${BUDGET_KB} KB` : ''
  out(`  ${'-'.repeat(7)}\n  ${kb(total).padStart(7)} KB  total (${rows.length} files)${budget}\n`)
  if (first.budget && total > BUDGET_KB * 1000) {
    leaks.push(`${first.name}: ${kb(total)} KB, over ${BUDGET_KB} KB`)
  }
  for (const file of files.filter((f) => f.endsWith('.js'))) {
    for (const source of sourcesOf(file)) {
      const hit = NOT_IN_FIRST_LOAD.find((part) => source.includes(part))
      if (hit) leaks.push(`${first.name}: ${file}: ${source.slice(source.indexOf(hit))}`)
    }
  }
}
if (leaks.length > 0) fail(`first loads:\n  ${leaks.join('\n  ')}`)

// Every route's own chunk (what Vite reports as the route's size).
const routes = Object.entries(manifest).filter(([key]) => key.startsWith('src/routes/'))
const heavyRoutes = []
let largest = { key: '', bytes: 0 }
for (const [key, chunk] of routes) {
  const bytes = gzipped(chunk.file)
  if (bytes > largest.bytes) largest = { key, bytes }
  if (bytes > ROUTE_BUDGET_KB * 1000) heavyRoutes.push(`${key}: ${kb(bytes)} KB`)
}
out(`Largest route chunk: ${kb(largest.bytes)} KB (${largest.key}), budget ${ROUTE_BUDGET_KB} KB`)
if (heavyRoutes.length > 0)
  fail(`route chunks over ${ROUTE_BUDGET_KB} KB:\n  ${heavyRoutes.join('\n  ')}`)

// The customer app's maps, spreadsheet reader, offline store and zip: never in the console.
const CUSTOMER_LIBRARIES = [
  'node_modules/leaflet',
  'read-excel-file',
  'node_modules/idb/',
  'fflate',
]
const strays = new Set()
for (const chunk of Object.values(manifest)) {
  if (!chunk.file.endsWith('.js')) continue
  for (const source of sourcesOf(chunk.file)) {
    const hit = CUSTOMER_LIBRARIES.find((part) => source.includes(part))
    if (hit) strays.add(`${chunk.file}: ${source.slice(source.indexOf(hit))}`)
  }
}
if (strays.size > 0)
  fail(`customer-app libraries in the admin build:\n  ${[...strays].join('\n  ')}`)
out('Customer-app libraries in the admin build: none')
