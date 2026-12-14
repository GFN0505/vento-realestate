import { defineConfig } from 'vite'

// The public application form's script (decision 0046): one classic script, `apply.js`, at the
// site root. The API's page loads it with a plain <script src="/apply.js"> before the form (no
// module, no hash: the page is drawn by the API, which can't know a hashed name), so it is served
// with a short cache (RUNBOOK). No React, no zod, no decimal.js: ≤ 12 KB gzipped (bundle-check).
export default defineConfig({
  publicDir: false,
  resolve: { tsconfigPaths: true },
  build: {
    outDir: process.env.APPLY_OUT_DIR ?? 'dist',
    emptyOutDir: false,
    copyPublicDir: false,
    lib: {
      entry: 'src/apply/main.ts',
      formats: ['iife'],
      name: 'ventoApply',
      fileName: () => 'apply.js',
    },
    rollupOptions: {
      treeshake: {
        // As in the app build: @vento/shared only declares, so the checks come without zod.
        moduleSideEffects: (id) => !/[\\/]packages[\\/]shared[\\/]/.test(id),
      },
    },
  },
})
