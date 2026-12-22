# 0031 · Offline queue for site work: a per-person outbox in IndexedDB, a hand-written service worker, idempotent saves

- **Date:** 2026-11-30
- **Status:** accepted (owner, 30 Nov 2026: Projects & site slice 2 plan, questions 1–3, 5, 6 and 15). The server side (idempotent create, the date window from the phone's save day, the clock clamp, the per-person cap of 30) is built in slice 2 PR 2; the outbox, service worker and offline boot in PR 3.

## Context
Site engineers write the diary on mid-range Android phones on sites where the signal comes and
goes. The spec promises that nothing typed or photographed is lost: an entry survives closing the
app, a phone restart and an expired session, and reaches the server exactly once. The app today
needs the network to start (`_app` loads `me`), keeps nothing on the device beyond small
preferences, and oRPC reads are POSTs the Cache API can't serve. Slice 4 adds goods received to
the same queue, so the shape must hold beyond the diary.

## Decision
- **Local first.** Every diary save, online or not, goes into the outbox, and the sync engine sends
  it at once when it can. One code path; "Entry saved" shows when the server accepts within about
  3 s, otherwise "Saved on phone · will sync when online · Undo".
- **Storage:** IndexedDB through `idb` (about 1.2 KB gzipped, loaded only by the diary chunks).
  Database `vento-site`: `entries` (key `clientId`; index `[userId, organizationId, savedAt]`;
  the payload, status, attempts, last error), `photos` (key `[clientId, position]`; full and
  thumbnail Blobs, file ids, status), `setup` (per user and organization: the member's projects,
  areas, phrases and last worker counts from `projects.diary.setup`), `session` (the last-session
  snapshot below). `navigator.storage.persist()` is asked for on the first save. A full disk keeps
  the text and refuses the photos with plain words.
- **Per person.** Every read and write is keyed by user and organization; nobody else's entries
  are read, shown or sent. Sign-out keeps queued entries (with a warning) and deletes the setup
  cache and the snapshot. The server checks `expectedUserId` on every create, so an entry is never
  saved as someone else.
- **Sync engine** (framework-free; one runner per browser through the Web Locks API, with the
  server's idempotency as the backstop): oldest first, one entry at a time. Per photo it uploads
  the full file and then the thumbnail through the existing multipart pipeline and stores the file
  ids, then calls `diary.create` with the phone-made `clientId`. A replay returns the stored entry.
  A refused entry stays with its reason and doesn't block those behind it. Triggers: app start,
  `online`, page visible again, and every 2 minutes while anything waits. Backoff from 5 s, capped
  at 2 minutes. A 401 pauses until the same person signs in. Entries of another organization wait
  until the tab is in it (decision 0013).
- **Idempotency on the server:** `unique (organization_id, client_id)` and insert-or-return in
  one transaction. Same author: the stored entry with `replayed: true`. Anyone else: CONFLICT.
- **Service worker:** hand-written (`apps/web/src/sw/sw.ts`), built as a classic script by a
  small second build step. A post-build script reads Vite's manifest and precaches only the shell
  (index.html, entry, `_app`, `_shell`, Home) and everything `/diary/new`, the outbox sheet and the
  offline-boot chunk need, plus the main font weight. Hashed `/assets/` files are cached when first
  fetched (cache first, capped). Navigations go to the network with a 4 s timeout and fall back to
  the cached index.html for app paths. `/rpc`, `/api`, `/health` and `/console` are never served or
  cached by the worker. It's registered from a lazy chunk after first render, only for members who
  can add diary entries in an organization with `projects.site_diary`. A new version waits and
  shows "A new version is ready · Reload", never while a sync is running.
- **Offline boot:** after each successful `me` (for those members), a minimal snapshot is stored:
  user id and name, organization id and name, role, permissions, entity and project limits,
  features. When `me` fails at the network level (not 401), `_app` lazily loads the snapshot and
  lets `/diary/new` (and its outbox sheet) render; every other path shows the offline page as
  today. Sign-out deletes it.
- **Not now:** Background Sync while the app is closed (Android Chrome only). It needs the engine
  inside the worker, with its own rules for who is signed in. Recorded as a follow-up.
- **Cap:** `MAX_UPLOADS_IN_PROGRESS` rises from 20 to 30 (amends 0025), so a 10-photo entry (20
  files) still fits beside a stray upload. On `too_many_uploads` the engine aborts its own
  abandoned uploads, then retries.

## As built (slice 2 PR 3)
- **Code:** `apps/web/src/features/site-diary/` (`outbox/` store, engine, runner and error
  classes; `photos/`; `offline/`; `setup/`; `chip/`; `form/`), `src/sw/` and
  `scripts/sw-precache.mjs`. `lib/site-diary-device.ts` is the only part on Home's first load
  (who it's for, the offline-start rule and its sign-in key); Home grew 2.1 KB (194.4 → 196.5 KB).
  `/diary` redirects from the diary route itself (no index route). The nav's `NotebookPen` icon
  (about 0.2 KB) stays in the entry: loading it later would leave the Diary tab blank for a
  moment, and offline unless precached.
- **Who runs what:** the outbox runner (and the chip) start for members whose organization has
  `projects.site_diary` and who can see Projects, so entries saved before a permission was removed
  still show, sync or explain why not. The service worker and the snapshot are for those who can
  add entries.
- **The snapshot** is `me` itself with what the form doesn't need removed (email, plan, other
  organizations, approvals), stored as `session/last` with the session's expiry (read from Better
  Auth's `get-session` when the snapshot is saved; `me` doesn't carry it). A localStorage key
  (`vento-site:user`) names whose offline start the phone holds; both must agree.
- **When the offline start goes** (the snapshot and every cached setup; queued entries never):
  sign-out (in a `finally`, even if `me` isn't cached or the request fails); any 401 or 403 from
  `me`, in the app guard and in the boot watcher; an offline start after the session's expiry,
  which shows the offline page with "Your sign-in on this phone has ended. Connect and sign in
  again…"; and a fresh `me` for anyone else, which deletes the other person's snapshot and setup
  even for members who don't use the diary (the key above avoids loading anything otherwise).
  Person B never opens the form as person A.
- **Retention:** an entry is deleted with its photos, for everyone on the phone, once it's older
  than the server's 30-day limit (`DIARY_MAX_WAIT_DAYS`), and a refused entry 7 days after it was
  refused (`refusal.at`). The engine checks before each run. The queue sheet and the sign-out
  warning offer **Remove from this phone** (asked again: the entries never reached the server);
  an entry being sent is left to finish. The save location is rounded on the phone to 4 decimals
  and whole metres, as the server keeps it.
- **Undo and sending:** the engine takes an entry (`waiting` → `sending`) in one transaction that
  finds nothing if Undo removed it first, and then sends nothing for it. Another tab's change
  during a run makes the runner look again; this tab's own changes don't.
- **The form checks on the phone without zod:** the rules and words come from the zod-free
  catalog (`DIARY_MESSAGES`, `isEntryDateAllowed`, `isValidMinutesLost`), which the shared schema
  now uses too; a test proves both agree. This keeps the form's route at 36 KB gzipped (it was
  123 KB with zod and decimal.js); calendar-day helpers moved to `projects/days.ts` for the same
  reason.
- **Precache:** Home's first load, `/diary/new`, the boot and runtime chunks, the chip, the queue
  sheet, the offline start, the worker's registration, the desktop sidebar's resizer (a lazy part
  the page mounts by itself: missing offline, it failed the whole page), Sonner, the photo worker
  and Inter (Latin): about 83 files, 353 KB gzipped (the plan estimated 280 KB; Home alone is 196 KB). The worker is built by
  `vite build -c vite.sw.config.ts` (library mode, one classic script); `pnpm build` runs both and
  the precache step, which fails when the diary form's closure is missing. It's registered only in
  production builds: `pnpm dev` (and the local e2e dev server) never runs it. Hosting must serve
  `/sw.js` and `/index.html` with `Cache-Control: no-cache` (devops; RUNBOOK §11), so a new
  version is found.
- **Worker caches:** lookups ignore `Vary` (the server sends `Vary: Origin`, and the page's
  `crossorigin` scripts and styles carry an Origin the precache requests didn't: with no signal
  the shell opened blank). The version hashes the contents of index.html, every precached file and
  the worker itself; both caches carry it (`vento-precache-<v>`, `vento-runtime-<v>`) and
  activation deletes older ones. The precache is fetched with `cache: 'reload'`. A non-2xx or an
  HTML response is never cached under `/assets/`.
- **Refused, never dropped:** `waited_too_long` keeps the entry with the server's words, like any
  refusal. Undo after sending has started says "It's already sending, so it can't be undone here."
- **"Saved on phone · will sync when online"** also shows when online but the server took longer
  than 3 s; the "N entries synced" toast follows when it lands.

## Consequences
- The diary opens and saves with no signal after one visit online. Home and other pages don't
  work offline (beyond the existing offline page).
- Queued text and photos sit on the phone unencrypted beyond the device's own encryption until
  synced. A lost unlocked phone exposes them, like any signed-in app.
- iOS Safari may clear site data after 7 days without use unless the app is on the Home Screen.
  The queue sheet says so on iOS; most site phones are Android.
- Slice 4's goods received reuse the store, the engine and the chip with a second entry kind, and
  re-check what's left on the PO on sync.
- The phone's clock is trusted only for the entry date window, bounded by `received_at`: a queued entry at most 30 days before it, an unqueued one at most 10 minutes (else the server's time is used); see the slice 2 plan §2.

