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
