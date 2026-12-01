# Plan: Projects & site, slice 2 (site diary, issues and the offline queue)

- **Status:** approved (owner, 30 Nov 2026: all fifteen questions answered as recommended; decisions 0031 and 0032 accepted; the spec changes below applied to the spec).
- **Spec:** [docs/specs/projects-and-site.md](../specs/projects-and-site.md) (approved). This plan uses the slice 2 row; the *How it works* sections for the site diary entry, offline queue and project access limit; the slice 2 acceptance criteria; the slice 2 rows of *Role homes*; the Diary, Offline, Diary feed and Issues UI copy; the SiteDiaryMobile and HomePM departures; and decided open questions 7, 12, 13 and 16.
- **Builds on:** the slice 1 plan ([projects-and-site-slice-1.md](projects-and-site-slice-1.md), *Later slices at a glance*, slice 2) and decision **0030** (project limits narrow company limits).
- **Journeys:** J-PRJ-02 (rewritten to the spec), J-ONB-02 (invite with project access), golden thread step 5.
- **Branches:** each PR branches from `main` once PRs #20–#22 have merged: `feat/project-limits` (PR 1), `feat/site-diary-api` (PR 2), `feat/site-diary-entry` (PR 3) and `feat/site-diary-feed` (PR 4).
- **Migrations:**
  - PR 1: `0030_project_limits.sql` and `0031_project_limits_guards.sql`.
  - PR 2: `0032_site_diary.sql` and `0033_site_diary_guards.sql`.
  - If anything lands on `main` first, take the next free numbers at PR time. Slice 1 risk 1 still applies: generate each migration after the last merged one.
- **Decision records:**
  - **0031** *Offline queue for site work* (new, §3).
  - **0032** *Site photos: made on the phone, stripped of metadata, hidden but never deleted* (new, §3).
  - **0030** gets a "Built in slice 2" status line. Nothing in it is reversed.
  - The slice 1 plan's pencilled 0032–0034 (Excel import, contacts, PDF) move to 0033–0035.
- **Written:** 30 Nov 2026 by the architect.

## 1. Summary

**The jobs:**
- **Halima, the site engineer** (`project_manager`, limited to Victoria Gardens Phase 2), logs the day in under 30 seconds on a mid-range Android phone, often with no signal:
  1. Diary tab (1). *New diary entry* opens already filled in: her one project, the area she used last, today's date, her last worker count for that area, and her location.
  2. She taps "Concrete pour", sets workers to 42, picks *Materials · full day*, and takes 3 photos.
  3. **Save entry** (2).
  - Online, the toast says "Entry saved". With no signal it says "Saved on phone · will sync when online · Undo", and the top bar shows "1 queued".
  - The entry survives closing the app, a phone restart and an expired session. It reaches Vento exactly once.
- **Kunle, the project manager**, sees the diary on each project's *Site diary* tab and across his projects on the new **Site diary** page. His Home gains:
  - *On site today*: "84 workers · Yesterday 79 · 2 delays this week".
  - *Open issues*: "3 · 1 safety, 2 quality".
  - a *Today on site* panel;
  - two queue items: "No diary yesterday on Victoria Gardens Ph 2" and "Safety issue open 3 days · scaffold, Block B".
  - He resolves issues with Undo.
- **Owners and admins** limit a member to chosen projects when they invite them or edit their access. Halima then sees only her project:
  - in Projects, the diary, ⌘K and Home;
  - in the project filter, which becomes a fixed label;
  - in other modules, only through her project's company.

**What slice 2 ships** (behind `projects.site_diary`, still `internal`). Project limits are part of access and work whenever `projects` is available.
- **Five tables:** `member_project_limits`, `invitation_project_limits`, `diary_entries`, `diary_photos` and `project_issues`. Plus two guards migrations, and the file purpose `site_photo`.
- **One choke point for access:** `access/effective-limits.ts`. It holds the SQL for a member's effective companies and projects. `loadMembership`, `lockViewer`, approvals eligibility, approval-rule gaps, the manager picker, Team, company archive and encumbrance emails all use it in place of reading `member_entity_limits` directly. `projectScope` gains its project clause.
- **About 12 new procedures** on `forFeature('projects.site_diary')`: `diary.setup`, `create`, `list`, `get`, `update`, `archive`, `restore`, `photoLink`, `hidePhoto`, `restorePhoto`, and `issues.list`, `get`, `resolve`, `reopen`. `projects.home` gains its slice 2 parts.
- **Web:**
  - the quick-entry route `/diary/new`, on every screen size, which works offline;
  - the **outbox**: IndexedDB, compression on the phone, a sync engine, the top-bar chip, the queue sheet and the sign-out warning;
  - a hand-written **service worker** that caches the app shell and the entry route;
  - the diary feed (on the project page and the `/diary` page), the entry sheet, the Issues tab and issue sheet;
  - Team's project picker, the PM's Home parts, the PM phone tabs Home · Diary · Projects · Documents, and ⌘K.

**Not in this slice:**
- a standalone "Raise issue" (issues are raised inside an entry);
- custom diary phrases;
- Background Sync while the app is closed (question 2);
- *Share with buyers*, voice and attendance by trade;
- goods received in the outbox (slice 4);
- retention purges (a staff path, decision 0025).

**Codebase facts that shaped the design:**
- **Home's first load is 194.3 of 200 KB.** Everything here is a lazy chunk. The entry gains only references: the service-worker registration, the chip slot, the offline-boot fallback in `_app`, the `diary` nav item and the route-tree entries. The target is **+1.0 KB or less** (§8).
- **`_app.beforeLoad` needs `me` before anything renders** (`routes/_app.tsx`). If the phone restarts with no signal, `me` fails and today's app shows the offline page. So the diary needs a small *offline boot*: a last-session snapshot, used only by `/diary/new` (decision 0031).
- **Eight places read `member_entity_limits` directly** to decide "all companies" or "covers company X":
  - `access/context.ts` (×2);
  - `approvals/eligibility.ts#couldApprove`;
  - `land/encumbrance-emails.ts`;
  - `approval-rules.service.ts#approvers`;
  - `projects/project-manager.ts#canManage`;
  - `entities.service.ts#membersOnlyThisEntity`;
  - `team.service.ts`.

  Each would treat a project-limited member, who has no company rows, as "all companies". This is the main security risk of the slice, so one helper and a grep guard test replace them all (§5).
- **Uploads:** `lib/upload/multipart-upload.ts` resumes parts, pauses offline and re-signs part links. A compressed photo (about 0.3–0.6 MB) is a single 5 MiB part, so resuming happens **per photo**. The outbox records each finished photo's `fileId`, and an interrupted photo is sent again from its Blob (at most about 0.6 MB). Unattached uploads are swept after 24 h, and the outbox uploads again on `file_unavailable`. The per-person cap is `MAX_UPLOADS_IN_PROGRESS = 20`.
- **Sign-out is already lazy** (`features/account/sign-out.ts`), so the queued-entries warning costs Home nothing.
- **`project_areas` has `unique (organization_id, project_id, id)`** and areas are never deleted. Diary entries point at them; a null area means "Site-wide".
- **Phone tabs** come from `MOBILE_TAB_PRIORITY` in `features/shell/nav.ts`; the PM's are `['projects','documents','compliance']`. Nav items have one `to`.
- **There is no Vite PWA plugin.** The web runs on Vite 8 (Rolldown) with a custom `codeSplitting` config. A plugin that hasn't caught up with Vite 8 would be a build risk, so the worker is hand-written (decision 0031).

---

## 2. Data model

### Project access limit (decision 0030, built here)
- A member's or invitation's access is **one of three kinds**: *All companies*, *Some companies* (`entityIds`) or *Some projects* (`projectIds`).
  - The API and UI set one kind at a time (question 9).
  - The read formula still handles both, as 0030 says: `effectiveEntityIds = (E or all) ∩ companies(P)`.
- **Effective limits**, worked out on every request, nothing cached:
  - `entityIds`: null when there are neither company nor project rows. Otherwise the explicit companies, intersected with the companies of the limited projects when project rows exist.
  - `projectIds`: null when there are no project rows. Otherwise the list, archived projects included (they read as read-only).
- **`MemberContext` gains `projectIds: string[] | null`.** `entityIds` becomes the derived list. As a result:
  - `requireAllEntities`, `canEditRules`, `approvals.service` and the checklist automatically treat a project-limited member as limited;
  - `entityScope` is unchanged.
- **Granting:**
  - a granter with a project limit may grant only projects inside their own limit, and never a company-only or all-companies access;
  - a granter limited to companies may grant projects in those companies;
  - archived projects can't be granted.
- **A project-limited member can't create projects.** A new project would sit outside their limit and vanish on save. The refusal is FORBIDDEN `project_limit_create`: "Your access is limited to chosen projects, so you can't add new ones. Ask your organization owner." The **New project** button is hidden for them.
- **Manager picker:** a project's manager must also cover that project. `canManage` adds "no project rows, or a row for this project".

### Site diary entry (`diary_entries`)
- **Belongs to a project** (and through it, a company). It has no `entity_id`, like phases. It is in scope only through `projectScope`.
- **Fields:**
  - `client_id`: a uuid made on the phone, unique per organization;
  - author;
  - `entry_on` (date), and area (null = Site-wide);
  - `work_done` (2–2,000 characters);
  - `phrase_keys` (the chips tapped);
  - `workers` (0–2,000);
  - delay: reason, `minutes_lost` and note;
  - location at save: latitude, longitude, accuracy and fix time, or none;
  - `saved_on_device_at`, `received_at`, `queued` (it went through the outbox while offline), `device_clock_adjusted`;
  - `version`, `archived_at` and archived-by.
