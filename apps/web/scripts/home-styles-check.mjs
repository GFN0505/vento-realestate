// bundle-check's part for the two stylesheets (vite.full-css.ts). Returns problems, or [] when:
// 1. the first-paint sheet and full.css look like one (css-split-check.mjs) for all of Home's
//    code: its first load, HOME_PARTS and NO_STYLES (scripts/home-styles.mjs);
// 2. every chunk of that code has a sourcemap (the class check reads through them);
// 3. the entry's preload lists prove the build hook ran: every lazy route outside Home lists
//    full.css, and Home's own route chunks don't.
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { chunkClosure } from './chunk-closure.mjs'
import { checkCssSplit, codeFrom } from './css-split-check.mjs'
import { FULL_CSS, HOME_PARTS, HOME_ROUTE_IDS, NO_STYLES } from './home-styles.mjs'

const webRoot = join(import.meta.dirname, '..')
// The bundler's runtime and Vite's preload helper hold none of our sources, and have no map.
const NO_MAP = /rolldown-runtime|preload-helper/
// Screens' code only: libraries, the shared schemas and cn's class tables hold words like
// "static" and "inline", not classes.
const isScreenCode = (source) =>
  !/node_modules|packages\/shared\/|packages\/ui\/src\/lib\/utils\.ts$/.test(source)

export function checkHomeStyles({ dist, manifest, firstLoadFiles }) {
  const problems = []
  const read = (file) => readFileSync(join(dist, file), 'utf8')
  const keyOfFile = new Map(Object.entries(manifest).map(([key, entry]) => [entry.file, key]))
  const fullCssFile = manifest[FULL_CSS]?.file
  if (!fullCssFile) return { problems: [`no ${FULL_CSS} in the manifest`] }

  // A listed source's chunk: its own manifest key, or the shared chunk its code landed in.
  const chunkKeyOf = (source) => {
    if (manifest[source]) return source
    const wanted = resolve(webRoot, source)
    for (const [key, entry] of Object.entries(manifest)) {
      if (!entry.file.endsWith('.js') || !existsSync(join(dist, `${entry.file}.map`))) continue
      const map = JSON.parse(read(`${entry.file}.map`))
      const base = dirname(join(dist, entry.file))
      if (map.sources.some((s) => resolve(base, s) === wanted)) return key
    }
    return null
  }
  const partKeys = []
  for (const source of [...HOME_PARTS, ...NO_STYLES]) {
    const key = chunkKeyOf(source)
    if (key) partKeys.push(key)
    else problems.push(`${source} (scripts/home-styles.mjs) is in no chunk. Did it move?`)
  }
  const homeCode = new Set([...firstLoadFiles, ...chunkClosure(manifest, partKeys).keys()])

  const code = []
  for (const file of homeCode) {
    if (!file.endsWith('.js')) continue
    if (!existsSync(join(dist, `${file}.map`))) {
      if (!NO_MAP.test(file)) problems.push(`${file} has no sourcemap`)
      continue
    }
    code.push(codeFrom(read(file), JSON.parse(read(`${file}.map`)), isScreenCode))
  }
  problems.push(
    ...checkCssSplit({
      // An upload's status (lib/upload), not tw-animate's `paused`.
      words: ['paused'],
      firstPaintCss: [...firstLoadFiles]
        .filter((file) => file.endsWith('.css'))
        .map(read)
        .join('\n'),
      fullCss: read(fullCssFile),
      firstLoadCode: code.join('\n'),
    }),
  )
  problems.push(...checkPreloadLists({ read, manifest, keyOfFile, fullCssFile, homeCode }))
  return { problems, fullCssFile }
}

/** Reads the entry's `import("./x.js")` sites and the preload list beside each. */
function checkPreloadLists({ read, manifest, keyOfFile, fullCssFile, homeCode }) {
  const entry = read(manifest['index.html'].file)
  const list = entry.match(/m\.f=(\[[^\]]*\])/)?.[1]
  if (!list) return ['the entry has no __vite__mapDeps list: did Vite change its output?']
  const files = JSON.parse(list)
  const full = files.indexOf(fullCssFile)
  const sites = [...entry.matchAll(/import\([`"']\.\/([^`"']+)[`"']\)/g)]
  const problems = []
  let lazyRoutes = 0
  sites.forEach((site, i) => {
    const key = keyOfFile.get(`assets/${site[1]}`)
    if (!key?.includes('?tsr-split=')) return
    const segment = entry.slice(site.index, sites[i + 1]?.index ?? entry.length)
    const deps = segment.match(/__vite__mapDeps\(\[([\d,]*)\]\)/)?.[1]
    const listsFull = deps?.split(',').map(Number).includes(full) ?? false
    const home = HOME_ROUTE_IDS.includes(key) || homeCode.has(manifest[key].file)
    if (home && listsFull) problems.push(`${key} is Home's but waits for full.css`)
    if (!home) {
      lazyRoutes++
      if (!listsFull) problems.push(`${key} doesn't list full.css in its preload`)
    }
  })
  if (lazyRoutes === 0) problems.push('found no lazy route imports in the entry: check the parser')
  return problems
}
