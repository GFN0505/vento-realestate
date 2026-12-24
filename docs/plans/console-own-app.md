# Plan: the Vento Real Estate console becomes its own app on its own host

Branch `claude/admin-app` (at origin/main, ef5a9499). Planning only; nothing in the repo is changed.

## 1. Summary
Today the console is a lazy route tree inside the customer SPA (`apps/web/src/routes/console*`, `features/console/`, 125 files), on the customer origin `realestate.ventoerp.com` (decisions 0021, 0022, 0023). The owner wants it served from its own host (working name `admin.realestate.ventoerp.com`; see Q1). Plan: a new Vite app `apps/admin` (same stack) holding the console, its sign-in, the staff sign-up and My account; a source-only workspace package `packages/ui` (`@vento/ui`) for the UI and personal-account layer both apps use; **one API deploy** answering both hosts, with a per-request **surface** (`app` | `console`) chosen from the Host header. Each surface has its own Better Auth instance over the same identity tables (own cookie prefix, own relying party, static origin), its own `/rpc` router (the console router is not mounted on the customer surface at all), and an account kind that must match the surface. Result: a customer-side XSS can't reach a staff session or a console procedure. Staff passkeys are tied to the admin host. Fresh two-step (0021) works as before, on the admin session. No schema change. Four PRs: two web-only refactors, then API surfaces, then the admin app plus removing the console from web.

Scope check: this is platform plumbing (0015/0021 console), not a customer module. Nothing is added to the ten modules. Network allow-listing the admin host is flagged as an owner question (Q4) and not planned.