- **Dates (question 6):**
  - `entry_on` must be between 7 days before and the **Lagos day of `saved_on_device_at`**. An entry that waited 9 days in the outbox is still accepted for the day it was written.
  - `saved_on_device_at` comes from the phone's clock. If it is later than `received_at` + 10 minutes, it is clamped to `received_at` and `device_clock_adjusted` is set. A save with `queued: false` more than 10 minutes behind is treated the same way (only the outbox can deliver an old entry).
  - A queued entry may wait on the phone at most **30 days** (`received_at − saved_on_device_at`); older is refused, BAD_REQUEST `waited_too_long`: "This entry waited on the phone for over 30 days. Add it again with today's date." A wait over 24 hours is written into the audit event (`waitedHours`). Both limits are in the shared catalog (`DEVICE_CLOCK_SKEW_MINUTES`, `DIARY_MAX_WAIT_DAYS`), checked by zod, the service and two database checks.
  - The feed shows "Logged on 2 Dec for 30 Nov" when `entry_on` differs from the save day, and "Saved offline · synced 18:02" when `queued` is set.
- **Delay:** reason `weather | materials | labour | power | funding | approvals | other`.
  - Time lost is stored in minutes: 30–1,440, in steps of 30. The chips are 1 h = 60, 2 h = 120, half day = 240 and full day = 480 (question 8), or hours typed in halves.
  - *Other* needs a note: "Say what caused the delay."
- **Workers on site today** for a project = the sum, over areas, of each area's **latest** entry that day (Site-wide counts as one area).

**Lifecycle** (server):
```
active ──(author, ≤24 h after received_at: Edit)──▶ active (version+1, audited before/after)
active ──Archive (author ≤24 h with create; anyone with projects.delete, any time)──▶ archived
archived ──Restore / Undo (projects.delete, or the author ≤24 h if they archived it themselves)──▶ active
after 24 h: content is read-only (trigger + service); archive still possible with delete
```

### Diary photo (`diary_photos`)
- Up to 10 per entry, at positions 0–9.
- Each photo has **two files**, both made on the phone (question 5):
  - full: long edge 1,600 px, JPEG quality 0.8, about 400 KB;
  - thumbnail: long edge 400 px, quality 0.7, about 25 KB.
- **Taken at:** the camera's time and its source (`photo | device`). **Location:** latitude, longitude and accuracy, or none, with its source (`photo | device | none`). These live in columns, never inside the file (decision 0032).
- **Hidden** (NDPA, the slice 1 security review): `hidden_at`, `hidden_by_user_id` and `hidden_reason` (3–300 characters).
  - A hidden photo is never linked to anyone.
  - Restore puts it back.
  - The file is kept (decision 0025's bucket lock).

```
visible ──Hide with a reason (author ≤24 h, or projects.delete)──▶ hidden ──Restore / Undo (projects.delete, or the author ≤24 h if they hid it themselves)──▶ visible
```

### Issue (`project_issues`)
- At most one per entry, raised **inside the entry** (question 13).
- **Fields:** type `safety | quality | other`; what's wrong (3–500 characters); an optional photo, which is one of the entry's photos (`photo_id`).
- Status `open → resolved`, with who and when. **Undo** (and later **Reopen**) moves it back. Every move is audited.
- An issue on an archived entry leaves every list, and comes back with the entry.

```
open ──Resolve (projects.edit)──▶ resolved ──Undo / Reopen (projects.edit)──▶ open
```

### Phrases
- A fixed shared catalog of 12 keys, product content rather than statutory values (question 7). The labels:
  - Concrete pour, Blockwork, Materials delivered, Inspection passed;
  - Formwork, Rebar fixing, Plastering, Roofing works;
  - Excavation, Site cleared, Rain stopped work, Diesel delivered.
- They are ordered by this organization's use over the last 90 days, from `phrase_keys` on its entries. The first four are the spec's.
- Tapping a chip adds its label to *Work done* and its key to `phrase_keys`.

### Offline outbox (on the phone; decision 0031)
**Entry:**
```
saved ──sync starts──▶ sending (photo i of n, then create)
sending ──accepted (or replayed)──▶ removed from the phone ("2 entries synced")
sending ──network / 5xx / timeout──▶ waiting (attempts+1; backoff 5 s → 2 min; on reconnect)
sending ──401──▶ paused "Sign in to sync" ──sign-in as the same person──▶ waiting
sending ──refused (project archived, access or permission removed, bad data)──▶ refused (reason, Copy text, Remove)
saved / waiting / refused ──Remove (confirm) or Undo (before sending starts)──▶ gone
```

**Photo** (inside an entry):
```
pending ──upload full + thumb──▶ uploaded (fileIds kept)
uploading ──rejected by the server──▶ rejected ("Send without this photo")
uploaded ──create says file_unavailable (24-h sweep)──▶ pending
```

### Invariants (the database and the service enforce each one)
- One entry per `(organization_id, client_id)`: a unique index, and `create` is idempotent.
- An entry's area belongs to its project: a composite FK `(organization_id, project_id, area_id) → project_areas`.
- A photo's file belongs to one record: `unique (file_id)` and `unique (thumb_file_id)`.
- One issue per entry: `unique (entry_id)`. Its photo is on the same entry (composite FK).
- Delay fields are all set or all null, and *Other* needs a note. Location fields are all set or all null. Resolved fields are all set exactly when the issue is resolved.
- `entry_on` is within 7 days before the save day, and `saved_on_device_at <= received_at`, at most 30 days before it, and at most 10 minutes before it unless `queued`.
- Locations are stored to 4 decimal places (`numeric(6,4)` / `numeric(7,4)`, decision 0032).
- Content is immutable 24 h after `received_at`. Nothing is ever deleted.
- A limit row points at a non-archived project at insert (trigger), in the same organization (composite FK).

---

## 3. Draft decision records

### Draft 0031
```
# 0031 · Offline queue for site work: a per-person outbox in IndexedDB, a hand-written service worker, idempotent saves

- **Date:** 2026-11-30
- **Status:** proposed (owner: Projects & site slice 2 plan)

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
- The phone's clock is trusted only for the entry date window, bounded by `received_at`.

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
```

### Draft 0032
```
# 0032 · Site photos: made on the phone, stripped of metadata, hidden but never deleted

- **Date:** 2026-11-30
- **Status:** proposed (owner: Projects & site slice 2 plan; slice 1 security review)

## Context
Site photos often show workers' faces (personal data under the NDPA 2023), and camera files carry
GPS, time, device make, model and sometimes serial numbers. Diaries are evidence in delay claims,
so photos can't simply be deleted. Phones on weak networks can't send 5 MB camera files, and a
diary feed can't download 1,600 px images for thumbnails.

## Decision
- **Made on the phone:** each photo is decoded with `createImageBitmap` (orientation from the
  file), re-encoded to JPEG (long edge 1,600 px, quality 0.8) and a 400 px thumbnail (quality 0.7),
  in a worker where OffscreenCanvas exists. Re-encoding writes no metadata at all.
- **Kept on purpose, outside the file:** before re-encoding, a small hand-written reader takes
  only GPS and DateTimeOriginal (with its offset) from the original. When they're missing (Android
  and iOS often remove location from shared photos), the phone's own location and time when the
  photo was added are used, with the source recorded (`photo | device | none`). "No location"
  photos are saved, never refused.
- **Checked on the server:** file purpose `site_photo` accepts JPEG only, up to 4 MiB, and its
  completion check refuses a file with Exif, XMP or IPTC segments (APP1/APP13), so a client that
  skips the re-encode can't store camera metadata.
- **Location of the person:** taken only while the entry form is open and at save, shown on
  screen before saving, never tracked in the background; refusing location permission still saves
  ("Location not available").
- **Access:** `projects.view` within `projectScope`; 5-minute signed links (decision 0025), one
  audit event per link batch; a hidden photo is never linked.
- **Hide with a reason** (restricts processing): the author within 24 hours, or anyone with
  `projects.delete`, any time; 3–300 characters; Undo; audited. The file stays under `kept/`
  (bucket lock). Erasure, when the law requires it, goes through the staff purge path of decision
  0025, which is not built yet.
- **Retention:** set per purpose by legal before `projects.site_diary` leaves `internal`
  (suggested: the project's life plus the limitation period for construction claims; the number is
  for legal to confirm). Nothing is deleted automatically until then.
- **Never in logs:** coordinates, work text, file names and people's names stay out of logs,
  analytics and error reports.

## Consequences
- The originals never leave the phone: no full-resolution evidence, an accepted trade for data
  cost and privacy.
- Times and locations are as the phone reported them, and are labelled so.
- The DPIA is updated (site photos, employee location at save) before release.

## Alternatives considered
- Server-side resizing (sharp): a native dependency and a job queue, and the original would still
  cross the network.
- Strip metadata on the server: the full file crosses a weak network first, and the bucket briefly
  holds the metadata.
- Delete instead of hide: breaks the evidence trail and decision 0025's kept-files rule.
```

**0030:** add the status line "Built in Projects & site slice 2: one kind of limit at a time on screen and in the API; effective limits in `access/effective-limits.ts`; project-limited members can't create projects."

---

## 4. Tables and migrations

Every table is organization-scoped and follows the same pattern:
- `id()` (uuidv7) and `organization_id` NOT NULL with FK restrict;
- `unique (organization_id, id)`;
- composite same-organization FKs (decision 0012);
- `...timestamps`.

New enums, built from shared constants: `diary_delay_reason`, `photo_location_source`, `photo_time_source`, `issue_type`, `issue_status`. The file `file_purpose` gains `site_photo`.

### PR 1 · `0030_project_limits.sql` (generated) · schema in `db/schema/project-limits.ts`
| Table | Columns | Keys and indexes |
|---|---|---|
| `member_project_limits` | `memberId`, `projectId` | FK `(organization_id, member_id) → members`; FK `(organization_id, project_id) → projects` restrict; unique `(member_id, project_id)`; index `(organization_id, project_id)` |
| `invitation_project_limits` | `invitationId`, `projectId` | same pattern against `invitations` |

**`0031_project_limits_guards.sql`** (custom):
- `project_limits_project_active`: INSERT refused when the project is archived.
- Parent columns are immutable.
- TRUNCATE is refused.
- Rows are written only by `access/limit-writes.ts`: a member's kept projects stay in place (so a project archived since isn't inserted again), the others are deleted and the new ones inserted.

