# Plan: Projects & site, slice 1 (projects and plan)

- **Status:** approved (owner, 30 Nov 2026: every question in *Questions needing the owner's decision* and the spec's 16 open questions answered as recommended; decision 0030 accepted).
- **Spec:** [docs/specs/projects-and-site.md](../specs/projects-and-site.md) (approved). Uses the slice 1 row, *How it works* (Project, Parcels, Phases, Milestones, Project filter), the slice 1 acceptance criteria, *Role homes* (slice 1 rows), and the Projects / ProjectDetail / HomePM / ExecutiveHome / Shell departures.
- **Journeys:** J-PRJ-01 (slice 1 part: without the BoQ), a new **J-PRJ-05** *Keep a project's progress current* (§12), J-ONB-01 step 6, and golden thread step 4.
- **Branches:** `feat/projects` (PR 1, API) and `feat/projects-web` (PR 2), both from `main` (`ca44eb4`, PR #16 merged). PR 3, `feat/projects-land-web`, waits for PR #17 (§14).
- **Migrations:** `0027_projects.sql` and `0028_projects_guards.sql` (owner question 12 accepted: land's `0027` wasn't on `main`, so Projects took the next numbers; the land coordinate-system seed is numbered when G1 clears).
- **Decision records:** **0030** *Project limits narrow company limits; the project filter is a view filter* (§2). It is written and accepted with this plan and built in slice 2. Slice 1 is shaped by it: every query goes through one `projectScope`.
- **Written:** 30 Nov 2026 by the architect.

## 1. Summary

**The jobs:**
- **Kunle (project manager)** sets up *Victoria Gardens Phase 2* in under 2 minutes: Projects (1) → **New project** (2) → name, company, type, parcel, dates → **Next** (3) → eight phases with suggested dates → **Create project** (4). The project opens on *Plan & milestones*. If its parcel is under a court order, the rose banner shows at once.
- **He keeps progress current in 2 clicks:** **Update progress** (1) → phase percentages in 5% steps, tick milestones done with evidence → **Save progress** (2). Toast "Progress saved · Superstructure 75% · Undo".
- **His Home** shows *Project progress* ("46% · Plan 52% · 12 days behind"), a queue of late and due milestones and land blockers, and *Milestones next 30 days*. All of it follows the company filter and the new **project filter**.
- **Olumide (MD)** sees *Project completion* ("43% · 4 active · 1 behind plan"). Milestones more than 7 days late reach *Needs attention* beside Land's blocked parcels.
- **Land & legal, Sales, Facility and Viewer** read a project's progress, parcels and blocks. They can't change anything.

**What slice 1 ships (behind `projects`, still `internal`):**
- Six tables: `projects`, `project_parcels`, `project_areas`, `project_phases`, `project_milestones` and `milestone_evidence`. Plus a guards migration and the file purpose `milestone_evidence`.
- Shared pure rules in `packages/shared/src/projects/progress.ts`: phase catalog and default weights, project % (weighted), planned % by today, *behind schedule*, milestone status, and suggested phase dates. The forms, the server and the tests all use them.
- About 24 procedures on `forFeature('projects')`. Land changes, all in the API:
  - `parcelDetail` gains `projects`;
  - archiving a parcel linked to an open project is refused;
  - Projects reads `blockedParcels` and `encumbranceSummaries` and stores no copy (decision 0027).
- Plan limit: `LIMIT_USAGE.projects` and `FEATURE_RECORD_COUNTERS.projects` get a counter.
- Setup checklist item `first_project`, and onboarding step 3 (name and location, with **Skip for now**).
- Web:
  - Projects list and project page (*Plan & milestones* with a Gantt-lite, the Parcels card and banners, Activity);
  - sheets: New / Edit project (two steps), Link parcel, Edit phases, Milestone, Update progress;
  - ⌘K entries, the lazy **project filter** in the top bar, and the PM and MD home parts in lazy chunks.

**Not in this slice:** the diary, issues, offline queue and project access limits (slice 2); the BoQ, rates and budget (slice 3); vendors and POs (slice 4); units (Sales); permits (Compliance); construction-linked billing (R2); AI.

**Codebase facts that shaped the design:**
- **Home's first load is 199.6 of 200 KB.**
  - Land reaches Home only through `features/land/home/land-home-lazy.tsx` (in the entry, ALLOWED in `apps/web/scripts/bundle-check.mjs`) and its lazy `land-home.ts` chunk.
  - *Needs attention* for owners and admins is rendered by `ExecutiveLandQueue` inside the land chunk. A second module can't add items to it without a shared place, so slice 1 creates one (§7).
- **The top bar and `?entity=` validation are in the entry** (`components/shell/top-bar.tsx`, `routes/_app/_shell.tsx`, hand-written validation with no zod). The project filter must be a `lazy()` component, and `?project=` gets the same hand-written check.
- **Land exports what Projects needs:**
  - `blockedParcels` and `assertParcelsNotBlocked` (`modules/land/sales-block.ts`);
  - `encumbranceSummaries(db, orgId, parcelIds, seesDetails)` (`encumbrance-read.ts`), which gives the non-blocking mortgage too;
  - `parcelScope`, `loadParcel` and `parcelEntityJoin` (`land-access.ts`);
  - parcel archive runs in `parcel-changes.service.ts#setArchived` and already refuses while encumbered (`refuseIfEncumbered`).
- **Plan limits:** `assertWithinLimit(tx, ctx, 'projects', 1)` exists, and `LIMIT_WORDS.projects` is written ("Archive a project"). `LIMIT_USAGE` has no `projects` counter yet, so the limit isn't enforced anywhere today.
- **The feature catalog** already has `projects`, `projects.site_diary`, `projects.costs` and `projects.procurement`. Slice 1 changes nothing there; slice 4 makes procurement require costs.
- **Existing patterns to copy:**
  - Optimistic concurrency `version` with a stale message naming who saved, built from the audit trail (`lastChangedBy`, `staleConflict`).
  - 2-minute author Undo (`title-stages.service.ts#undoStage`).
  - Activity read from `audit_events_org_target_idx` (`land-activity.service.ts`).
  - Files: `attachFile` / `signDownload` (`modules/files/files.records.ts`), with purposes as data in `packages/shared/src/files/purposes.ts`.
- **Seed:** there is no "Vento Homes Ltd" company. It is the organization. Victoria Gardens Dev. Ltd is the holding company, and P-0018 Idu family land is under it. Kunle Ojo is seeded **limited to Parkview** (`seed.ts`, `onlyEntity: 'RC 1789234'`), which contradicts him running Victoria Gardens (question 11).
- **Phase percentages step in 5%**, so the spec seed's "superstructure 62%" can't be stored. The seed uses 75%, which gives the board's 46% project figure with the default weights (§9).
- **Single-transaction migrations:** drizzle's pg migrator runs all pending migrations in one transaction. A new enum value can't be used in the same transaction, so any guard that names `milestone_evidence` casts `::text` (as `title_documents_single_unnamed` does).

---

## 2. Data model

### Project
- **Owned by one company** (`entity_id`): a development under one company. Parcels may sit in other companies (land is often held by the holding company).
- **Fields:**
  - name, unique among the organization's non-archived projects;
  - type: `residential_estate`, `apartments`, `mixed_use`, `commercial`;
  - location: state, LGA (fixed list), area or town;
  - planned start and planned handover (`date`);
  - planned units (optional count, replaced by Sales);
  - areas;
  - project manager (a member);
  - `progress_percent` (derived and stored, below);
  - `version` (details) and `plan_version` (phases, milestones, progress);
  - `archivedAt`.
- **Dates are optional while in `planning`** (question 13). Onboarding asks only name and location (spec question 16), and PMs often start before dates are known. Leaving `planning` needs both dates (CHECK and service).

**Status state machine** (a person moves it from the header; every move is audited `projects.project.status_changed` with before and after):
```
planning ──Mark approved──▶ approved ──Start construction──▶ in_construction ──Mark completed──▶ completed ──Mark handed over──▶ handed_over
planning ─────────────Start construction (approved is only a label)────────────▶ in_construction
back one step from any status ("Back to planning", "Back to construction", …)
archived (archivedAt) is a separate flag on any status; archived projects are read-only
```

Guards:
- Leaving `planning` needs both dates (`status_needs_dates`).
- **`completed` with phases under 100%** asks to confirm ("3 phases aren't at 100%. Mark completed anyway?") but isn't refused.
- **`handed_over → completed`** (not archived) counts against the plan limit again, so it calls `assertWithinLimit`.
- **Slice 3** saves the original budget in the same transaction when entering `in_construction`. Slice 1 leaves a hook (`onStatusChanged`) and nothing else.

**Two "active" meanings, named apart** (spec uses one word for both; DOMAIN change):
- **Counts against the plan:** not archived and not `handed_over` (spec question 15).
- **Open project:** not archived and status in `planning`, `approved`, `in_construction`. Land refuses to archive a parcel linked to an open project ("…or complete the project before archiving").
- The PM queue, the MD tile and the land blocker items also use open projects. The MD tile counts open projects, plus completed ones for its "active" number (§7).

### Parcel link (`project_parcels`)
- None, one or several parcels per project, up to 20 (spec question 4: a project can exist without a parcel).
- A link is a row, never a status. Land's `in_development` is **not stored** (spec question 5). Land's parcel page shows "In development · {project}" from the links.
- **Link rules** (spec question 6):
  - the parcel must be non-archived and in a company the member can see;
  - linking needs `land.view`;
  - a parcel in another company than the project's, or not yet acquired (`prospect`, `under_acquisition`), links with a note;
  - an encumbered parcel links; the banner comes from Land's rule on every read.
- **Unlink** is a hard delete (the history is in the audit trail). Undo links it again.
- **Lock order:** project `FOR UPDATE`, then parcel `FOR SHARE`. Land's archive locks the parcel `FOR UPDATE` and then reads open links. A link and an archive of the same parcel therefore run one after the other, and the loser sees the winner's result (§11 concurrency).

### Area (`project_areas`)
- Short names ("Block A", "Zone 1"): up to 50 per project, 1–40 characters, unique per project ignoring case.
- "Site-wide" is implicit (a `null` area in slice 2's diary) and reserved as a name.
- Areas are archived, never deleted: slice 2's diary entries and Sales' blocks will reference them.

### Phase (`project_phases`)
- **One row per present phase**, from the fixed catalog in this order: `site_prep`, `substructure`, `superstructure`, `roofing`, `mep`, `finishing`, `external_works`, `handover` (spec question 2: eight, no custom phases).
- **A new project starts with all eight.** **Edit phases** removes one only at 0% with no milestones (slice 3 adds "nothing costed") and adds one back as a new row.
- **Per phase:** planned start and end, actual start and end, `percent_complete` (0–100, multiple of 5; spec question 3).
- **Actual dates follow %**, in the same transaction:
  - the first move above 0 sets actual start to today (Lagos);
  - reaching 100 sets actual end to today;
  - leaving 100 clears actual end;
  - going back to 0 keeps actual start (work did start);
  - both are editable in the sheet, never in the future, and start ≤ end.
- **Planned dates are the baseline.** They are editable only while the project is in `planning`, like milestones' planned dates (question 4).
- **Weights** are the default weights in shared (site prep 5, substructure 15, superstructure 30, roofing 10, MEP 15, finishing 15, external works 7, handover 3). They are a product setting, not a statutory number, so a constant is fine. **Normalised over the present phases**, so removing External works still gives a 0–100% project.
  - Slice 3 swaps the weight source to phase budgets once a BoQ exists, in one function, `phaseWeights()`, and its SQL twin.

### Milestone (`project_milestones`)
- **Fields:** name, phase (same project, composite FK), **planned date** (baseline, editable only in `planning`), **forecast date** (defaults to planned, editable any time), done date, who marked it and when, optional evidence (up to 10 files).
- **The status is worked out, never stored** (shared `milestoneStatus(m, today)`):
  - `done` when it has a done date;
  - otherwise `late` when today > planned or forecast > planned;
  - otherwise `due_soon` when forecast ≤ today + 7;
  - otherwise `scheduled`.
  - **Days late** = max(today, forecast) − planned. The project's "Behind · N days" uses its most overdue milestone.
- **Mark done:** a date on or before today, plus evidence. **Undo** within 2 minutes by the author, before anyone else changes the plan. **Reopen** later needs *What happened* (3–300 characters).
- **Remove:** only while the project is in `planning` and the milestone isn't done (question 5; the spec has no delete).
- **The forecast may fall after the planned handover** (amber "After the planned handover") rather than being refused. The spec refuses any milestone date outside the project's dates, which would hide slippage. Planned dates stay inside the project's dates.
- **Later use:** R2's construction-linked plans reference milestones through `unique (organization_id, project_id, id)`.

**Derived numbers (shared, Decimal):**
- **Project %** = Σ(weightᵢ × pctᵢ) ÷ Σ weightᵢ, rounded to 0.01. It is stored as `projects.progress_percent` in every transaction that changes phases, so lists sort and filter on a column. It is never typed.
- **Planned % by today** = Σ(weightᵢ × clamp((today − plannedStartᵢ) ÷ (plannedEndᵢ − plannedStartᵢ + 1 day), 0, 1)) ÷ Σ weightᵢ. Phases without planned dates count 0. It is worked out on read (it moves daily) in TS for one project, and in SQL (`plannedPercentSql(today)`) for the list's *Behind* chip. A parity test keeps the two equal.
- **Behind schedule** = any late milestone, **or** planned % − project % ≥ 10 points. `BEHIND_POINTS = 10` is a shared constant.
- **Suggested phase dates** (`suggestPhaseDates(start, handover, phases)`): consecutive spans in catalog order, sized by weight in whole days with largest-remainder rounding, covering start → handover exactly. The PM edits them in step 2.

### Ownership and scope
- **Everything belongs to its project, and the project to its company.** Children have no `entity_id`: scope comes through the project join, like Land's stages through `parcelScope`.
- **`projectScope(ctx)`** = organization ∧ `entityScope(member, projects.entity_id)`. It is the single choke point slice 2 extends with project limits (decision 0030).
- **A project outside scope is NOT_FOUND**, whatever the id. So are its phases, milestones, areas, links and evidence.
- `unique (organization_id, id, entity_id)` on `projects` lets slice 4's purchase orders reference `(organization_id, project_id, entity_id)`. "A PO belongs to the project's company" then holds in the database, and the company can't change once a PO exists (FK, `ON UPDATE NO ACTION`). Nothing is reshaped later.

### Draft decision record 0030
```
# 0030 · Project limits narrow company limits; the project filter is a view filter

- **Date:** 2026-11-30
- **Status:** proposed (owner: spec question 7)

## Context
Members can be limited to companies (entities); every module scopes by `entityScope`. Site
engineers work on one project inside a company that runs several (Halima: Victoria Gardens
Phase 2 only), so a company limit is too wide. The Projects brick also adds a project filter in
the top bar. Both touch access, and decision 0014 already says the company filter never grants
anything. We must fix how a project limit combines with company limits before the first
project-scoped data (the site diary) ships, so every Projects query is written once.

## Decision
- A member may be limited to chosen projects, beside or instead of companies. Empty = all.
  Stored like entity limits: `member_project_limits` and `invitation_project_limits`
  (organization-scoped, composite keys to `members`/`invitations` and `projects`).
- `loadMembership` reads both. When a project limit is set, the member's effective company
  limit becomes the companies of those projects, intersected with any explicit company limit:
  `entityIds = (E or all) ∩ companies(P)`. `MemberContext` gains `projectIds: string[] | null`.
  Nothing is cached; a change applies on the next request.
- In Projects, every query goes through one helper, `projectScope(ctx)` = organization ∧
  company scope ∧ (`projectIds` null or id ∈ `projectIds`). Rows outside are NOT_FOUND.
- Outside Projects, the project limit acts only through the derived company limit
  (`entityScope` unchanged): Halima sees Victoria Gardens Dev. Ltd's parcels if her role can
  view Land & title. Modules whose records belong to a project (Sales' units, later) may also
  apply `projectScope`; their specs decide.
- Organization-wide project data (vendors, material rates) is visible, with figures only from
  projects in scope.
- Granting: a granter can give only projects within their own `projectScope`, and a granter
  with a project limit can't give a company-only (wider) access. Archived projects can't be
  granted; a limit keeps an archived project id, which reads read-only.
- A member with any project limit is not "all companies" (`requireAllEntities` refuses).
- The project filter (`?project=<id>`, top bar) is a view filter like decision 0014: in the
  address, remembered per organization on the device, intersected with `projectScope` on the
  server, never an access input. With exactly one project in scope it is a fixed label.

## Consequences
- Every Projects procedure must use `projectScope`; the isolation and scope tests walk them.
- One more join in `loadMembership` (indexed), only for members with project limits.
- Team's access sheet and invitation get a project picker; Team's "Access" column names projects.
- Moving a project to another company (allowed before its first PO) can drop it from a limited
  member's effective companies; the intersection makes that safe (they lose it, never gain one).

## Alternatives considered
- Project limits checked only in Projects, company limits unchanged: Halima would see every
  company's parcels and, later, units of other projects in other modules.
- Projects as a kind of entity: breaks the rule that entities are registered companies (0003,
  0018) and the ledgers that belong to them.
- Project filter in the session or a header: the reasons in 0014.
```

---

## 3. Tables and migrations

All tables are organization-scoped with `id()` (uuidv7), `organization_id` NOT NULL FK restrict, `unique (organization_id, id)`, composite same-organization FKs (decision 0012) and `...timestamps`. File: `apps/api/src/db/schema/projects.ts`, re-exported from `index.ts`. Enums are built from shared constants: `project_type`, `project_status`, `project_phase`.

### `projects`
| Column | Type / rule |
|---|---|
| `entityId` | uuid NOT NULL, FK `(organization_id, entity_id) → entities` |
| `name` | text NOT NULL, 2–120 characters |
| `type` | `project_type` NOT NULL |
| `status` | `project_status` NOT NULL default `planning` |
| `state`, `lga` | text NOT NULL (zod checks the fixed lists, as parcels) · `area` text null |
| `plannedStartOn`, `plannedHandoverOn` | date null |
| `plannedUnits` | integer null, 1–100,000 |
| `managerMemberId` | uuid null, FK `(organization_id, manager_member_id) → members` |
| `progressPercent` | numeric(5,2) NOT NULL default 0, 0–100 |
| `version`, `planVersion` | integer NOT NULL default 1, ≥ 1 |
| `createdByUserId` | FK users restrict, NOT NULL · `archivedAt` timestamptz · `archivedByUserId` FK users restrict |

- **Checks:**
  - `(planned_start_on is null) = (planned_handover_on is null)`;
  - `planned_start_on <= planned_handover_on`;
  - `status = 'planning' or planned_start_on is not null`;
  - archived-by only when archived (as parcels).
- **Indexes:**
  - `unique (organization_id, id, entity_id)` (slice 4 POs);
  - partial unique `(organization_id, lower(name)) where archived_at is null`;
  - `(organization_id, entity_id)`;
  - `(organization_id, status) where archived_at is null`;
  - `(organization_id, updated_at)`;
  - `manager_member_id`, `created_by_user_id`, `archived_by_user_id`.

### `project_parcels`
- **Columns:** `projectId`, `parcelId`, `linkedByUserId` (FK users restrict).
- **FKs:** `(organization_id, project_id) → projects` and `(organization_id, parcel_id) → parcels`.
- **Indexes:** `unique (project_id, parcel_id)`; `(organization_id, parcel_id)` for Land's archive check and the parcel page.

### `project_areas`
- **Columns:** `projectId`, `name` (1–40 characters, not `site-wide` ignoring case), `sortOrder` int, `archivedAt`.
- **Indexes:** `unique (organization_id, project_id, id)` (slice 2 diary entries and Sales' blocks point here); partial unique `(project_id, lower(name)) where archived_at is null`; `(organization_id, project_id)`.

### `project_phases`
- **Columns:**
  - `projectId`, `phase` (`project_phase`);
  - `plannedStartOn`, `plannedEndOn` (date null);
  - `actualStartOn`, `actualEndOn` (date null);
  - `percentComplete` smallint NOT NULL default 0;
  - `updatedByUserId`.
- **Checks:**
  - `percent_complete between 0 and 100 and percent_complete % 5 = 0`;
  - planned both null or start ≤ end;
  - `actual_end_on is null or (percent_complete = 100 and actual_start_on is not null and actual_start_on <= actual_end_on)`.
- **Indexes:** `unique (project_id, phase)`; `unique (organization_id, project_id, id)` (milestones now, BoQ items and PO lines later); `(organization_id, project_id)`.
- Slice 3 adds `original_budget numeric(14,2) null` (additive).

### `project_milestones`
- **Columns:**
  - `projectId`, `phaseId` (FK `(organization_id, project_id, phase_id) → project_phases`, restrict, so a phase with milestones can't be removed);
  - `name` 2–120 characters;
  - `plannedOn`, `forecastOn` date NOT NULL;
  - `doneOn` date, `doneByUserId`, `doneRecordedAt` timestamptz;
  - `createdByUserId`.
- **Checks:** done fields all set or all null.
- **Indexes:**
  - `unique (organization_id, project_id, id)` (R2 billing);
  - `(organization_id, project_id)`;
  - `(organization_id, forecast_on) where done_on is null` and `(organization_id, planned_on) where done_on is null` (Home queue and panel, late search);
  - `done_by_user_id`, `created_by_user_id`.

### `milestone_evidence` (append-only)
- **Columns:** `milestoneId` (FK `(organization_id, milestone_id)`), `fileId` (FK `(organization_id, file_id) → files`, unique), `addedByUserId`.
- **Index:** `(organization_id, milestone_id)`.
- Removing a wrong file is a follow-up (hide with a reason, like vault versions).

**File purpose** (`packages/shared/src/files/purposes.ts`, `file_purpose` enum):
- `milestone_evidence` uses feature `projects`, module `projects`, action **`edit`** (marking done is edit), "add milestone evidence", 25 MiB, PDF/JPG/PNG/HEIC.
- The spec's single `project_evidence` purpose would tie delivery notes (slice 4, `create`) to the same permission as milestone evidence (`edit`). So each use gets its own purpose: `site_photo` (slice 2, create), `delivery_note` and `vendor_certificate` (slice 4, create).

### Migrations
- **`0027_projects.sql`** (generated, `pnpm db:generate --name projects`):
  - the three enums, six tables and `ALTER TYPE file_purpose ADD VALUE 'milestone_evidence'`.
  - Read the SQL: no drops, enum add last.
- **`0028_projects_guards.sql`** (`--custom`). Triggers raise `check_violation` naming the guard; the names are added to `GuardName` in `apps/api/src/lib/errors.ts`:
  - `projects_never_deleted`: DELETE refused (archive instead); `organization_id`, `created_at` and `created_by_user_id` immutable.
  - `project_children_writable`: INSERT, UPDATE or DELETE on `project_parcels`, `project_areas`, `project_phases`, `project_milestones` and `milestone_evidence` refused when the project is archived or its company is archived. It backs up the service's `assertWritable`. Restore runs on `projects` itself, so it isn't blocked.
  - `project_parcels_parcel_active`: INSERT refused when the parcel is archived.
  - `project_phases_remove_unstarted`: DELETE refused when `percent_complete > 0`. Milestones are already refused by the FK.
  - `project_areas_never_deleted`; `project_milestones_done_kept` (DELETE refused when done).
  - `milestone_evidence_append_only`: UPDATE and DELETE refused.
  - Parent columns immutable on every child: `organization_id`, `project_id`, `phase`, `milestone_id`, `file_id`.
  - TRUNCATE refused on all six.
  - Any reference to the new purpose value uses `::text`.
- **Migration safety:** additive only (new enums, new tables, one enum value). No backfill, no change to existing rows. Test `pnpm db:migrate` from a database at `0026` (and at `0027` if it exists by then).
- **Land side:** no schema change. The archive rule is a service check (§6), not a trigger: it applies only while `projects` is available to the organization (risk 6), which a trigger can't know.

---

## 4. oRPC contract (`packages/shared/src/projects/schema.ts`, `contract.ts`)

Every procedure is on `forFeature('projects')`, so it answers NOT_FOUND when the feature isn't available. Inputs are `strictObject`. Dates are `isoDate`. Lists use `paginationInput` / `paginated`.

**Shapes (sketch):**
- **`projectRow`:**
  - `{ id, name, type, status, entity: { id, name }, location: { state, lga, area } }`;
  - `currentPhase: phaseKey | null` (first present phase under 100%), `progressPercent`, `plannedPercent`;
  - `schedule: { behind: boolean, daysBehind: int | null }`;
  - `nextMilestone: { id, name, plannedOn, forecastOn, status } | null`;
  - `manager: { name } | null`, `plannedHandoverOn`, `archivedAt`.
- **`projectDetail` = `projectRow` plus:**
  - `version`, `planVersion`, `plannedStartOn`, `plannedUnits`, `areas[] { id, name }`, `manager: { memberId, name } | null`;
  - `phases[] { id, phase, plannedStartOn, plannedEndOn, actualStartOn, actualEndOn, percentComplete, plannedPercentToday }` (catalog order);
  - `milestones[] { id, phaseId, name, plannedOn, forecastOn, doneOn, doneBy: { name } | null, status, daysLate, evidence[] { fileId, name, kind } }`.
  - **`parcels`** (null when `land` isn't available): `{ items[] { parcelId, reference, name, status, entityName, otherCompany, notAcquired, archived }, hiddenCount }`.
  - **`banners[]`**, two kinds:
    - `{ kind: 'blocked', parcelId | null, parcelName | null, encumbranceType, reference | null }`;
    - `{ kind: 'encumbered', parcelId, parcelName, encumbranceType }`.
    - A null name means the parcel is in a company the viewer can't see. The **mortgagee is never named** in the banner (§13 risk 8).
  - `can { edit, delete, linkParcels, changeStatus }`;
  - `nextStatuses[] { status, label, needsConfirm }`;
  - `readOnly: 'archived' | 'entity_archived' | null`.
- **`progressSave`** = `{ project: projectDetail, undo: { saveId, until } }`.

| Procedure | Input (sketch) | Output | Errors |
|---|---|---|---|
| `projects.list` | `paginationInput.extend({ q?: ≤80, filter: 'all'\|'in_construction'\|'behind'\|'planning'\|'completed'\|'archived' = 'all', entityId?, sort: 'updated'\|'name'\|'handover'\|'progress' = 'updated', dir })`. `completed` = completed + handed over; `all` = not archived. | `paginated(projectRow).extend({ counts: { active, planning, behind } })`, the subtitle's numbers within scope ∩ `entityId` | NOT_FOUND (feature) |
| `projects.options` | `paginationInput (pageSize ≤ 100).extend({ q?, entityId? })`: the project filter and ⌘K | `paginated({ id, name, entityId, status })`, non-archived, in scope | – |
| `projects.get` | `{ id }` | `projectDetail` | NOT_FOUND |
| `projects.nameTaken` | `{ name, excludeId? }` | `{ id, name } \| null`, within scope only | – |
| `projects.managerOptions` | `paginationInput.extend({ entityId, q? })` | `paginated({ memberId, name, roleName })`: active members with Projects edit whose companies include `entityId` | NOT_FOUND (company) |
| `projects.create` | `{ name, entityId, type, state, lga, area?, plannedStartOn?, plannedHandoverOn?, plannedUnits?, areas?: string[] ≤50, managerMemberId?, parcelIds?: id[] ≤20, phases?: { phase, plannedStartOn?, plannedEndOn? }[] (absent = all eight, suggested dates) }` | `projectDetail` | FORBIDDEN `plan_limit`; CONFLICT `name_taken` ("There's already a project called … Open it", or, outside scope, "There's already a project with this name. Choose another name."), `entity_archived`; BAD_REQUEST `date_outside_project`, `lga_not_in_state`, `dates_incomplete`, `manager_unavailable`; NOT_FOUND (company, parcel, manager) |
| `projects.update` | `{ id, expectedVersion, name?, entityId?, type?, location?, plannedStartOn?, plannedHandoverOn?, plannedUnits?, managerMemberId?, areas?: { id?, name }[] }` (an area left out is archived) | `projectDetail` | CONFLICT `stale` (names who), `project_archived`, `entity_archived`, `name_taken`, `phases_outside_dates` ("Superstructure starts on 3 Mar 2026, before the new planned start. Move it first."). The company move needs both companies in scope (NOT_FOUND otherwise); slice 4 adds `has_purchase_orders`. |
| `projects.setStatus` | `{ id, expectedVersion, status }` | `projectDetail` | CONFLICT `stale`, `status_not_next`, `status_needs_dates`, `project_archived`, `parcel_archived` (reopening onto an archived parcel: "Plot 22 has been archived. Restore it or unlink it first."); FORBIDDEN `plan_limit` (handed_over → completed) |
| `projects.archive` / `restore` | `{ id }` (idempotent, Undo-safe) | `projectRow` | restore: FORBIDDEN `plan_limit` (unless handed over), CONFLICT `name_taken`, `entity_archived`, `parcel_archived` (an open project onto an archived parcel); slice 4 adds `open_purchase_orders` to archive |
| `projects.activity` | `{ id, page, pageSize }` | `paginated(timelineEvent)` | NOT_FOUND |
| `projects.parcels.candidates` | `{ projectId?, q?, page, pageSize ≤ 20 }` | `paginated({ parcelId, reference, name, status, entityId, entityName, otherCompany, notAcquired, blocked, encumbered, linkedTo: { id, name }[] })`, non-archived parcels in `parcelScope` | FORBIDDEN without `land.view` ("Only people who can see Land & title can link parcels.") |
| `projects.parcels.link` | `{ projectId, parcelId }` (idempotent) | `projectDetail` | NOT_FOUND (parcel outside scope or archived: one answer); CONFLICT `project_archived`; BAD_REQUEST `too_many_parcels` |
| `projects.parcels.unlink` | `{ projectId, parcelId }` | `projectDetail` | NOT_FOUND |
| `projects.phases.set` | `{ projectId, expectedPlanVersion, phases: { phase, plannedStartOn?, plannedEndOn? }[] (1..8, distinct) }` | `projectDetail` | CONFLICT `stale`, `phase_in_use` ("Superstructure is 20% done. Set it back to 0% before removing it." / "…has milestones. Move them first."), `baseline_locked`; BAD_REQUEST `date_outside_project` |
| `projects.milestones.create` | `{ projectId, expectedPlanVersion, phaseId, name, plannedOn, forecastOn? }` | `projectDetail` | CONFLICT `stale`; BAD_REQUEST `date_outside_project`, `too_many_milestones` (200) |
| `projects.milestones.update` | `{ id, expectedPlanVersion, name?, phaseId?, plannedOn?, forecastOn? }` | `projectDetail` | CONFLICT `stale`, `baseline_locked` ("Move the forecast date instead.") |
| `projects.milestones.remove` | `{ id, expectedPlanVersion }` | `projectDetail` | CONFLICT `baseline_locked`, `milestone_done`, `milestone_has_evidence` ("This milestone has evidence, so it stays in the plan's history.") |
| `projects.milestones.markDone` | `{ id, expectedPlanVersion, doneOn, evidenceFileIds: id[] ≤10 }` | `progressSave` | BAD_REQUEST `future_date` ("Enter a date on or before today."), `file_unavailable`; CONFLICT `stale` |
| `projects.milestones.reopen` | `{ id, expectedPlanVersion, reason 3..300 }` | `projectDetail` | CONFLICT `stale`, `not_done` |
| `projects.progress.update` | `{ projectId, expectedPlanVersion, phases: { phaseId, percent, actualStartOn?, actualEndOn? }[], milestones: { id, doneOn, evidenceFileIds }[] }` | `progressSave` | CONFLICT `stale` ("Kunle Ojo updated progress a moment ago. Check the latest, then save again."); BAD_REQUEST `percent_step`, `future_date`, `actual_dates` |
| `projects.progress.undo` | `{ projectId, saveId }` (also undoes a `markDone`) | `projectDetail` | CONFLICT `undo_expired` ("This change can no longer be undone. Update progress again instead.") |
| `projects.evidence.link` | `{ milestoneId, fileId, disposition: 'inline'\|'attachment' }` | `{ url, expiresAt }` | NOT_FOUND; TOO_MANY_REQUESTS (Land's link limiter) |
| `projects.home` | `{ view: 'pm'\|'executive', entityId?, projectId? }` | `projectsHome` (§7) | – (an id outside scope gives empty parts) |

**Changes to other contracts:**
- `land.parcels.get` → `parcelDetail` gains `projects: { id, name, status }[]` and `hiddenProjects: int`. They are filled only when `projects` is available and the viewer has `projects.view`; otherwise `[]` and 0. This is additive and optional in shape, so PR #17's web isn't affected.
- `land.parcels.archive`: new CONFLICT `on_open_project`. "Victoria Gardens Phase 2 is built on this parcel. Unlink it or complete the project before archiving." If the project is outside the viewer's scope: "A project in a company you can't see is built on this parcel. Ask an owner to unlink it."
- `common/errors.ts`:
  - CONFLICT `name_taken`, `project_archived`, `status_not_next`, `status_needs_dates`, `phases_outside_dates`, `phase_in_use`, `baseline_locked`, `milestone_done`, `not_done`, `on_open_project`;
  - BAD_REQUEST `date_outside_project`, `dates_incomplete`, `percent_step`, `actual_dates`, `too_many_parcels`, `too_many_milestones`, `manager_unavailable`;
  - `stale`, `undo_expired`, `entity_archived`, `future_date` and `plan_limit` already exist.
- `ChecklistItemKey` (`packages/shared/src/team/schema.ts`) gains `first_project`.

**Undo mechanics.** Each save (`progress.update`, `markDone`) generates a `saveId` (uuid). It writes it, and the `planVersion` after the save, into the metadata of every audit event it records. `progress.undo` restores the `before` values of exactly those events when all of these hold:
- the caller is the author;
- it is within `PROGRESS_UNDO_SECONDS = 120`;
- `projects.plan_version` still equals the saved value.

The undo is itself audited with `metadata.undo = true`. This is the `undoStage` pattern widened to a group of events.

---

## 5. Permissions

| Procedure | Module × action ("Only … can ___") | Default roles |
|---|---|---|
| `list`, `options`, `get`, `nameTaken`, `activity`, `evidence.link`, `home` | projects.view ("see projects") | Owner, Admin, PM, Land & legal, Sales, Finance, Facility, Viewer |
| `create` | projects.create ("add projects") | Owner, Admin, PM |
| `update`, `setStatus`, `managerOptions`, `phases.set`, `milestones.*`, `progress.*` | projects.edit ("edit projects" / "update progress") | Owner, Admin, PM |
| `parcels.candidates`, `parcels.link`, `parcels.unlink` | projects.edit in middleware, then **land.view** in the service (FORBIDDEN with who to ask) and the parcel's company in `parcelScope` (NOT_FOUND) | Owner, Admin, PM (all have Land view) |
| `archive`, `restore` | projects.delete ("archive projects") | Owner, Admin, PM |
| `files.startUpload` with `milestone_evidence` | projects.edit, through the purpose table | Owner, Admin, PM |

- **Company scope:** every read and write goes through `projectScope`. `entityId` inputs are intersected with it (decision 0014).
  - Moving a project's company needs both companies in scope.
  - The manager must be an active member with projects.edit whose companies include the project's (`manager_unavailable` otherwise). The default is the creator.
- **Parcels the viewer can't see:** without `land.view`, or with the parcel's company outside the viewer's scope, the Parcels card shows "1 parcel in a company you can't see" (`hiddenCount`), never its name. Block banners on such parcels read "A parcel in a company you can't see blocks new sales on this project's units." The block matters to Sales whoever can see the land.
- **Project limits:** slice 2 (decision 0030). Slice 1 only routes every query through `projectScope`.
- **Default role table:** unchanged in slice 1. Finance's Approve in Projects (spec question 8) ships with slice 4, through a migration like `0024_encumbrance_clear_rule.sql`.
- **Maker-checker:** none in slice 1 (spec question 9: progress, phases, milestones and links are reversible and fully audited).
- **Permission copy:** the middleware's "Only project managers can update progress. Ask your organization owner." (spec).
- **Tests:** `permissions-matrix.test.ts` covers every procedure × nine roles, plus Funmi Akande (admin limited to Parkview).

---

## 6. Audit and approvals

**Audit actions** (`packages/shared/src/audit/actions.ts`, plain-words labels and field labels in a new `audit/projects-labels.ts`, re-exported by `labels.ts`):
- **Project:**
  - `projects.project.created` / `.updated` (before and after per field, with areas as names);
  - `projects.project.status_changed`, `.archived`, `.restored`;
  - `.parcel_linked` and `.parcel_unlinked` (`metadata.parcelId` and reference; the label reads the parcel name now, or "a parcel in a company you can't see").
- **Phases and progress:**
  - `projects.phases.changed` (added, removed, planned dates);
  - `projects.progress.updated`, one event per phase changed, before and after `{ percent, actualStartOn, actualEndOn }`, `metadata.saveId`.
- **Milestones:** `projects.milestone.created`, `.updated`, `.removed` (new; the spec lists no delete), `.done` (`doneOn`, evidence count), `.undone` (Undo, or Reopen with its reason).
- **Files:** `projects.file.link_issued` (audit log only, never in Activity).
- **Target and metadata:** every event targets `{ type: 'project', id, label: name }`, so Activity is one indexed read on `audit_events_org_target_idx`. Metadata carries `entityId`, `phase` and `milestoneId`.
- **Land events:** `land.parcel.archived` is unchanged; the refusal writes nothing.
- **Activity** (`project-activity.service.ts`) follows `land-activity.service.ts` (actor by `actorFor`, no device or IP). A test fails if any new action lacks a label (`labels.test.ts`).

**Approvals:** none. `projects.po.approve` is slice 4.

---

## 7. Role homes

Everything follows `?entity=` and `?project=`.
- **All projects** = the viewer's projects in scope, with a per-project line in tiles.
- **One project** = only it.
- **Queue items** aren't ticked off; they leave when the record changes (Land's precedent).
- **One Home read per slice:** `projects.home({ view, entityId, projectId })`, run with `runQueries` in parallel, p95 ≤ 200 ms.

| Part | View | Content (slice 1) |
|---|---|---|
| **Project progress** tile (PM, `live: 'projects_progress'`) | pm | One project: "46%" · "Plan 52% · 12 days behind" (or "On track"). Several: the furthest behind ("Victoria Gardens Ph 2 · 46%") · "1 of 3 behind plan". None: "Create your first project" → New project (with projects.create). |
| PM **queue** | pm | `milestone_late` "Roof slab · Block C is 12 days late" → **Update progress** (due = planned date; rose over 7 days, else amber) · `milestone_due` "Practical completion due in 5 days" → **Update progress** (forecast within 7 days) · `parcel_blocked` "Court order on Plot 22 blocks new sales on Lekki Pearl" → **View parcel** (with land.view and the parcel in scope, else **Open project**; due = the oldest blocking date). Open projects only. Sorted by due date, then rose → amber → slate; up to 20, with `total`. |
| PM **Milestones next 30 days** panel | pm | Not done, forecast ≤ today + 30, late ones first (amber): milestone, project, date; up to 8; "View all" → the project |
| **Project completion** tile (owner, admin, viewer; replaces *Cash across companies*, spec question 16; `live: 'projects_completion'`) | executive | Mean `progress_percent` over open and completed projects. Default weights in slice 1, budget-weighted in slice 3. "43%" · "4 active · 1 behind plan". |
| MD **Needs attention** item (owners and admins) | executive | `milestone_late_major`: milestones over 7 days late on open projects, "Roof slab · Victoria Gardens Phase 2 · 12 days late" → **Open project**. With a project chosen, that project's `parcel_blocked` items too (land's own blockers are parcel-wide, below). |

**How it loads, adding nothing to Home's entry chunk beyond the doors:**
1. **One generic door replaces the land-specific one.**
   - `features/land/home/land-home-lazy.tsx` becomes `features/shell/home-doors.tsx` (in the entry, not forbidden). It holds the existing `retryingLazy` and `usePart` unchanged, plus a map of loaders: `{ land: () => import('@/features/land/home/land-home'), projects: () => import('@/features/projects/home/projects-home'), attention: () => import('@/features/shell/attention/needs-attention') }`.
   - Each module chunk exports the same two names, `HomeTile` and `HomeSection` (`land-home.ts` re-exports `LandTile` and `LandHomeSection` under them).
   - `LazyHomeTile({ module, live, … })` and `LazyHomeSection({ module })` pick the loader by key. Adding a module is one map entry (about 50 bytes gzipped).
   - `home-page.tsx` renders `LazyHomeTile` for any `kpi.live`, keyed by `kpi.module`.
2. **`LiveKpi`** (`features/shell/home-kpis.ts`) adds `'projects_progress' | 'projects_completion'`:
   - the PM set's *Project progress* tile and the EXECUTIVE set's first tile get `live`;
   - `showsProjectsSection(access)` = role `project_manager` (or a custom role whose home is the PM's) with projects view;
   - `needsProjectsHome(access)` = that or a live projects tile.
3. ***Needs attention* moves to a shared lazy chunk** (`features/shell/attention/`). Its sources are:
   - land's `landBlockersQuery` + `executive-land-words.ts` (moved, not copied);
   - projects' executive items from `projects.home`.
   - It merges them by due date then impact, as one `HomeQueue`. The land chunk's `LandHomeSection` stops rendering `ExecutiveLandQueue` for executives.
   - With the `projects` feature unavailable, the projects source is left out, and owners see exactly today's land-only queue (tested).
   - With a project chosen, land's parcel-wide blockers are replaced by that project's `parcel_blocked` items from `projects.home`, so the queue follows the project filter without Land knowing about projects.
4. **Home's loader** (`routes/_app/_shell/index.tsx`) adds `project` to `loaderDeps`:
   - for `needsProjectsHome`, it calls `loadHomeChunk('projects')` and `void import('@/features/projects/home/projects-home-prefetch')` (the land pattern);
   - for owners and admins, `loadHomeChunk('attention')`.
   - The reads start with the code. Skeletons hold the space (CLS 0). A failed chunk falls back to the plain "—" tile and no section, retried on the next visit (`retryingLazy`).
5. **The project filter** is a `lazy()` component (`features/projects/filter/project-filter.tsx`) in `top-bar.tsx`. It renders only when:
   - the route's `staticData.projectFilter` is true (Home, the project page, and slice 2's Site diary);
   - `canViewModule(access, 'projects')` holds;
   - the role's Home has project parts (§8, question 8).
   - Its `projects.options` read starts on first render, after the shell. Its fallback is nothing, so the bar doesn't jump: the slot is fixed width on desktop.
6. **`?project=`** is validated by hand in `routes/_app/_shell.tsx` (same rule as `entity`) and kept with `retainSearchParams(['entity', 'project'])`.

**Budget check:**
- `pnpm bundle:check` (`apps/web/scripts/bundle-check.mjs`) stays the gate, at the 200 KB hard limit.
  - `FORBIDDEN` adds `features/projects/` and `features/shell/attention/`.
  - `ALLOWED` adds the exact entry files `features/projects/projects-search.ts`, `features/projects/detail/project-search.ts` (route search parsers, part of the route tree as Land's are) and `features/projects/home/projects-home-role.ts`.
  - `features/land/home/land-home-lazy.tsx` leaves `ALLOWED` (deleted).
- PR 2 reports the before/after first-load numbers.
  - **Target: +0.25 KB or less** (doors, filter slot, search param), so Home stays at 199.9 KB or below. The spec asks for under 0.2 KB of lazy references, which may be a little tight; the PR states the measured figure.
  - If the total crosses 200.0, PR 2 must recover the bytes before merge. The bundle report names the largest first-load sources; nothing is moved blind.
- Chunk budgets:
  - `projects-home` ≤ 15 KB gz;
  - `needs-attention` ≤ 6 KB;
  - `project-filter` ≤ 5 KB;
  - list route ≤ 40 KB;
  - project page route ≤ 60 KB (sheets lazy, ≤ 20 KB each).

**Setup checklist** (`apps/api/src/modules/checklist/items.ts`): `first_project`, feature `projects`. It is done when any project exists in the organization ("Victoria Gardens Phase 2"). It is visible to owners and admins with projects.create, and the action is **New project**. Fact `firstProjectName` (one indexed query) is added in `checklist.service.ts#loadFacts`.

---

## 8. Web

**Routes** (`apps/web/src/routes/_app/_shell/`):
- `projects.tsx` becomes the layout (`moduleGuard('projects')`, `Outlet`), replacing `ComingSoonPage`.
- `projects/index.tsx`: the list, `validateSearch: validateProjectsSearch` (`q`, `filter`, `sort`, `dir`, `page`, `sheet=new`), loader `codeSplitGroupings` as `land/index.tsx`.
- `projects/$projectId.tsx`: the page, `staticData.projectFilter = true`, `validateProjectSearch` (`tab=plan|activity` (phones), `sheet=edit|progress|phases|milestone|parcel`, `milestone=<id>`).
- `index.tsx` (Home): `staticData.projectFilter = true`.
- `routes/_app/onboarding.project.tsx`: onboarding step 3.

**Screens**

| Screen | Board | Build from |
|---|---|---|
| Projects list | Projects, ProjectsMobile | `PageHeader` "Projects" · subtitle "4 active · 1 in planning · 1 behind schedule" (from `counts`) · **New project** · `FilterChips` All, In construction, Behind, Planning, Completed, Archived · `SearchField` "Search projects" · table: Project (name, type) · Company · Phase · progress (bar + %, amber when behind) · Next milestone ("Roof slab · 30 Nov → 12 Dec · 12 days late") · PM. No Budget or Sales columns (slices 3 and Sales). 375 px: cards with a chip row and a sticky **New project**. Empty, filtered-empty and error states with the spec copy. |
| New / Edit project sheet (two steps) | – (`pattern`: stepped sheet) | `SheetFrame` (`features/team/sheet-frame.tsx`). **Step 1:** Project name (with the `nameTaken` hint "There's already a project called … Open it"), Company (`NativeSelect`, default the switcher's or the only one), Type, Parcels (combobox on `parcels.candidates` with the notes inline; only with Land & title shown), Location (state + LGA from land's `parcel-sheet/lga-field.tsx`, filled from the first parcel), Planned start, Planned handover; *More options*: Planned units, Areas (chips with add), Project manager (`managerOptions`). **Step 2** (create only): the eight phases with suggested dates, a remove toggle and date fields. **Create project** → toast "Victoria Gardens Phase 2 created", opens the page. Edit is one step with **Save project**. Phones are full screen. `UnsavedChangesDialog`. |
| Project page | ProjectDetail, ProjectDetailMobile | Header: name, company, status `StatusBadge` (spec colours) and schedule chip "Behind · 12 days" / "On track"; primary **Update progress**; ⋯ Edit project, Edit phases, Add milestone, the next status moves ("Start construction", …), Archive / Restore. Facts: Progress, Planned units, Handover (Budget used and Committed arrive in slices 3–4). Banners (rose blocked, amber not acquired / mortgaged, "A parcel in a company you can't see …") with **View parcel**. **Plan & milestones:** Gantt-lite in CSS grid (no chart library): per phase a muted planned bar and an actual bar, amber only when behind, a today line, milestones as markers; under it a milestone list grouped by phase with status text (never colour alone). **Parcels card:** "Built on Plot 22, Folu Ayo · P-0012 · Titled", **Link parcel**, unlink in ⋯ with Undo, "No parcel linked …", hidden count. **Activity** side column (`TimelineItem`), a tab below 1024 px. Read-only states for archived project and company. |
| Update progress sheet | – (`pattern`) | Wide sheet: "Victoria Gardens Phase 2 · each change is added to the project's history"; per phase a stepper (−/+ 5, 44 px), "Superstructure · 75% · planned 70% by today", actual dates under a disclosure; that phase's milestones as checkboxes with *Done on* (default today) and *Evidence* (`FileDropRow` + `lib/upload/use-file-upload.ts`, purpose `milestone_evidence`). **Save progress** → "Progress saved · Superstructure 75% · Undo". Stale: input kept, the spec message, **Check the latest**. |
| Milestone sheet | – (`pattern`) | Add / edit: name, phase, planned date (read-only outside planning, "Move the forecast date instead"), forecast date (amber note when after handover); Mark done with evidence; Reopen with *What happened*; Remove (planning only, `ConfirmDialog`). |
| Edit phases sheet | – (`pattern`) | The eight catalog phases with present / removed toggles (removing is refused with the reason in place), planned dates (editable in planning only), **Suggest dates**. |
| Link parcel sheet | – (`pattern`) | Search on `parcels.candidates`; each row: name, reference, status, company, with notes "Held by Victoria Gardens Dev. Ltd, not Lekki Pearl Estates Ltd.", "Isn't acquired yet.", "Court order · blocks new sales", "Already on Parkview Residences". One tap links; toast with Undo. |
| Project filter (top bar) | – (`pattern`) | Desktop: a `NativeSelect`-style popover beside the Company switcher: "All projects" + projects (search above 8). Phones: a compact second control in the mobile header on Home and the project page only. On the project page it shows the page's project, and picking another opens the same tab on it. Hidden when the organization has no project. Unknown or unavailable `?project=` is dropped with one neutral toast (as `useEntitySync`). Remembered per organization on the device (`features/projects/filter/current-project.ts`, mirroring `features/entity/current-entity.ts`). |
| PM home parts, MD tile and *Needs attention* | HomePM, HomePMMobile, ExecutiveHome | `StatCard` tiles; `HomeQueue` (`features/shell/home-queue.tsx`) with typed `renderLink`; *Milestones next 30 days* with the `home-panel.tsx` frame. |
| Onboarding step 3 | Onboarding | `OnboardingLayout` with `step: 1 \| 2 \| 3` (three steps only when `projects` is available). Project name and location (state, LGA). **Create project** (company = the first entity, type `residential_estate`, no dates) or **Skip for now** → Home. Reached after two-step setup when `projects` is available, the organization has no project and the viewer can create one. |
| ⌘K | – | `features/projects/project-commands.tsx`, loaded with the palette (as `parcel-commands.tsx` from `command-results.tsx`): "New project", "Go to Projects", project search by name on `projects.options` (debounced 200 ms, at least 2 characters); on a project page also "Update progress" and "Add milestone". |

**Reused:**
- `SheetFrame`, `PageHeader`, `FilterChips`, `SearchField`, `StatusBadge`, `EmptyState`, `ConfirmDialog`, `UnsavedChangesDialog`, `NativeSelect`, `TimelineItem`, `StatCard`, `HomeQueue`;
- `FileDropRow` / `use-file-upload`, `useOverlayHistory`, `lib/connection.ts` (offline line; Save disabled offline);
- land's `lga-field.tsx`, `use-media-query`, `todayInLagos`, `uuidParam`;
- the `parcel-actions-lazy.tsx` preload-on-intent pattern for the sheets.

**States:**
- skeletons the size of the content;
- inline errors with **Try again**;
- offline: reads from cache, writes disabled with "You're offline. …";
- 375 px with no sideways scroll except inside the Gantt box;
- 44 px targets;
- dark mode on tokens only;
- axe in light and dark.

**Land touchpoints (PR 3, after #17):**
- the parcel page shows "In development · Victoria Gardens Phase 2" (link) beside the status;
- ⋯ **Start a project on this parcel** opens `/projects?sheet=new&parcel=<id>`, with the parcel and its location pre-filled.

---

## 9. Seed (golden thread), `apps/api/src/db/seed-projects.ts` + `seed-projects-data.ts`

- **How it runs:** called from `seed.ts` after `seed-land.ts`, and idempotent (skips a project whose name exists). It goes through the real services (`createProject`, `setStatus`, `updateProgress`, `markDone`), so audit and derived columns are exactly what the app writes. Dates are relative to the run day, so "12 days late" holds whenever it's seeded.
- **Kunle Ojo:** his `onlyEntity` limit is lifted so he can manage all four projects (question 11). He is the PM of each, and Victoria Gardens Phase 2 is created as him.

| Project | Company | Parcel | Facts |
|---|---|---|---|
| **Victoria Gardens Phase 2** | Victoria Gardens Dev. Ltd | P-0009 Victoria Gardens tract (titled) | Ajah, Eti-Osa, Lagos · residential estate · 60 planned units · areas Block A, Block B, Block C · `in_construction` · start −300 days, handover +240 · site prep 100, substructure 100, superstructure **75**, roofing 20, MEP 10 → **46.00%** · milestone "Roof slab · Block C" planned −12 days, not done → **12 days late** (behind) · "Practical completion" in handover · two milestones done with sample evidence |
| **Parkview Residences** | Parkview Residences SPV Ltd | P-0015 Parkview Block B (mortgage, not blocking → amber) | `in_construction`, finishing 40%, on track |
| **Lekki Pearl** | Lekki Pearl Estates Ltd | P-0012 Plot 22, Folu Ayo (caveat cleared → no banner) | `in_construction`, substructure 50%, on track |
| **Abuja Heights** | **Victoria Gardens Dev. Ltd** (the spec's "Vento Homes Ltd" is the organization, not a company; P-0018 is under Victoria Gardens Dev. Ltd) | P-0018 Idu family land (active caveat → rose banner, PM queue blocker) | FCT, Abuja Municipal · `planning`, dates set, 0% |

- **Results:**
  - List subtitle: "4 active · 1 in planning · 1 behind schedule".
  - MD tile: (46 + Parkview + Lekki + 0) ÷ 4.
  - Needs attention: the roof slab item plus land's blockers.
- **Halima Yusuf** (project-limited) arrives in slice 2's seed.
- `seed-projects.test.ts` asserts the percentages, the late milestone, the banners and the subtitle counts. `e2e-fixtures.ts` gains a `projects` command to reset Victoria Gardens Phase 2's progress for J-PRJ-05.

---

## 10. File-by-file change list, in build order

**PR 1: Projects API, land touchpoints, seed (no screens)**
- `docs/decisions/0030-project-limits-narrow-company-limits.md`; `docs/decisions/README.md`.
- `packages/shared/src/projects/`:
  - `catalog.ts`: types, statuses, phases, labels, default weights, constants (`BEHIND_POINTS`, `PROGRESS_UNDO_SECONDS`, limits);
  - `progress.ts` (+ test): project %, planned %, behind, milestone status, days late, suggested dates, next statuses;
  - `schema.ts` (+ test);
  - `contract.ts`, `index.ts`.
- `packages/shared/src/index.ts`, `contract.ts` (register `projects`).
- `packages/shared/src/common/errors.ts`; `files/purposes.ts`; `audit/actions.ts`, `labels.ts`, new `audit/projects-labels.ts`; `team/schema.ts` (`first_project`); `land/schema.ts` (`parcelDetail.projects`, `hiddenProjects`).
- `apps/api/src/db/schema/projects.ts`, `index.ts`, `files.ts` (enum value).
- `apps/api/drizzle/0027_projects.sql`, `0028_projects_guards.sql`, `meta/`; `apps/api/src/lib/errors.ts` (`GuardName`).
- `apps/api/src/access/assert-permission.ts` (new): `assertModulePermission(ctx, module, action, doing)`, moved from `land-access.ts#assertPermission`, which keeps a land-bound re-export.
- `apps/api/src/modules/projects/`:
  - `project-access.ts`: `projectScope`, `loadProject({ lock })`, `assertWritable`, `staleConflict` and `lastChangedBy` for project events, `projectTarget`;
  - `projects.service.ts` (+ test): list, options, get, nameTaken, managerOptions;
  - `project-read.ts`: detail assembly, one round of parallel queries;
  - `project-progress-sql.ts` (+ parity test with shared);
  - `project-create.service.ts` (+ test): create with phases, parcels, areas and the limit;
  - `project-changes.service.ts` (+ test): update, setStatus, archive, restore;
  - `project-parcels.service.ts` (+ test): candidates, link, unlink, banners via `blockedParcels` and `encumbranceSummaries`;
  - `phases.service.ts` (+ test), `milestones.service.ts` (+ test);
  - `progress.service.ts` (+ test): update and undo;
  - `evidence.service.ts`: `attachFile`, `signDownload`;
  - `project-activity.service.ts` (+ test);
  - `projects-home.service.ts` (+ test);
  - `parcel-links.ts`: `openProjectsOnParcel`, `projectsOnParcels`, schema-only imports, so Land imports it without a cycle;
  - `projects.router.ts`;
  - `projects.test-world.ts`, `projects.guards.test.ts`, `projects.concurrency.test.ts`, `projects.scope.test.ts`.
- `apps/api/src/router.ts`.
- `apps/api/src/modules/land/`:
  - `parcel-changes.service.ts` (`refuseIfOnOpenProject` in `setArchived`, when `ctx.features.has('projects')`);
  - `parcel-read.ts` (`projects` on detail);
  - tests in `parcel-changes.service.test.ts` and `land.concurrency.test.ts`.
- `apps/api/src/platform/usage.ts` (`LIMIT_USAGE.projects`, `FEATURE_RECORD_COUNTERS.projects`).
- `apps/api/src/modules/checklist/items.ts`, `checklist.service.ts` (+ test).
- `apps/api/src/test/factories.ts` (`createProject`, `createPhase`, `createMilestone`), `isolation.test.ts`, `permissions-matrix.test.ts`, `e2e-fixtures.ts`.
- `apps/api/src/db/seed.ts` (Kunle's limit), `seed-projects.ts`, `seed-projects-data.ts`, `seed-projects.test.ts`.
- `docs/DOMAIN.md`, `docs/ARCHITECTURE.md` (modules/projects, `projectScope`, home doors).

**PR 2: Projects web, home parts, filter, onboarding step 3, e2e, docs**
- `apps/web/src/features/shell/home-doors.tsx` (new; replaces `features/land/home/land-home-lazy.tsx`, deleted), `home-kpis.ts` (+ test), `home-page.tsx`.
- `apps/web/src/features/land/home/land-home.ts` (export aliases), `land-home-section.tsx` (no executive branch), `land-home-prefetch.ts`.
- `apps/web/src/features/shell/attention/`: `needs-attention.tsx` (+ test), `attention-sources.ts`, `executive-land-words.ts` (moved from land home, + its test).
- `apps/web/src/features/projects/`:
  - `projects-search.ts` (+ test), `projects-queries.ts`, `projects-page.tsx`, `projects-table.tsx`, `projects-cards.tsx`, `projects-toolbar.tsx`, `projects-states.tsx`, `project-words.ts` (+ test), `project-commands.tsx`;
  - `sheet/` `project-sheet.tsx` (+ test), `project-fields.tsx`, `phases-step.tsx`, `project-values.ts` (+ test), `use-save-project.ts`, `parcel-picker.tsx`, `project-sheet-lazy.tsx`;
  - `detail/` `project-search.ts` (+ test), `project-page.tsx`, `project-header.tsx`, `project-menu.tsx`, `project-banners.tsx` (+ test), `plan-gantt.tsx` (+ test), `milestone-list.tsx`, `parcels-card.tsx`, `project-activity.tsx`, `progress-sheet.tsx` (+ test), `progress-values.ts` (+ test), `use-save-progress.ts`, `milestone-sheet.tsx` (+ test), `phases-sheet.tsx` (+ test), `link-parcel-sheet.tsx`, `use-evidence-link.ts`, `project-abilities.ts`;
  - `filter/` `project-filter.tsx` (+ test), `current-project.ts` (+ test), `use-current-project.ts`;
  - `home/` `projects-home.ts`, `projects-home-role.ts`, `projects-home-prefetch.ts`, `progress-tile.tsx`, `completion-tile.tsx`, `pm-section.tsx`, `pm-queue.ts` (+ test), `milestones-panel.tsx`, `projects-home-words.ts` (+ test).
- `apps/web/src/routes/_app/_shell.tsx` (`project` param), `_shell/index.tsx`, `_shell/projects.tsx`, new `_shell/projects/index.tsx`, `_shell/projects/$projectId.tsx`, new `_app/onboarding.project.tsx`.
- `apps/web/src/components/shell/top-bar.tsx` (lazy filter slot).
- `apps/web/src/features/onboarding/onboarding-layout.tsx`, new `project-step.tsx`; the two-step setup's finish navigation.
- `apps/web/src/features/shell/command-results.tsx`.
- `apps/web/scripts/bundle-check.mjs` (FORBIDDEN, ALLOWED).
- `apps/web/e2e/projects/create-project.spec.ts`, `update-progress.spec.ts`, `project-filter.spec.ts`, `accessibility.spec.ts`; `e2e/support/projects.ts`; `e2e/home/` executive and PM additions; `e2e/onboarding/new-organization.spec.ts` (step 3).
- Docs (§12).

**PR 3: Land parcel page touchpoints (after PR #17 merges)**
- `apps/web/src/features/land/detail/parcel-header.tsx` (In development line), `parcel-menu.tsx` (Start a project on this parcel), `detail-words.ts`, tests; e2e `land/start-project.spec.ts`; SCREENS row for Parcel detail.

---

## 11. Tests

**Shared (`progress.test.ts`, `schema.test.ts`):**
- **Weights:** they sum to 100, and the project % is normalised when a phase is removed. The seed figures give 46.00%. Decimal only: a float-sum regression case.
- **Planned %:** before start (0), mid-phase linear, after end (1), a phase without dates, one-day phases.
- **Behind:** at 9.99 and 10.00 points; a late milestone alone.
- **Milestone status:** each branch; due_soon at day 7 and 8; a forecast after planned is late before the planned date; days late.
- **Suggested dates:** cover start → handover exactly; consecutive spans; remainders distributed; one-day projects; removed phases.
- **Next statuses:** the skip from planning; dates needed to leave planning.
- **Schema copy:** a 5% step; a future done date; date order; area names (reserved "Site-wide", duplicates); 20 parcels; 10 evidence files.

**Services (against Postgres, `withRollback`):**
- **Create:**
  - eight phases inside the project's dates; `projects.project.created`;
  - creator as default manager; areas and parcels in the same transaction (a bad parcel rolls back everything);
  - name taken in scope vs outside scope (generic copy);
  - plan limit (Starter-like plan: the second refused with the plan-limit message; internal organizations skip it);
  - no dates allowed only in planning;
  - manager without access → `manager_unavailable`.
- **Update:**
  - stale `expectedVersion` names the saver;
  - company move needs both companies;
  - shrinking dates past a phase → `phases_outside_dates`;
  - areas archived when left out; area rename audited.
- **Status:**
  - each allowed move and a refused jump;
  - leaving planning without dates;
  - `handed_over → completed` over the limit refused;
  - archived refused.
- **Archive and restore:** restore over the limit refused, unless handed over; restore with a taken name; idempotent twice (Undo).
- **Phases:** remove at 0% with no milestones; refused at 5% (service and trigger) or with milestones; add back; planned dates locked outside planning.
- **Milestones:** planned date locked outside planning; forecast after handover allowed with the flag; remove only in planning and not done; reopen needs a reason.
- **Progress:**
  - % steps; actual start and end rules (first move, 100, leaving 100, back to 0 keeps start);
  - `progress_percent` stored equals shared;
  - one event per changed phase with one `saveId`;
  - milestones done in the same transaction with evidence attached (`attachFile`; wrong purpose → `file_unavailable`);
  - stale `planVersion` names who and changes nothing.
- **Undo:** by the author within 120 s restores every phase and milestone of the save; by another person, after 121 s, or after another save → `undo_expired`.
- **Parcels:**
  - link idempotent; archived parcel refused and not offered;
  - parcel outside scope → NOT_FOUND; without `land.view` → FORBIDDEN;
  - other-company and not-acquired notes;
  - banners from Land's rule: record a caveat → the banner appears; clear it through the engine → it goes, with **no write to any projects table** (row counts and `updated_at` unchanged);
  - mortgage → amber, claimant never in the output;
  - a hidden parcel → `hiddenCount` and a nameless block banner.
- **Land archive:** refused with the project's name while linked to an open project; generic copy when the project is outside scope; allowed when the project is completed, handed over or archived; allowed when `projects` isn't available.
- **List:** each chip (Behind via SQL equals shared on fixtures, the **parity test**); `q`; sort; `entityId` ∩ limits; counts; `EXPLAIN ANALYZE` noted in the PR; ≤ 50 KB for 50 rows.
- **Home:**
  - per role view (pm, executive) × company × project;
  - an unavailable project gives empty parts;
  - queue order and caps;
  - blocked parcel item with and without land view;
  - executive items only over 7 days late;
  - completion mean;
  - Funmi (limited to Parkview) sees only Parkview in every part.
- **Activity:** labels for every action, link-issued events excluded, actor wording.
- **Evidence link:** scope checked, audited `projects.file.link_issued`, rate-limited, 300 s, never for another purpose.
- **Checklist:** `first_project` only with the feature, done from data.

**Guards (`projects.guards.test.ts`):** every trigger in `0028`. That covers the archived project or company for each child table, delete refusals, immutable columns, evidence append-only and TRUNCATE.

**Concurrency (`projects.concurrency.test.ts`, `land.concurrency.test.ts`):**
- link vs Land archive on the same parcel, both orders: exactly one wins, and the other gets its refusal;
- two progress saves: the second is stale;
- two creates at the plan limit: one refused (`assertWithinLimit` lock).

**Cross-cutting:**
- `isolation.test.ts`: every id-taking procedure (project, phase, milestone, parcel link, evidence, `home` with a foreign `projectId` or `entityId`) gets NOT_FOUND or empty, with no writes.
- `permissions-matrix.test.ts`: every procedure × nine roles plus Funmi.
- `procedure-guard.test.ts` covers the feature declarations automatically.
- Feature off: every procedure is NOT_FOUND, `parcelDetail.projects` is empty, and the land archive rule is skipped.
- `registry.test.ts` is unaffected (no plug-in).

**Web unit:**
- search parsers (`projects-search`, `project-search`, unknown values dropped);
- `current-project` memory and drop-with-toast;
- progress values: steps, the planned-by-today line, dirty state;
- Gantt: bars from dates, amber only when behind, accessible text per phase;
- banner copy per kind;
- home words and queue rows;
- `home-kpis` live mapping and `needsProjectsHome`;
- *Needs attention* merge order, and land-only when projects is unavailable;
- the sheet's two steps.

**e2e (desktop and 375 px; axe in light and dark):**
- `create-project.spec.ts` (J-PRJ-01 without the BoQ):
  - New project → link P-0018 (rose banner shows after create) → Next → remove External works → Create → the page on *Plan & milestones*, Activity "Project created";
  - a duplicate name shows the hint with **Open it**;
  - a phase date outside the dates is refused with the copy.
- `update-progress.spec.ts` (J-PRJ-05):
  - Update progress on Victoria Gardens Phase 2 → superstructure 75 → 80, tick "Roof slab · Block C" with a PDF → Save → toast with Undo → Undo restores;
  - a second browser context saves first → stale message with input kept;
  - offline → Save disabled with the line.
- `project-filter.spec.ts`:
  - Home as Kunle → pick Victoria Gardens Phase 2 → tile and queue change, address `?project=`, reload keeps it;
  - Funmi sees only Parkview's projects;
  - an unknown id is dropped with one toast;
  - on the project page, picking Lekki Pearl opens it.
- `e2e/home`: the PM tile and queue; owner *Needs attention* has the roof slab item and land's blockers; the Land & legal home is unchanged.
- `onboarding/new-organization.spec.ts`: step 3 creates "Victoria Gardens Phase 2" with no dates, and **Skip for now** goes Home with the checklist item open.
- `pnpm bundle:check` in CI: under 200 KB and no FORBIDDEN leak.

---

## 12. Docs in the same PRs

- **Decision 0030** (§2), in the index (PR 1).
- **DOMAIN.md** (PR 1):
  - **Project:** always under one company, changeable until its first PO (slice 4); parcels optional; location, planned units, areas, project manager; status moved by a person forward or back, approved is a label; dates optional only in planning; *behind schedule* as defined; **counts against the plan** vs **open project**; archived is read-only and restorable within the plan limit.
  - **Phase:** the catalog of eight in order; removable only at 0% with no milestones; % in 5% steps; actual dates from %; default weights normalised over present phases; planned dates are the baseline in planning.
  - **Milestone:** "(R2) can trigger buyer instalments"; planned (baseline) and forecast dates; worked-out status `scheduled`, `due_soon`, `late`, `done`; evidence optional; Undo 2 minutes, Reopen with a reason.
  - **Area** (new term).
  - **Project filter** (new term): a view filter like the company switcher.
  - **Land parcel:** `in_development` is shown from a project link, not stored; archiving is refused while linked to an open project.
  - **Access limit:** "entities or projects (slice 2)".
- **SCREENS.md §3** (PR 2): rows from the spec's *Screens this spec touches* for slice 1 (Projects list, Project page, New / Edit project, Link parcel sheet and banner, Update progress, Milestone sheet, Edit phases, Project filter, Onboarding step 3) with Status `built`; the App shell row (project filter); Home rows (PM tile, queue and panel, MD tile, *Needs attention*). PR 3: Parcel detail (In development, Start a project).
- **CHANGES.md** (PR 2): the spec's slice 1 departures (eight phases, "Company", no Sales or Budget columns yet, no saved views or column chooser, tabs by slice, header **Update progress**, no milestone payment column, no AI), plus:
  - superstructure 75% in the seed (5% steps);
  - the mortgage banner names no bank;
  - the project filter on Home for roles with project parts;
  - the MD's first tile is *Project completion*.
- **DESIGN-NOTES.md** line 117: "The project filter appears on Home (for roles whose Home has project parts) and on pages about one project."
- **Journeys** (`docs/journeys/03-projects-and-site.md`):
  - J-PRJ-01 rewritten to the spec (parcels optional, no `in_development`, eight phases, banner and notes); steps 1, 2 and 4 `built (slice 1)`, step 3 (BoQ) slice 3;
  - new **J-PRJ-05** *Keep a project's progress current* (Kunle, Update progress, Undo, the stale case), test `update-progress.spec.ts`, `built`;
  - `00-golden-thread.md` step 4: the ₦3.1bn BoQ arrives in slice 3, and the parcel's status isn't changed;
  - `01-onboarding-and-access.md` J-ONB-01 step 6: name and location, **Skip for now**, units with Sales.
- **Help:** `docs/help/projects/create-a-project.md` and `update-progress.md`; index in `docs/help/README.md`.
- **CHANGELOG.md:** "Projects (early access): projects on your parcels with phases, milestones and progress, the project filter, and project numbers on Home."
- **ARCHITECTURE.md** (PR 1 and 2): `modules/projects`, `projectScope`, home doors and the attention chunk.
- **Spec:** the per-use file purposes and the "open project" term were added at approval (30 Nov 2026).

---

## 13. Risks and open questions

1. **Migration numbering.** drizzle-kit numbers a new migration by its position in `meta/_journal.json`, so on today's `main` the next one *is* `0027`. Two consequences:
   - Getting `0028` needs a `0027` entry in the journal first.
   - The migrator applies a pending migration only if its `when` is later than the last one applied. If anyone generated the land seed *before* Projects' migrations but merged it after, databases that already ran 0028 would **silently skip** it. The land seed must therefore be generated after the last merged migration, whatever its number.
   - Recommended answer (owner question 12): if `0027` isn't on `main` when PR 1 is ready, release the reservation. Projects takes the next numbers, and the land seed is generated, numbered and timestamped when G1 clears. Don't commit a placeholder migration, because a committed migration can't be edited afterwards.
2. **Home budget (0.4 KB headroom).** The doors, the filter slot and the search param are estimated at about 0.25 KB, and the refactor to one door keeps each further module at about 50 bytes. The CI check is the gate. PR 2 reports the numbers.
3. **Conflicts with PR #17.** The parcel page web changes live in PR 3 for this reason. `bundle-check.mjs`, `parcels-queries.ts` and `land-home*` overlap little but may conflict; whichever lands second rebases. PR 1 touches only land API files that #17 doesn't change, apart from `parcels-map.service.ts`, which Projects doesn't touch.
4. **Planned % in two places (TS and SQL).** Kept equal by a parity test on fixtures. Slice 3 changes the weights in both, in one PR.
5. **"Active" means two things.** Named apart in DOMAIN and code (`countsAgainstPlan`, `isOpenProject`), so the land archive rule and the plan limit can't drift into each other.
6. **The land archive rule is service-only** and applies only while `projects` is available. When the feature is unavailable the links can't be managed, so refusing would strand the parcel. A trigger can't see availability. Tested both ways.
7. **Moving status back unlocks the baseline** (back to planning lets planned dates change). Audited with before and after; acceptable for R1, and the owner may want it to need approval later.
8. **Who sees the mortgagee.** DOMAIN limits the claimant to Land & title editors and approvers. The spec's banner "mortgaged to Sterling Bank" would show it to every project viewer, so the plan drops the name ("Plot 22 is mortgaged · sales aren't blocked").
9. **Kunle's seed limit.** Lifting his Parkview limit may break existing e2e or team tests that assume it. PR 1 greps `apps/web/e2e` and the API tests and moves any such case to Funmi (admin limited to Parkview) or Bayo (custom role, Parkview).
10. **Plan-limit enforcement starts** the moment `LIMIT_USAGE.projects` exists, for every organization whose plan sets `projects`. That is harmless while `projects` is `internal` (internal organizations skip limits). The console's limit standing starts counting projects too.
11. **Lagos "today".** Every late, due and planned-% calculation uses `lagosToday()` on the server, and the web uses `todayInLagos`. The seed is relative to the run day.
12. **Module coupling.** Land imports `modules/projects/parcel-links.ts`, which imports only the schema; Projects imports Land's exported rules. There is no import cycle, and a test fails if `parcel-links.ts` imports a service.
13. **Blocks on parcels the viewer can't see.** The project page banner and the PM queue drop the parcel's name, id, reference and served date for a parcel outside the viewer's scope, but keep the encumbrance *type*: the project's own members need to know why sales on their project are blocked. Accepted.
14. **Project names are unique across the organization** by design, so a member limited to some companies can learn that a name exists in a company they can't see ("There's already a project with this name"). Nothing else about it is shown. Accepted.

---

## 14. Size and split

About **10–11 developer-days**, in three PRs behind `projects` (still `internal`):

| PR | Contents | Size | Backend / frontend parallelism |
|---|---|---|---|
| 1 · Projects API, land touchpoints, seed | §10 PR 1 | ~4.5 days, ~3,000 lines | `packages/shared/src/projects/` (catalog, progress rules, schemas, contract) is the first commit. The frontend starts PR 2's list, sheets and Gantt against it the same day, with MSW-free component tests on fixtures. The migrations and guards go in parallel with the services. |
| 2 · Projects web, home, filter, onboarding, e2e, docs | §10 PR 2 | ~5.5 days, ~3,600 lines | The home doors and attention refactor and the bundle check go first (they gate merging). The list, page and sheets are in parallel with the filter and home parts. The tester writes `create-project.spec.ts` and `update-progress.spec.ts` from the journeys alongside. |
| 3 · Land parcel page touchpoints | §10 PR 3 | ~0.5 day, ~200 lines | Waits for PR #17 (G1). Nothing in slices 1–2 depends on it. |

- PR 1 needs a security look: `projectScope` everywhere, parcels outside scope never named, the evidence link, and the guards migration.
- PR 2 needs the ui-designer's review of the list, page, Gantt, Update progress sheet, project filter and 375 px layouts, and of Home with the new tiles.

**Follow-ups (not planned):**
- hiding a wrong evidence file with a reason;
- moving `lga-field.tsx` to `components/`;
- a weekly "milestones due" digest (Digest feature);
- approval for moving status back once Sales bills on milestones (R2).

---

## Questions needing the owner's decision

Recommendations follow the spec unless stated otherwise.

1. **Phases (spec question 2):** eight from DOMAIN, fixed catalog, removable, no custom phases? *Recommended:* yes.
2. **% complete (spec question 3):** set by the PM in 5% steps, project % weighted by default weights (by budget from slice 3)? *Recommended:* yes. That makes the seed's superstructure 75% (not 62%) for the board's 46%.
3. **Parcels (spec questions 4–6):** a project without a parcel allowed; `in_development` never stored; archived parcels can't be linked; Land refuses archiving a parcel under an open project; encumbered parcels link with Land's banner? *Recommended:* yes to all.
4. **Phase planned dates as a baseline (new):** editable only in `planning`, like milestones' planned dates? *Recommended:* yes, otherwise "behind" can be erased by moving the plan.
5. **Deleting a milestone (new; the spec has none):** allowed only in planning and while not done, audited? *Recommended:* yes.
6. **Forecast after the planned handover (new; the spec refuses any milestone date outside the project's dates):** allow it, with an amber note? *Recommended:* yes. Refusing hides slippage. Planned dates stay inside.
7. **Project access limits (spec question 7):** in slice 2, with decision 0030 (a project limit narrows the company limit to those projects' companies everywhere; Projects also filters by project)? *Recommended:* yes. Accept 0030 now so slice 1 is built on `projectScope`.
8. **Project filter on Home (spec question 16):** shown only on Homes that have project parts (PM, owner, admin, viewer), not on Land & legal's or Finance's, where it would filter nothing? *Recommended:* yes.
9. **MD tiles (spec question 16):** *Project completion* replaces *Cash across companies* (mean of open and completed projects in slice 1, budget-weighted in slice 3)? *Recommended:* yes.
10. **Plan limit (spec question 15):** counts projects not archived and not handed over; restore and "back to completed" check it too? *Recommended:* yes.
11. **Seed (new):** lift Kunle Ojo's Parkview limit so he can run all four projects, and put Abuja Heights under Victoria Gardens Dev. Ltd (the spec's "Vento Homes Ltd" is the organization)? *Recommended:* yes.
12. **Migration numbers (new):** if land's `0027` isn't on `main` when PR 1 is ready, Projects takes the next numbers and the land seed is numbered when G1 clears? *Recommended:* yes. drizzle numbers by journal position, and a placeholder migration can't be edited later.
13. **Dates optional in planning (new; needed for onboarding step 3):** a project may have no planned start or handover while in `planning`, and needs both to move on? *Recommended:* yes.
14. **Mortgage banner wording (new):** "Plot 22 is mortgaged · sales aren't blocked", with no bank named, because DOMAIN limits the holder to Land & title editors? *Recommended:* yes.

---

## Later slices at a glance

**Slice 2 · Site diary, issues and the offline queue (`projects.site_diary`).**
- **Tables:**
  - `diary_entries`: `client_id uuid` made on the phone with `unique (organization_id, client_id)`; project and area via `(organization_id, project_id, area_id) → project_areas`; `entry_on` date (today or up to 7 days back); work done; workers; `delay_reason` enum and `minutes_lost`; location (lat/lng numeric(9,6), accuracy) or none; `saved_on_device_at`, `received_at`; author; `archived_at`;
  - `diary_photos`: file unique, `taken_at`, location and its source `photo | device | none`, position;
  - `project_issues`: `safety | quality | other`, `open → resolved` with who and when, optional photo and entry;
  - `diary_phrases`: per organization, use counts, the starter phrases seeded;
  - `member_project_limits` and `invitation_project_limits` (decision 0030);
  - file purpose `site_photo` (create, 10 MiB, JPG/PNG/HEIC).
- **`diary.create` is idempotent:** the same `client_id` by the same author returns the stored entry; by anyone else, CONFLICT. That is the "synced once" guarantee, tested with a retried request.
- **Decision record 0031 *Offline queue for site work*:**
  - **App shell offline:** a service worker built with `vite-plugin-pwa` in `injectManifest` mode. The plugin is a new dependency; the record weighs it against a hand-written worker reading Vite's manifest. Precache only the shell and the diary route chunks, runtime-cache the rest. Navigation falls back to `index.html` for app routes, never for `/rpc`, `/api` or `/console`. The worker is registered lazily after first render, so it costs Home's entry about 60 bytes. A new version waits and shows "A new version is ready · Reload"; it never takes over while uploads are queued.
  - **Data offline:** one `projects.diary.setup` read (the member's projects, areas, phrases, yesterday's counts) is stored in **IndexedDB** by the diary chunk, per person and organization. oRPC queries are POSTs, which the Cache API can't serve.
  - **Outbox:** IndexedDB (a tiny wrapper such as `idb`, about 1.2 KB, in the diary chunk only), keyed by user and organization. Each entry holds its payload, its `client_id`, its photos as compressed JPEG Blobs, a status, attempts and the last error. `navigator.storage.persist()` is requested to reduce eviction.
  - **Photos:** compressed on the phone (`createImageBitmap` → canvas → JPEG, long edge 1,600 px). Re-encoding drops every other photo detail. GPS and time are read first with a lite EXIF parser in the diary chunk.
  - **Sync:**
    - It runs while the app is open: on start, on `online`, on `visibilitychange`, and every 30 s while anything is queued. Background Sync is added where the phone supports it (Android Chrome).
    - It sends **one entry at a time**: upload its photos through the existing multipart pipeline, then `diary.create` with the file ids. The per-person cap of 20 unattached uploads (`MAX_UPLOADS_IN_PROGRESS`) can't be hit that way.
    - Blobs are kept until the entry is accepted. A photo the 24-hour unattached sweep removed (`file_unavailable`) is uploaded again.
    - A 401 pauses the outbox with "Sign in to sync".
    - A refusal (project archived, access removed) stays with its reason and **Copy text**.
  - **Per person:** another person signing in never opens someone else's store. Sign-out with queued entries warns, and the entries stay.
- **Risks:**
  - iOS Safari may clear site storage after 7 days without use unless the app is added to the Home Screen. Warn and prompt; most site phones are Android.
  - The data on the phone isn't encrypted beyond the device's own encryption.
  - Clock skew: the server records `received_at` and never trusts the phone's time for "today".
- **Also in slice 2:** the PM phone tabs, *On site today* and *Open issues* tiles, the *Today on site* panel, the Team project picker and the J-PRJ-02 e2e with the network off.

**Slice 3 · BoQ, rates and budget (`projects.costs`).**
- **Tables:**
  - `materials`: organization-wide; name, unit, group;
  - `material_rates`: append-only; NGN `numeric(14,2)` with currency, `rate_on` date, source `po | quote | manual`, nullable vendor (FK added in slice 4), who entered it;
  - `boq_items`: `(organization_id, project_id, phase_id) → project_phases`; optional area and material; description, specification, unit, `quantity numeric(14,3)`, `rate numeric(14,2)`, `amount numeric(14,2)` with a CHECK `amount = round(quantity × rate, 2)`; import job id;
  - `import_jobs` and `import_job_rows`: the platform import framework, under the existing `platform.import` flag; `uploaded → mapped → validated → imported → undone`; 7-day undo of exactly its rows while nothing is costed;
  - `project_phases.original_budget`, written in the same transaction as `→ in_construction` through slice 1's `onStatusChanged` hook.
- **Budgets are sums worked out from items**, never typed. The project % and the MD tile switch to budget weights inside `phaseWeights()` and its SQL twin.
- **Decision record 0032 *Excel import*:** parse in a lazy browser chunk (a library choice: SheetJS Community Edition's licence and distribution, or the smaller `read-excel-file`), stage the rows on the server, validate there, and save nothing until **Import**. This is the first user of the framework, and later imports (buyers, payments) reuse it.
- **Risks:**
  - QS files with merged cells, bill sections, formulas and "₦9,800.00" text;
  - the 600-line kobo-exact total test;
  - the BoQ page staying under 80 KB with the import chunk lazy.

**Slice 4 · Vendors and procurement (`projects.procurement`, which then requires `projects.costs`).**
- **Tables:**
  - `contacts` with roles, first used for vendors and contractors and extended by Sales for buyers. **Decision record 0033 *One contacts table with roles***: cross-module and hard to reverse; roles as a join table, so NDPA export and deletion work per person;
  - `vendor_registrations` (body, number, expiry, `vendor_certificate` file);
  - `material_requests` and lines (`MR-` counter);
  - `purchase_orders` and lines, with `(organization_id, project_id, entity_id) → projects (organization_id, id, entity_id)` so a PO is always in its project's company and the company can't change after the first PO; lines are `numeric(14,2)` NGN, with VAT from the rule effective on the PO date (`PO-` counter);
  - `goods_receipts` and lines (`GRN-` counter, `delivery_note` file);
  - `statutory_rules` (decision 0005; created here with `vat.standard_rate`, which finance confirms against the Nigeria Tax Act 2025 before release).
- **Counters:** `CounterKind` adds `material_request`, `purchase_order` and `goods_receipt`.
- **Approvals:**
  - the `projects.po.approve` plug-in (`whenNoApprover: refuse`, `whenNoRule: run`, the maker excluded, and `execute` re-checks the draft and the registration);
  - a data migration adds Finance's Approve in Projects (like `0024`), plus the two default PO rules for every organization and at sign-up.
- **Committed and actual** are SQL sums from PO lines and receipts, never stored. Over-receipt is checked under the PO row lock. A goods receipt queued offline joins slice 2's outbox and is re-checked on sync.
- **PDF:** the PO PDF is the product's first generated PDF. **Decision record 0034 *Server-side PDF generation*** covers the library (e.g. pdfkit vs headless Chromium), fonts and the letterhead, and running it as a background job.