## 2. Domain model
No new entities or statuses. The rules this adds:
- **Surface.** Each request is either `app` (customer host) or `console` (admin host). The surface comes from the request Host compared exactly against the hosts of `WEB_ORIGIN` and `ADMIN_ORIGIN`. Any other or missing host counts as `app`, which is the safe default because `app` has no console procedures.
- **Account kind ↔ surface (invariant).** A `staff` account signs in and holds sessions only on `console`; a `customer` account only on `app`. This is enforced at sign-in (password, passkey, two-step verify), in `authed` (a session of the wrong kind is UNAUTHORIZED on that surface) and in the `/api/auth/*` handler (a wrong-kind session is treated as no session, except for sign-out). This works with 0023's fixed `account_kind`. No `sessions.surface` column is needed: the kind already binds a session to a surface, and the cookies differ per host.
- **Console window state machine (0021, unchanged):** `closed → open` (fresh factor ≤ 5 min, or *Confirm it's you*), `open → open` (activity), `open → closed` (15 min idle, 8 h total, revoke, sign-out). It lives on the admin-surface session row as it does now.
- **Staff invitation lifecycle (0023, unchanged):** `pending → accepted | expired | withdrawn`. Only the link host changes.

Ownership: nothing here is organization- or entity-owned. Console data stays platform data (0015).

## 3. Database
**No migration.** The existing columns (`sessions.second_factor_at`, `console_opened_at`, `console_active_at`, `users.account_kind`) and triggers cover everything.

Passkeys: staff passkeys made on `realestate.ventoerp.com` can't be used on the admin host (rpID mismatch). No environment is live yet (RUNBOOK: "before the first customer goes live"), so there's no data migration. Local databases are reseeded. Add a pre-cutover RUNBOOK check, `select count(*) from passkeys p join users u on u.id = p.user_id where u.account_kind = 'staff'`. If the count isn't 0, each super-admin removes those passkeys in My account before cutover and adds them again on the admin host. Two-step by authenticator still works throughout, so nobody is locked out.

## 4. Contract
No new procedures. The changes:
- **Router split (API, not the shared contract):** `appRouter` = the customer contract (no `console`). `consoleSurfaceRouter` = `console.*` plus an explicit allowlist `CONSOLE_SURFACE_PERSONAL` (`account.me`, the personal security/sessions/passkey/two-step procedures that My account and two-step setup use today; take them from the existing `PERSONAL_PROCEDURES`). Calling a customer procedure on the console surface gets the oRPC "not found" response (no such route), and so does calling a console procedure on the app surface.
- `account.me` on the console surface: unchanged shape. `nextStep: 'console'` keeps its meaning. A customer session never reaches it there (UNAUTHORIZED).
- **Sign-in refusals (Better Auth after-hooks, `auth/hooks/sign-in-guard.ts`):** only after the password or passkey has been verified, the just-created session is revoked and the response is 403 with a new code from `AUTH_ERROR_CODES` (shared):
  - `STAFF_ACCOUNT_ELSEWHERE`, "This is a Vento Real Estate staff account. Sign in at admin.realestate.ventoerp.com." (the host comes from `ADMIN_ORIGIN`)
  - `CUSTOMER_ACCOUNT_ELSEWHERE`, "This sign-in is for Vento Real Estate staff. Sign in to your workspace at realestate.ventoerp.com."
  A wrong password keeps today's answer. The inactive-staff answer (same as a wrong password) is unchanged. See Q3.
- Error cases are unchanged: console NOT_FOUND {reason} for the window and two-step, UNAUTHORIZED for an expired session, CONFLICT `platform_refused` / `platform_stale`.

## 5. Permissions
Unchanged: console procedures stay on `superAdmin` / `consoleWindow` (0021), with no module × action and no entity or project limits. Added checks:
- `superAdminMiddleware` also asserts `context.surface === 'console'` (defence in depth, because the router split already guarantees it).
- `authedMiddleware`: the account kind must match the surface, otherwise UNAUTHORIZED.
- CSRF (`lib/csrf.ts#isCrossSite`): compares against the request surface's own origin. `Sec-Fetch-Site: same-site` (admin ↔ app) is refused as today.
- `CONSOLE_PUBLIC_PROCEDURES` (`console.join.get`, `console.join.start`) are public only on the console surface.

## 6. UI
**What moves.** No new screens and no visual change. Every console row in `docs/design/SCREENS.md` §15 keeps its status and gets its new route. The admin app drops the `/console` prefix:

| Screen (SCREENS §15) | Old route (web) | New route (admin host) | Design |
|---|---|---|---|
| Console shell | `/console` layout | `__root` + `_console` layout | pattern (existing) |
| Dashboard | `/console` | `/` | existing |
| Organizations, detail | `/console/organizations[/$id]` | `/organizations[/$id]` | AdminOrgs, AdminOrgDetail |
| Releases, detail | `/console/releases[/$key]` | `/releases[/$key]` | existing |
| Plans, detail | `/console/plans[/$planKey]` | `/plans[/$planKey]` | existing |
| Activity | `/console/activity` | `/activity` | existing |
| Super-admins | `/console/super-admins` | `/super-admins` | existing |
| My account | `/console/account` | `/account` | pattern from SecuritySettings |
| Staff sign-up | `/staff-invitation/$token` (web `_auth`) | `/staff-invitation/$token` | existing |
| *Confirm it's you* | page or dialog | same | pattern |
| Console 404 | `/console/$` | `/$` (root notFound) | existing |

**New rows to add to SCREENS §15** (all patterns, using the existing auth layout with no new design):
- **Staff sign-in** (`/sign-in` on the admin host): email + password, two-step check, passkey. The brand panel reads "Vento Real Estate staff". No sign-up link and no Terms. The `CUSTOMER_ACCOUNT_ELSEWHERE` state names the customer host.
- **Staff forgot / reset password** (`/forgot-password`, `/reset-password`). These are the same components the customer pages use.
- **Staff two-step setup** (`/two-step/setup`), reached through `nextStep: 'two_step_setup'` after a reset. Today staff use the customer `_app/two-step.setup`.
- **Customer sign-in, staff-account state:** an inline FormAlert with the admin host as a link (`STAFF_ACCOUNT_ELSEWHERE`).

**Admin routes and states.** The root `beforeLoad` reads `meQuery`:
- signed out → `/sign-in?redirect=…`
- `two_step_setup` → `/two-step/setup`
- not staff (shouldn't happen) → sign out and show the sign-in page with `CUSTOMER_ACCOUNT_ELSEWHERE`

The loading, empty, error and offline states are the existing console ones (`features/console/ui/list-states.tsx`, `shell/console-route-error`, `console-not-found`). The ui-designer re-checks every moved screen at 375px and in dark mode. Expect no change; the review confirms nothing regressed.

**Reuse.** Everything moves as is. The admin app's `features/` is today's `features/console/*` with `/console` dropped from the paths.

### Shared code (answer to item 1)
The console's imports into non-console web code (direct; a script found 258 files in the transitive closure):
- **UI primitives:** `components/ui/{button,skeleton,field,input,dropdown-menu,switch,sheet,radio-group,dialog,checkbox,badge,label,pending-label}` and what they pull in (`alert, command, input-otp, kbd, select, textarea, tooltip, toaster-outside, sonner`)
- **Generic components:** `components/{status-badge,page-header,empty-state,search-field,filter-chips,native-select,confirm-dialog,avatar,vento-mark}`, `components/errors/{error-state,offline-page,lazy-pages,not-found-page,server-error-page,forbidden-page}`
- **Auth pieces:** `components/auth/{auth-layout,brand-panel,form-alert,password-input,password-rules,new-password-fields,code-input,backup-codes,totp-qr,use-panel-motion}`
- **Shell leaves:** `components/shell/{offline-banner,sidebar-nav (sidebarRow),more-sheet (sheetRow),page-skeleton,theme-segments,theme-icons}`, `features/shell/{use-route-focus,use-page-title}`
- **lib:** `utils, format, theme, connection, error-data, error-copy, api-errors, auth-errors, use-media-query, pointer, passkey-support, chunk-errors, search-params, platform`
- **Personal and API-bound:** `features/account/api` (meQuery, resetForNewSession), `features/preview/use-effective-permissions` (useMe), `features/security/*` (SecurityCards, dialogs, passkey-actions), `features/two-step/*`, `features/settings/security-queries`, `features/auth/use-desktop-autofocus`, `lib/{orpc,auth-client,passkey-client}`
- **Team helpers:** `features/team/{team-pagination,last-active,sheet-frame}`
- **Test helpers:** `test/me`, `test/render-with-me`

Some of these drag in the customer world. `more-sheet.tsx` imports the ⌘K palette and sales, land and procurement commands. `sidebar-nav` imports nav. `use-effective-permissions` pulls in preview roles. In the web build Vite's `SHELL_COMMON_FILES` group and tree-shaking hide this, but a second app would pull the customer shell in. So **duplicating isn't an option**, and **reaching into `apps/web/src` from admin** (tsconfig path fallback) would make admin compile customer code and drift silently.

**Recommendation: one source-only package `packages/ui` (`@vento/ui`)**, built the same way as `@vento/shared` (TS source in `exports`, no build step, `sideEffects: false`, relative imports inside, Tailwind v4 `@source` in each app's CSS). It holds:
- `ui/*` (shadcn primitives)
- `components/*` (generic, errors, auth pieces)
- `shell/*` (leaves only)
- `lib/*` (leaves above)
- `styles/tokens.css` (design tokens, so the two apps can't drift)
- `account/*` (meQuery, useMe, security cards, dialogs, passkey actions, two-step setup, auth client, passkey client, session-expired dialog, query-client factory)
- `test/*` (testMe, renderWithMe; dev only)

The API-bound parts take their oRPC client from a small `VentoClientProvider` (`{ client, orpc }` for the personal procedures). The customer app passes its tab-header client (`lib/orpc.ts` stays in web: the tab organization, availability and organization-change interceptors are customer-only). The admin app passes a plain same-origin client. `authClient` stays origin-relative, so one module serves both.

Before moving `sidebarRow` and `sheetRow`, split them out of `sidebar-nav.tsx` and `more-sheet.tsx` into their own leaf files (`shell/sidebar-row.tsx`, `shell/sheet-row.tsx`) so the package never imports the customer nav or palette.

Smallest sound size: about 90 files moved with `git mv` plus a scripted import rewrite. About 790 web files import at least one of them, but the change is a mechanical find-and-replace and is reviewed as such (the diff shows renames and identical import edits).

## 7. Auth across hosts (answer to item 2)
**Recommendation: separate sign-in, host-only cookies, one API deploy, same paths on each host.**
- **Hosting.** Both hosts reverse-proxy `/rpc`, `/api/auth/*` and `/health` to the same API process (0009 still holds for each host: no CORS, SameSite=Lax first-party cookies). The admin host does **not** proxy `/p/*` or `/apply/*`, and the API also returns 404 for them on the console surface. The proxy must pass the original `Host` through. A separate API path such as `api.admin…` or `/admin-rpc` was rejected: it adds CORS or a path fork for no gain, and the surface still has to be decided server-side.
- **Two Better Auth instances, one identity store.** `createAuth({ db, mailer, surface })` builds:
  - `app` with baseURL `WEB_ORIGIN`, trustedOrigins `[WEB_ORIGIN]`, cookiePrefix `vento`, rpID = WEB host
  - `console` with baseURL `ADMIN_ORIGIN`, trustedOrigins `[ADMIN_ORIGIN]`, cookiePrefix `vento_console`, rpID = admin host
  
  Same tables, hooks and secret. The Hono app picks the instance per request. Better Auth 1.7.28 can do a dynamic `baseURL: { allowedHosts }` with a per-request rpID instead, but then the relying party comes from the request host (plus `trustedProxyHeaders` subtleties). Static per-instance settings keep 0019/0021's rule that the request can't choose its verification target, and `webAuthnSettings(origin)` stays a pure function.
- **Cookies.** Better Auth cookies are host-only (no `crossSubDomainCookies`), `__Secure-` in production, and `vento.*` vs `vento_console.*`. Separate names matter in development because cookies on `localhost` ignore ports. They also mean a cookie tossed from a sibling host never reads as a staff session. The two places that match the cookie name (`app.ts` session-policy regex, `access/middleware.ts` SESSION_COOKIE) become per surface.
- **Why a customer XSS can't ride a staff session:**
  - Staff never sign in on the app host (refused).
  - The admin cookie is host-only on another host.
  - The app surface has no console procedures.
  - `/rpc` refuses `Sec-Fetch-Site: same-site` and a foreign Origin.
  - A wrong-kind session is UNAUTHORIZED.
  - A planted customer cookie on admin gets nothing, because admin wants staff only.
- **Fresh two-step (0021).**
  - `second_factor_at` stamping (`auth/second-factor.ts`, `hooks/two-step-guard.ts`, `hooks/passkey-hooks.ts`) runs on the console instance as it does now.
  - `console.access.passkeyOptions` / `confirm` (`platform/console/access.service.ts`) use `webAuthnSettings(env.ADMIN_ORIGIN)`.
  - `passkey-hooks.ts#webOrigin()` becomes the instance's own origin.
  - Window rules unchanged.
- **Emails and links.**
  - New `consoleUrl(path)` beside `webUrl` (`auth/hooks/deps.ts`) on `ADMIN_ORIGIN`, used by `staffInvitationLink`, every `activityUrl: webUrl('/console/activity')` (becomes `/activity`) in `platform/cli/break-glass.ts`, `platform/cli/superadmin.ts`, `platform/operations/staff-invitations.ts`, `platform/console/super-admins.service.ts` and `auth/hooks/audit-hooks.ts`.
  - Account emails (`securityUrl`, `resetUrl`, `signInUrl` in after-sign-in, passkey-hooks, audit-hooks, verification, two-step-guard, sign-in-guard) choose by the person's account kind: `accountUrl(user, path)`, where staff `/settings/security` becomes `/account`.
  - Password-reset links come from the instance that sends them: the console router's reset uses the console context instance. The CLI (`platform/cli/main.ts#requestPasswordReset`) uses the console instance, because it only resets staff.
- **CSP and headers on the admin static host (RUNBOOK):**
  - `default-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`
  - HSTS
  - `Referrer-Policy: no-referrer`
  - `X-Robots-Tag: noindex`
  - no service worker
  
  It needs no tiles, bucket or blob workers.

## 8. Local dev (answer to item 3)
- Admin dev server on **:5174** (`strictPort`). Local e2e admin on **:5184**. CI e2e uses 5174. None of these clash with 3000, 5173, 3193–3199 or 5193–5199.
- `apps/admin/vite.config.ts`:
  - proxy `/rpc`, `/api`, `/health` to `VITE_API_PROXY ?? http://localhost:3000` with `changeOrigin: false`, so the API sees `Host: localhost:5174` and picks the console surface
  - `@/` → `apps/admin/src`
  - TanStack Router plugin with `autoCodeSplitting`
  - a `vendor` / `index` split like web's
- `pnpm dev` (turbo) starts api, web and admin automatically (`dev` script in `apps/admin/package.json`). Add `ADMIN_ORIGIN` to turbo `dev` and `test` `passThroughEnv`.
- `.env.example` keys, names only:
  - `ADMIN_ORIGIN` (local `http://localhost:5174`, production per Q1)
  - optional `E2E_ADMIN_PORT` (Playwright, not the API)
  - no `VITE_*` key: the web app needs no admin host, because refusals carry it from the server
- `apps/api/src/env.ts`: `ADMIN_ORIGIN: z.url()` is required, must be `https:` in production and must differ from `WEB_ORIGIN` in host. Set it in CI's env for both jobs, in `playwright.config.ts` apiEnv, and in `test/setup-env.ts`.
- Seed output (`db/seed.ts`): print the console as `http://localhost:5174`, and Chika's link through `consoleUrl`.

## 9. The web app after the move (answer to item 4)
- **Remove:**
  - `apps/web/src/routes/console.tsx`, `routes/console/*`, `routes/_auth/staff-invitation.$token.tsx`, `features/console/**`
  - the `console` entries in `features/account/api.ts` paths
  - `'/console'` in the `sw/routing.ts` NEVER list (keep the test in step)
- `/console` on the customer host becomes the ordinary customer 404, which matches 0021's "doesn't exist for anyone else". No redirect in the app. A proxy-level redirect is optional (Q2).
- **`_auth.tsx` nextStep `console`.** A staff session can no longer exist on the app host. Replace the redirect with "sign out, then show sign-in with `STAFF_ACCOUNT_ELSEWHERE`" (defensive). `features/site-diary/offline/session-snapshot.ts` keeps `console: null`.
- **Links from web to console:** none. Customer menus have had no console entry since 0023, so super-admins can't reach the console from the customer app, and they have no customer workspace. The only pointer is the sign-in refusal.
- **Lint guard:** add Biome `noRestrictedImports` for `@vento/shared/console` in `apps/web/biome.json`.
- **Bundle check (web):**
  - drop the "Console" `OTHER_FIRST_LOADS` row
  - turn `features/console/` and `packages/shared/src/console/` into a whole-build forbid: scan every web chunk's sourcemap, not only first load
  - keep the Sign-in row
  - re-justify or fold the console comment on `SHELL_COMMON_FILES` in `vite.config.ts` (leave the grouping for now, follow-up)
- **Bundle check (admin):** move `apps/web/scripts/chunk-closure.mjs` to repo-root `scripts/bundle/chunk-closure.mjs` (shared). `apps/admin/scripts/bundle-check.mjs` checks:
  - the Dashboard first load (`index.html` + `_console` + `index` route) ≤ 200 KB gzip (expected about 120 KB; print it)
  - the Sign-in first load
  - per-route ≤ 80 KB
  - `@simplewebauthn/browser` and `account/security` absent from first load
  - no `leaflet`, `read-excel-file`, `idb` or `fflate` anywhere
  
  The CI check job runs `pnpm --filter @vento/admin bundle:check`.
- **Build outputs:**
  - `apps/admin/dist` (static, `vite build`, no SW, no apply script)
  - `apps/web/dist` unchanged minus the console chunks
  - `apps/api/dist` unchanged
- **e2e.** Keep one Playwright suite in `apps/web/e2e`, as CLAUDE.md says e2e lives there, so fixtures (`support/fixtures.ts`, `support/console.ts`, `support/sql.ts`) stay shared:
  - Rename `e2e/console/` to `e2e/admin/`.
  - Add projects `admin-desktop` and `admin-mobile` (`testMatch: /admin\//`, `baseURL: adminOrigin`). The customer projects get `testIgnore: /admin\//`.
  - Add a third `webServer` (`pnpm --filter @vento/admin preview|dev --port <adminPort> --strictPort`).
  - Specs replace `/console/...` with paths on the admin baseURL.
  - Cross-host specs use explicit URLs: a customer sees 404 at app `/console`; staff are refused on customer sign-in and customers on staff sign-in; the admin cookie isn't sent to the app host; a `/rpc/console/*` call on the app host gets nothing.
  - The "customers never download console code" e2e becomes the web bundle-check whole-build forbid, plus a small spec that the web's asset list has no console chunk.
  - Fixture helpers that call `/rpc` must send the admin Origin.
- **CI and shards.**
  - `ci.yml` keeps the `e2e-plan` job and 14 shards.
  - Playwright shards across all projects, so the ~117 console tests × 2 projects (~234 of ~2,600) spread as they do today. Each shard also boots `vite preview` for admin (seconds).
  - Add `ADMIN_ORIGIN: http://localhost:5174` to both job envs.
  - `pnpm build` (turbo) already builds admin.
  - The gate job is unchanged.
  - After the first green run, re-check the shard durations in the comment (no count change expected).
- **Deploy notes (RUNBOOK §§3, 6, new §).** No hosting is chosen yet. The record states what must hold:
  - Two static sites (web dist → app host, admin dist → admin host), with path routing on both hosts to the one API.
  - `ADMIN_ORIGIN` set on the API.
  - The proxy passes Host. `TRUSTED_IP_HEADER` as today.
  - The admin host gets the headers in §7.
  - No `/p`, `/apply` or `/sw.js` on admin.
  - Cron and CLI still run on the API host, with email links going to admin.
  - Passkey domain section: staff passkeys are bound to the admin host, so don't move it once in use.

## 10. Files (by PR)

### PR 1, extract `@vento/ui` (web only, no behaviour change)
- `packages/ui/package.json`: `@vento/ui`, source exports (`./ui/*`, `./components/*`, `./shell/*`, `./lib/*`, `./styles/*`), peer deps react, radix-ui, cva, clsx, lucide-react, sonner, cmdk, input-otp, `@tanstack/react-router`
- `packages/ui/tsconfig.json`, `packages/ui/vitest.config.ts` (jsdom)
- `packages/ui/src/ui/*`: `git mv` from `apps/web/src/components/ui/*` (tests move with them)
- `packages/ui/src/components/*`: status-badge, page-header, empty-state, search-field, filter-chips, native-select, confirm-dialog, avatar, vento-mark, errors/{error-state,offline-page,not-found-page,server-error-page,forbidden-page,lazy-pages}, auth/{auth-layout,brand-panel,form-alert,password-input,password-rules,new-password-fields,code-input,backup-codes,totp-qr,use-panel-motion}
- `packages/ui/src/shell/`: offline-banner, page-skeleton, theme-segments, theme-icons, sidebar-row (split from `components/shell/sidebar-nav.tsx`), sheet-row (split from `components/shell/more-sheet.tsx`), use-route-focus, use-page-title
- `packages/ui/src/lib/*`: utils, format, theme, connection, error-data, error-copy, api-errors, auth-errors, use-media-query, pointer, passkey-support, chunk-errors, search-params, platform
- `packages/ui/src/styles/tokens.css`: tokens out of `apps/web/src/styles.css`
- `apps/web/package.json`: add `@vento/ui: workspace:*`
- `apps/web/src/styles.css`: `@import '@vento/ui/styles/tokens.css'`, `@source '../../../packages/ui/src'`
- `apps/web/src/**`: import rewrite (script kept in the PR description, not committed)
- `apps/web/vite.config.ts`: `SHELL_COMMON_FILES` patterns updated to the package paths (requireMatches fails loudly otherwise)
- `apps/web/scripts/bundle-check.mjs`: FORBIDDEN/ALLOWED paths updated. Confirm first-load bytes are identical before and after (report the numbers)
- `apps/web/components.json`: shadcn aliases point at the package
- `docs/ARCHITECTURE.md`: layout gains `packages/ui`

### PR 2, personal layer into `@vento/ui/account` (web only)
- `packages/ui/src/account/client-context.tsx`: `VentoClientProvider`, `useVentoClient()` (the personal-procedures client and query utils)
- `packages/ui/src/account/{me-query.ts,use-me.ts,auth-client.ts,passkey-client.ts,query-client.ts,session-expired-dialog.tsx,session-expired.ts}`: from `features/account/api.ts`, `features/preview/use-effective-permissions.ts` (useMe only), `lib/{auth-client,passkey-client,query-client,session-expired}.ts`, `components/session-expired-dialog.tsx`
- `packages/ui/src/account/security/*`: from `features/security/*` (cards, dialogs, passkey-actions, words), reading the client from context. `security-page.tsx` stays in web
- `packages/ui/src/account/two-step/*`: from `features/two-step/*`
- `packages/ui/src/account/sign-in/*`: from `features/auth/{password-step,two-step-check,passkey-sign-in,use-passkey-sign-in,use-sign-in,use-auth-failure,auth-failure-text,use-countdown,use-desktop-autofocus,request-link-form,reset-password-form,who-signed-in}`. `sign-up-form` and `terms-checkbox` stay in web
- `packages/ui/src/team/{pagination.tsx,last-active.ts,sheet-frame.tsx}`: from `features/team/*`
- `packages/ui/src/test/{me.ts,render-with-me.tsx}`: from `apps/web/src/test/*`
- `apps/web/src/main.tsx`: wrap in `VentoClientProvider` with `lib/orpc.ts`'s client
- `apps/web/src/**`: import rewrite
- `apps/web/scripts/bundle-check.mjs`: forbid paths `features/security/` and `lib/passkey-client.ts` become package paths

### PR 3, API surfaces (API only, console still also served on the app host for the transition)
- `apps/api/src/env.ts`: `ADMIN_ORIGIN` (required, https in production, host ≠ WEB_ORIGIN host)
- `apps/api/src/lib/surface.ts`: `surfaceOf(headers): 'app' | 'console'` (exact host match) and `originFor(surface)`
- `apps/api/src/lib/request-scope.ts` (or wherever the scope lives): add `surface`
- `apps/api/src/context.ts`: `surface` on BaseContext. `auth` is the surface's instance
- `apps/api/src/auth/auth.ts`: `createAuth({ …, surface })`: baseURL, trustedOrigins, cookiePrefix, passkey rpID and origin from `webAuthnSettings(originFor(surface))`
- `apps/api/src/auth/webauthn-settings.ts`: callers pass the origin (no `env.WEB_ORIGIN` default)
- `apps/api/src/auth/hooks/deps.ts`: `consoleUrl(path)`, `accountUrl(kind, path)`
- `apps/api/src/auth/hooks/{after-sign-in,passkey-hooks,audit-hooks,verification,two-step-guard,sign-in-guard}.ts`: links by account kind, `webOrigin()` from the instance. The surface/kind sign-in refusal is added but **logs only** (no refusal) until PR 4
- `apps/api/src/access/middleware.ts`: `SESSION_COOKIE` per surface. The kind-surface check exists, off for staff on the app surface until PR 4
- `apps/api/src/access/console-middleware.ts`: `surface === 'console'` assert, off until PR 4
- `apps/api/src/lib/csrf.ts`: `isCrossSite(headers, originFor(surface))`
- `apps/api/src/app.ts`:
  - `auth` is `{ app, console }` (deps can inject both)
  - two `RPCHandler`s (`appRouter`, `consoleSurfaceRouter`). During PR 3 `appRouter` still includes `console`
  - the `/api/auth/*` handler picks the instance and the per-surface cookie regex
  - `/p` and `/apply` 404 on console
- `apps/api/src/router.ts`: export `appRouter`, `consoleSurfaceRouter`, `CONSOLE_SURFACE_PERSONAL`
- `apps/api/src/platform/console/access.service.ts`: `webAuthnSettings(env.ADMIN_ORIGIN)`
- `apps/api/src/platform/console/console.router.ts`: reset link through the console instance
- `apps/api/src/platform/operations/staff-invitations.ts`, `platform/cli/{break-glass,superadmin,main}.ts`, `platform/console/super-admins.service.ts`: `consoleUrl`, console instance for CLI resets
- `apps/api/src/db/seed.ts`: console URLs
- `apps/api/src/test/{setup-env.ts,http-client.ts,router-client.ts,factories.ts}`: `ADMIN_ORIGIN`, a surface option on clients (Host and Origin headers)
- Tests (see §11): `lib/surface.test.ts`, `auth/surfaces.test.ts`, updates to `test/procedure-guard.test.ts` and `platform/console-access.test.ts`
- `.env.example`, `turbo.json`, `.github/workflows/ci.yml` (env `ADMIN_ORIGIN`), `apps/web/playwright.config.ts` (apiEnv `ADMIN_ORIGIN`)
- `docs/RUNBOOK.md` §6 draft and `docs/ARCHITECTURE.md` (Environment, request flow)

### PR 4, `apps/admin` and removing the console from web (the cutover)
- `apps/admin/package.json`: `@vento/admin`, scripts dev, build, preview, typecheck, test, `bundle:check`. Deps are a subset of web's (no leaflet, read-excel-file, idb, fflate, cmdk unless the package needs it)
- `apps/admin/{index.html,tsconfig.json,vite.config.ts,vitest.config.ts,biome.json,components.json}`: `index.html` has `<meta name="robots" content="noindex">` and the title "Vento Real Estate staff"
- `apps/admin/src/{main.tsx,router.tsx,styles.css}`: QueryClient from `@vento/ui/account/query-client`, `VentoClientProvider` with a plain same-origin client, Toaster, theme
- `apps/admin/src/lib/console-client.ts`: from `features/console/api.ts` (proveAndRetry, consoleOrpc); also exports the personal client for the provider
- `apps/admin/src/routes/__root.tsx`, `_console.tsx` (layout, the old `routes/console.tsx` without the notFound gate), `_console/{index,organizations.index,organizations.$organizationId,releases.index,releases.$key,plans.index,plans.$planKey,activity,super-admins,account,$}.tsx`, `_console/-search.ts`: `git mv` from `apps/web/src/routes/console/*`
- `apps/admin/src/routes/_auth.tsx`, `_auth/{sign-in,forgot-password,reset-password,staff-invitation.$token}.tsx`, `two-step.setup.tsx`
- `apps/admin/src/features/**`: `git mv` of `apps/web/src/features/console/**` (organizations, releases, plans, activity, super-admins, account, access, gate, join, shell, changes, dashboard, ui, words, load), with imports onto `@vento/ui`
- `apps/admin/scripts/bundle-check.mjs`; `scripts/bundle/chunk-closure.mjs` (moved from `apps/web/scripts/`)
- `apps/web`: delete `routes/console.tsx`, `routes/console/`, `routes/_auth/staff-invitation.$token.tsx`, `features/console/`
- `apps/web`: edit `routes/_auth.tsx`, `features/account/api.ts`, `sw/routing.ts` (+ test), `vite.config.ts` (comments), `scripts/bundle-check.mjs`, `biome.json` (noRestrictedImports), `routes/_auth/sign-in.tsx` and `features/auth` alert for `STAFF_ACCOUNT_ELSEWHERE`
- `apps/web/e2e/console/` → `apps/web/e2e/admin/` (all 9 specs), `e2e/support/{fixtures,console}.ts` (admin origin), `playwright.config.ts` (admin server and projects)
- `apps/web/e2e/admin/hosts.spec.ts`: new cross-host spec
- `apps/api`: set `CONSOLE_ON_ADMIN_HOST` to true in `lib/surface.ts` (switches on the PR 3 checks: refusals, kind-surface UNAUTHORIZED, console assert, staff links on the admin host, per-surface password links) and drop `console` from `appRouter` in the same change (`procedure-guard.test.ts` ties the two)
- `apps/api/src/platform/console/access.service.ts`: pin the console passkey relying party to `originFor('console')` instead of the request surface's (the two TODOs)
- `packages/shared/src/auth/*` (wherever `AUTH_ERROR_CODES` lives): the two new codes
- `.github/workflows/ci.yml`: admin bundle check step
- `docs/*`: see §13
- `CHANGELOG.md`

## 11. Tests
**Unit (shared, ui, admin)**
- `surfaceOf`: exact host, port, case, missing and unknown → `app`
- `@vento/ui` moved tests stay green
- `VentoClientProvider` missing → clear throw
- admin `proveAndRetry` and gate tests moved unchanged

**API (Vitest, real Postgres)**
- Router walks (`procedure-guard.test.ts`): the app router has no `area: 'console'` procedure. The console surface router has only console procedures plus exactly `CONSOLE_SURFACE_PERSONAL`. Every console procedure still has `area: 'console'` and `feature: null`.
- HTTP: `POST /rpc/console/dashboard/get` with Host = app gets the not-found route answer with no DB write. The same request with Host = admin and a staff session succeeds. A customer procedure on Host = admin gets not-found.
- Sign-in: staff on app (right password) → `STAFF_ACCOUNT_ELSEWHERE` and no live session row remains. Customer on admin → `CUSTOMER_ACCOUNT_ELSEWHERE`. A wrong password on either gives the usual answer (no kind leak). Passkey sign-in on the wrong surface is refused the same way.
- A session cookie of the wrong kind on a surface gets UNAUTHORIZED from `authed`, and `/api/auth/get-session` returns null.
- Cookie names: the app sets `vento.session_token`, the console sets `vento_console.session_token` (`__Secure-` in production mode).
- CSRF: on the admin host, Origin = WEB_ORIGIN is 403, and `Sec-Fetch-Site: same-site` is 403.
- Fresh two-step: the 0021 tests (`console-access.test.ts`, `second-factor-stamp.test.ts`, `super-admin-factor.test.ts`) run on the console surface. A passkey proof built for the app origin is refused by `console.access.confirm`.
- Email links: staff invitation, break-glass, super-admin changes and staff security alerts point at `ADMIN_ORIGIN` (`/activity`, `/account`, `/forgot-password`). Customer emails are unchanged.
- `env.ts`: missing `ADMIN_ORIGIN`, http in production, or the same host as WEB → refuse to start.
- `/p/x` and `/apply/x` on the admin host → 404.

**e2e (Playwright, both projects)**
- All 9 moved console specs on the admin host (paths without `/console`).
- `hosts.spec.ts`:
  - customer sees the customer 404 at app `/console`
  - staff sign-in on the app host shows the admin link and signs nothing in
  - customer sign-in on admin is refused
  - after a staff sign-in on admin, `context.cookies(appOrigin)` has no session
  - a staff invitation link from the dev mail opens on admin
  - reset two-step emails an admin link that works end to end
- Accessibility spec on admin sign-in and Dashboard (axe), at 375px and in dark mode.
- The tester and ui-designer click through every moved screen once (memory: thorough feature testing).

## 12. Build order
1. PR 1, then PR 2 (frontend; sequential, both web-only). **PR 3 (backend) runs in parallel with PR 1 and 2**, because it touches only `apps/api`, env and CI env.
2. PR 4 after all three. Inside it, the backend switch-on (drop `console` from `appRouter`, turn on refusals) and the frontend move (admin app, e2e) are built together on one branch, because the e2e only passes with both.

## 13. Docs
- **Decision 0067** (full text below). Add amendment lines to 0021 (host), 0019 (staff passkeys bound to the admin host), 0023 (staff sign in on the admin host; its rejected "separate Better Auth instance" is answered in 0067) and 0009 (one origin per host, two hosts).
- `docs/ARCHITECTURE.md`:
  - layout gains `apps/admin` and `packages/ui`
  - web section loses the console lines
  - request flow: surfaces
  - console chain gains the surface assert
  - Environment: `ADMIN_ORIGIN`
  - Build and run table: admin row at :5174, production admin host
- `docs/RUNBOOK.md`: header hosts, §3 (console URL), §4 bootstrap (link on the admin host), §6 passkey domain (two relying parties), a new "Admin host" section (static site, proxy paths, Host pass-through, headers and CSP, noindex, no SW), and the pre-cutover passkey check.
- `docs/design/SCREENS.md` §15: routes updated and the 4 new rows (§6). `docs/design/CHANGES.md`: one entry, "Console moved to its own host; routes lose `/console`; staff sign-in is its own page" (a deliberate departure from the single-origin console boards; visuals unchanged).
- `docs/journeys/12-vento-admin.md`: host and paths in every J-ADM step ("Ada opens admin.realestate.ventoerp.com and signs in"); a new short step in J-ADM staff sign-in for "used the customer sign-in by mistake". `docs/journeys/01-onboarding-and-access.md`: the staff-email paths (customer sign-in refusal). `docs/help/README.md`: the console link.
- `docs/DOMAIN.md`: add **Surface** (customer app or Vento Real Estate console; a staff account works only in the console, a customer account only in the app) and **Admin host**.
- `docs/specs/admin-console.md`: note pointing to 0067 for the host.
- `CHANGELOG.md`: "The Vento Real Estate console moved to its own address, admin.realestate.ventoerp.com. Staff sign in there; the customer sign-in points staff to it."
- `CLAUDE.md`: monorepo line `apps/web`, `apps/admin`, `apps/api`, `packages/shared`, `packages/ui`; `pnpm dev` runs admin (:5174) too. `.claude/skills/add-module` §10 and the `design-system` skill: the console lives in `apps/admin`, shared UI in `@vento/ui`.

### Decision record

Committed as [0067](../decisions/0067-the-console-is-its-own-app-on-its-own-host.md).


## 14. Risks
1. **Host header trust.** The surface depends on the proxy passing Host. If it doesn't, staff can't use the console, but nothing opens up, because unknown resolves to `app`. A RUNBOOK check after deploy covers it.
2. **Better Auth with two instances in one process.** Hooks hold `deps.api()` singletons; each instance needs its own deps. Rate limits stay per process (already noted in RUNBOOK). Mitigation: `auth/surfaces.test.ts` and one end-to-end sign-in per surface.
3. **Import-rewrite PRs touch about 800 files.** Merge conflicts with Finance slice 1 (#100) and later bricks are likely. Land PR 1 and PR 2 quickly, between bricks, each regenerated by script rather than hand-merged.
4. **Bundle regressions.** Moving `sidebarRow` and `sheetRow` out of their parents changes chunking. `SHELL_COMMON_FILES` `requireMatches` and both bundle checks catch it. Report numbers before and after.
5. **e2e flakiness from a third web server.** Fixtures must send the right Origin per host. The first CI runs on PR 4 confirm the shard times.
6. **Dev cookie collision on localhost** (ports share cookies). Covered by the distinct prefix and tested.
7. **0023 alternative wording.** 0023 rejected "a separate Better Auth instance for staff". 0067 is one identity store with two front doors and must say so explicitly, or the reviewer will flag it as a reversal.

## 15. Owner answers (24 Dec 2026)
1. **Admin address:** `admin.realestate.ventoerp.com`, as recommended.
2. **Old `/console` links:** no redirect. `/console` on the customer host is the ordinary page not found.
3. **Wrong door:** yes. After a correct password only, the customer sign-in names the admin address for a staff account, and the admin sign-in names the customer address for a customer account.
4. **Staging and network lock:** `staging.realestate.ventoerp.com` and `admin.staging.realestate.ventoerp.com`. The network lock is a follow-up once hosting is chosen.

## Follow-ups (not in this plan)
- Fold or rename `SHELL_COMMON_FILES` in web's Vite config now that the console no longer shares it.
- A network allow-list or Access policy for the admin host (Q4).
- `__Host-` cookie prefix for the admin session (Better Auth 1.7 emits only `__Secure-`; check whether a custom cookie name allows it).