## Alternatives considered
- vite-plugin-pwa / Workbox: proven, but adds a build plugin whose Vite 8 (Rolldown) support we'd
  depend on. Our needs (hashed assets, one navigation fallback, a small precache list) take about
  150 lines.
- Text first, photos attached later (two calls): the PM sees text sooner on weak links, but it
  adds a "photo still on the phone" state and a second idempotent write. Revisit if field use
  shows photos holding entries back.
- localStorage: 5 MB, strings only, synchronous: no Blobs.
- Persisting TanStack Query's cache: oRPC reads are POSTs and the cache holds far more than the
  diary needs, so a dedicated `setup` read is smaller and explicit.

## As built (slice 4 PR 6: goods received, server side)
- **A second kind:** `projects.goods.receive` follows the diary's contract: a phone-made
  `clientId` (unique per organization), `expectedUserId` (anyone else signed in is refused with
  `other_person`), `savedOnDeviceAt` clamped as the diary's, and `queued`. A retry by the same
  person returns the stored receipt with `replayed: true`; another person's id is
  `client_id_taken`. The lookup runs first, again after the PO's lock, and the photos (two
  `delivery_note` uploads each) are kept before the transaction and attached inside it, refusing
  with `file_unavailable` and the ids to upload again, as diary photos do.
