import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type ProxyOptions } from 'vite'

const apiUrl = process.env.VITE_API_PROXY ?? 'http://localhost:3000'

/*
 * The API tells its two front doors apart by the Host header (decision 0067): this app's host
 * is the console surface, anything else the customer app. So the proxy must not rewrite Host to
 * the API's own (`changeOrigin: false`, unlike Vite's string shorthand): the API sees
 * `localhost:5174` (or the e2e port), which matches ADMIN_ORIGIN. A production proxy must pass
 * Host through the same way (RUNBOOK, admin host).
 */
const toApi: ProxyOptions = { target: apiUrl, changeOrigin: false }

export default defineConfig({
  // The router plugin must run before React so route files are code-split.
  plugins: [tanstackRouter({ target: 'react', autoCodeSplitting: true }), react(), tailwindcss()],
  resolve: { tsconfigPaths: true },
  // The e2e server gets its own dependency cache, so it never re-optimises (and reloads) under a
  // developer's `pnpm dev` running at the same time.
  cacheDir: process.env.VITE_CACHE_DIR ?? 'node_modules/.vite',
  build: {
    manifest: true,
    rollupOptions: {
      output: {
        codeSplitting: {
          // As in the web app: everything the entry imports statically in one file, packages
          // first in their own (its hash survives a deploy that changes only our code).
          groups: [
            { name: 'vendor', test: /[\\/]node_modules[\\/]/, tags: ['$initial'], priority: 2 },
            { name: 'index', tags: ['$initial'], priority: 1 },
          ],
        },
      },
      treeshake: {
        // @vento/shared only declares schemas and constants (see the web app's config).
        moduleSideEffects: (id) => !/[\\/]packages[\\/]shared[\\/]/.test(id),
      },
    },
  },
  server: {
    port: 5174,
    strictPort: true,
    // Same origin in development: no CORS, and the console's cookies just work. No /p or /apply:
    // the admin host never serves buyers' public pages.
    proxy: { '/rpc': toApi, '/api': toApi, '/health': toApi },
  },
  // `vite preview` (e2e in CI) serves the build; it reuses server.proxy.
  preview: { port: 5174, strictPort: true },
})
