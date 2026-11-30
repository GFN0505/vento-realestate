# Plan: Land & title, slice 3 (boundary and map)

- **Status:** approved (owner, 29 Nov 2026): all ten §13 questions answered as recommended, including the 1:1 `parcel_boundaries` table in place of the spec's "boundaries on `parcels`". **Amended 29 Nov 2026** after the PR 1 code and security reviews: the boundary version moved to `parcels.boundary_version`, beacons are checked against the parcel's state, hidden overlaps are one flag, probes are capped and rate-limited, clipping falls back safely (now `polyclip-ts`), systems move to their newest version, production uses only verified systems, and the 0026/0027 rules are tighter. Each change is marked *(review)* where it lands below. **Amended 30 Nov 2026** *(owner, 30 Nov)*: gate G1 (a licensed surveyor confirms the coordinate systems before `0027` and PR 2's merge) is dropped. Coordinate systems come from the public EPSG registry. Map positions are approximate (within about 15 m for Minna-datum plans); the survey plan is the legal record. A licensed surveyor can review the list later; corrections are new versions, with no code change. One gate (§13) remains: G2 (the map provider account and its NDPA basis) blocks `land` leaving `internal`.
- **Spec:** [docs/specs/land-and-title.md](../specs/land-and-title.md) (approved 27 Nov 2026). Uses the slice 3 row, open question 10 (the governing decision), the ParcelEditor and LandTitle departures, and J-LND-01's changes.
- **Journeys:** J-LND-01 (step 2, the boundary, returns) and a new **J-LND-04** *Add or correct a boundary and see parcels on the map* (§12).
- **Branch:** `feat/land-boundary`, from `main` (slices 1 and 2 merged there on 29 Nov 2026, PRs #11–#15). Migrations continue from `0024_encumbrance_clear_rule.sql`; renumber if `main` moves first.
- **Decision records:** 0028 *Boundaries are survey beacons; geometry is worked out in the app, not PostGIS* (§2) and 0029 *Maps: Leaflet with OSM-based raster tiles, only on land screens* (§8).
- **Written:** 29 Nov 2026 by the architect.

## 1. Summary

**The jobs:**
- Ngozi types or pastes from Excel the beacons from the survey plan while adding a parcel, or later from its Boundary tab. Five beacons pasted in one action, in under 30 seconds.
- Vento Real Estate works out the area from those coordinates and compares it with the area on the survey plan. Within 1% reads "Matches the survey plan"; more than that is an amber warning, never a block.
- If the boundary overlaps another non-archived parcel of the same organization, she gets an amber warning and can still save.
- Anyone with `land.view` sees the parcel on a map on its page, and every parcel that has a boundary on the parcels list's **Map** view. For example, Olumide answers "which of our parcels are near the Lekki–Epe Expressway?" in 2 clicks: Land & title (1) → **Map** (2).

**What slice 3 ships:**
- A `parcel_boundaries` table: one per parcel, the beacons exactly as typed, in the parcel's coordinate system.
- Two platform configuration tables (decision 0015): `coordinate_systems`, versioned with immutable parameters, and `coordinate_system_defaults`, a default per state with effective dates. The list, from the public EPSG registry, is seeded by a data migration *(owner, 30 Nov)*.
- Server-side reprojection to WGS 84 for the map only (`proj4`). Area on the survey grid (shoelace, `decimal.js`). Overlap detection in the app: a bbox prefilter in SQL, then polygon clipping.
- Paste-from-Excel parsing and ring validation in shared, so the form checks everything offline.
- Procedures: `land.mapSetup`, `land.boundaries.get`, `check`, `set` and `remove`, and `land.parcels.map`, a bounded and paginated geo list. Add parcel takes an optional boundary.
- Web:
  - a **Boundary** section in Add parcel;
  - an **Edit boundary** wide sheet;
  - a **Boundary** tab on the parcel page;
  - the list's **List | Map** toggle (`?view=map`);
  - Leaflet in a lazy chunk that never reaches Home.
- Seed beacons for five golden-thread parcels, J-LND-01 step 2, J-LND-04, and docs.

**Not in this slice (spec, open question 10):**
- Drawing or moving points on the map, walking the boundary by phone GPS, and `.dxf` / `.kml` import.
- Satellite imagery.
- A console editor for coordinate systems (follow-up, question 7).
- Anything on Home.
- Approvals.

**Codebase facts that shaped the design:**
- Local and CI Postgres is `postgres:18-alpine`, with no PostGIS. The production database host isn't chosen yet (RUNBOOK names only the bucket options).
- Home's first load is 199.8 of 200 KB. Land code reaches Home only through `features/land/home/land-home-lazy.tsx`, and `bundle-check.mjs` FORBIDDEN already guards `features/land/detail/`.
- MapLibre GL is 303 KB gzipped (bundlephobia, 6.20.0), Leaflet 1.9.4 is 42.7 KB and proj4 2.23 is 47.1 KB. So the client gets Leaflet only, and proj4 stays on the server.
- Stadia Maps' terms forbid proxying and server-side caching of tiles (§8.5). Only client-side caching within the HTTP headers is allowed. So tiles go browser → provider directly, and the CSP needs one `img-src` origin.
- `secureHeaders()` in `apps/api/src/app.ts` defaults to `Referrer-Policy: no-referrer`. That matters for the provider's domain authentication (§8, risk 4).
- The ParcelEditor board's own five beacons compute to **8.75 ha**, not the 4.20 ha it labels. The seed uses self-consistent beacons (§9), and the departure is logged in CHANGES.
- EPSG's official area of use for Minna / UTM 31N (26331) and 32N (26332) is *offshore*, and their default transformations are offshore ones. Onshore cadastral practice uses them anyway. So the transformation to WGS 84 must be chosen per system as data, not taken from EPSG defaults (§2).
- `packages/shared` already has `decimal.js` and a subpath-export precedent (`@vento/shared/console`).
- Golden thread step 1 already says "Types the beacons from the survey plan." It holds as written.

---

## 2. Data model

### Boundary (one per parcel, optional)
```
(none) ──set──▶ present ──set──▶ present (replaced; before kept in the audit trail)
present ──remove──▶ (none)        (row deleted; full before in the audit trail)
archived parcel or archived company: read-only (no set, no remove)
```
- **The beacons are the record.** The survey plan's beacons, in its coordinate system, are the legal boundary (spec, question 10). Vento Real Estate stores them exactly as typed: a label and easting/northing as decimal strings (≤ 3 dp, mm). Everything else is derived and stored with them, never edited: area, WGS 84 ring, bbox and centroid.
- **Ring rules** (shared `land/boundary.ts`, used by the form, zod and the service alike):
  - 3 to 200 beacons (question 10). The ring closes on its own. A last beacon at the first beacon's coordinates is dropped, not refused. A last beacon with the first's label but other coordinates stays and fails the duplicate-label rule *(review)*.
  - Labels are optional (≤ 30 characters, shown "Beacon 3" when blank) and unique when given: "SC/LA 4412 is listed twice."
  - No two consecutive beacons at the same point.
  - The ring must not cross itself (segment test, O(n²), n ≤ 200): "The boundary crosses itself between SC/LA 4411–4412 and SC/LA 4413–4414. Check the order of the beacons."
  - Area > 0 once rounded to 0.01 m² (a ring that rounds to "0.00" is refused like a zero one, never a server error) *(review)*. Either winding is accepted; the area is absolute.
  - No bigger than a parcel *(review)*: at most 10 km² (1,000 ha) and 10 km across on the grid, checked on the server for `check`, `set` and Add parcel (BAD_REQUEST `boundary_too_large`: "This boundary is much bigger than a parcel (over 10 km across or 1,000 ha). Check the coordinate system and the beacons."). It stops beacons being used to sweep the map for other parcels.
- **Area** = the shoelace formula on the grid coordinates as typed, in `Decimal`, rounded to 0.01 m².
  - This is how Nigerian survey plans state their area (planimetric, on the projection grid), so no reprojection is involved and the comparison is like for like.
  - The ground area differs from it by the scale factor squared (about ±0.1%). That isn't shown.
- **Comparison:** `difference % = |worked out − on plan| ÷ on plan × 100`, to 1 dp.
  - The target is the **area on the survey plan** when it's typed. Otherwise it's the parcel's **Size**, labelled so (question 5).
  - `AREA_TOLERANCE_PERCENT = 1`, from the board ("should match the survey plan within 1%"). It is a product setting in shared, not a statutory number (nigeria-compliance), so a constant is fine. 1.0% counts as within.
- **Reprojection** (server only, `apps/api/src/modules/land/geo/reproject.ts`):
  - `proj4(system.proj4, WGS84)` per beacon gives the ring as `[lng, lat]` to 7 dp, plus the bbox and the centroid.
  - It is for the map and overlap prefiltering only, accurate to the transformation (about 15 m for the default, §2 table). The page says so.
- **Placement checks after reprojection:**
  - Every beacon must fall in a broad Nigeria box (lat 3.5–14.5, lng 2.5–15). Otherwise BAD_REQUEST `outside_nigeria`: "These beacons aren't in Nigeria in Minna / UTM zone 31N. Check the coordinate system, or whether easting and northing are swapped."
  - When swapping the columns would land inside, the check returns `swapSuggested` and the sheet offers **Swap easting and northing**.
  - Outside the system's own area of use but still in Nigeria gives an amber warning only (`outsideAreaOfUse`).
  - **Outside the parcel's state** *(review)*: an amber `outsideState` warning. In Lagos, Minna / UTM 31N and West Belt beacons with easting and northing swapped still land in Nigeria and in the zone, so only the state catches them. The state is the parcel's (`check` and `set` with a `parcelId`), Add parcel's `input.state` on create, or an optional `state` on `check` for Add parcel. Boxes per state are shared geography data (`land/state-boxes.ts`: OpenStreetMap state relations' bounding boxes via Nominatim, © OpenStreetMap contributors, ODbL), padded 0.05°: a warning aid, not a statutory rule or a legal boundary.
  - `swapSuggested` is set whenever the beacons are outside the state or the area of use and the swapped ring falls in Nigeria, the area of use and the state.
- **Overlap warning** (server, `geo/overlaps.ts`; owner questions 3 and 4):
  - Runs against the **same organization's non-archived parcels with a boundary**, excluding this parcel, and never another organization's (organization from the auth context only).
  - Candidates come from a bbox intersection in SQL (indexed), **at most 100** (by reference); more sets `moreOverlaps` *(review)*. Then each candidate pair is clipped (`polyclip-ts`, server only, pinned; replaced `polygon-clipping` *(review)*: same API, maintained, exact predicates) in a common plane:
    - the grid coordinates when both use the same coordinate system (exact, so beacons shared by adjacent parcels give 0 m²);
    - otherwise both WGS 84 rings in a local equirectangular plane around the pair's centroid (error far below the datum error).
  - It warns when the overlap is **≥ 10 m² with the same system**, or **≥ 2% of the smaller parcel with different systems**. Different systems are only as good as their transformations, about 15 m, so smaller overlaps there are noise. Both thresholds are shared constants.
  - **A clipping failure never breaks a read or a save** *(review)*: each pair is clipped in a try/catch; on failure the bboxes already meet, so it becomes a "may overlap" entry (`overlapSqm: null`, "May overlap Victoria Gardens tract. Check both survey plans."), and only the two parcel ids are logged.
  - Parcels outside the viewer's companies are **never listed, sized or placed** *(review, both reviewers: per-parcel entries made `check` a location oracle)*. One aggregate `hiddenOverlap: boolean` says one may exist: "May overlap a parcel in a company you can't see. Ask an owner to check it." (question 3). `check` is also limited to 60 a minute per member (TOO_MANY_REQUESTS).
  - **When it runs:** live while editing (`boundaries.check`, debounced), in the response of `set` and `create`, and on read in `boundaries.get`. It is never stored, because other parcels change. A warning, never a block.

### Coordinate systems (platform configuration, decision 0015)
- **`coordinate_systems`** rows are versions:
  - fields: `code` + `version`, a label, the EPSG code of the projected CRS, the full `proj4` string *including the chosen `+towgs84`*, the transformation's name and EPSG code, accuracy in metres, the area of use (bbox), the source, and `verified_by` (surveyor's name and SURCON registration) / `verified_at`;
  - `offered` (shown in the picker);
  - **parameters are immutable** (trigger). A correction is a new version, and new boundaries use the newest offered version of a code: `set` and create **move a boundary sent in an older version to the newest one** on the server rather than refusing it (same code, same survey grid) *(review)*. Only an unknown id or a withdrawn code is refused (BAD_REQUEST `coordinate_system_unknown`: "Choose a coordinate system from the list." / "Minna / UTM zone 31N is no longer offered. Choose another coordinate system.").
  - who verified it (`verified_by`, `verified_at`) is recorded once and never rewritten (trigger) *(review)*.
  - **In production only verified systems** (`verified_at` set) are listed or used *(review)*, so a draft that reached a production database is inert.
  - A boundary references the exact version that produced its WGS 84 ring, so a correction never silently moves stored data. Re-pointing old boundaries is a follow-up command.