### PR 2 · `0032_site_diary.sql` (generated) · schema in `db/schema/site-diary.ts`

**`diary_entries`**

| Column | Type / rule |
|---|---|
| `projectId` | uuid NOT NULL, FK `(organization_id, project_id) → projects` |
| `areaId` | uuid null, FK `(organization_id, project_id, area_id) → project_areas (organization_id, project_id, id)` |
| `clientId` | uuid NOT NULL |
| `authorUserId` | FK users restrict, NOT NULL |
| `entryOn` | date NOT NULL |
| `workDone` | text NOT NULL, 2–2,000 characters |
| `phraseKeys` | text[] NOT NULL default `{}`, at most 12 (zod checks the keys) |
| `workers` | integer NOT NULL, 0–2,000 |
| `delayReason` | `diary_delay_reason` null |
| `minutesLost` | integer null, 30–1,440, a multiple of 30 |
| `delayNote` | text null, 3–300 characters |
| `latitude` / `longitude` | numeric(8,6) / numeric(9,6), null |
| `locationAccuracyM` | integer null, 0–100,000 |
| `locatedAt` | timestamptz null |
| `savedOnDeviceAt` | timestamptz NOT NULL |
| `receivedAt` | timestamptz NOT NULL default now() |
| `queued`, `deviceClockAdjusted` | boolean NOT NULL default false |
| `version` | integer NOT NULL default 1 |
| `archivedAt`, `archivedByUserId` | archive pair, as on projects |

- **Checks:**
  - delay fields all set or all null;
  - `delay_reason <> 'other' or delay_note is not null`;
  - location fields all set or all null; latitude between −90 and 90; longitude between −180 and 180;
  - `saved_on_device_at <= received_at`;
  - `entry_on between (saved_on_device_at at time zone 'Africa/Lagos')::date - 7 and (saved_on_device_at at time zone 'Africa/Lagos')::date`;
  - archived-by only when archived.
- **Indexes:**
  - `unique (organization_id, client_id)`;
  - `unique (organization_id, project_id, id)` (photos and issues point here);
  - `(organization_id, project_id, entry_on desc, received_at desc) where archived_at is null` (feed, latest per area);
  - `(organization_id, entry_on) where archived_at is null` (Home across projects);
  - `(organization_id, author_user_id, received_at)`;
  - `area_id`, `archived_by_user_id`.

**`diary_photos`**
- **Columns:**
  - `entryId`, FK `(organization_id, entry_id) → diary_entries`;
  - `position` smallint 0–9;
  - `fileId` and `thumbFileId`, each NOT NULL, FK `(organization_id, …) → files`, each unique;
  - `takenAt` timestamptz null and `timeSource`;
  - `latitude`, `longitude`, `accuracyM` (null) and `locationSource`;
  - `hiddenAt`, `hiddenByUserId`, `hiddenReason`.
