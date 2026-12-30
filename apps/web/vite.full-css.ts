import { resolve } from 'node:path'
import type { Plugin } from 'vite'
import { FULL_CSS, HOME_PARTS, HOME_ROUTE_IDS, NO_STYLES } from './scripts/home-styles.mjs'

/*
 * Two stylesheets. index.html links src/styles.css, which has only the utilities of Home: its first
 * load and the lazy parts it shows by itself (scripts/home-styles.mjs). Everything else (any other
 * screen, a sheet, a menu, a dialog) also needs src/styles/full.css, the whole app's stylesheet:
 * - every dynamic import made from Home's code lists it (`fullCssFor`, from vite.config.ts's
 *   preload hook), so Vite's preload loads it and waits before the import resolves; anything
 *   those downloads import later already has it;
 * - index.html prefetches it, and on any address but Home's starts it at once (`htmlPlugin`);
 * - a failed download is tried again while the screen waits (`retryFailedStyles`).
 * full.css repeats every rule of styles.css in the same order and loads later, so the page looks
 * as with one sheet. Both are Tailwind's layers (theme, base, components, utilities); a page's own
 * unlayered CSS (Leaflet's) still beats them, as before. bundle-check proves all of this.
 */

const root = import.meta.dirname
const normal = (id: string) => id.replaceAll('\\', '/')
let fullCssFile: string | undefined
let currentBundle: Record<string, { type: string; originalFileNames?: string[] }> = {}
/** Home's first load, HOME_PARTS and NO_STYLES with what they import: they never wait. */
const homeFiles = new Set<string>()

/** full.css's file name. Vite emits it after `homeStyles` runs, before the preload lists. */
function fullCss() {
  fullCssFile ??= Object.entries(currentBundle).find(
    ([, item]) => item.type === 'asset' && item.originalFileNames?.includes(FULL_CSS),
  )?.[0]
  if (!fullCssFile) throw new Error(`no stylesheet built from ${FULL_CSS}`)
  return fullCssFile
}

/** For the preload hook: what a dynamic import of `file` from `hostId` must also load. */
export function fullCssFor(hostId: string, file: string): string[] {
  return homeFiles.has(hostId) && !homeFiles.has(file) ? [fullCss()] : []
}

/** Works out `homeFiles`. A normal plugin, so it runs before Vite asks for preload lists. */
function homeStyles(): Plugin {
  return {
    name: 'vento:home-styles',
    apply: 'build',
    generateBundle(_, bundle) {
      homeFiles.clear()
      fullCssFile = undefined
      currentBundle = bundle
      const chunkOf = new Map<string, string>()
      const roots: string[] = []
      for (const [file, chunk] of Object.entries(bundle)) {
        if (chunk.type !== 'chunk') continue
        for (const id of chunk.moduleIds) chunkOf.set(normal(id), file)
        if (chunk.isEntry && chunk.facadeModuleId?.endsWith('.html')) roots.push(file)
      }
      for (const key of [...HOME_ROUTE_IDS, ...HOME_PARTS, ...NO_STYLES]) {
        const file = chunkOf.get(normal(resolve(root, key)))
        if (!file) throw new Error(`scripts/home-styles.mjs: no chunk has ${key}. Did it move?`)
        roots.push(file)
      }
      const visit = (file: string) => {
        const chunk = bundle[file]
        if (homeFiles.has(file) || chunk?.type !== 'chunk') return
        homeFiles.add(file)
        for (const next of chunk.imports) visit(next)
      }
      for (const file of roots) visit(file)
    },
  }
}

/**
 * index.html: a prefetch of full.css for Home, and on any other address a download started at
 * once (a deep link, sign-in, the console). It arrives as a preload and becomes a stylesheet
 * when loaded, so Vite's preload never mistakes a half-loaded or failed sheet for a loaded one.
 */
function htmlPlugin(): Plugin {
  return {
    name: 'vento:full-css-html',
    apply: 'build',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        const html = bundle['index.html']
        if (html?.type !== 'asset' || typeof html.source !== 'string')
          throw new Error('vento:full-css-html: no index.html in the build')
        const href = `/${fullCss()}`
        const tags = [
          `<link rel="prefetch" as="style" crossorigin href="${href}">`,
          `<script>if(location.pathname!=='/'){const l=document.createElement('link');l.rel='preload';l.as='style';l.crossOrigin='';l.href='${href}';l.onload=()=>{l.rel='stylesheet'};l.onerror=()=>l.remove();document.head.append(l)}</script>`,
        ]
        html.source = html.source.replace('</head>', `  ${tags.join('\n    ')}\n  </head>`)
      },
    },
  }
}

/**
 * Vite's preload, made to wait for a stylesheet that failed to download (src/lib/full-styles.ts).
 * Vite also remembers every stylesheet it has tried, failed ones too, and never tries them again;
 * here it remembers only downloads in flight. A loaded sheet is still found by its <link>.
 */
function retryFailedStyles(): Plugin {
  const helper = '\0vite/preload-helper.js'
  const remembered = 'if (href in seen) return seen[href];'
  const exported = 'export const __vitePreload = '
  const retry = resolve(root, 'src/lib/full-styles.ts')
  return {
    name: 'vento:retry-failed-styles',
    apply: 'build',
    transform(code, id) {
      if (id !== helper) return
      if (!code.includes(remembered) || !code.includes(exported))
        throw new Error("vento:retry-failed-styles: Vite's preload helper changed; check it")
      return [
        `import { withStylesheetRetry } from ${JSON.stringify(retry)};`,
        code
          .replace(remembered, 'if (seen[href]) return seen[href];')
          .replace(exported, 'const preloadOnce_ = '),
        `${exported}(base, deps, importer) => withStylesheetRetry(() => preloadOnce_(base, deps, importer));`,
      ].join('\n')
    },
  }
}

/** In development both sheets load with main.tsx, before the first render. */
function devBothSheets(): Plugin {
  return {
    name: 'vento:dev-full-css',
    apply: 'serve',
    // Before the React plugin rewrites the file.
    enforce: 'pre',
    transform(code, id) {
      if (!normal(id).endsWith('/src/main.tsx')) return
      const line = "import './styles.css'"
      if (!code.includes(line)) throw new Error(`vento:dev-full-css: main.tsx lost "${line}"`)
      return code.replace(line, `${line}\nimport './styles/full.css'`)
    },
  }
}

export const fullStylesheet = (): Plugin[] => [
  homeStyles(),
  htmlPlugin(),
  retryFailedStyles(),
  devBothSheets(),
]
export { FULL_CSS }