- **`coordinate_system_defaults`**: `state` → a system code, `effective_from`, `effective_to`, source and `verified_at`. One open row per state (partial unique). A row closes once, never to a date before today (trigger) *(review)*. The picker starts on the default effective today. A state with no default starts empty and the field is required.
- **Changing them** (question 7): the tables are data and the app reads them at run time. For v1 a change ships as a reviewed **data-only migration**: a deploy, no code change. A console screen is a follow-up if changes turn out to be frequent.
- **The list** (parameters verified on epsg.io, 29 Nov 2026; seeded by `0027` as is, not surveyor-reviewed *(owner, 30 Nov)*):

| Code | Label | EPSG CRS | Projection (proj4 core) | Proposed transformation to WGS 84 |
|---|---|---|---|---|
| `minna_utm_31n` | Minna / UTM zone 31N | 26331 | `+proj=utm +zone=31 +a=6378249.145 +rf=293.465` | Minna to WGS 84 (2), EPSG:1168, `+towgs84=-92,-93,122,0,0,0,0`, Nigeria onshore and offshore, 15 m. Alternative for the south: (3) EPSG:1754, `-111.92,-87.85,114.5,1.875,0.202,0.219,0.032` (position vector), 5 m, Niger Delta |
| `minna_utm_32n` | Minna / UTM zone 32N | 26332 | `+proj=utm +zone=32 …` (same ellipsoid) | EPSG:1168 as above |
| `minna_west_belt` | Minna / Nigeria West Belt | 26391 | `+proj=tmerc +lat_0=4 +lon_0=4.5 +k=0.99975 +x_0=230738.26 +y_0=0` | EPSG:1168 |
| `minna_mid_belt` | Minna / Nigeria Mid Belt | 26392 | `+proj=tmerc +lat_0=4 +lon_0=8.5 +k=0.99975 +x_0=670553.98 +y_0=0` | EPSG:1168 |
| `minna_east_belt` | Minna / Nigeria East Belt | 26393 | `+proj=tmerc +lat_0=4 +lon_0=12.5 +k=0.99975 +x_0=1110369.7 +y_0=0` | EPSG:1168 |
| `wgs84_utm_31n` / `_32n` / `_33n` | WGS 84 / UTM zone 31N, 32N, 33N | 32631, 32632, 32633 | `+proj=utm +zone=… +datum=WGS84` | none needed |

  - All Minna rows: `+a=6378249.145 +rf=293.465 +units=m +no_defs` (Clarke 1880 (RGS)).
  - Defaults from 30 Nov 2026: **Lagos → `minna_utm_31n`** (journey, board), **FCT → `minna_utm_32n`** (spec question 10: Idu is east of 6°E). Every other state has no default until one is added by a data migration *(owner, 30 Nov)*.
  - Not in v1 unless a later surveyor review says otherwise (question 6): latitude/longitude in degrees (invites map-app copies that aren't the legal boundary), and old plans in feet.

### Ownership and scope
- A boundary belongs to its parcel. Company scope comes through the parcel join (`parcelScope`), like stages and encumbrances, and there is no `entity_id`.
- Coordinate systems are Vento-wide, read-only to customers.

### Draft decision record 0028
```
# 0028 · Boundaries are survey beacons; geometry is worked out in the app, not PostGIS

- **Date:** 2026-11-29
- **Status:** proposed

## Context
Land & title slice 3 records a parcel's boundary from its survey plan, works out its area,
shows it on a web map and warns when it overlaps another parcel. Survey plans give eastings and
northings in one of several Nigerian coordinate systems (Minna datum UTM zones and the Nigeria
West, Mid and East Belts); the beacons are the legal boundary. An organization has tens to a few
hundred parcels. Local and CI Postgres has no PostGIS, and the production host isn't chosen.
Projects and estate layouts may draw on this later.

## Decision
- Store the beacons as typed (label, easting, northing as decimal strings) with the exact
  coordinate system version they're in. Area is the shoelace on those grid coordinates, in a
  decimal library, which is how the survey plan states it.
- Derive and store, never edit: the area, a WGS 84 ring (7 dp), its bbox and centroid, computed
  on the server with proj4 at save. The ring is for the map and overlap prefiltering only.
- Coordinate systems and the default per state are platform configuration (decision 0015):
  versioned rows with the full proj4 definition including the chosen datum transformation, a
  source and who verified it; parameters never change in place, a correction is a new version.
  They come from the public EPSG registry; a surveyor can review them later *(owner, 30 Nov)*.
- Overlaps are found in the app: a bbox intersection in SQL within the organization, then
  polygon clipping of the few candidates, on grid coordinates when both parcels share a system.
- No PostGIS. If a later module needs spatial queries at scale, a geometry column can be
  backfilled from the stored WGS 84 rings without changing the record.

## Consequences
- No database extension to install, provision or upgrade locally, in CI or on the host.
- Accuracy on the map is the transformation's (about 15 m with Minna to WGS 84 (2)); the page
  says so, and the area never depends on it.
- Correcting a coordinate system's parameters means a new version and re-pointing boundaries
  by command; nothing moves silently.
- Every overlap check costs one indexed query plus clipping in the API; fine at hundreds of
  parcels per organization, revisit at tens of thousands.

## Alternatives considered
- PostGIS (geometry columns, ST_Transform, ST_Intersects, GiST): proven, but an extension on
  every database, image and host for a few hundred polygons per organization, and its datum
  shifts are the same parameters we'd configure anyway.
- Beacons as rows in their own table: more constraints per field, but every edit replaces them
  all, and the history is in the audit trail either way.
- Reprojection in the browser: puts 47 KB of proj4 on phones and still needs the server to
  check overlaps.
- Coordinate systems as code constants: every correction a code release, with no record of who
  verified what (against decision 0005's spirit).
```

---

## 3. Tables and migrations

### `parcel_boundaries` (`apps/api/src/db/schema/boundaries.ts`)
This departs from slice 1's note "nullable columns on `parcels`". A 1:1 table keeps jsonb out of the list query and `parcels.version`. Remove becomes a delete with its history in the audit trail.

**The boundary's version lives on the parcel** *(review)*: `parcels.boundary_version int not null default 0`, moved under the parcel's lock on every set and remove. A version on the boundary row restarted at 1 after remove and set, so a save against the old boundary passed. `parcel_boundaries` has no `version` column; reads join the parcel.

| Column | Type / rule |
|---|---|
| `id` | `id()` |
| `organizationId` | NOT NULL, FK |
| `parcelId` | NOT NULL, composite FK `(organization_id, parcel_id) → parcels`, `unique(organization_id, parcel_id)` |
| `coordinateSystemId` | uuid NOT NULL, FK `coordinate_systems(id)` restrict (a platform row, like `organization_plans → plan_versions`) |
| `beacons` | jsonb NOT NULL: `[{ label: string \| null, e: "541208.420", n: "712880.150" }]` |
| `areaSqm` | numeric(14,2) NOT NULL, > 0 |
| `surveyPlanAreaSqm` | numeric(14,2), null, > 0 |
| `ringWgs84` | jsonb NOT NULL: `[[lng, lat], …]`, same length as `beacons` |
| `minLng`, `minLat`, `maxLng`, `maxLat` | numeric(10,7) NOT NULL |
| `centroidLng`, `centroidLat` | numeric(10,7) NOT NULL |
| `setByUserId` | FK users, restrict |
| timestamps | standard |

Checks:
- `jsonb_typeof(beacons) = 'array' and jsonb_array_length(beacons) between 3 and 200`;
- `jsonb_array_length(ring_wgs84) = jsonb_array_length(beacons)`;
- `min_lng <= max_lng and min_lat <= max_lat`;
- every bound inside lat 3.5–14.5, lng 2.5–15 (the Nigeria box);
- areas > 0.
- On `parcels`: `boundary_version >= 0`.

Indexes:
- `(organization_id, min_lat, max_lat)` (bbox prefilter; small tables);
- `coordinate_system_id`, `set_by_user_id`.

### `coordinate_systems` and `coordinate_system_defaults` (`apps/api/src/db/schema/coordinate-systems.ts`, no `organization_id`, decision 0015)
- `coordinate_systems`: `id`, `code text` (shape check `^[a-z0-9_]+$`), `version int`, `label`, `epsg int null`, `proj4 text`, `transformation text` (e.g. "Minna to WGS 84 (2), EPSG:1168"), `accuracy_m numeric(6,2)`, `use_min_lng/lat`, `use_max_lng/lat numeric(10,7)`, `note text` ("As on most Lagos survey plans"), `source text`, `verified_by text null`, `verified_at date null`, `offered boolean`, timestamps. Unique `(code, version)`.
- `coordinate_system_defaults`: `id`, `state text`, `coordinate_system_code text`, `effective_from date`, `effective_to date null`, `source`, `verified_at date null`, timestamps.
  - Checks: `effective_to is null or effective_to > effective_from`.
  - Partial unique `(state) where effective_to is null`.
  - FK-like check by trigger that the code exists.

### Migrations
- **`0025_parcel_boundaries.sql`** (generated): the three tables and `parcels.boundary_version` (a constant default, no rewrite). Read the SQL (db-migration skill).
- **`0026_boundary_guards.sql`** (`--custom`), triggers raising `check_violation` with the guard named:
  - `parcel_boundaries`:
    - INSERT, UPDATE or DELETE refused when the parcel is archived **or its company is archived** *(review)* (backs up `assertWritable`; the service locks the parcel first, as everywhere);
    - `organization_id`, `parcel_id` and `created_at` immutable;
    - TRUNCATE refused.
  - `coordinate_systems`:
    - DELETE and TRUNCATE refused;
    - UPDATE refused for `code`, `version`, `epsg`, `proj4`, `transformation`, `accuracy_m` and the area of use;
    - only `label`, `note`, `offered` and the `verified_*` columns may change, and `verified_*` only from null (once set, never rewritten) *(review)*.
  - `coordinate_system_defaults`: DELETE refused; UPDATE only to set `effective_to`, once; `effective_to < current_date` refused on insert and update *(review)*.
  - Add the guard names to `GuardName` in `apps/api/src/lib/errors.ts`.
- **`0027_coordinate_systems_seed.sql`** (`--custom`, data only; no longer gated *(owner, 30 Nov)*):
  - the eight rows and the two defaults with `source` "EPSG registry (epsg.io), checked 29 Nov 2026", `verified_by` "Public sources (EPSG), owner's decision 30 Nov 2026; not surveyor-reviewed" and `verified_at` 2026-11-30; defaults effective 2026-11-30 *(owner, 30 Nov)*. If a surveyor reviews the list later, their rows' **`verified_by` is a reference** (e.g. "Surveyor engagement 2027-01"), not the surveyor's name and SURCON number, which stay off the public repo unless they consent in writing *(review)*;
  - the rows go in **as new versions**; where a draft row with the same code exists (local and e2e databases), 0027 inserts the next version and withdraws the draft, or **fails loudly** if parameters it expected to match differ. It never relies on `on conflict do nothing` over drafts *(review)*;
  - one `platform_audit_events` row ("Coordinate systems seeded, verified by …"), following 0014's migration-written platform event. **Every** data migration touching `coordinate_systems` or `coordinate_system_defaults` writes one *(review)*.
  - an open draft default is closed first (from 30 Nov 2026, or the day it runs if later, since 0026 refuses a backdated close); safe to run again *(owner, 30 Nov)*;
  - the tests build systems from a test-only mirror of these rows (`apps/api/src/test/coordinate-systems.ts`), kept in step by `coordinate-systems.migration.test.ts`; the dev-only draft helper is gone *(owner, 30 Nov)*.
- **Migration safety:** all additive: new tables and one new `parcels` column with a constant default, no backfill, no enum changes. Test `pnpm db:migrate` from a database at 0024.

---

## 4. oRPC contract (`packages/shared/src/land/boundary-schema.ts`, `contract.ts`)

All procedures are on `forFeature('land')` (no new flag, question 9). Inputs are `strictObject`.

**Shapes:**
- `beaconInput`: `{ label?: string (≤30), easting: decimalString (≤3 dp, 0 < x < 2,000,000), northing: same }`.
- `boundaryInput`: `{ coordinateSystemId: id, beacons: beaconInput[] (3..200 after closing), surveyPlanArea?: { value: decimalString, unit: 'ha' | 'sqm' } }`. A `superRefine` runs the shared ring rules with their copy. A `transform` drops a closing repeat.
- `parcelBoundary`:
  - `{ parcelId, version (= parcels.boundary_version), coordinateSystem: { id, code, label, epsg, accuracyM, transformation }, beacons, areaSqm, surveyPlanAreaSqm | null, comparison: { against: 'survey_plan' | 'size', targetSqm, differencePercent, withinTolerance }, ring: [lng, lat][], bbox, outsideAreaOfUse: boolean, outsideState: boolean, overlaps: boundaryOverlap[], hiddenOverlap: boolean, moreOverlaps: boolean, setAt, setBy: { name } }`;
  - `boundaryOverlap = { parcelId, name, reference, overlapSqm: string | null, sameSystem: boolean }`, only for parcels the viewer can see; `overlapSqm` null = couldn't be measured ("may overlap") *(review)*.

| Procedure | Input (sketch) | Output | Errors |
|---|---|---|---|
| `land.mapSetup` | `{}` | `{ tiles: { light, dark, attribution, maxZoom } \| null, coordinateSystems: [{ id, code, label, epsg, note, accuracyM }] (offered, newest version per code), defaults: Partial<Record<NigerianState, systemId>> }` (effective today, Lagos date) | NOT_FOUND (feature) |
| `land.boundaries.get` | `{ parcelId }` | `parcelBoundary \| null` | NOT_FOUND |
| `land.boundaries.check` | `{ parcelId?, state?, boundary: boundaryInput }` (`parcelId` excludes itself and gives the state; `state` is Add parcel's, for `outsideState`) | `{ areaSqm, ring, bbox, outsideAreaOfUse, outsideState, swapSuggested, overlaps, hiddenOverlap, moreOverlaps }` | BAD_REQUEST `coordinate_system_unknown`, `outside_nigeria` (with `swapSuggested`), `boundary_too_large`; FORBIDDEN without create or edit (§5); TOO_MANY_REQUESTS past 60 a minute; NOT_FOUND (parcel) |
| `land.boundaries.set` | `{ parcelId, expectedVersion: int ≥ 0 (the parcel's `boundaryVersion` as loaded; 0 = never had one), boundary: boundaryInput }` *(review)* | `parcelBoundary` | BAD_REQUEST as check; CONFLICT `stale` (names who set or removed it), `parcel_archived`, `entity_archived`; NOT_FOUND |
| `land.boundaries.remove` | `{ parcelId, expectedVersion }` | `void` | CONFLICT `stale`, `parcel_archived`, `entity_archived`; NOT_FOUND |
| `land.parcels.map` | `paginationInput (pageSize ≤ 200, default 200).extend({ q?, filter, entityId?, bbox?: [w, s, e, n] })`, the same `q`, `filter` and `entityId` rules as `parcels.list` | `paginated(parcelMapFeature).extend({ extent: bbox \| null, withoutBoundary: int })` | NOT_FOUND (feature) |

**Changed slice-1 shapes:**
- `createParcelInput` adds `boundary?: boundaryInput`. It is saved in the create transaction, after the parcel row. Its overlaps come back in a new optional `notices.boundary` on the create output (`parcelDetail` unchanged otherwise).
- `parcelDetail` adds `boundary: { areaSqm, surveyPlanAreaSqm, beaconCount, coordinateSystemLabel, version } | null` and `boundaryVersion: int ≥ 0` (what Edit boundary sends as `expectedVersion`, also when there's no boundary) *(review)*. This is a cheap join, with no overlap work in `get`, so its p95 is unchanged. It gives the header fact and the tab badge.
- `common/errors.ts` gains `BadRequestReason` `coordinate_system_unknown`, `outside_nigeria` and `boundary_too_large` *(review)*, and `BAD_REQUEST` data an optional `swapSuggested`. The create output's `notices.boundary` is `{ overlaps, hiddenOverlap, moreOverlaps, outsideAreaOfUse, outsideState }`. `stale` gains `what: 'boundary'` ("Ngozi Adeyemi changed this boundary a moment ago. Check the latest, then save again.").

**Non-negotiable 5 and the map:**
- `parcels.map` *is* a paginated list (`{ items, page, pageSize, total }`), bounded twice: by the viewport `bbox` (optional; absent = the whole filter) and by `pageSize ≤ 200`, ordered by reference.
- The web asks for page 1 of the current viewport on `moveend` (debounced 300 ms, `keepPreviousData`). When `total > pageSize` it shows "Showing 200 of 812 parcels here. Zoom in or filter to see the rest."
- `parcelMapFeature` is lightweight, about 0.6 KB for a 10-beacon ring:
  - `{ id, reference, name, area, lga, sizeSqm, status, currentStage { type, status }, encumbrance { blocked, encumbered }, centroid, ring }`;
  - no cost, seller, beacons or claimant.
- Budget: 100 features ≤ 50 KB gzipped, asserted in a test.

---

## 5. Permissions

| Procedure | Module × action | Default roles |
|---|---|---|
| `mapSetup`, `boundaries.get`, `parcels.map` | land.view | Owner, Admin, Land & legal, PM, Sales, Finance, Viewer |
| `boundaries.check` | land.view in middleware, then **land.create or land.edit** in the service (FORBIDDEN "Only Land & legal can add boundaries."). Viewers can't probe for parcels by sending beacons | Owner, Admin, Land & legal |
| `parcels.create` with `boundary` | land.create (as today) | Owner, Admin, Land & legal |
| `boundaries.set`, `boundaries.remove` | land.edit ("change boundaries"). Removing is a correction like replacing, not an archive, so it isn't `land.delete` (question 8) | Owner, Admin, Land & legal |

- **Company scope:** every read and write goes through `parcelScope`. Another company's parcel id is NOT_FOUND. `parcels.map` intersects `entityId` with the viewer's companies (decision 0014).
- **Overlaps** look across the whole organization (all companies, non-archived) but name only parcels in the viewer's companies (question 3).
- **Maker-checker:** none. The spec says nothing else in the module needs approval. A boundary is backed by the survey plan in the vault, reversible, and audited with full before and after. Follow-up: once Sales sells units on a parcel, Sales may ask for boundary changes to be approved.

---

## 6. Audit and approvals

**Audit** (`packages/shared/src/audit/actions.ts`, `labels.ts`, `FIELD_LABELS`):
- `land.boundary.set`: before and after `{ coordinateSystem (label), beacons (full), areaSqm, surveyPlanAreaSqm }`, plus `metadata.replaced` and `metadata.fromAdd`, and `metadata.coordinateSystemId` / `coordinateSystemVersion` (and `wasCoordinateSystemId` / `wasCoordinateSystemVersion` on a replacement), so the exact parameters are on record *(review)*. The full beacons in before and after are the boundary's history; there is no history table. At most about 8 KB per event.
- `land.boundary.removed`: before only.
- Target `{ type: 'parcel', id, label }` as every land event, metadata `entityId`. The parcel's Activity reads them with no change to `land-activity.service.ts` beyond labels:
  - "Boundary set · 5 beacons · 4.18 ha (Minna / UTM zone 31N)";
  - "Boundary changed · 6 beacons · 4.21 ha (was 5 beacons, 4.18 ha)";
  - "Boundary removed".
- `lastChangedBy` takes the event list; the stale message for a boundary reads `BOUNDARY_EVENTS` (the two actions), not the parcel's `VERSION_EVENTS`, because a boundary change doesn't move `parcels.version`.
- Nothing personal is in a boundary. Reprojection and checks write no audit events (reads).

**Approvals:** none (§5).

---

## 7. Role homes

None. The spec gives slice 3 no tile, queue item or panel.

**Home first-load budget (199.8 / 200 KB): slice 3 adds 0 bytes to Home.**
- Nothing under `features/land/home/` changes.
- `bundle-check.mjs` FORBIDDEN gains `leaflet`, `features/land/map/` and `features/land/boundary/`, so a stray static import fails CI.
- **Land chunk budgets** (report before and after with `pnpm --filter web build`):
  - parcels list route chunk: +≤ 2 KB (the toggle and a `lazy()` call);
  - **`land-map` chunk ≤ 60 KB gz** (Leaflet 42.7 + its CSS ~3.5 + our map code ≤ 10);
  - **`boundary` chunk ≤ 20 KB gz** (fields, grid, paste dialog; the map preview reuses `land-map`);
  - the parcel page route chunk: +≤ 2 KB (tab and lazy calls). The per-route ≤ 80 KB rule holds because the map is its own lazy chunk.

---

## 8. Web

**Address.**
- `parcels-search.ts`: `view: 'map'` (List is the bare address) and `sel=<parcelId>` (the selected parcel on the map; Back-friendly, shareable). Filters, `q` and `entity` apply to both views; `page` is ignored on the map.
- `detail/parcel-search.ts`: `PARCEL_TABS` adds `'boundary'` (after Encumbrances; below 1024 px: Documents · Encumbrances · Boundary · Activity). `PARCEL_SHEETS` adds `'boundary'` (Edit boundary). Back closes it.

**Screens**

| Screen | Board | Build from |
|---|---|---|
| Parcels list, **Map** view | LandTitle, LandTitleMobile (map) | **List \| Map** segmented toggle in the toolbar (board), held in `?view=map`. Map (Leaflet, lazy) fills the content width at `min-height: 520px`. Polygons coloured emerald *Titled*, blue *In progress*, rose *Blocking sales*, slate otherwise, with a legend (board) and the status in the side panel, so colour is never alone. Zoomed out below z13, a polygon draws as its centroid dot. Side panel **Selected parcel** (board): name, area and LGA, size, title stage, encumbrance, **Open parcel**, plus a **Parcel** `NativeSelect` of the features, so the map works by keyboard and screen reader. Notices: "4 of 6 parcels have a boundary. Add the beacons on a parcel's Boundary tab to see the others." and the cap line (§4). On 375 px the map fills the viewport under the chip row, the panel becomes a bottom card, and the sticky **Add parcel** stays. |
| Add parcel, **Boundary** section | ParcelEditor (beacon table, area block) | A disclosure under Size, "Boundary (optional)", using the `BoundaryFields` below at sheet width. Collapsed by default; opens on paste. |
| **Edit boundary** sheet (`?sheet=boundary`) | ParcelEditor (layout), ParcelEditorMobile | Wide side sheet (`SheetFrame` with a wide class): from 1024 px the map preview is on the left and `BoundaryFields` on the right, as on the board. Phones: full screen, beacons first, the map preview under them at 240 px. Primary **Save boundary**; ⋯ **Remove boundary** (confirm dialog, `pattern`). Opened from the Boundary tab, the parcel ⋯ menu (**Edit boundary** / **Add boundary**) and the tab's empty state. |
| `BoundaryFields` (shared by both) | ParcelEditor | **Coordinate system** (`NativeSelect` from `mapSetup`; starts on the state's default and follows a state change until picked by hand; the row's note under it, e.g. "As on most Lagos survey plans"). **Beacons** grid: Beacon · Easting (m) · Northing (m) · Side (computed, 1 dp, board) · remove; `inputmode="decimal"`; Enter moves down; **Add beacon**. **Paste from Excel**: a dialog with a textarea ("Copy the beacon table from Excel or the survey plan's spreadsheet and paste it here"); pasting multi-line text straight into any grid cell does the same; "Replace the 5 beacons you have?" when the grid isn't empty. **Area on survey plan** (`ha` \| `m²`). Result line: "4.18 ha worked out from 5 beacons · 4.20 ha on the survey plan · 0.5% difference · Matches the survey plan", or amber "4.18 ha from the beacons is 3.2% more than the 4.05 ha on the survey plan. Check the beacons and the coordinate system." (against Size: "… than this parcel's size, 4.20 ha"). Notices from `boundaries.check`: overlaps (amber, one line each, "Overlaps Victoria Gardens tract by about 0.12 ha. Check both survey plans." with **Open it**), `outsideAreaOfUse` (amber), `outside_nigeria` (inline error) with **Swap easting and northing** when suggested. Ring errors show on the grid row they name. |
| Parcel detail **Boundary** tab | – (`pattern`; ParcelDetail has no map) | Map (fit to the polygon, beacon dots, labels from z17), the beacon table read-only, "Minna / UTM zone 31N · shown on the map to within about 15 m; the beacons are the legal boundary", the result line, overlap notices, "Set by Ngozi Adeyemi · 12 Dec 2026", **Edit boundary** (`can.edit`, not read-only). Empty: "No boundary yet. Type or paste the beacons from the survey plan to see this parcel on the map." → **Add boundary** (viewers: "No boundary recorded yet."). Header fact "Boundary 4.18 ha" when present. |
| ⌘K | – | Nothing new (lean). |

**Reused:**
- `SheetFrame` (`features/team/sheet-frame.tsx`), `NativeSelect`, `ConfirmDialog`, `UnsavedChangesDialog`, `StatusBadge`, `EmptyState`, `FilterChips`, `PageHeader`;
- `lib/connection.ts` and the offline line;
- `useVisualViewportHeight`; `useTheme` / `resolveTheme` (`lib/theme.ts`) to switch tiles;
- the `parcel-actions-lazy.tsx` preload-on-intent pattern for the boundary chunk.

**Map component** (`features/land/map/`):
- **Library:** plain Leaflet 1.9.4 (pinned) in a `useLeafletMap` hook, not `react-leaflet`, so there is one dependency less.
- **Colours:** `map-colours.ts` reads the existing status tokens from CSS variables at run time, so there is no hex in components and dark mode follows.
- **Gestures and keyboard:**
  - the list map drags freely;
  - the tab and sheet previews turn dragging off on touch screens (zoom buttons stay), so the page still scrolls;
  - Leaflet's keyboard pan and zoom stay on;
  - the container is `role="region"` with `aria-label` "Map of 4 parcels".

**States everywhere:**
- Skeletons are the same size as the map (CLS 0). Inline errors come with Retry ("The map didn't load.").
- **Tiles fail or aren't configured:** polygons still draw on the board's plain grid background, with a quiet line: "Street map didn't load. The boundary is drawn from the beacons."
- **Offline:**
  - the beacon grid, paste, ring checks and area all work on the device (shared code);
  - the preview says "Map preview needs a connection. The area is worked out on your device.";
  - Save is off with the slice-1 line, and input is kept.
- An archived parcel or company is read-only (no Edit or Remove).
- 375 px: full-screen sheets, 44 px targets, the grid scrolls sideways *inside* its own box only, never the page.
- Dark mode uses the provider's dark tiles and tokens. Axe in light and dark.

**PR 2 review notes** *(review)*, 29 Nov 2026:
- Edit boundary fetches the boundary again on every opening and saves against **that** boundary's version (`boundary.version`, else `parcels.boundary_version`), never a version from another cached snapshot.
- `parcels.map` sends `inProgress` (the list chip's own condition), and the map colours from it.
- Tiles: failure is counted per round of loading (`tileload` / `tileerror`, reset on `loading`); "No street map here…" when none is configured, "Street map didn't load…" when they fail. e2e points tiles at `tiles.e2e.invalid`, answered by `stub-tiles.ts`.
- Map overlays: top row (quiet line, phone **Key**, "elsewhere" chip) beside the zoom buttons, measured by every fit; single-boundary maps put the line bottom-left, labels outward with a halo; blocking sales dashed; dots with 44 px targets; shapes `tabindex="-1"` and panes `aria-hidden` (the picker and beacon tables are the accessible route).
- First view: the biggest cluster of parcels (single linkage, 0.5°), with a chip naming the rest.
- Phones: beacon grids are cards below 640 px; the selected-parcel card is short and sits under the map on short screens; the map is at least 200 px and re-measures when anything above it resizes.
- Reduced motion: no inertia and no animated fits.

### Map provider (decision 0029)
- **Tiles:** **Stadia Maps, Alidade Smooth and Alidade Smooth Dark** raster tiles (OpenStreetMap data; the muted look matches the board; a real dark variant).
- **Cost:** Starter is $20/month for 1,000,000 credits, 1 credit per raster tile, then 3¢ per 1,000. The free plan forbids commercial use.
- **Privacy (NDPA):**
  - the browser asks the provider for tiles by z/x/y, with the viewer's IP and our origin. **Tile coordinates reveal the areas being viewed** (where the parcels are, to tile precision) and, with the IP, who is looking: say so in the DPA, the privacy notice and the DPIA for G2 *(review)*;
  - no parcel id, name, beacon or ring is ever sent;
  - `referrerPolicy: 'strict-origin'` on the tile layer, so the `/land/<uuid>` path never leaves.
  - The provider is a sub-processor (an IP address is personal data). Name it in the customer DPA and privacy notice, and the transfer basis follows decision 0025's reasoning; counsel confirms (G2).
- **No proxy:** the provider's terms forbid proxying and server caching. Client-side HTTP caching is allowed, which helps repeat visits on weak networks. No service-worker tile cache.
- **Config:** URLs and attribution come from the server (`land.mapSetup` ← env `MAP_TILES_LIGHT_URL`, `MAP_TILES_DARK_URL`, `MAP_TILES_ATTRIBUTION`). Swapping providers is an env change, not a web build. Empty = no tiles (dev and CI default). Domain authentication means no key in the browser or the repo.
- **Referrer:** the tile layer's element-level `referrerpolicy="strict-origin"` overrides the page's policy for those requests, so keep the page strict (`no-referrer` or stricter); don't relax it for tiles *(review)*. Verify domain authentication works with one real request in PR 2.
- **CSP:** where a CSP is set (host or CDN, RUNBOOK §9), add `img-src https://tiles.stadiamaps.com`. Nothing else: Leaflet's inline styles are set through the CSSOM.
- **Attribution:** Leaflet's attribution control, "© Stadia Maps © OpenMapTiles © OpenStreetMap", styled with tokens, never hidden (the terms require it). **Rendered as text, never innerHTML** *(review)*: the string comes from server configuration, so build the control's content with text nodes (or React text), not Leaflet's HTML `attribution` option.

### Draft decision record 0029
```
# 0029 · Maps: Leaflet with OSM-based raster tiles from Stadia Maps, only on land screens

- **Date:** 2026-11-29
- **Status:** proposed (owner opens the provider account; counsel confirms the NDPA basis)

## Context
Land & title shows parcels on a map (list view and parcel page). Open question 10 asks for
OpenStreetMap-based tiles from a provider chosen for cost and privacy. Home's first load is at
its 200 KB budget, phones are mid-range on weak networks, and parcel locations are commercially
sensitive for developers.

## Decision
- Leaflet 1.9 (42.7 KB gzipped) in a lazy chunk loaded only by land screens; the bundle check
  forbids it in Home's first load.
- Raster tiles from Stadia Maps (Alidade Smooth and Smooth Dark), requested by the browser
  directly: the provider's terms forbid proxying and server caching. Only tile coordinates, the
  viewer's IP and our origin leave; tile requests use referrerPolicy strict-origin; no parcel
  data is ever sent to the provider. Reprojection and overlap checks run on our server.
- Tile URLs and attribution come from server configuration, so the provider can be changed
  without a web build; with none configured the map still draws boundaries on a plain grid.
- The provider is a sub-processor named in the customer DPA and privacy notice.

## Consequences
- A monthly tile bill from the first paying customer (Starter $20 for 1M tiles).
- A CSP img-src entry wherever a CSP is set.
- Maps fail soft: no tiles, still the boundary; offline, still the beacons and area.
- Changing provider means checking its terms again (proxying, caching, attribution).

## Alternatives considered
- MapLibre GL with vector tiles: smoother, but 303 KB gzipped, more than the whole Home.
- tile.openstreetmap.org: free but no SLA, and its usage policy asks heavy or commercial apps
  to use another provider.
- Self-hosted Protomaps (one PMTiles extract of Nigeria in our bucket): no third party and no
  per-tile cost, but needs a vector renderer and an extract-and-update pipeline we'd run. Revisit
  if tile costs grow or counsel objects to the transfer.
- MapTiler, Thunderforest, CARTO: similar raster offers; Stadia's dark style and price fit best.
- Google Maps: not OSM-based, dearer, stricter terms.
```

---

## 9. Seed (golden thread), `apps/api/src/db/seed-land-boundaries.ts`

- Called from `seed-land.ts` and idempotent: a parcel that already has a boundary is skipped.
- It goes through the real `setBoundary` service, so the audit and the derived columns are exactly what the app writes.
- Beacons come from a fictional centre (WGS 84) converted with `proj4` into the parcel's system, plus fixed offsets in metres chosen to hit the target area. The data lives in `seed-land-data.ts`.
- The seed test asserts each parcel's area. Labels and centres are fictional ("Fictional sample").

| Parcel | System | Centre (lat, lng) | Offsets E,N (m), in order | Area · survey plan |
|---|---|---|---|---|
| **P-0012 Plot 22, Folu Ayo** | Minna / UTM 31N | 6.4680, 3.7920 | SC/LA 4410 (−82.98, 65.69) · 4411 (127.93, 80.21) · 4412 (181.17, −58.09) · 4413 (53.25, −113.41) · 4414 (−100.96, −80.91) | 4.18 ha · 4.20 ha → 0.5%, matches |
| **P-0009 Victoria Gardens tract** | Minna / UTM 31N | 6.4690, 3.5810 | SC/LA 3021–3026: (−130.13, 104.11) (52.05, 130.13) (182.18, 34.70) (147.48, −112.78) (−34.70, −138.81) (−164.83, −17.35) | 6.80 ha · 6.80 ha |
| **P-0015 Parkview Block B** | Minna / Nigeria West Belt | 6.5560, 3.3870 | SC/LA 5180–5183: (−50.50, 55.55) (60.60, 48.48) (55.55, −50.50) (−58.58, −45.45) | 1.13 ha · 1.10 ha → **2.7%, amber** (shows the warning) |
| **P-0018 Idu family land** | Minna / UTM 32N | 9.0450, 7.3200 | SC/FCT 2207–2212: (−176.00, 140.80) (79.20, 184.81) (211.21, 35.20) (158.40, −167.20) (−96.80, −184.81) (−220.01, −26.40) | 12.00 ha · 12.00 ha |
| **P-0007 Admiralty Way plot** | Minna / UTM 31N | 6.4460, 3.4700 | SC/LA 1102–1105: (−49.62, 41.35) (53.75, 45.48) (48.58, −47.55) (−51.68, −42.38) | 0.90 ha · 0.90 ha |
| **P-0021 Epe farmland** | – | – | no boundary (prospect), so the map shows "5 of 6 parcels have a boundary" | – |

- No seeded overlaps; the e2e creates one.
- `e2e-fixtures.ts`'s `land` command can remove P-0012's boundary for J-LND-01 and J-LND-04.
- Local coordinate systems come from `0027`; the seed writes none of its own *(owner, 30 Nov)*.

---

## 10. File-by-file change list, in build order

**PR 1: Boundaries API, coordinate systems, seed (no screens)**
- `docs/decisions/0028-boundaries-are-survey-beacons-worked-out-in-the-app.md`, `0029-maps-leaflet-with-osm-raster-tiles.md`; `docs/decisions/README.md`.
- `packages/shared/src/land/`:
  - new: `boundary.ts` (+ test: ring rules, shoelace, sides, comparison, size cap, constants), `beacon-paste.ts` (+ test), `boundary-schema.ts` (+ test), `map-schema.ts`, `state-boxes.ts` (*review*: per-state boxes, OSM-sourced);
  - changed: `schema.ts` (create input, detail summary), `contract.ts`, `index.ts`.
- `packages/shared/src/common/errors.ts`; `audit/actions.ts`, `labels.ts` (+ `FIELD_LABELS`).
- `apps/api/package.json`: `proj4`, `polyclip-ts` (server only; pinned; `polyclip-ts` replaced `polygon-clipping` in review).
- `apps/api/src/db/schema/coordinate-systems.ts`, `boundaries.ts`, `index.ts`.
- `apps/api/drizzle/0025_parcel_boundaries.sql`, `0026_boundary_guards.sql`, `0027_coordinate_systems_seed.sql`; `apps/api/src/lib/errors.ts` (`GuardName`); `apps/api/src/db/schema/land.ts` (`parcels.boundary_version`).
- `apps/api/src/env.ts`, `.env.example`: `MAP_TILES_LIGHT_URL`, `MAP_TILES_DARK_URL`, `MAP_TILES_ATTRIBUTION` (no secrets).
- `apps/api/src/modules/land/`:
  - new: `geo/reproject.ts` (+ test), `geo/overlaps.ts` (+ test), `geo/coordinate-systems.ts` (+ test: offered, newest version, default effective today), `boundaries.service.ts` (+ test), `boundary-read.ts`, `parcels-map.service.ts` (+ test);
  - changed: `land.router.ts`, `parcel-create.service.ts` (boundary in the create transaction), `parcel-read.ts` (detail summary), `parcels.service.ts` (export the shared `q`/`filter` predicate for the map), `land-access.ts` (`VERSION_EVENTS`, stale `boundary`), `land.guards.test.ts`, `land.concurrency.test.ts`.
- `apps/api/src/test/factories.ts` (`createCoordinateSystem`, `createBoundary`), `isolation.test.ts`, `permissions-matrix.test.ts`, `e2e-fixtures.ts`.
- `apps/api/src/db/seed-land-boundaries.ts`, `seed-land-data.ts`, `seed-land.ts`, `seed-land.test.ts`.
- `docs/DOMAIN.md`, `docs/ARCHITECTURE.md` (geo, platform tables, map setup), `docs/RUNBOOK.md` (provider account, domain authentication, CSP, how to change coordinate systems).

**PR 2: Boundary and map web, e2e, docs**
- `apps/web/package.json`: `leaflet`, `@types/leaflet` (dev).
- `apps/web/src/features/land/map/`: `land-map.tsx`, `boundary-map.tsx`, `use-leaflet-map.ts`, `map-colours.ts` (+ test), `map-fallback.tsx`, `map-lazy.tsx`, `use-map-setup.ts`.
- `apps/web/src/features/land/boundary/`: `boundary-fields.tsx`, `beacon-grid.tsx` (+ test), `paste-beacons-dialog.tsx` (+ test), `boundary-values.ts` (+ test), `use-boundary-check.ts`, `boundary-sheet.tsx` (+ test), `boundary-sheet-lazy.tsx`, `use-save-boundary.ts`, `remove-boundary-dialog.tsx`, `boundary-words.ts` (+ test).
- `apps/web/src/features/land/`: `parcels-search.ts` (+ test), `parcels-page.tsx`, `parcels-toolbar.tsx`, new `parcels-map-view.tsx`, `parcels-map-queries.ts`, `land-words.ts`.
- `apps/web/src/features/land/parcel-sheet/`: `parcel-fields.tsx`, `parcel-values.ts` (+ test), `use-save-parcel.ts`, `parcel-sheet.test.tsx`.
- `apps/web/src/features/land/detail/`: `parcel-search.ts` (+ test), `parcel-tab-list.tsx` (+ test), `parcel-content.tsx`, `parcel-header.tsx`, `parcel-menu.tsx`, `parcel-abilities.ts`, new `boundary-tab.tsx` (+ test).
- `apps/web/scripts/bundle-check.mjs` (FORBIDDEN).
- `apps/web/e2e/land/add-parcel.spec.ts` (boundary step), new `boundary.spec.ts`, `accessibility.spec.ts` (map view, Boundary tab, sheet); `e2e/fixtures/beacons-p0012.tsv`; `e2e/support/stub-tiles.ts` (`page.route` returns a 1×1 PNG, so tests never call the provider).
- Docs listed in §12.

---

## 11. Tests

**Shared:**
- **Paste** (`beacon-paste.test.ts`):
  - delimiters: tab (Excel's copy), semicolon, comma (quoted CSV);
  - numbers: thousands separators ("541,208.42" in tab data), spaces and non-breaking spaces, CRLF, blank lines;
  - headers: a header row detected and mapped (Beacon / Point / Pillar / ID; Easting / E / X; Northing / N / Y), *northing-first* columns via the header, extra columns (Side, Bearing) ignored;
  - shape: 2 columns (no labels), a closing repeat dropped;
  - errors per row: "Row 3: the northing isn't a number."
- **Ring** (`boundary.test.ts`):
  - fewer than 3 beacons; a duplicate label; consecutive duplicates; a bow-tie crossing; touching at a vertex; collinear points;
  - both windings give the same area;
  - the board's own beacons give 8.7494 ha (documents the board's inconsistency);
  - side lengths 305.1 / 214.7 / 202.1 / 228.4 / 213.4 m;
  - Decimal only (a float-sum regression case).
- **Comparison:** 0.99%, 1.00% (within) and 1.01% (outside); against size when there is no plan area.
- **Schema:** `boundaryInput` messages; `createParcelInput` with and without a boundary.

**Geo (API):**
- `reproject.test.ts`: fixtures computed once with PROJ's `cs2cs` (PR 1: not installed; checked against published IOGP and USGS examples and an independent Minna shift instead, the test says so). Swapped P-0012 and P-0015 beacons are caught by the state *(review)*. The command and its output are recorded in the test file for each draft system (a point in Lagos, Abuja and Maiduguri), checked to 1e-7°. The Nigeria box refusal; `swapSuggested`; `outsideAreaOfUse`.
- `overlaps.test.ts`:
  - same system: a shared edge gives none, a 9 m² sliver gives none, 0.12 ha is reported;
  - different systems: below and above 2%;
  - an archived parcel is ignored; self is excluded.
  - *(review)* a parcel in a hidden company sets only `hiddenOverlap`; a throwing clipper gives a "may overlap" entry; more than 100 candidates sets `moreOverlaps`.
- `coordinate-systems.test.ts`: only offered rows; the newest version per code; the default effective on a date; a state with none.

**Boundaries service:**
- Set:
  - derived columns stored; `land.boundary.set` with the full before and after; `replaced` on the second set;
  - stale `expectedVersion` names the setter;
  - a boundary that appeared since the version loaded → stale;
  - *(review)* remove, then set, then a set (or remove) with the old version → stale;
  - an older version of the system moves to the newest; a withdrawn code and an unknown id refused with their copy;
  - the size cap on check, set and create; 61 checks in a minute → TOO_MANY_REQUESTS; swapped beacons → `outsideState` and `swapSuggested`.
- Remove: audited before; the row is gone; Activity reads it.
- Create with a boundary: one transaction; a bad boundary rolls the parcel back.
- Archived parcel or company refused (service and trigger).
- Overlaps name only parcels in the viewer's companies; a member limited to Parkview gets `hiddenOverlap` and nothing else about the Lekki one (no id, name, reference or size) *(review)*.
- `check` refuses a viewer without create or edit (FORBIDDEN).

**Map list:**
- bbox filter; `filter`, `q` and `entityId` ∩ limits reused exactly;
- pagination `total` and the cap; `withoutBoundary`; `extent`;
- no cost, seller or claimant fields;
- 100 features ≤ 50 KB gzipped;
- `EXPLAIN ANALYZE` noted in the PR.

**Guards (`land.guards.test.ts`):**
- `parcel_boundaries` immutable columns, archived-parcel insert, update and delete, TRUNCATE;
- `coordinate_systems` parameter update and delete refused; `offered` and `verified_*` allowed, `verified_*` only once *(review)*;
- defaults: delete refused, closing allowed once, closing before today refused *(review)*;
- a parcel of an archived company: boundary insert, update and delete refused *(review)*;
- `coordinate-systems.test.ts`: with verification required (production), unverified systems are neither listed nor usable *(review)*.

**Concurrency:** `set` against `archive` on the same parcel runs one after the other (the parcel lock).

**Migrations:** 0025–0027 apply from a database at 0024 in one `pnpm db:migrate`, and 0027 is safe to re-run (`on conflict do nothing`).

**Cross-cutting:**
- `isolation.test.ts`: `boundaries.get`, `check` (another organization's `parcelId`), `set`, `remove`, `parcels.map` with a foreign `entityId` → NOT_FOUND or no data, no writes. Another organization's overlapping parcel is never reported.
- `permissions-matrix.test.ts`: every new procedure × nine roles, plus the member limited to Parkview.
- `procedure-guard.test.ts` covers the feature declarations automatically.

**Web unit:**
- the paste dialog replaces with a confirm;
- the grid moves down on Enter;
- the coordinate system follows a state change until picked;
- result-line copy per case; swap button;
- offline preview line;
- `map-colours` reads tokens; the `view` and `sel` and the `boundary` tab and sheet params.

**e2e** (desktop and 375 px; axe in light and dark; tiles stubbed):
- `add-parcel.spec.ts` (J-LND-01 step 2): add Plot 22 with Lagos (system starts on Minna / UTM 31N) → open *Boundary* → paste `beacons-p0012.tsv` → 5 rows, "4.18 ha … 0.5% difference · Matches the survey plan" → save → the Boundary tab shows the map and beacons. Activity "Boundary set · 5 beacons".
- `boundary.spec.ts` (J-LND-04):
  - Edit boundary on P-0009 with beacons shifted into P-0007's land → the amber overlap with **Open it** → save anyway → the toast mentions the overlap;
  - a swapped paste → **Swap easting and northing** → fixed;
  - a crossing ring → row error;
  - Remove boundary → the empty tab;
  - the list **Map** toggle → `?view=map` → select P-0018 in the side panel → **Open parcel**;
  - a Sales user sees the map and tab without Edit;
  - offline: grid and area work, preview line, Save off;
  - tiles failing → the grid background line;
  - a second browser context → stale with input kept.

---

## 12. Docs in the same PRs

- **Decisions 0028 and 0029** (§2, §8), added to the index.
- **DOMAIN.md:**
  - Land parcel: replace "coordinates/polygon (slice 3)" with "an optional **boundary**".
  - New terms:
    - **Boundary**: the survey plan's beacons in one coordinate system; area worked out on the grid; replaced or removed with history in the audit trail.
    - **Beacon**: a numbered survey pillar; label, easting, northing.
    - **Coordinate system**: Vento-wide, versioned, from the public EPSG registry (a surveyor can review it later); a default per state with effective dates *(owner, 30 Nov)*.
    - **Area on survey plan** and the 1% comparison.
    - **Overlap warning**: within the organization, non-archived, a warning not a block, names only parcels you can see.
- **SCREENS.md:**
  - "Parcels list and map view" → `built` (map: toggle, selected parcel panel, cap and missing-boundary notices).
  - "Add / edit parcel" → `built` (boundary section).
  - Parcel detail → adds the Boundary tab.
  - New rows: Edit boundary sheet (ParcelEditor, adapted), Paste beacons dialog (`pattern`), Boundary tab (`pattern`), Remove boundary dialog (`pattern`).
- **CHANGES.md:**
  - No Draw, Move points, Pan or **Import survey file** (.dxf, .kml) toolbar; no **Walk the boundary** (mobile board); no *Title type* or *Price* in the boundary editor (spec).
  - The editor is a wide side sheet, not a full page.
  - "Area (from map)" reads "worked out from the beacons".
  - The board's beacons (8.75 ha) replaced with consistent seed beacons.
  - The coordinate system is a picker with a default by state, not fixed "Minna datum · UTM zone 31N".
  - The map's selected-parcel panel has no *Valuation* (R3) and adds a parcel picker for keyboard use.
  - Remove the slice-1 rows that said "map in slice 3" (102, 109).
- **DESIGN-NOTES.md** lines 76 and 230: typed or pasted beacons only; drawing and GPS walking later; coordinate system per parcel.
- **Journeys** (`docs/journeys/02-land-and-title.md`):
  - J-LND-01 step 2 rewritten: optional Boundary with paste, the area check and the overlap warning, test `add-parcel.spec.ts`, status `built`; the target goes back to "under 3 minutes with the boundary".
  - New **J-LND-04** *Add or correct a boundary and see parcels on the map* (Ngozi on the Boundary tab; Olumide on the Map view), test `boundary.spec.ts`, status `built`.
  - Update the header line.
- **Help:** `docs/help/land-and-title/add-a-boundary.md` (with "Which coordinate system is my survey plan in?") and update `add-a-parcel.md`.
- **CHANGELOG.md:** "Land & title (early access): parcel boundaries from survey beacons (typed or pasted from Excel), area checked against the survey plan, overlap warning, and parcels on a map."
- **ARCHITECTURE.md, RUNBOOK.md, `.env.example`** in PR 1, as listed in §10.
- **Spec:** note the 1:1 table and the overlap thresholds in *Behind the scenes*, only with the owner's OK; otherwise they live here.

---

## 13. Risks and open questions

**Gates:**
- ~~**G1 · A licensed surveyor confirms the list (hard gate, spec question 10). It blocks `0027` and PR 2's merge.**~~ **Replaced by the owner's decision of 30 Nov 2026** *(owner, 30 Nov)*: Coordinate systems come from the public EPSG registry. Map positions are approximate (within about 15 m for Minna-datum plans); the survey plan is the legal record. A licensed surveyor can review the list later; corrections are new versions, with no code change.
  - `0027` seeds §2's list as is (EPSG:1168 for every Minna row, the Lagos and FCT defaults), with `verified_by` "Public sources (EPSG), owner's decision 30 Nov 2026; not surveyor-reviewed". Neither `0027` nor PR 2's merge waits on a surveyor.
  - What G1 would have checked stays the agenda for an optional review: (a) the systems and their EPSG codes; (b) the transformation per system (EPSG:1168 nationwide at about 15 m, or 1754 for the south at about 5 m); (c) the default per state; (d) whether WGS 84 UTM, latitude/longitude or feet appear on customers' plans; (e) that survey plan areas are planimetric on the grid.
  - A reviewer's rows hold a reference to the engagement in `verified_by`; their name and SURCON number stay off the public repo unless they consent in writing *(review)*. Every data migration touching the geo platform tables writes a `platform_audit_events` row. Because the list is data, a later correction needs no code.
- **G2 · Provider account and NDPA basis.** Before `land` leaves `internal`, the owner opens the Stadia account (domain authentication for the production origin) and counsel confirms the sub-processor and transfer basis. Development and CI use no tiles.

**Risks:**
1. **Datum accuracy.** The map can be off by up to about 15 m, which could make adjacent parcels in *different* systems look overlapping. The 2% cross-system threshold and "shown on the map to within about 15 m" cover it; same-system checks are exact.
2. **Provider terms.** No proxy or server cache is allowed. If the terms change, decision 0029 names the Protomaps fallback.
3. **The board's figures are inconsistent** (8.75 vs 4.20 ha). Logged; the seed and e2e use consistent data.
4. **Referrer and domain authentication.** `secureHeaders()` sends `Referrer-Policy: no-referrer` for API responses. The tile layer's element-level `referrerpolicy="strict-origin"` overrides the page policy for its own requests, so the page keeps its strict policy *(review: an earlier draft said to relax it)*. Verify in PR 2 against the provider with one real tile request.
5. **Swapped or wrong-system entries are the commonest mistake.** The Nigeria box, area-of-use warning, swap suggestion and area comparison catch most of them before save.
6. **Coordinate system changes are a data migration in v1.** Acceptable while the list changes rarely (question 7).
7. **Home budget.** Nothing is added; the FORBIDDEN entries are the gate.

**Questions for the owner** (each has a recommendation):
1. **Who is the surveyor, and by when?** *Recommended:* a SURCON-registered surveyor who knows Lagos and FCT plans, engaged this week. Their sign-off goes into the data. *Replaced (owner, 30 Nov):* no surveyor before release; the public EPSG registry instead (G1 below). A review later is optional.
2. **Map provider.** *Recommended:* Stadia Maps Starter ($20/month) under Vento Real Estate's account. Self-hosted Protomaps is the fallback if costs or counsel object.
3. **An overlap with a parcel in a company the person can't see.** *Recommended:* warn without naming it ("Overlaps a parcel in a company you can't see. Ask an owner to check it."). It prevents buying the same land twice without showing what's in the other company.
4. **When to warn about an overlap.** *Recommended:* 10 m² or more when both parcels use the same coordinate system, or 2% of the smaller parcel when they differ (the datum shift makes smaller overlaps noise). Always a warning, never a block.
5. **What to compare the worked-out area with when the survey plan's area isn't typed.** *Recommended:* the parcel's Size, labelled "this parcel's size". Vento Real Estate never changes Size by itself.
6. **Latitude/longitude and feet in v1?** *Recommended:* no, unless a surveyor (if one reviews the list later) says customers' plans use them. Survey plans give eastings and northings in metres.
7. **Changing the coordinate system list later.** *Recommended:* a reviewed data-only migration for now. A Vento console screen only if changes become frequent (about +1.5 days).
8. **Who can remove a boundary, and does changing one need approval?** *Recommended:* anyone who can edit Land & title, no approval, full history in the audit trail. Revisit when Sales sells units on parcels.
9. **A separate release flag for maps?** *Recommended:* no, it ships under `land`. A sub-flag would need new plan versions for every organization. Without tiles configured, the map still draws boundaries.
10. **Maximum beacons per parcel.** *Recommended:* 200, far above any survey plan we've seen, and it keeps requests small.

---

## 14. Size and split

About **7–8 developer-days**, in two PRs behind `land` (still `internal`):

| PR | Contents | Size | Backend / frontend parallelism |
|---|---|---|---|
| 1 · Boundaries API, coordinate systems, seed | §10 PR 1 | ~3.5 days, ~2,200 lines | The shared `boundary.ts`, `beacon-paste.ts` and `boundary-schema.ts` plus the contract go in the first commit. The frontend starts PR 2's grid, paste dialog and map against them the same day. `0027` ships in PR 2 (#17), with no surveyor gate *(owner, 30 Nov)*. |
| 2 · Boundary and map web, e2e, docs | §10 PR 2 | ~4 days, ~2,400 lines | The map component and list Map view in parallel with `BoundaryFields`, the sheet and the tab. The tester writes `boundary.spec.ts` from J-LND-04 alongside. |

PR 1 needs a security look at `check` (it must not leak parcels outside the viewer's companies) and the guards migration. PR 2 needs the ui-designer's review of the map, the sheet and the 375 px layouts, and the provider's terms re-checked.

**Follow-ups (not planned):**
- Drawing on the map, GPS walking, `.dxf` / `.kml` import (spec, later).
- A console editor for coordinate systems, and a command to re-point boundaries to a corrected version.
- Satellite imagery, if Land & legal asks for it.
- Approval of boundary changes once units are sold (Sales).
- Projects and estate layouts reusing `parcelMapFeature` and the map chunk.

Sources (checked 29 Nov 2026; the parameters 0027 seeds *(owner, 30 Nov)*):
- [epsg.io 26391 Minna / Nigeria West Belt](https://epsg.io/26391), [26392 Mid Belt](https://epsg.io/26392), [26393 East Belt](https://epsg.io/26393), [26331 Minna / UTM 31N](https://epsg.io/26331), [26332 Minna / UTM 32N](https://epsg.io/26332)
- [epsg.io 26331 with Minna to WGS 84 (3), EPSG:1754](https://epsg.io/26331-1754), [26331 with EPSG:1821](https://epsg.io/26331-1821), [EPSG:6196](https://epsg.io/6196), [26331 with EPSG:1168](https://epsg.io/26331-1168)
- [Springer: Minna–ITRF time-dependent parameters from NigNet (OSGoF)](https://link.springer.com/doi/10.1007/s42452-019-0711-1)
- [Stadia Maps pricing](https://stadiamaps.com/pricing/), [Stadia Maps terms of service](https://stadiamaps.com/terms-of-service)
- [bundlephobia: leaflet 1.9.4](https://bundlephobia.com/package/leaflet@1.9.4), [maplibre-gl](https://bundlephobia.com/package/maplibre-gl), [proj4](https://bundlephobia.com/package/proj4)
- [docker-postgis (postgis/postgis:18-3.6-alpine exists, not chosen)](https://github.com/postgis/docker-postgis)

---

## Questions needing the owner's decision

1. ~~**Surveyor (gate G1):** who confirms the coordinate systems, transformations and state defaults, and by when?~~ *Answered (owner, 30 Nov):* no surveyor gate. Coordinate systems come from the public EPSG registry. Map positions are approximate (within about 15 m for Minna-datum plans); the survey plan is the legal record. A licensed surveyor can review the list later; corrections are new versions, with no code change.
2. **Map provider (gate G2):** Stadia Maps Starter at $20/month under Vento Real Estate's account, with self-hosted Protomaps as the fallback? Counsel must also confirm the NDPA sub-processor basis before `land` leaves `internal`.
3. **An overlap with a parcel the person can't see:** warn without naming it? Recommended: yes.
4. **Overlap thresholds:** 10 m² with the same coordinate system, 2% of the smaller parcel across systems; warning only? Recommended: yes.
5. **No survey plan area typed:** compare with the parcel's Size, and never change Size automatically? Recommended: yes.
6. **Latitude/longitude and feet in v1?** Recommended: no, unless a later surveyor review says otherwise.
7. **Changing the coordinate system list later:** a data-only migration for now, with a console screen later only if needed? Recommended: yes.
8. **Removing or changing a boundary:** Land & title edit, no approval, history in the audit trail? Recommended: yes.
9. **Separate release flag for maps?** Recommended: no, ship under `land`.
10. **Maximum beacons per parcel:** 200? Recommended: yes.
