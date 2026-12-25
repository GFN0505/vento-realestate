import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import react from '@vitejs/plugin-react'
import { build, defineConfig, type Plugin } from 'vite'

const apiUrl = process.env.VITE_API_PROXY ?? 'http://localhost:3000'

/*
 * Vite lists, beside every dynamic import, all the chunks the imported one needs, so the browser
 * can fetch them in parallel. It leaves in the chunks the importing chunk already loaded through
 * its own static imports (React, the router, the query client…), which can't be fetched again.
 * Dropping those changes nothing at run time and keeps a few KB of file lists out of the first
 * load. The plugin reads the static import graph just before Vite writes those lists.
 */
const loadedWith = new Map<string, Set<string>>()

/*
 * The entry lists, for each of ~150 lazy route and Home chunks, every file to fetch alongside it.
 * With hashed names that table was ~9 KB gzipped of Home's first load, almost all of it for
 * screens the visitor may never open. Screens a visitor meets first (the shell, Home and its
 * modules' panels, sign-in and the other auth pages, onboarding and two-step setup) keep their
 * full lists; every other route from the entry gets none. Its scripts are found one step later,
 * when the chunk loads: a visited page's second download, not a heavier first page. (Vite adds
 * a chunk's stylesheets itself, after this hook, so styles still arrive with the code.) Lists
 * inside lazy chunks (a page's own sheets) are left alone.
 */
const entryFiles = new Set<string>()
const firstScreens = new Set<string>()
const FIRST_SCREEN = [
  'routes/(?:_app|_auth)\\.tsx',
  'routes/_app/_shell(?:/index)?\\.tsx',
  'routes/_auth/[^/]+\\.tsx',
  // Where `_app.tsx` sends someone right after sign-in.
  'routes/_app/(?:onboarding|two-step\\.setup)\\.tsx',
  // Home's panels per module, the Needs-attention queue and the number icons.
  'features/[^/]+/home/',
  'features/shell/(?:attention/|kpi-glyphs)',
  'packages/ui/src/ui/sonner',
].map((part) => new RegExp(part))

/*
 * The app shell's own files (top bar, sidebar, switchers, shortcuts), merged into one file to save
 * the small files' gzip overhead. Only files that no sign-in or Home-only code needs on its own:
 * the leaves pages outside the shell also use live in SHELL_COMMON_FILES, and Home's page parts
 * stay in Home's route chunk, so neither drags the other in (bundle-check guards both).
 */
const SHELL_FILES = [
  'components/shell/(?:app-shell|top-bar|sidebar|sidebar-nav|mobile-tabs|nav-sheet|search-button|entity-switcher|organization-switcher|user-menu|two-step-banner|preview-banner)\\.tsx',
  'features/shell/(?:use-shortcuts|use-shell-sync|shortcuts)\\.ts',
  'features/availability/use-availability-sync\\.ts',
].map((part) => new RegExp(part))
// Shell leaves that pages outside the shell use too: sign-out (from onboarding and two-step setup)
// clears recent pages, and the signed-out 404 reads shell-ui. Kept apart so those never download
// the whole shell, and the shell still gets them in one file. (The console used them too until it
// became its own app, decision 0067; folding them into SHELL_FILES saves ~1.6 KB on Home but drags
// the shell into those pages. Measured 24 Dec 2026, left as is.)
const SHELL_COMMON_FILES = [
  'components/shell/approvals-count\\.tsx',
  'features/shell/(?:shell-ui|recent-pages|use-page-title)\\.ts',
  // The same, from @vento/ui: the banner, the sidebar row's look, focus handling and small leaves
  // both signed-in shells import.
  'packages/ui/src/shell/(?:offline-banner\\.tsx|sidebar-row\\.ts|use-route-focus\\.ts)',
  'packages/ui/src/(?:components/avatar|ui/badge|ui/kbd|ui/lazy-menu)\\.tsx',
  'packages/ui/src/lib/(?:theme|platform)\\.ts',
].map((part) => new RegExp(part))
const SHELL_COMMON_TEST = new RegExp(SHELL_COMMON_FILES.map((re) => re.source).join('|'))
const SHELL_TEST = new RegExp(SHELL_FILES.map((re) => re.source).join('|'))

