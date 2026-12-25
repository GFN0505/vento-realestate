import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    include: ['src/**/*.test.ts'],
    setupFiles: ['./src/test/setup-env.ts'],
    globalSetup: ['./src/test/global-setup.ts'],
    // Service tests run against real Postgres; on a busy CI runner the 5 s default
    // times out tests that pass in 1–2 s locally.
    testTimeout: 30_000,
  },
})
