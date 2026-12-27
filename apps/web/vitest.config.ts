import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  resolve: { tsconfigPaths: true },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['./src/test/setup.ts'],
    // CI runs web beside the API suites, where a user-event test that takes
    // 300 ms alone can stall past vitest's 5 s default; a real hang still fails.
    testTimeout: 20_000,
  },
})