- **Checks:** location fields are all null exactly when the source is `none`; hidden fields all set or all null; reason 3–300 characters.
- **Indexes:** `unique (entry_id, position)`; `unique (organization_id, entry_id, id)` (the issue's photo); `(organization_id, entry_id)`.

**`project_issues`**
- **Columns:**
  - `projectId` and `entryId`, FK `(organization_id, project_id, entry_id) → diary_entries (organization_id, project_id, id)`; `entryId` is unique;
  - `photoId` null, FK `(organization_id, entry_id, photo_id) → diary_photos`;
  - `type`, `description` (3–500 characters);
  - `status` default `open`, `raisedByUserId`, `raisedAt`;
  - `resolvedAt`, `resolvedByUserId`.
- **Check:** `(status = 'resolved') = (resolved_at is not null and resolved_by_user_id is not null)`.
- **Indexes:** `(organization_id, project_id, status)`; `(organization_id, status, raised_at) where status = 'open'`.

The migration also runs `ALTER TYPE file_purpose ADD VALUE 'site_photo'`, last.

**`0033_site_diary_guards.sql`** (custom). Every guard name is added to `GuardName` in `lib/errors.ts`.
- `diary_never_deleted`: DELETE refused on all three tables.
- `diary_entries_immutable`: the organization, project, client id, author, `saved_on_device_at`, `received_at`, `queued` and `created_at` never change.
- `diary_entries_content_window`: content columns change only while `now() <= received_at + interval '24 hours'`. Archive columns may change at any time.
- `diary_photos_fixed`: only the `hidden_*` columns may change.
- `project_issues_fixed`: only status and resolution columns may change.
- `project_children_writable` (from 0029) is extended to the three tables: no write while the project or its company is archived.
- TRUNCATE is refused on all three.
- Any reference to `site_photo` uses `::text`.

**Migration safety:**
- Additive only: new enums, new tables and one enum value. Nothing changes in existing rows.
- `projects_never_deleted` already makes the restrict FKs safe.
- Test `pnpm db:migrate` from a database at `0029`.
- Drizzle runs pending migrations in one transaction, hence the `::text` casts.

---

## 5. oRPC contract

### Access core (PR 1)
**`apps/api/src/access/effective-limits.ts`** (new). Its SQL fragments correlate on a member id:
- `effectiveEntityIdsSql(memberId)`: `uuid[]` or null.
- `projectIdsSql(memberId)`.
- `coversEntitySql(memberId, entityId)`.
- `isOrganizationWideSql(memberId)`: no company rows and no project rows.
- `coversProjectSql(memberId, projectId)`.

They replace the raw reads in:
- `access/context.ts` (`loadMembership`, `lockViewer`);
- `approvals/eligibility.ts#couldApprove`;
- `approval-rules.service.ts#approvers`;
- `land/encumbrance-emails.ts`;
- `projects/project-manager.ts#canManage` (also `coversProjectSql`);
- `entities.service.ts#membersOnlyThisEntity` (project-limited members whose only company is this one count too);
- `team.service.ts` (the entity filter and the access column).

**`effective-limits.test.ts`** greps `apps/api/src` and fails if any limit table (member or invitation, company or project) is named anywhere except:
- this file;
- the schema (`db/schema/access.ts`, `db/schema/project-limits.ts`), seed and factories;
- the one writer, `access/limit-writes.ts` (a member's limits, a new invitation's, and the copy on joining). The members and invitations services call it; they no longer touch the tables.

`effective-limits.ts` also reads, for a project moving company, the effective companies of the members limited to it before and after; `projects.project.updated` records `membersCompaniesMoved` (member ids) when any changed.

**`projectScope(ctx)`** (`modules/projects/project-access.ts`) gains `ctx.member.projectIds === null ? undefined : inArray(projects.id, projectIds)`.

| Procedure (existing) | Change | New errors |
|---|---|---|
| `members.updateAccess` | input gains `projectIds: z.array(id).min(1).max(50).nullable().optional()`: omitted keeps the member's project limit as it is (a role change, its Undo and Make owner never widen access; companies with it are `one_access_kind`), null clears it, a list replaces it. Refine: not both `entityIds` and `projectIds` ("Choose companies or projects, not both"). The make-owner plug-in payload carries it and `current` (the target's access kind and rows when asked); approval goes stale if they changed, and a payload without `current` goes stale if the target now has a project limit. The approver always sees an Access line ("Only Victoria Gardens Phase 2"). | FORBIDDEN `project_limit` ("You can only give access to the projects you can see. Choose them instead of companies."); NOT_FOUND (a project outside the granter's scope, or `projects` unavailable); CONFLICT `project_unavailable` for a newly added archived project ("Victoria Gardens Phase 3 is archived. Choose another project."); projects the member already has stay, archived or not |
| `invitations.create` | the same `projectIds`; acceptance copies `invitation_project_limits` to `member_project_limits` in its transaction | same |
| `team.list` | `entityAccess` gains `{ kind: 'projects', projects: entityRef[], hiddenCount }`; projects outside the viewer's scope are counted, never named | – |
| `invitations.preview` | gains `projects: string[] \| null` (shown as "Only Victoria Gardens Phase 2" by the shared `projectAccessText`) | – |
| `account.me` | `member.projectIds: id[] \| null` and `member.projects: { id, name, archived }[] \| null` (the web labels archived ones, which `projects.options` leaves out) | – |
| `projects.create` | – | FORBIDDEN `project_limit_create` |

`assertGrantableProjects(tx, ctx, projectIds, held)` goes in `access/grants.ts`, beside `assertGrantableEntities`. It loads the projects through `projectScope` (so outside scope is NOT_FOUND) `FOR SHARE` (an archive waits, or wins and is seen), and refuses archived ones that aren't already `held`, naming the first. The copy on joining locks the invitation's projects the same way. `manage-rules.ts#withinGranterAccess` compares effective access: a target with a project limit is within a granter's access when every project is in the granter's scope.

### Site diary (PR 2): `packages/shared/src/projects/diary-schema.ts`, `diary-contract.ts`
Everything is on `forFeature('projects.site_diary')` and goes through `projectScope`. Inputs are `strictObject`. Lists use `paginated`.

**Shapes (sketch):**
- **`diaryRow`:**
  - `{ id, project: { id, name }, area: { id, name } | null, entryOn, savedOnDeviceAt, receivedAt, queued, author: { name }, workDone (first 280 characters), workers }`;
  - `delay: { reason, minutesLost, note } | null`, `photoCount`;
  - `thumbs[] { photoId, url } (first 3 visible)`, `linksExpireAt`;
  - `issue: { id, type, status } | null`, `archivedAt`.
- **`diaryDetail` = `diaryRow` plus:**
  - the full `workDone`, `phraseKeys`, `location | null`, `version`, `editableUntil`, `deviceClockAdjusted`;
  - `photos[] { id, position, takenAt, timeSource, location, locationSource, hidden: { reason, byName, at } | null, thumbUrl | null }`;
  - `issue` in full;
  - `can { edit, archive, restore, hidePhotos }`.
- **`issueRow`:** `{ id, project, area, type, description, status, raisedBy: { name }, raisedAt, openDays, resolvedBy, resolvedAt, entryId, thumb | null }`.

| Procedure | Input (sketch) | Output | Errors |
|---|---|---|---|
| `projects.diary.setup` | `{}` | `{ today, projects[] { id, name, entityName, status, areas[] { id, name }, lastWorkers[] { areaId \| null, workers, on } } (open and non-archived in scope, up to 50, in construction first), phrases: phraseKey[] (ordered by use), maxPhotos: 10, backDays: 7 }` | – |
| `projects.diary.create` | `{ clientId: uuid, expectedUserId, projectId, areaId \| null, entryOn, workDone, phraseKeys ≤12, workers, delay: { reason, minutesLost, note? } \| null, location: { lat, lng, accuracyM, at } \| null, savedOnDeviceAt, queued, photos ≤10: { position, fileId, thumbFileId, takenAt \| null, timeSource, location \| null, locationSource }, issue: { type, description, photoPosition? } \| null }` | `{ entry: diaryDetail, replayed: boolean }` | NOT_FOUND (project, area, feature); CONFLICT `project_archived`, `entity_archived`, `client_id_taken`, `other_person` ("This entry was saved by someone else on this phone."); BAD_REQUEST `entry_date` ("Pick today or a day in the last week."), `delay_note` ("Say what caused the delay."), `too_many_photos` ("Add up to 10 photos to one entry."), `file_unavailable` (`data.fileIds`), `photo_position`; FORBIDDEN (permission) |
| `projects.diary.list` | `paginationInput (pageSize ≤ 30).extend({ projectId?, entityId?, from?, to?, filter: 'all'\|'delays'\|'issues'\|'mine' = 'all' })`; `projectId` and `entityId` are intersected with scope | `paginated(diaryRow)` (one audited link batch per call) | – |
| `projects.diary.get` | `{ id }` | `diaryDetail` | NOT_FOUND |
| `projects.diary.update` | `{ id, expectedVersion, areaId?, entryOn?, workDone?, phraseKeys?, workers?, delay?, addPhotos? (same photo shape, total ≤10) }` | `diaryDetail` | CONFLICT `stale` (names who), `edit_window` ("This entry is over a day old. Add a new entry to correct it."), `entry_archived`; FORBIDDEN `not_author` ("Only Halima Yusuf can edit this entry."); BAD_REQUEST as create |
| `projects.diary.archive` / `restore` | `{ id }` (idempotent, safe for Undo) | `diaryDetail` | FORBIDDEN `not_author` (after 24 h, or another person's entry, without `projects.delete`) |
| `projects.diary.photoLink` | `{ photoId, disposition: 'inline'\|'attachment' }` | `{ url, expiresAt }` | NOT_FOUND (hidden, or outside scope); TOO_MANY_REQUESTS (Land's link limiter) |
| `projects.diary.hidePhoto` | `{ photoId, reason 3..300 }` | `diaryDetail` | FORBIDDEN; CONFLICT `photo_is_last_issue_photo` is **not** raised (a hidden issue photo simply isn't shown) |
| `projects.diary.restorePhoto` | `{ photoId }` | `diaryDetail` | FORBIDDEN |
| `projects.issues.list` | `paginationInput.extend({ projectId?, entityId?, status: 'open'\|'resolved'\|'all' = 'open', type? })` | `paginated(issueRow).extend({ counts: { open, safety, quality, other } })` | – |
| `projects.issues.get` | `{ id }` | `issueRow` (as a list item; thumbnail link unless the photo is hidden, one audited link as the list; scoped like `diary.get`, so an issue on an archived entry still opens by link) | NOT_FOUND (outside scope or another organization) |
| `projects.issues.resolve` / `reopen` | `{ id }` (idempotent) | `issueRow` | NOT_FOUND; CONFLICT `entry_archived` |

**`projects.home` (existing)** gains its slice 2 parts in the `pm` view. Each part is `null` when `projects.site_diary` isn't available (`ctx.features.has`):
- `onSite`: `{ workersToday, perProject[] { projectId, name, workers }, yesterdayWorkers, delaysThisWeek, entriesToday }`.
- `issues`: `{ open, byType { safety, quality, other } }`.
- `todayOnSite[]`: up to 8, `{ entryId, project, area, authorName, receivedAt, workers, delay }`.
- Queue kinds:
  - `diary_missing` (amber; due yesterday): open projects `in_construction` with no entry yesterday, skipping yesterday when it was a Sunday;
  - `issue_open` (rose for safety, amber otherwise; due = raised day).

**`create` in one transaction:**
1. Lock the project `FOR SHARE` (a concurrent archive is serialised), then `assertWritable`.
2. Insert on conflict `(organization_id, client_id)` do nothing. On a conflict, load the stored entry: the same author is a replay, anyone else gets `client_id_taken`.
3. Check the area belongs to the project (archived areas are accepted: an offline phone may hold one).
4. Clamp `savedOnDeviceAt` and check the date window against Lagos.
5. `attachFile` for each full and thumbnail file under `site_photo` (wrong purpose, another person's upload or a swept file → `file_unavailable` with its ids).
6. Insert the photos, then the issue.
7. Write `recordAudit`.

`common/errors.ts`:
- CONFLICT `client_id_taken`, `other_person`, `edit_window`, `entry_archived`, `project_limit_create`, `project_unavailable`;
- BAD_REQUEST `entry_date`, `delay_note`, `too_many_photos`, `photo_position`;
- FORBIDDEN `project_limit`, `not_author`.

**Shared files:**
- `projects/diary-catalog.ts`: delay reasons and labels; `TIME_LOST_CHIPS`; `DIARY_PHRASES` (key → label, 12); `DIARY_EDIT_HOURS = 24`; `DIARY_BACK_DAYS = 7`; `MAX_DIARY_PHOTOS = 10`; issue types; `workersToday(entries)` (a pure rule, used by the server and tests).
- `files/purposes.ts`: `site_photo` (feature `projects.site_diary`, module `projects`, action `create`, "add site photos", 4 MiB, `['jpeg']`, kind message "Add a photo (JPG)."). `FilePurposeDef` gains `rejectMetadata?: true`, read by `files.service.ts#completeUpload` on the bytes it already sniffs. `MAX_UPLOADS_IN_PROGRESS` becomes 30.

---

## 6. Permissions

| Procedure | Module × action ("Only … can ___") | Default roles |
|---|---|---|
| `diary.list`, `get`, `photoLink`, `issues.list`, `issues.get`, `home` parts | projects.view ("see the site diary") | Owner, Admin, PM, Land & legal, Sales, Finance, Facility, Viewer |
| `diary.setup`, `create`; `files.startUpload` with `site_photo` | projects.create ("add diary entries") | Owner, Admin, PM |
| `diary.update` | projects.create, and the author within 24 h (service) | the author |
| `diary.archive`, `restore`, `hidePhoto`, `restorePhoto` | projects.create in middleware. The service then needs the author within 24 h, or `projects.delete` | Author; Owner, Admin, PM (delete) |
| `issues.resolve`, `reopen` | projects.edit ("resolve issues") | Owner, Admin, PM |
| `members.updateAccess`, `invitations.create` (with projects) | unchanged (Team), plus project grant rules (§5) | Owners and admins |

- **Scope:** every diary and issue read and write goes through `projectScope`, which now includes project limits. `projectId` and `entityId` inputs are intersected with it. Rows outside answer NOT_FOUND.
- **Middleware for archive and hide:** the router uses `requirePermission('projects','create')` and the service checks "author within 24 h, or `delete`". `assertModulePermission` gives the refusal with who to ask.
- **Default role table:** unchanged.
- **Maker-checker:** none (spec: diary and issue changes are evidential, reversible and audited). Project limits go through the existing make-owner rule only when the role becomes Owner.
- **Tests:** `permissions-matrix.test.ts` covers every new procedure × nine roles, plus Funmi (admin limited to Parkview) and **Halima** (PM limited to Victoria Gardens Phase 2).

---

## 7. Audit and approvals

**New audit actions** (labels in `audit/projects-labels.ts`; field labels too):
- `projects.diary.created`, `.updated` (before and after per field), `.archived`, `.restored`;
- `projects.diary.photo_hidden` (with the reason), `.photo_restored`;
- `projects.issue.raised`, `.resolved`, `.reopened`;
- `projects.file.link_issued` (reused, `metadata.purpose = 'site_photo'`, a count per batch; audit log only).

**Targets:**
- Entries: `{ type: 'diary_entry', id, label: "Diary · Victoria Gardens Phase 2 · 30 Nov" }`.
- Issues: `{ type: 'project_issue', id, label }`.
- `metadata.projectId` and `entityId` go on both. They don't appear in the project's Activity column (question 11). The feed and the Issues tab show who and when, and the audit log has everything.

**Metadata:** `{ clientId, queued, replayed? }`. A replayed create writes no second event. Coordinates and work text are stored in `after` (it is the record), never in logs.

**Access changes:**
- `member.access_changed` before and after gain `projects` (names).
- `invitation.created` gains `projects`.
- The labels in `audit/labels.ts` render "Victoria Gardens Phase 2 only".

**Approvals:** none new. The make-owner plug-in (`modules/members/approvals.ts`) adds `projectIds` to its payload and `describe` ("Access: Victoria Gardens Phase 2"). `execute` re-checks the projects through `assertGrantableProjects`.

---

## 8. Role homes

Everything follows `?entity=` and `?project=`, intersected with the viewer's scope. Halima's Home is the PM's, with her project as a fixed label.

| Part | Content |
|---|---|
| **On site today** tile (PM tile 2, `live: 'projects_on_site'`) | "84 workers" · "Yesterday 79 · 2 delays this week". With one project chosen, only it. With none today: "No diary yet today" → **Add diary entry** (with projects.create). |
| **Open issues** tile (PM tile 4, `live: 'projects_issues'`) | "3" · "1 safety, 2 quality"; "No open issues" → nothing. Opens `/diary?filter=issues`. |
| **Today on site** panel (second PM panel, beside *Milestones next 30 days* on desktop, below it on phones) | Today's entries: time · author · project · area · workers · "Delay: materials · full day"; up to 8; "View site diary" → `/diary`. Empty: "No entries yet today." |
| PM queue | `diary_missing` "No diary yesterday on Victoria Gardens Ph 2" → **Add diary entry** (`/diary/new?project=`) · `issue_open` "Safety issue open 3 days · scaffold, Block B" → **Open issue** (`/projects/$id?tab=issues&issue=`). Sorted with slice 1's items by due date, then impact. |
| PM phone | Tabs **Home · Diary · Projects · Documents**: `MOBILE_TAB_PRIORITY.project_manager = ['diary','projects','documents']`, and the Diary tab opens `/diary/new` (new `NavItem.mobileTo`). A sticky **Add diary entry** on Home for creators. The outbox chip sits in the top bar. |
| MD | Nothing new. |

**Loading:**
- No new door. The parts ride the existing `projects` home chunk (`features/projects/home/`), and `projects.home` stays one read.
- `home-kpis.ts` adds the two `live` keys to the PM set; `needsProjectsHome` is unchanged.

**Budget:**
- **Home's first load:** at most **+1.0 KB** over 194.3 KB, reported before and after in PR 3 and PR 4. The new entry-side pieces:
  - the `sw-register` lazy call;
  - the outbox chip's lazy slot in `top-bar.tsx`;
  - `_app`'s lazy offline-boot fallback;
  - the `diary` nav item, `mobileTo` and the two live keys;
  - the route-tree entries for `/diary` and `/diary/new`;
  - the two route search parsers, added to `ALLOWED`.
- `FORBIDDEN` adds `features/site-diary/`, `idb` and `sw/`.
- **Chunk budgets (gzipped):**
  - `/diary/new` route with its form, compression, EXIF reader and `idb`: ≤ 45 KB;
  - outbox chip: ≤ 3 KB;
  - queue sheet: ≤ 8 KB;
  - photo worker: ≤ 4 KB;
  - `/diary` feed route: ≤ 40 KB;
  - entry sheet and issue sheet: ≤ 20 KB each;
  - the projects home chunk stays ≤ 15 KB;
  - precache total about 280 KB, a one-time download.

---

## 9. Web

**Routes** (`apps/web/src/routes/_app/_shell/`):
- `diary.tsx`: the layout (`moduleGuard('projects')` plus the `projects.site_diary` feature, `Outlet`).
- `diary/index.tsx`: the **Site diary** page.
  - `staticData.projectFilter = true`.
  - `validateDiarySearch`: `filter` = all · delays · issues · mine; `from`, `to`, `page`; `entry=<id>` opens the entry sheet.
- `diary/new.tsx`: quick entry on every width (question 4). Precached.
  - Search: `project`, `area`.
  - Offline-capable: it reads `setup` from IndexedDB when the network fails.
- `projects/$projectId.tsx`: `tab` gains `diary` and `issues`; `entry=` and `issue=` open their sheets.

**Screens:**

| Screen | Board | Build from |
|---|---|---|
| Quick entry `/diary/new` | SiteDiaryMobile (approved; departures in spec and §12) | Header "New diary entry" · project picker (a fixed line with one project) · the offline banner "No signal. Entries save on this phone and sync when you're back online." · **Where**: area chips with Site-wide, last used per project remembered on the device · GPS line "Location · 6.4698° N, 3.5852° E · 08:14" / "Location not available" · **Work done**: textarea with phrase chips · **Workers on site**: −/+ stepper, 44 px, "Yesterday: 38" / "Last: 38 · 28 Nov" · **Any delays?**: None, Weather, Materials, Labour, Power, Funding, Approvals, Other; then **Time lost** chips 1 h, 2 h, Half day, Full day, Hours; the *Other* note · **Photos**: **Camera** (`<input type=file accept="image/jpeg,image/png,image/heic" capture=environment multiple>`) plus a gallery pick; thumbnails with a remove ×, "No location" on a photo without one; "Photos are compressed to save data." · **Report an issue** disclosure: type chips, what's wrong, "Use a photo" · Date: "Today" with "Change" (up to 7 days back) · sticky **Save entry** / **Save entry (offline)**. The desktop layout is one 640 px column. `react-hook-form` uses the shared zod schema. `UnsavedChangesDialog`. |
| Outbox chip and queue sheet | SiteDiaryMobile (sheet), OfflineBanner | Chip "2 queued" (amber), "Sign in to sync", or nothing when everything has synced. Sheet "Waiting to sync": rows "Diary · Block C · 2 photos · 3.1 MB · saved 08:14" with the state ("Sending photo 2 of 3", "Waiting for signal", "Upload paused. It will continue when you're back online."); a refused row shows its reason, **Copy text** and **Remove**; **Try again** on failures. The footer gives the board line "Vento retries every 2 minutes and on reconnect. Nothing is lost if the app closes.", plus the iOS line when relevant. |
| Sign-out warning | – (`pattern`: `ConfirmDialog`) | In `features/account/sign-out.ts`: "2 entries haven't synced" · "If you sign out, they stay on this phone until you sign in again." · **Sign out anyway** / **Cancel**. |
| Site diary page `/diary` | – (`pattern`, from the ProjectDetail feed) | `PageHeader` "Site diary" with "{n} entries this week · {d} delays" · **Add diary entry** · `FilterChips` All, Delays, Issues, Mine · the feed grouped by date ("Today", "Yesterday", "Fri 28 Nov"). Each item: "07:42 · Halima Yusuf · Block C" · project name (when all projects) · work text (2 lines) · "42 workers" · "Delay: materials · full day" · thumbnails (3, `loading=lazy`, width and height set) · "Saved offline · synced 18:02" · "Logged on 2 Dec for 30 Nov" · issue chip. Empty: "No diary entries yet. Add the first one from site." → **Add diary entry**. Filtered-empty and error states. |
| Project page tabs | ProjectDetail (feed) | Tabs "Plan & milestones", "Site diary", "Issues" (the last two only with the feature). *Site diary* is the same feed, filtered to the project. ⋯ **Add diary entry** → `/diary/new?project=`. |
| Entry sheet (`?entry=`) | – (`pattern`) | `SheetFrame`: the full text, facts (area, date, workers, delay, location with accuracy, saved and synced times, the clock note), a photo grid (tap opens the full photo through `photoLink`; a hidden photo shows "Photo hidden · {reason}" with **Restore** for whoever may), the issue card. ⋯ **Edit** (author within 24 h; the same form in the sheet, online only) · **Archive** (Undo) · **Hide photo** (reason dialog). After 24 h: "This entry is over a day old. Add a new entry to correct it." |
| Issues tab and issue sheet (`?issue=`) | – (`pattern`) | List "Open issues" with chips Open / Resolved and a type filter. Rows: type badge (Safety rose, Quality amber, Other slate; with text, never colour alone) · description · area · "Open 3 days" · raised by. Sheet: details, its photo, **Open entry**, **Resolve** → toast "Issue resolved · Undo"; resolved shows "Resolved by Kunle Ojo, 1 Dec 2026" · **Reopen**. Empty: "No open issues on this project." |
| Team: invite and member access | – (`pattern`, changes the Team rows) | `entity-access-field.tsx` becomes an **Access** radio group: "All companies" · "Some companies" (the existing picker) · "Some projects" (a new `project-access-field.tsx`, a searchable multi-select on `projects.options`, shown only when `projects` is available and the granter can view projects). Note: "They'll see only these projects, and their companies elsewhere in Vento." The Team access column shows "Victoria Gardens Phase 2" / "2 projects" with the hidden count. The invitation summary on Accept shows the projects. |
| Project filter | – (built) | With exactly one project in scope (`options.total === 1` and `me.member.projectIds` set), a fixed label with no menu. |
| ⌘K | – | `project-commands.tsx`: "Add diary entry" and "Go to Site diary" (with the feature and the permission). |

**The `features/site-diary/` folder:**
- `outbox/db.ts`: the `idb` schema and per-person key ranges.
- `outbox/outbox.ts`: save, list, remove and count; BroadcastChannel updates between tabs.
- `outbox/sync.ts`: the engine (Web Locks, ordering, backoff, error classification).
- `outbox/classify.ts`: the server error → *retry / pause / refused* reason, with the copy.
- `photos/prepare.ts` and `photos/photo-worker.ts`: decode, resize, thumbnail and JPEG; main-thread fallback.
- `photos/exif.ts`: GPS, DateTimeOriginal and offset only.
- `location/use-location.ts`: `watchPosition` while the form is mounted; the last fix ≤ 2 min old at save.
- `setup/setup-cache.ts`.
- `offline/session-snapshot.ts`.
- `offline/offline-boot.ts`.
- `sw-register.ts`.
- `chip/outbox-chip.tsx` and `chip/queue-sheet.tsx`.
- `form/*`: the entry form, field components, `entry-values.ts` (schema to payload).
- `feed/*`: the feed list, item, entry sheet and photo grid.
- `issues/*`: the issues list and issue sheet.

**Also changed:**
- `apps/web/src/sw/sw.ts` (the service worker);
- `apps/web/vite.sw.config.ts`;
- `apps/web/scripts/sw-precache.mjs` and `scripts/chunk-closure.mjs` (the closure logic shared with `bundle-check.mjs`).

**Reused:**
- `MultipartUpload` (it takes a `File`, made from the Blob), `lib/connection.ts`, `session-expired`;
- `SheetFrame`, `PageHeader`, `FilterChips`, `StatusBadge`, `EmptyState`, `ConfirmDialog`, `UnsavedChangesDialog`, `HomeQueue`, `home-panel.tsx`, `StatCard`;
- `todayInLagos`, `useOverlayHistory`, `use-media-query`;
- slice 1's `project-filter` and `current-project`.

**States:**
- skeletons the size of the content;
- the offline banner on the entry route;
- writes other than diary saves (edit, archive, resolve, hide) are disabled offline with "You're offline. …";
- 375 px with no sideways scroll, 44 px targets, dark mode on tokens, axe in light and dark;
- INP ≤ 200 ms while photos compress, because the work runs in the worker.

---

## 10. Seed (golden thread)

`apps/api/src/db/seed-site-diary.ts` and `seed-site-diary-data.ts`, called after `seed-projects.ts`.
- **Idempotent:** fixed `clientId`s mean a rerun replays. Everything goes through the real services. Dates are relative to the run day.
- **Halima Yusuf** (`project_manager`) is limited to **Victoria Gardens Phase 2** through `member_project_limits` (the `seed.ts` person gains `onlyProject`).
- **Victoria Gardens Phase 2 diary,** for the past 14 days (Mon–Sat), across Block A, Block B and Block C:
  - workers 30–45;
  - **two entries `queued`**, saved 6 and 9 hours before they were received;
  - **a two-day delay**: two consecutive days, reason `materials`, full day (480) each;
  - one entry "Logged on {d} for {d−1}";
  - one open **safety issue**, "Scaffold on Block B missing toe boards", raised 3 days ago with a photo;
  - one quality issue, resolved by Kunle Ojo;
  - nothing yet today, so the queue shows "No diary yesterday" only on Lekki Pearl. Victoria Gardens has an entry yesterday.
- **Lekki Pearl:** two old entries, none yesterday (queue item).
- **Parkview:** today's entries, so *On site today* and *Today on site* have data.
- **Photos:** small generated JPEGs (solid colour, without metadata) uploaded through the storage driver, two per entry on the last three entries.
- `seed-site-diary.test.ts` asserts:
  - Halima's scope: only Victoria Gardens Phase 2 in `projects.list`, `options`, `diary.list` and `home`;
  - workers today, delays this week, the issue counts and the queue items.
- `e2e-fixtures.ts` gains `siteDiary`, which resets Halima's entries and clears the outbox state between e2e runs.

---

## 11. File-by-file change list, in build order

**PR 1: Project access limits (API and Team web), about 2.5 days**
- `docs/decisions/0030-…` (status line).
- `packages/shared/src/access/schema.ts` (`projectLimit`, `updateMemberAccessInput`, `createInvitationsInput`, `invitationPreview.projects`).
- `packages/shared/src/team/schema.ts` (`entityAccess` adds `projects`).
- `packages/shared/src/account/schema.ts` (`member.projectIds`).
- `packages/shared/src/common/errors.ts`, `audit/labels.ts`.
- `apps/api/src/db/schema/access.ts`; `drizzle/0030_project_limits.sql`, `0031_project_limits_guards.sql`, `meta/`; `lib/errors.ts`.
- `apps/api/src/access/effective-limits.ts` (+ test, + the grep guard).
- `apps/api/src/access/context.ts`, `grants.ts` (`assertGrantableProjects`), `manage-rules.ts`.
- `apps/api/src/approvals/eligibility.ts`, `modules/approval-rules/approval-rules.service.ts`, `modules/land/encumbrance-emails.ts`, `modules/entities/entities.service.ts`, `modules/team/team.service.ts`.
- `apps/api/src/modules/members/members.service.ts`, `approvals.ts`; `modules/invitations/invitations.service.ts`, `approvals.ts`; `modules/account/account.service.ts` (`me`).
- `apps/api/src/modules/projects/project-access.ts` (`projectScope`), `project-manager.ts` (`coversProjectSql`), `project-create.service.ts` (`project_limit_create`).
- `apps/api/src/test/factories.ts` (`createMember(org, { projectIds })`, `createInvitation` too), `isolation.test.ts`, `permissions-matrix.test.ts`, `projects.scope.test.ts`.
- `apps/api/src/db/seed.ts` (Halima, `onlyProject`).
- `apps/web/src/features/team/entity-access-field.tsx`, new `project-access-field.tsx` (+ test), `member-access-form.tsx`, `invitation-sheet.tsx`, `team-cells.tsx`, `team-cards.tsx`, `use-save-access.ts`; `features/invitations/invitation-summary.tsx`.
- `apps/web/src/features/projects/filter/project-filter.tsx` (+ test: fixed label); `projects-page.tsx` (New project hidden when limited).
- e2e `team/project-access.spec.ts`.
- Docs: DOMAIN *Access limit*, journey J-ONB-02, SCREENS Team rows, CHANGELOG.

**PR 2: Site diary and issues API, guards, home, seed, about 3.5 days**
- `packages/shared/src/projects/diary-catalog.ts` (+ test), `diary-schema.ts` (+ test), `diary-contract.ts`; `contract.ts` (register `diary` and `issues`); `schema.ts` (`projectsHome` parts); `files/purposes.ts`; `audit/actions.ts`, `audit/projects-labels.ts`; `common/errors.ts`.
- `apps/api/src/db/schema/site-diary.ts`, `index.ts`, `files.ts` (the enum value); `drizzle/0032_site_diary.sql`, `0033_site_diary_guards.sql`; `lib/errors.ts`.
- `apps/api/src/modules/files/files.service.ts` (`rejectMetadata` check, + test), `files/jpeg-segments.ts` (+ test).
- `apps/api/src/modules/projects/`:
  - `diary-access.ts`: `loadEntry` through `projectScope`, `assertCanChangeEntry` (author ≤ 24 h, or delete);
  - `diary-create.service.ts` (+ test): idempotent create, date window, clock clamp, photos, issue;
  - `diary.service.ts` (+ test): setup, list, get, with thumb links batched;
  - `diary-changes.service.ts` (+ test): update, archive, restore, hide and restore photo;
  - `issues.service.ts` (+ test);
  - `diary-photos.ts`: `attachFile` ×2 and `signDownload`;
  - `projects-home.service.ts` (+ test, slice 2 parts and queue kinds);
  - `projects.router.ts`;
  - `diary.guards.test.ts`, `diary.concurrency.test.ts`, `diary.scope.test.ts`.
- `apps/api/src/test/factories.ts` (`createDiaryEntry`, `createIssue`), `isolation.test.ts`, `permissions-matrix.test.ts`, `e2e-fixtures.ts`.
- `apps/api/src/db/seed-site-diary.ts`, `seed-site-diary-data.ts`, `seed-site-diary.test.ts`; `seed.ts`.
- Docs: DOMAIN terms, `ARCHITECTURE.md` (effective limits, diary).

**PR 3: Quick entry, outbox and offline shell, about 5 days** (starts on PR 2's shared commit)
- `apps/web/src/features/site-diary/` `outbox/*`, `photos/*`, `location/*`, `setup/*`, `offline/*`, `sw-register.ts`, `chip/*`, `form/*` (each with tests).
- `apps/web/src/routes/_app/_shell/diary.tsx`, `diary/new.tsx`; `routes/_app.tsx` (lazy offline fallback).
- `apps/web/src/components/shell/top-bar.tsx` (chip slot); `features/account/sign-out.ts` (the warning and clearing the snapshot and setup cache); `main.tsx` (lazy `sw-register` after first render).
- `apps/web/src/features/shell/nav.ts` (`diary` item, `mobileTo`, PM priority), `nav-paths.ts`, `components/shell/mobile-tabs.tsx`, `nav.test.ts`.
- `apps/web/src/sw/sw.ts` (+ unit test of the routing table), `vite.sw.config.ts`, `scripts/sw-precache.mjs`, `scripts/chunk-closure.mjs`, `scripts/bundle-check.mjs` (closure reused; `FORBIDDEN` and `ALLOWED`); `package.json` (`idb`; a `build` step for the worker); the `/sw.js` cache headers noted for devops.
- e2e `projects/site-diary-offline.spec.ts`, `projects/site-diary-photos.spec.ts`.
- Docs: decisions 0031 and 0032 and their index entries, SCREENS (quick entry, outbox), CHANGES.

**PR 4: Feed, entry sheet, issues, Site diary page, Home, ⌘K, docs, about 4 days** (in parallel with PR 3)
- `apps/web/src/features/site-diary/feed/*`, `issues/*` (with tests); `routes/_app/_shell/diary/index.tsx`.
- `apps/web/src/features/projects/detail/project-search.ts` (tabs and sheets), `project-page.tsx`, `project-menu.tsx`.
- `apps/web/src/features/projects/home/` `on-site-tile.tsx`, `issues-tile.tsx`, `today-panel.tsx`, `pm-section.tsx`, `projects-home-words.ts` (+ test), `home-tile.tsx`; `features/shell/home-kpis.ts` (+ test).
- `apps/web/src/features/projects/project-commands.tsx`.
- e2e `projects/site-diary-feed.spec.ts`, `projects/issues.spec.ts`, `home` PM additions, `accessibility.spec.ts`.
- Docs (§13).

---

## 12. Tests

**Shared:**
- `diary-catalog`: `workersToday` (the latest per area, Site-wide as one area, several entries a day).
- Time-lost chips map to minutes.
- Phrase keys are valid.
- Schema copy: date window, *Other* without a note, 11 photos, minutes not a multiple of 30, both `entityIds` and `projectIds`.

**Access (PR 1, real Postgres, `withRollback`):**
- **Effective limits:** none (all); companies; projects (derived companies); both (intersection); a project moved to another company (lost, never gained); an archived project kept and read-only.
- **The grep guard:** no other module reads the limit tables.
- **`requireAllEntities` refuses Halima.** `couldApprove`, approval-rule gaps, encumbrance emails, `membersOnlyThisEntity` and the Team entity filter treat her as limited to Victoria Gardens Dev. Ltd. The manager picker refuses her for other projects of the same company.
- **Granting:** a project-limited granter can't give companies, all companies, or a project outside their own; a company-limited granter gives projects in their companies only; archived → `project_unavailable`; an unknown or foreign id → NOT_FOUND; `projects` unavailable → NOT_FOUND.
- **Invitations:** accepting copies the project limits; the preview names them.
- **The make-owner plug-in** carries `projectIds`; `execute` re-checks them.
- **`projects.create`** by Halima → `project_limit_create`.
- **Scope walk** (`projects.scope.test.ts`): every Projects procedure as Halima. Only Victoria Gardens Phase 2 shows in lists, options and Home; every id of Parkview, Lekki or Abuja (same company or another) answers NOT_FOUND, with no writes.

**Diary (PR 2):**
- **Create:**
  - the happy path with 3 photos, an issue and a location; `projects.diary.created` and `projects.issue.raised` audited;
  - **a replay with the same `clientId` returns the same entry, `replayed: true`, with one row, one audit event and the photos attached once**;
  - two concurrent creates with one `clientId` → one row (`diary.concurrency.test.ts`);
  - a `clientId` used by another author → `client_id_taken`; `expectedUserId` mismatch → `other_person`;
  - the date window on the device day (−7 accepted, −8 refused, tomorrow refused); a save 9 days before receipt is accepted for its own day;
  - device clock ahead → clamped and flagged;
  - an archived area is accepted; another project's area → NOT_FOUND;
  - an archived project → `project_archived` (service and trigger); an archived company → `entity_archived`;
  - a file of another purpose, another uploader or swept → `file_unavailable` with ids; the thumbnail missing → refused;
  - *Other* without a note; 11 photos.
- **Update:** by the author within 24 h; stale version names who; after 24 h → `edit_window` (service and trigger, time moved with `now()` override); another member → `not_author`; adding photos up to 10.
- **Archive and restore:** author ≤ 24 h; another person's entry with and without `delete`; idempotent (Undo); archived entries and their issues leave lists.
- **Photos:** hide needs a reason; a hidden photo gets no link (NOT_FOUND) and shows "Photo hidden" in detail; restore. Links are audited once per batch, last 300 s, and only for the `site_photo` purpose.
- **List:** each filter; `projectId` ∩ scope; ≤ 50 KB for 30 rows; `EXPLAIN ANALYZE` noted in the PR.
- **Setup:** open projects only, last workers per area, phrase order by use.
- **Issues:** resolve and reopen idempotent and audited; counts by type; projects.edit needed.
- **Home:** `workersToday` equals shared on fixtures; yesterday; delays this week; `diary_missing` skips Sundays and projects not in construction; `issue_open` severity; parts null without the feature; Halima and Funmi see only their scope.
- **Files:** `site_photo` refuses PNG and HEIC bytes and a JPEG with an APP1 Exif or XMP segment; accepts a canvas JPEG.
- **Guards** (`diary.guards.test.ts`): every trigger (no delete, immutable columns, the 24-hour content lock, photo columns fixed, writes refused on an archived project, TRUNCATE).
- **Cross-cutting:** `isolation.test.ts` adds every diary, photo, issue and limit id (another organization's → NOT_FOUND, no writes); the permissions matrix; feature off → every diary procedure NOT_FOUND and the Home parts null; `procedure-guard.test.ts` runs automatically.

**Web unit:**
- `exif.ts`: fixtures from an Android camera, an iPhone (JPEG), a file with no EXIF, a truncated file and big-endian TIFF.
- `prepare.ts`: long edge 1,600 and 400; orientation; output has no APP1 (checked with `jpeg-segments` logic copied as a test helper).
- Outbox (`fake-indexeddb`):
  - per-person isolation (user B's list and sync never see A's);
  - survives a "reload" (a new connection);
  - Undo before sending.
- Sync engine with a fake API and clock:
  - order; one at a time;
  - a retry after a timeout sends the same `clientId`;
  - 401 pauses and resumes for the same user only;
  - a refusal keeps the entry with its reason and doesn't block the next;
  - `file_unavailable` re-uploads;
  - `too_many_uploads` aborts its own stale uploads;
  - backoff caps at 2 minutes;
  - two runners → one (Web Locks mock).
- `classify.ts`: every error to its copy.
- Offline boot: a network failure with a snapshot renders only `/diary/new`; a 401 never uses the snapshot; sign-out clears it.
- `sw.ts` routing: `/rpc`, `/api`, `/health` and `/console` bypass; app navigations fall back; hashed assets cache-first.
- Nav: PM tabs Home · Diary · Projects · Documents; the Diary tab → `/diary/new`.
- Feed grouping and words.
- Project filter fixed label.
- The Team access field's three kinds.

**e2e** (desktop and 375 px; axe in light and dark):
- **`site-diary-offline.spec.ts` (J-PRJ-02):**
  1. As Halima, open `/diary/new` online once.
  2. Go offline (`context.setOffline(true)`), reload: the form opens, pre-filled.
  3. Tap "Concrete pour", workers +, *Materials · Full day*, 2 photos (fixture JPEGs), **Save entry (offline)**: toast with Undo, chip "1 queued".
  4. Close and reopen the page (a new page in the same context), still offline: the chip is "1 queued".
  5. Go online: "1 entry synced"; the feed shows it once with "Saved offline · synced …".
  6. API check: one row for the `clientId`.
- **Same spec, other cases:**
  - Kunle signs in on the same context after Halima signs out ("Sign out anyway"): no chip, and nothing is sent as Kunle;
  - Halima signs in again: it syncs;
  - the project is archived while an entry is queued: refused, with **Copy text**;
  - the session expires while queued: "Sign in to sync", and it syncs after sign-in.
- **`site-diary-photos.spec.ts`:** a photo with no GPS is saved with "No location"; an 11th photo → "Add up to 10 photos to one entry."; the uploaded file has no EXIF (downloaded and checked).
- **`site-diary-feed.spec.ts`:** the project tab and `/diary` filters; the entry sheet; edit within 24 h; archive with Undo; hide a photo with a reason and restore it.
- **`issues.spec.ts`:** raise one in an entry, the PM resolves it with Undo, reopens it; the Home tile and queue change.
- **`team/project-access.spec.ts`:** invite with "Some projects"; Halima's list, ⌘K and Home show only her project; the filter is a fixed label; another project's URL → "not found".
- **`e2e/home`:** the PM tiles *On site today* and *Open issues*, the *Today on site* panel and the two queue items.
- **CI:** `pnpm bundle:check` (≤ 200 KB, no FORBIDDEN leak) and the precache list check (the script fails if `/diary/new`'s closure is missing).

---

## 13. Docs in the same PRs

- **Decisions:** 0031 and 0032 (PR 3), with index entries in `docs/decisions/README.md`; 0030's status line (PR 1).
- **DOMAIN.md:**
  - **Access limit:** one kind at a time on screen; project-limited members can't add projects (PR 1).
  - **Site diary entry:** the spec's line, plus: date window from the phone's save day, edits by the author for 24 hours after it reaches Vento, workers today = the latest per area, half day 4 h and full day 8 h (PR 2).
  - **Site photo** (new term): compressed on the phone, only time and location kept, hidden with a reason and never deleted.
  - **Issue** (new term).
  - **Offline queue / outbox** (new term): per person, survives restarts, each entry synced once, refused entries kept with the reason.
- **SCREENS.md:**
  - rows 95–96 → built (quick entry with its board; feed);
  - new rows: Site diary page (`pattern`), Outbox chip and queue sheet, sign-out warning (`pattern`, OfflineBanner), Issues tab and sheet (`pattern`), Entry sheet (`pattern`), Team access with projects (row 216–217 update);
  - the Home PM row gains *On site today*, *Open issues*, *Today on site* and the diary and issue queue items;
  - the App shell row gains the outbox chip and the PM's phone tabs.
- **CHANGES.md:**
  - the spec's SiteDiaryMobile departures: delay chips with Weather, Funding and Approvals; time lost as chips; the issue in the entry; four tabs;
  - "Hours lost" becomes "Time lost";
  - "GPS locked" becomes "Location ·";
  - quick entry is a page on desktop too (no sheet);
  - the entry detail is a sheet;
  - the retry line uses the board's 2 minutes;
  - the Diary tab opens the form.
- **Journeys** (`03-projects-and-site.md`):
  - **J-PRJ-02** rewritten to the spec and this plan: one worker total; reasons; time-lost chips; issue inside; no "Share with buyers" or voice; the outbox; refused entries; sign-out; "Watch for: sync conflict" becomes "a retried sync keeps one entry". Status `built`, test `site-diary-offline.spec.ts`.
  - `01-onboarding-and-access.md` J-ONB-02: "Access: all companies, some companies or some projects".
  - `00-golden-thread.md` step 5: two entries, each a full day lost to materials.
- **Help** (`docs/help/projects/`): `log-the-site-diary.md` (with offline), `site-issues.md`, and `docs/help/team/limit-access-to-projects.md`; the index.
- **CHANGELOG.md:** "Projects (early access): the site diary from your phone, even with no signal; site issues; and limiting a team member to chosen projects."
- **ARCHITECTURE.md:** `access/effective-limits.ts`; the `features/site-diary` outbox; the service worker and offline boot; the precache build step.
- **`.env.example`:** nothing new.

---

## 14. Risks and open questions

1. **Raw limit reads missed.** A new or overlooked query that reads `member_entity_limits` would treat Halima as "all companies". The grep guard test and the scope walk with Halima on every Projects procedure cover it. The security audit of PR 1 should re-run the review checklist's isolation greps.
2. **Approvals by project-limited members (slice 4).** Eligibility uses derived companies, so Halima could be eligible for a PO in another project of Victoria Gardens Dev. Ltd if her role had Approve. Projects' PO plug-in must add `coversProjectSql` to its step targets in slice 4. Noted in the slice 4 at-a-glance.
3. **The phone's clock** defines the 7-day window. A member could backdate the device. Bounded after the security review (30 Nov): an unqueued save is taken at the server's time when its clock is more than 10 minutes off; a queued entry may be at most 30 days old (refused beyond, in zod, the service and the database); a wait over 24 hours is in the audit event. Within those bounds a member can still date an entry up to 37 days back by setting the clock back and marking it queued. The feed shows both times ("Saved on phone 12 Nov · reached Vento 30 Nov"), and the audit has `received_at` and the wait. Accepted.
4. **iOS storage eviction** after 7 days without use, and Safari's support for Web Locks, `createImageBitmap` orientation and OffscreenCanvas. There are fallbacks (main thread; idempotency instead of locks). The iOS line goes in the queue sheet. Android Chrome is the target and the e2e browser.
5. **Android and iOS remove location from photos** shared to the browser, so `device` will be the usual source. The UI and label say "Location from the phone at {time}".
6. **Offline boot shows the last signed-in person** on a shared phone with no signal. It is limited to the entry form and cleared on sign-out. The device lock is the boundary.
7. **Service worker mistakes are sticky** (a bad worker can serve old code). Mitigations:
   - navigation is network-first;
   - a version check in the page compares the build id and posts `skipWaiting` only on **Reload**;
   - a "kill switch": a worker that unregisters itself, kept in the repo for emergencies;
   - devops serves `/sw.js` with `Cache-Control: no-cache`.
8. **The per-person upload cap rises to 30** (amends 0025). It is still bounded, and the sweep is unchanged.
9. **Thumbnails are made on the phone**, so a client that skips them can't save (the API requires `thumbFileId`). Old entries can't be regenerated server-side. Accepted, because there's no server image pipeline.
10. **Bundle headroom:** +1.0 KB is estimated against 5.7 KB of headroom. PR 3 and PR 4 report the numbers. The route tree grows with every route.
11. **Retention of site photos** isn't set. Legal must decide before `projects.site_diary` leaves `internal` (decision 0032). The DPIA update is also owed.
12. **Moving a project to another company** silently changes a project-limited member's derived companies (0030's consequence). Team's access column always names projects, so it stays understandable.
13. **Undoing someone else's hide or archive** needs `projects.delete` (security review, 30 Nov): the author can't restore a photo a manager hid, even within 24 hours. The detail's `can.restore` follows it; there's no per-photo flag, so the web learns of a refused photo restore from the FORBIDDEN answer, which names who can do it.
14. **Audit log and project limits:** `requireAllEntities` refuses a member with project limits as well as company limits, so a project-limited member with Settings edit can't read the organization-wide trail.

---

## 15. Size and split

About **15 developer-days** in four PRs. Project limits ship first because they are small, security-sensitive and needed by everything else.

| PR | Contents | Size | Parallelism |
|---|---|---|---|
| 1 · Project access limits | §11 PR 1 | ~2.5 days, ~1,600 lines | Backend first (effective limits, then grants); Team web in parallel once the shared schema commit lands. Security review before merge. |
| 2 · Diary and issues API | §11 PR 2 | ~3.5 days, ~2,600 lines | The shared catalog, schemas and contract are the first commit; PR 3 and PR 4 start on it the same day. Migrations and guards run in parallel with the services. |
| 3 · Quick entry, outbox, offline shell | §11 PR 3 | ~5 days, ~2,800 lines | Frontend only after PR 2's contract. The photo pipeline, outbox and engine, and service worker are three parallel tracks. The tester writes `site-diary-offline.spec.ts` from J-PRJ-02 alongside. |
| 4 · Feed, issues, Site diary page, Home | §11 PR 4 | ~4 days, ~2,400 lines | Parallel with PR 3; merges after it (it shares nav and top-bar edits). ui-designer review of the quick entry, queue sheet, feed, sheets, Team access and Home at 375 px. |

The owner works one session at a time, so the order is PR 1 → PR 2 → PR 3 → PR 4, each merged before the next.

**Follow-ups (not planned):**
- Background Sync while the app is closed;
- custom phrases;
- "Raise issue" outside an entry;
- a staff purge path and retention per purpose;
- encrypting queued entries on the device;
- Needs attention for safety issues on the MD home;
- moving `jpeg-segments` to `packages/shared` if the web wants it.

---

## Questions needing the owner's decision

1. **Photos first, one save** (decision 0031): the outbox uploads an entry's photos, then saves the entry with them in one call. A photo the server refuses gets **Send without this photo**. *Recommended:* yes, because it is simpler and atomic. Text-first is recorded as the alternative.
2. **Background sync:** entries sync while Vento is open (on start, on reconnect, every 2 minutes), not while the app is closed. Background Sync is a follow-up. *Recommended:* yes. It works on Android only and needs its own sign-in rules inside the worker.
3. **Hand-written service worker** in place of vite-plugin-pwa / Workbox, with no new build dependency. *Recommended:* yes.
4. **One entry page on every screen** (`/diary/new`) in place of a desktop sheet; the entry's details open in a sheet over the feed. *Recommended:* yes. One form works offline everywhere.
5. **Thumbnails made on the phone** (a second, roughly 25 KB, upload per photo) and the per-person upload cap raised from 20 to 30. *Recommended:* yes. Otherwise feeds download 400 KB per thumbnail on 3G.
6. **Date and edit windows:** "today or up to 7 days back" is counted from the day the entry was **saved on the phone**; the author's 24 hours to edit start when it **reaches Vento**. *Recommended:* yes. Otherwise a week offline would refuse real entries.
7. **Phrases:** a fixed list of 12, the spec's four first, ordered by your organization's use; custom phrases later. *Recommended:* yes.
8. **Time lost:** half day = 4 hours, full day = 8 hours; typed hours in halves (up to 24). *Recommended:* yes. Stored in minutes, so it can change later.
9. **Project limits:** access is one of *All companies*, *Some companies* or *Some projects*, never a mix on screen; a member limited to projects can't create new projects. *Recommended:* yes.
10. **Hiding a photo (NDPA):** the author within 24 hours, or anyone with Projects delete at any time, with a reason; a hidden photo is shown to nobody; files are never deleted from the app (decision 0025's staff purge path is the only erasure); legal sets retention before release. *Recommended:* yes.
11. **Project Activity:** diary and issue events stay out of the project's Activity column (the feed and Issues tab show who and when; the audit log has everything). *Recommended:* yes. Several entries a day would bury plan changes.
12. **"No diary yesterday" queue item:** only for projects in construction, and not when yesterday was a Sunday. *Recommended:* yes.
13. **Issues** are raised only inside a diary entry in this slice (spec question 13), at most one per entry. *Recommended:* yes.
14. **Photo hint:** add "Photograph the work; avoid faces where you can." under Photos. *Recommended:* yes. It is cheap data minimisation for worker photos.
15. **Offline start:** after a restart with no signal, Vento opens only the diary form, as the last person signed in on that phone (cleared on sign-out). *Recommended:* yes.