/** Fails the build when a pattern above matches no module: a rename would silently drop it. */
function requireMatches(label: string, patterns: RegExp[], ids: string[]) {
  const dead = patterns.filter((re) => !ids.some((id) => re.test(id)))
  if (dead.length > 0)
    throw new Error(`${label}: no module matches ${dead.map((re) => re.source).join(', ')}`)
}
function skipLoadedPreloads(): Plugin {
  return {
    name: 'vento:skip-loaded-preloads',
    apply: 'build',
    generateBundle(_, bundle) {
      loadedWith.clear()
      entryFiles.clear()
      firstScreens.clear()
      const facades: string[] = []
      const modules: string[] = []
      for (const [file, chunk] of Object.entries(bundle)) {
        if (chunk.type !== 'chunk') continue
        if (chunk.isEntry) entryFiles.add(file)
        const source = chunk.facadeModuleId?.replaceAll('\\', '/')
        if (source) facades.push(source)
        if (source && FIRST_SCREEN.some((re) => re.test(source))) firstScreens.add(file)
        for (const id of chunk.moduleIds) modules.push(id.replaceAll('\\', '/'))
      }
      requireMatches('FIRST_SCREEN', FIRST_SCREEN, facades)
      requireMatches('SHELL_FILES', SHELL_FILES, modules)
      requireMatches('SHELL_COMMON_FILES', SHELL_COMMON_FILES, modules)
      const closure = (file: string, seen: Set<string>) => {
        const chunk = bundle[file]
        if (seen.has(file) || chunk?.type !== 'chunk') return seen
        seen.add(file)
        for (const next of chunk.imports) closure(next, seen)
        return seen
      }
      for (const file of Object.keys(bundle)) loadedWith.set(file, closure(file, new Set()))
    },
  }
}

/**
 * In development the API's /apply page asks for /apply.js at this origin: built on request from
 * vite.apply.config.ts (a second or so), the same IIFE production serves. Never in a build.
 */
function devApplyScript(): Plugin {
  return {
    name: 'vento:dev-apply-script',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/apply.js', async (_req, res) => {
        const out = await build({
          configFile: 'vite.apply.config.ts',
          logLevel: 'warn',
          build: { write: false, minify: false },
        })
        const chunk = (Array.isArray(out) ? out : [out])
          .flatMap((o) => ('output' in o ? o.output : []))
          .find((f) => f.type === 'chunk')
        res.setHeader('Content-Type', 'text/javascript; charset=utf-8')
        res.setHeader('Cache-Control', 'no-store')
        res.end(chunk && chunk.type === 'chunk' ? chunk.code : '')
      })
    },
  }
}

export default defineConfig({
  // The router plugin must run before React so route files are code-split.
  plugins: [
    tanstackRouter({ target: 'react', autoCodeSplitting: true }),
    react(),
    tailwindcss(),
    skipLoadedPreloads(),
    devApplyScript(),
  ],
  resolve: { tsconfigPaths: true },
  // The e2e dev server gets its own dependency cache, so it never re-optimises (and reloads)
  // under a developer's `pnpm dev` running at the same time.
  cacheDir: process.env.VITE_CACHE_DIR ?? 'node_modules/.vite',
  build: {
    manifest: true,
    modulePreload: {
      resolveDependencies: (file, deps, { hostId }) => {
        const loaded = loadedWith.get(hostId)
        const fresh = loaded ? deps.filter((dep) => !loaded.has(dep)) : deps
        if (!entryFiles.has(hostId)) return fresh
        return firstScreens.has(file) ? fresh : []
      },
    },
    rollupOptions: {
      output: {
        codeSplitting: {
          // Everything the entry imports statically goes in the entry's own file. Every page
          // loads all of it before anything else, so nothing extra downloads anywhere; without
          // this the bundler cut it into ~20 small files (React, router hooks, the query client,
          // the preload helper…), each paying gzip's per-file overhead on the first load.
          // Packages go first into their own file: they change only when a dependency does, so
          // its hash survives a deploy and a returning visitor's browser keeps it cached.
          groups: [
            { name: 'vendor', test: /[\\/]node_modules[\\/]/, tags: ['$initial'], priority: 2 },
            { name: 'index', tags: ['$initial'], priority: 1 },
            // The app shell's own files (see SHELL_FILES). Every signed-in page loads them before
            // it paints, so one file saves the small files' gzip overhead. Named files only:
            // anything lazy (the ⌘K palette, menus, dialogs) or shared with sign-in must stay out.
            {
              name: 'shell-common',
              test: SHELL_COMMON_TEST,
              priority: 0,
              includeDependenciesRecursively: false,
            },
            {
              name: 'shell',
              test: SHELL_TEST,
              priority: 0,
              includeDependenciesRecursively: false,
            },
          ],
        },
      },
      treeshake: {
        // @vento/shared only declares schemas and constants. Saying so lets a screen that needs
        // one error code skip zod and decimal.js (about 70 KB gzipped) from the shared barrel.
        moduleSideEffects: (id) => !/[\\/]packages[\\/]shared[\\/]/.test(id),
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    // Same origin in development: no CORS, and auth cookies just work. The string form rewrites
    // Host to the API's own; the API reads any host other than ADMIN_ORIGIN's as the customer
    // surface, which this is (decision 0067). The admin app's proxy keeps Host (apps/admin).
    // /p is the public price sheet and /apply the application form, both drawn by the API
    // (decisions 0044 and 0046); /apply.js is this app's (devApplyScript).
    proxy: { '/rpc': apiUrl, '/api': apiUrl, '/health': apiUrl, '/p/': apiUrl, '/apply/': apiUrl },
  },
})
