# 0066 · The console is its own app on its own host

- **Date:** 2026-12-24
- **Status:** accepted (owner, 24 Dec 2026: asked for the console as its own app, and chose admin.realestate.ventoerp.com, no /console redirect, a wrong-door hint after a correct password, and admin.staging.realestate.ventoerp.com with a network lock later). Amends 0021 (same origin), 0009 (one origin), 0019 (one passkey host) and 0023 (where staff sign in).

## Context
Decision 0021 put the Vento Real Estate console at realestate.ventoerp.com/console, in the customer web app, and rejected a separate host as a second deploy plus a second passkey relying party. Since then staff accounts have become a separate kind (0023) that never belongs to a workspace, so nothing about the console needs the customer origin any more, and sharing it means any script that runs on the customer origin (an XSS, a compromised dependency) runs where staff sign in. The owner asked for the console as a separate app on its own subdomain. No environment is live yet, so no passkeys or links exist that the move would break.

## Decision
- **Two apps, one API deploy.** `apps/admin` (Vite, React 19, TanStack Router, the same stack) is the console, its sign-in, password reset, two-step setup, the staff sign-up and My account, served from admin.realestate.ventoerp.com (`ADMIN_ORIGIN`). `apps/web` no longer contains console code; `/console` there is the ordinary 404. Shared UI, tokens and the personal-account layer live in a source-only workspace package `@vento/ui`; API-bound parts take their client from a provider, so the customer app keeps its tab-organization client and the console a plain one.
- **Same paths on each host (0009 per host).** Both hosts route `/rpc`, `/api/auth/*` and `/health` to the same API. The API decides the request's surface (`app` or `console`) from the Host, matched exactly against `WEB_ORIGIN` and `ADMIN_ORIGIN`; anything else is `app`. The admin host serves no public price sheet or application form.
- **Each surface has its own front door.** Two Better Auth instances over the same tables: their own base URL, trusted origin, cookie prefix (`vento`, `vento_console`; host-only, never cross-subdomain) and passkey relying party, all static, so a request can never choose its verification target. Each surface has its own router: the customer surface has no console procedures; the console surface has the console plus an explicit list of personal procedures.
- **One account kind per surface.** Staff sign in and hold sessions only on the console host; customers only on the app host. A right password on the wrong host signs nothing in and names the right host; a wrong password is answered as usual. A session of the wrong kind is no session there.
- **Fresh two-step unchanged.** The window, fresh factor and in-place passkey check of 0021 run on the console session; the passkey check uses the admin host's relying party.
- **Links follow the account.** Staff emails (invitations, break-glass, super-admin changes, account alerts, password links) point at the admin host; customer emails at the app host.

## Consequences
- A customer-origin script can't read, ride or plant a staff session, and can't call a console procedure; the console can later be put behind a network allow-list without touching the customer app.
- Two static deploys and two host configurations; the proxy must pass the Host through. One API process, migrations and cron unchanged.
- Staff passkeys are bound to the admin host; moving that host later breaks them (RUNBOOK §6). Staff who made passkeys on the customer host add them again.
- A super-admin can't open the console from the customer app (they have no workspace there anyway, 0023).
- Every new console procedure is still built on the console chain (0021), and now also sits on the console surface router; walk tests check both routers.
- `@vento/ui` is a second shared package: UI used by both apps goes there, customer-only UI stays in apps/web.
- e2e stays one suite (apps/web/e2e) with admin projects; shard planning is unchanged.

## Alternatives considered
- Keep the console on the customer origin (0021): leaves staff sessions in reach of any customer-origin script; the owner asked to separate.
- A parent-domain session cookie shared by both hosts: one sign-in, but a customer-side XSS could ride it; rejected.
- One Better Auth instance with a dynamic base URL (`allowedHosts`): less code, but the relying party and origin would come from the request host; rejected for static settings.
- A separate API deploy or `api.` host for the console: CORS or a second process for no gain at this size.
- Duplicating shared components into apps/admin, or importing apps/web/src from admin: drift, and the second drags the customer shell into the console.
- Putting the admin app under the customer host's path with a different build: still one origin, so no isolation.