- **Window:** received on is on or before the Lagos day the receipt reaches Vento, never before
  the PO's approval day, and at most 7 days back, or 30 when it waited in the outbox.
- **Refusals on sync** the outbox must keep with **Edit and send again** (PR 7): `over_receipt`
  (someone received the rest first; `data.poLineId` and `data.left` name the line), `po_not_open`
  (closed or cancelled while queued), `date_out_of_window`, `before_approval`.

## As built (slice 4 PR 7: goods received, on the phone)
- **One outbox, two kinds.** Entries carry `kind: 'diary' | 'goods'`. The site database is at
  version 2: its upgrade marks every entry queued before it as `diary` (they keep syncing as
  before) and adds a `goodsSetup` store beside the diary's `setup`, cleared with it at sign-out,
  on a 401 or 403 and for anyone else's fresh `me`. Per-person keying, retention (30 days; 7
  after a refusal), Undo and the one-runner lock are unchanged.
- **Sync dispatches by kind** (`outbox/dispatch.ts`): `diary.create` or `goods.receive`, each
  with the phone's `clientId`, `expectedUserId`, `savedOnDeviceAt` and `queued`; delivery
  photos upload with purpose `delivery_note`. Transient failures, `file_unavailable` (upload
  again) and expired sessions are read alike for both kinds. A refused delivery keeps the
  server's words (`over_receipt`, `po_not_open`, the date rules) with **Edit and send again**
  (the receive form at `/goods/new?po=&from=<clientId>`, with its values and photos; saving it
  replaces the refused one) and **Remove from this phone**. A delivery's NOT_FOUND reads
  "Purchasing isn't available in <organization> right now." when the last `me` lacks
  `projects.procurement` (the feature gate answers NOT_FOUND), else "You no longer have access
  to PO-0007."
- **Who gets the phone parts:** the runner and chip run for members who use the diary *or*
  receive goods (`projects.procurement` and Projects create); the service worker and the offline
  snapshot for those who add diary entries or receive goods. `/goods/new` is the second address
  that opens with no signal, precached with its closure (`sw-precache.mjs` fails without it).
- **Edit and send again** opens refused deliveries only, keeps the day, save time and `queued`
  of the one it replaces (today only after the 30-day refusal), and writes the new entry and
  deletes the old in one transaction while the old is still refused; otherwise nothing changes.
  `sendNow` answers `synced`, `refused` or `pending`, so a refusal on an online save reopens the
  delivery at once.
- **Nothing goes silent:** whoever last queued something on the device keeps the runner and
  chip (a `vento-site:queued` marker, cleared once their outbox is empty) after their access
  changes, so what waits is refused with its reason and stays removable. A fresh `me` that no
  longer saves on site deletes that person's offline start; a 401, 403 or 404 from a setup read
  deletes their cached setups; the device marker is set whenever a setup is kept. After deliveries
  sync in the background the projects queries and the open page's loaders refresh.
- **What's left on the phone** subtracts deliveries waiting in the outbox for the same lines, so
  the same goods can't be queued twice from one phone; the server's PO lock settles races
  between phones.
- **Weight:** the receive form's chunk is 7.9 KB gzipped (25.4 KB with everything it loads
  beyond Home's first load) and carries neither zod nor decimal.js: `bundle-check.mjs` fails if
  either reaches it. Goods received's shared rules moved to `goods-catalog.ts` (no Decimal),
  re-exported by `procurement-catalog.ts`, so the form no longer pulls the PO money code.
