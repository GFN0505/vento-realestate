import { defineConfig, devices } from '@playwright/test'

const isCI = Boolean(process.env.CI)
// The service worker only registers in a production build, so the offline specs need the built
// web app. CI always serves it; locally, E2E_BUILD=1 (after `pnpm --filter @vento/web build`)
// serves it from `vite preview` while the API still runs from source. Default local runs are
// unchanged.
const serveBuild = isCI || Boolean(process.env.E2E_BUILD)

// Locally, e2e uses its own database so test accounts never land in development data.
// The servers, fixtures and global setup all inherit this. CI sets DATABASE_URL itself.
if (!isCI) {
  process.env.DATABASE_URL =
    process.env.E2E_DATABASE_URL ?? 'postgres://vento:vento@localhost:5432/vento_e2e'
}

// Locally, e2e starts its own API and web server on separate ports, so it never meets the
// rate limits of a running `pnpm dev` and never shares its sessions. CI uses the usual ports.
// E2E_API_PORT and E2E_WEB_PORT override both, e.g. to run CI mode next to `pnpm dev`.
const apiPort = Number(process.env.E2E_API_PORT) || (isCI ? 3000 : 3193)
const webPort = Number(process.env.E2E_WEB_PORT) || (isCI ? 5173 : 5193)
const webOrigin = `http://localhost:${webPort}`
// The console's own host (decision 0067), served by apps/admin; the API tells the two surfaces
// apart by it. Never the same port as the web app. Specs under e2e/admin/ run against it.
const adminPort = Number(process.env.E2E_ADMIN_PORT) || (isCI ? 5174 : 5184)
const adminOrigin = `http://localhost:${adminPort}`
// For specs that cross hosts (e2e/admin/hosts.spec.ts and the admin specs' customer steps).
process.env.E2E_WEB_ORIGIN = webOrigin
process.env.E2E_ADMIN_ORIGIN = adminOrigin
// The fixture commands (support/fixtures.ts) inherit this environment and write links (staff
// invitations) with the API's own origin rules, so they must name the same hosts as the API.
process.env.WEB_ORIGIN = webOrigin
process.env.ADMIN_ORIGIN = adminOrigin
const apiUrl = `http://localhost:${apiPort}`

// Specs sign in many times from one IP, so per-IP limits are off. The dev mail
// transport writes the emails (EMAIL_DEV_DIR, default .mail/) that specs read codes from.
const apiEnv = {
  PORT: String(apiPort),
  WEB_ORIGIN: webOrigin,
  ADMIN_ORIGIN: adminOrigin,
  AUTH_RATE_LIMIT: 'off',
  EMAIL_TRANSPORT: 'dev',
  // Availability is read from a snapshot the API reloads on a timer; the default is 10 seconds.
  // One second (the lowest allowed) keeps override specs quick without changing the code path.
  FEATURE_SNAPSHOT_REFRESH_SECONDS: '1',
  // Map tiles from a host that never resolves: every spec answers them itself (stub-tiles.ts),
  // so no test calls a tile provider, and the street map, attribution and failures are testable.
  MAP_TILES_LIGHT_URL: 'https://tiles.e2e.invalid/light/{z}/{x}/{y}.png',
  MAP_TILES_DARK_URL: 'https://tiles.e2e.invalid/dark/{z}/{x}/{y}.png',
  MAP_TILES_ATTRIBUTION: '© E2E test tiles © OpenStreetMap contributors',
  // Specs may set a request's clock with x-vento-test-now (reminders' quiet hours in Lagos); the
  // API refuses this flag in production and against a database that isn't local.
  TEST_CLOCK_HEADER: 'on',
}

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/support/global-setup.ts',
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 2 : 0,
  reporter: isCI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: webOrigin,
    trace: 'on-first-retry',
  },
  projects: [
    { name: 'desktop', testIgnore: /e2e\/admin\//, use: { ...devices['Desktop Chrome'] } },
    // Site and sales users work on mid-range Android phones.
    { name: 'mobile', testIgnore: /e2e\/admin\//, use: { ...devices['Pixel 7'] } },
    // The Vento Real Estate console, on its own host. Staff use it on phones too (J-ADM).
    {
      name: 'admin-desktop',
      testMatch: /e2e\/admin\//,
      use: { ...devices['Desktop Chrome'], baseURL: adminOrigin },
    },
    {
      name: 'admin-mobile',
      testMatch: /e2e\/admin\//,
      use: { ...devices['Pixel 7'], baseURL: adminOrigin },
    },
  ],
  // Locally: dev servers on the e2e ports. In CI: the production builds from `pnpm build`, so
  // the bundled API and static web app are what gets tested.
  webServer: [
    {
      // Locally without watch mode, so edits elsewhere don't restart the API mid-run.
      command: isCI
        ? 'pnpm --filter @vento/api start'
        : // Create and migrate the e2e database first (servers start before any setup hook).
          'pnpm --filter @vento/api exec tsx src/test/e2e-db.ts && pnpm --filter @vento/api exec tsx src/index.ts',
      url: `${apiUrl}/health`,
      reuseExistingServer: !isCI,
      env: apiEnv,
      timeout: 60_000,
    },
    {
      // `vite preview` reuses the dev proxy settings, so /rpc still reaches the API.
      command: serveBuild
        ? `pnpm --filter @vento/web preview --port ${webPort} --strictPort`
        : `pnpm --filter @vento/web dev --port ${webPort} --strictPort`,
      url: webOrigin,
      reuseExistingServer: !isCI,
      env: { VITE_API_PROXY: apiUrl, VITE_CACHE_DIR: 'node_modules/.vite-e2e' },
      timeout: 60_000,
    },
    {
      // The admin app keeps the Host header on its proxy, so the API sees this port's host and
      // serves the console surface (apps/admin/vite.config.ts).
      command: serveBuild
        ? `pnpm --filter @vento/admin preview --port ${adminPort} --strictPort`
        : `pnpm --filter @vento/admin dev --port ${adminPort} --strictPort`,
      url: adminOrigin,
      reuseExistingServer: !isCI,
      env: { VITE_API_PROXY: apiUrl, VITE_CACHE_DIR: 'node_modules/.vite-e2e' },
      timeout: 60_000,
    },
  ],
})
