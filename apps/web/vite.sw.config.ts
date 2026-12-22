import { defineConfig } from 'vite'

// The service worker's own build (decision 0031): one classic script, `sw.js`, at the site root
// beside index.html, so its scope is the whole app. No plugin: scripts/sw-precache.mjs then
// prepends the precache list read from the app build's manifest.
export default defineConfig({
  publicDir: false,
  build: {
    outDir: process.env.SW_OUT_DIR ?? 'dist',
    emptyOutDir: false,
    copyPublicDir: false,
    lib: {
      entry: 'src/sw/sw.ts',
      formats: ['iife'],
      name: 'ventoServiceWorker',
      fileName: () => 'sw.js',
    },
  },
})
