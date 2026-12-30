// Writes the service worker's precache list into dist/sw.js (decision 0031). Run after both
// builds: `vite build` (the app, with its manifest) and `vite build -c vite.sw.config.ts`.
// Fails when the diary form's or the receive form's closure, or the app shell, is missing, so an
// offline start can never ship half-cached. Pass another build folder as the argument.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { chunkClosure, keysFor } from './chunk-closure.mjs'

const out = (text) => process.stdout.write(`${text}\n`)
const fail = (text) => {
  process.stderr.write(`sw-precache: ${text}\n`)
  process.exit(1)
}
const dist = process.argv[2]
  ? join(process.cwd(), process.argv[2])
  : join(import.meta.dirname, '..', 'dist')
const manifest = JSON.parse(readFileSync(join(dist, '.vite', 'manifest.json'), 'utf8'))

// The shell and Home (what any start needs), then the diary form and the receive form (slice 4)
// and what they open offline:
// the outbox chip and queue sheet, the offline start, the sync runtime and the toasts, and the
// shell's lazy parts that mount on every page (the desktop sidebar's resizer; the worker's own
// registration). A lazy part missing offline fails the whole page, so each one the form's page
// mounts by itself belongs here. The offline page for every other address is in the shell
// already. Signing in needs a signal, so its dialog isn't kept.
const REQUIRED = [
  'index.html',
  // Every page but Home's first paint needs the whole app's stylesheet (vite.config.ts, FULL_CSS).
  'src/styles/full.css',
  'src/routes/_app.tsx',
  'src/routes/_app/_shell.tsx',
  'src/routes/_app/_shell/index.tsx',
  'src/routes/_app/_shell/diary.tsx',
  'src/routes/_app/_shell/diary/new.tsx',
  'src/routes/_app/_shell/goods.new.tsx',
  'src/features/site-diary/offline/offline-boot.ts',
  'src/features/site-diary/chip/outbox-chip.tsx',
  'src/features/site-diary/chip/queue-sheet.tsx',
  'src/features/site-diary/boot.ts',
  'src/features/site-diary/runtime.ts',
  'src/features/site-diary/sw-register.ts',
  'src/components/shell/sidebar-resizer.tsx',
]
const OPTIONAL = ['src/components/ui/sonner.tsx']

const roots = []
for (const source of REQUIRED) {
  const keys = keysFor(manifest, source)
  if (keys.length === 0) fail(`"${source}" is not in the manifest. Did it move? Update REQUIRED.`)
  roots.push(...keys)
}
for (const source of OPTIONAL) roots.push(...keysFor(manifest, source))

const files = new Set(chunkClosure(manifest, roots).keys())
const assets = readdirSync(join(dist, 'assets'))
// The photo worker is its own file, outside the manifest's import graph.
for (const name of assets.filter((n) => /^photo-worker-.*\.js$/.test(n)))
  files.add(`assets/${name}`)
// The main font weight (Inter, Latin); other subsets download when a page needs them.
const font = assets.find((n) => /^inter-latin-wght-normal-.*\.woff2$/.test(n))
if (font) files.add(`assets/${font}`)

const list = [...files].sort().map((file) => `/${file}`)
const swPath = join(dist, 'sw.js')
const worker = readFileSync(swPath, 'utf8').replace(/^self\.__PRECACHE__=.*\n/, '')
// The version hashes what is cached, not just the names: index.html (never hashed by name), every
// precached file and the worker itself. Any change, even under the same name, is a new version.
const hash = createHash('sha256')
for (const file of ['/index.html', ...list]) {
  hash.update(`${file}\n`)
  hash.update(readFileSync(join(dist, file)))
}
hash.update(worker)
const version = hash.digest('hex').slice(0, 12)
writeFileSync(swPath, `self.__PRECACHE__=${JSON.stringify({ version, files: list })};\n${worker}`)

const gz = list.reduce((n, f) => {
  const path = join(dist, f)
  return n + (f.endsWith('.woff2') ? statSync(path).size : gzipSync(readFileSync(path)).length)
}, 0)
out(`sw-precache: ${list.length} files, ${(gz / 1000).toFixed(1)} KB gzipped, version ${version}`)
