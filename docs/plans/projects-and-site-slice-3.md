# Plan: Projects & site, slice 3 (BoQ, material rates and budget vs actual)

- **Status:** approved (owner, 1 Dec 2026: all nineteen questions answered as recommended; decisions 0033 and 0034 accepted).
- **Spec:** [docs/specs/projects-and-site.md](../specs/projects-and-site.md) (approved). This plan uses the slice 3 row; the *How it works* sections for material rates, the BoQ and budget vs actual; the slice 3 acceptance criteria and the *Everywhere* ones; the slice 3 rows of *Role homes*; the BoQ, Budget and Rates UI copy; the ProjectDetail (BoQ) and ExecutiveHome departures; decided spec questions 3, 9, 10 and 16.
- **Builds on:** the slice 1 plan ([projects-and-site-slice-1.md](projects-and-site-slice-1.md): *Later slices at a glance*, slice 3; the `onStatusChanged` hook; `phaseWeights()` and its SQL twin with the parity test; the "nothing costed" rule for removing phases; the *Project completion* tile) and the slice 2 plan ([projects-and-site-slice-2.md](projects-and-site-slice-2.md): `projectScope` with project limits, decision 0030).
- **Journeys:** J-PRJ-01 step 4 (BoQ import and phase budgets: the journey is complete after this slice), golden thread step 4 (the ₦3.1bn BoQ), J-PRJ-05 (project % weighted by budget).
- **Branches:** each PR branches from `main` once the one before it has merged: `feat/costs-api` (PR 1), `feat/boq-import-api` (PR 2), `feat/costs-web` (PR 3), `feat/boq-import-web` (PR 4).
- **Migrations:**
  - PR 1: `0034_costs.sql` (generated) and `0035_costs_guards.sql` (custom).
  - PR 2: `0036_imports.sql` (generated) and `0037_imports_guards.sql` (custom).
  - If anything lands on `main` first, take the next free numbers at PR time and generate each migration after the last merged one (slice 1 risk 1).
- **Decision records:**
  - **0033** *Spreadsheet import: parsed in the browser, staged and checked on the server, saved only on Import, undone by job* (new, §3). It was pencilled as 0032 in the slice 1 plan.
  - **0034** *Phase budgets are stored sums of the BoQ; budgets weight progress; the original budget is kept once* (new, §3).
  - **0035** *The original budget is kept by an Owner or Admin; approvals for post-baseline BoQ changes and an owner-only superseding baseline come before purchasing or Finance read budgets* (accepted 1 Dec 2026, from PR 1's security review; amends 0034).
  - The slice 1 plan's pencilled slice 4 records move again: *One contacts table with roles* → **0036**, *Server-side PDF generation* → **0037**.
- **Written:** 1 Dec 2026 by the architect.

## 1. Summary

**The jobs:**
- **Kunle, the project manager,** puts the QS's Excel BoQ for Victoria Gardens Phase 2 (612 lines) into Vento in under 10 minutes (spec success measure):
  1. Project → *BoQ* tab → **Import BoQ** (1). The import page opens on *Upload*; he drops `VG2-BoQ-rev3.xlsx`. The sheet "Bill of quantities" is picked, the heading row found (row 6) and 6 of 7 columns matched by their headings.
  2. **Next** (2). *Preview & fix*: "609 ready · 3 need fixing". Two rows are under the bill heading "Bill No. 4: Frame" that Vento couldn't place; he picks **Superstructure** once for the whole section. One rate reads "9,8OO" (a letter O); he types 9800 in the outlined cell.
  3. **Import 612 items** (3). Toast "BoQ imported · 612 items · Undo". The *BoQ* tab shows each phase with its total, the project is ₦3,100,000,000, and the project % is now weighted by those budgets.
- **Kunle or the QS** keeps the BoQ current: **Add item**, edit an item's quantity or rate, move it to another phase, remove it (Undo). Every change is in the project's Activity with before → after.
- **Kunle adds a quote** from BUA for cement on the *Material rates* page (₦9,800 a bag, today). The BoQ then shows "₦9,800 · ↑ 14.0% since BoQ" beside the cement items' ₦8,600 and "At today's rates: +₦38,400,000" at the top, and never changes a BoQ amount on its own.
- **Olumide, the MD,** sees *Budget variance* on his Home (each project's budget, what is spent against it, and "Revised from ₦3,050,000,000") and a *Project completion* tile weighted by budget. The project page's *Budget vs actual* tab shows per phase: budget, committed, actual, remaining.

**Where "actual" comes from in this slice.** The spec is explicit: committed = approved PO lines not yet received, actual = received value, and "actual comes only from goods received in this release". Purchase orders and goods received arrive in slice 4, and Finance's costs without a PO arrive with the Finance brick. So in slice 3 **committed and actual are ₦0 everywhere**, read through one seam, `phaseCosts()`, which slice 4 fills with SQL sums. The tab, the panel and the contract carry the fields now, so slice 4 adds numbers and no shapes. Screens say so plainly (question 1).

**What slice 3 ships** (behind `projects.costs`, still `internal`; the import also needs `platform.import`, question 4):
- **Five tables:** `materials`, `material_rates` (append-only), `boq_items`, `import_jobs`, `import_job_rows`. Plus `project_phases.budget` and `original_budget`, and the project's baseline columns.
- **About 30 procedures:** `projects.materials.*`, `projects.rates.*`, `projects.boq.*`, `projects.budget.*` and `projects.boqImport.*`. `projects.list`, `get` and `home` gain their slice 3 parts.
- **Budgets weight progress:** `phaseWeights()` and its SQL twin switch to phase budgets once a project has a BoQ (question 5); the MD's *Project completion* tile becomes budget-weighted (question 6).
- **Original budget:** saved in the same transaction as **Start construction** through slice 1's `onStatusChanged`; projects already in construction keep theirs with **Keep as original budget** (question 7).
- **Web:** the *Material rates* page and its sheets; the *BoQ* and *Budget vs actual* tabs; the Budget column and fact; the **Import BoQ** page (Upload · Map columns · Preview & fix · Import · Summary) with the project's import history and Undo; the MD's *Budget variance* panel; ⌘K "Go to Material rates" and "Import BoQ"; a *Material rates* sidebar entry.

**Not in this slice:**
- POs, goods received, vendors, the *Used* column, *Budget used* and *Committed* facts with real numbers, PO rates in the library (slice 4);
- costs billed without a PO, input VAT as cost (Finance, spec question 10);
- **Apply new rates** (spec departure: a new rate never changes the budget silently);
- re-baselining, budget approval (spec question 9);
- a Settings → *Imports* hub and imports of other kinds (each brick adds its kind);
- exports (Reports), AI overrun warnings and price anomaly flags (AI add-on).

**Codebase facts that shaped the design:**
- **Home's first load is 197.7 of 200 KB** and must stay **≤ 199.8 KB**. Everything here is a lazy chunk; the entry gains only route-tree entries, a nav item, two tab names in the project search parser and one Home predicate. Target **+0.4 KB or less** (§8). The spreadsheet parser loads only after a file is chosen on the import page.
- **`projects.progress_percent` is stored** and written by `refreshPlan()` (`project-writes.ts`) in every transaction that changes phases; it also bumps `plan_version`, which the *Update progress* sheet uses to detect a stale save. BoQ changes move the weights, so they need a refresh that **doesn't** bump `plan_version` (else every BoQ edit would make an open progress sheet stale): `refreshProgress()` (§5).
- **`phaseWeights()`** (`packages/shared/src/projects/progress.ts`) and **`weightOf()`** in `project-progress-sql.ts` are the only places weights are read. `suggestPhaseDates()` keeps the default weights (a new project has no BoQ).
- **`setPhases`** (`phases.service.ts`) deletes a removed phase row; `project_phases_remove_unstarted` (0029) guards it in SQL. "Nothing costed" becomes a restrict FK from `boq_items` plus "no original budget" (§4).
- **The RPC body limit is 1 MiB** (`app.ts`), so staged rows arrive in batches of up to 500 (about 150 KB each).
- **No import code exists.** `platform.import` ("Excel import") is in the catalog and every plan. The ImportWizard board is the platform's import steps; this is its first user.
- **No table or virtualisation library is installed.** The BoQ is server-paginated per phase (rule 5), 50 items a page, so nothing renders more than 100 rows.
- **Seeded progress is asserted in e2e** (Victoria Gardens 46%, the MD tile 35%). Seeded BoQs are proportional to the default weights so 46% holds; the MD tile's number changes on purpose (§10).

---

## 2. Domain model

### Material (`materials`)
- **Organization-wide** (no company, spec): name (2–80 characters, unique among non-archived materials ignoring case), **unit** (1–16 characters: `bag`, `tonne`, `m²`, `trip`, `litre`…), **group** (`cement_concrete`, `steel`, `blocks_masonry`, `aggregates`, `roofing`, `finishes`, `mep`, `fuel`, `labour`, `other`).
- **The unit is fixed once the material has a rate or a BoQ link** (`unit_in_use`): a rate per bag compared with an item in tonnes would be wrong.
- Archived, never deleted (master data). An archived material isn't offered for new links or quotes; existing links and history stay.

```
active ──Archive (projects.delete)──▶ archived ──Restore / Undo (projects.delete)──▶ active
```

### Material rate (`material_rates`, append-only)
- A dated price: `rate` (> 0, `numeric(14,2)`, currency `NGN` stored beside it; spec: NGN only, foreign-currency POs are out of scope), `rate_on` (date, on or before today in Lagos), **source** `po | quote | manual`, supplier (question 9: a typed name until slice 4's vendors), an optional note, who entered it.
  - **Add quote** with a supplier → `quote`; without one → `manual` (shown "Entered"). `po` is written only by slice 4's PO approval; the API refuses it from people.
- **Latest** = the newest non-withdrawn rate by `rate_on`, then `created_at`.
- **Rates are reference data.** A new rate never changes a BoQ item or (slice 4) a PO.
- **A wrong rate is withdrawn, never edited** (question 10): a reason (3–300 characters), who and when; it leaves *Latest* and stays in the history struck through. Undo restores it.

```
active ──Withdraw with a reason (projects.edit)──▶ withdrawn ──Restore / Undo (projects.edit)──▶ active
```

### BoQ item (`boq_items`)
- Belongs to a **project and one of its phases** (and through it, a company; no `entity_id`, like phases). Fields: item ref ("2.1.3", optional), bill section ("Bill No. 2: Substructure", optional, as in the QS's file), description (2–500), specification (optional, ≤ 500), unit (1–16), **quantity** (`numeric(14,3)`, > 0), **rate** (`numeric(14,2)`, ≥ 0: a "rate only" item is allowed at ₦0), **amount** = round(quantity × rate, 2) (stored, checked by the database), currency `NGN`, optional **material** (same unit, question 11), optional **area**, the import it came from (if any), position in its phase, `version`.
- **Before VAT** (spec question 10).
- A lump sum or provisional sum is quantity 1, unit `sum`.
- **Removed** items are deleted (no history hangs on them in slice 3; the audit trail keeps before → after). Slice 4's PO lines point at items with a restrict FK, so a costed item can't be removed: "BUA's PO-0007 uses this item. Close the PO before removing it."

### Phase budget and original budget
- **Phase budget** = the sum of its items' amounts. Stored on `project_phases.budget` in the same transaction as every item change, and checked at commit by a deferred constraint trigger. Never typed (slice 1: "budgets are sums worked out from items").
- **Project budget** = the sum of its phase budgets.
- **Original budget** (per phase, `original_budget`), with `projects.budget_baselined_at` and who:

```
not baselined ──Start construction, with a BoQ total > 0 (same transaction)──▶ baselined
not baselined ──Keep as original budget (owner or admin: projects.edit + settings.edit, decision 0035; in construction, completed or handed over; total > 0)──▶ baselined
baselined ──(nothing: status moves back and forth keep it; re-baselining is a follow-up, question 8)
```
  - Start construction with an empty BoQ saves nothing; the *Budget vs actual* tab then offers **Keep as original budget** once there is a BoQ (question 7).
  - A phase added after the baseline gets an original of ₦0. A phase with an original budget above ₦0 can't be removed ("Substructure has an original budget, so it stays.").
  - The page shows "Revised from ₦3,050,000,000" whenever the project budget differs from the original total, and per phase when it differs.

### Budget vs actual (per phase and in total)
- **Budget** (above), **original** (when baselined).
- **Committed**: approved PO lines not yet received, at PO rate before VAT. **₦0 in slice 3.**
- **Actual**: quantity accepted × PO rate before VAT. **₦0 in slice 3.**
- **Spent** = committed + actual. **Remaining** = budget − spent. **Used %** = spent ÷ budget. **Over** when spent > budget: rose, with "₦28,000,000 over · +5.1%" (question 14).
- **At today's rates** (BoQ only): for items linked to a material with a latest rate, Σ (latest − BoQ rate) × quantity; slice 4 narrows it to the quantity not yet ordered. Shown, never applied.
- Everything in `Decimal`; totals are sums of the stored kobo values, never re-derived from floats.

### Progress weights (replaces the slice 1 rule; question 5)
- **When the project's BoQ total is above ₦0**, each phase weighs its budget; a phase with no items weighs 0 and the *Plan & milestones* tab says "Handover has no BoQ items, so it doesn't count towards progress."
- **Otherwise** the default weights (unchanged).
- Planned % by today uses the same weights. The TS function and its SQL twin change together; the parity test gains budget fixtures.
- **MD *Project completion*** (question 6) = Σ(project % × project budget) ÷ Σ budget over the counted projects (open and completed). A project without a BoQ weighs as the average budget of those with one; with no BoQ anywhere it is the plain mean (today's number).

### Import job (`import_jobs`, `import_job_rows`)
- **Kind** `boq` (the enum grows with each brick). A BoQ job belongs to one project. The file is read in the browser; the server never receives it (decision 0033), only the mapped cell text, which it checks as untrusted input.

```
(browser: Upload → Map columns) ──start + addRows──▶ staged ──Import (all rows ready or skipped)──▶ imported ──Undo (≤ 7 days, nothing costed)──▶ undone
staged ──Cancel, a new import by the same person on the same project, or 24 h unused──▶ discarded
```
- **Rows** (one per non-blank line after the heading row): kind `item | heading | subtotal`; status `ready | needs_fix | skipped`; the text as received; the values worked out (description, unit, quantity, rate, amount, phase, section, ref, specification, material, area); problems `[{ field, code, message }]`.
  - A **heading** (text with no quantity, rate or amount) starts a bill section for the rows under it; a **subtotal** ("Total carried to collection", "Carried forward", a row whose amount equals the section's sum so far) is skipped. Neither becomes an item.
  - **Phase**: the mapped *Phase or bill section* column, else the section heading above, read by keywords from the shared catalog ("Preliminaries", "Site clearance" → Site preparation; "Substructure", "Foundation" → Substructure; "Frame", "Superstructure", "Blockwork" → Superstructure; "Roof" → Roofing; "Electrical", "Plumbing", "Mechanical" → MEP; "Finishes" → Finishing; "External works", "Drainage", "Fence" → External works). Unread → `needs_fix` "Pick a phase". Only phases present on the project are offered.
  - **Numbers**: "₦9,800.00", "N9,800", "9 800", "9,800" are read; a rate with more than 2 decimals is rounded to the kobo with a note; a quantity is kept to 3 decimals. A file amount that differs from quantity × rate by more than ₦1 is a note ("The file says ₦180,320,000; 18,400 × ₦9,800 = ₦180,320,000."), and Vento keeps quantity × rate.
  - **Lump sums**: an amount with no quantity or rate becomes quantity 1, unit `sum`, rate = amount.
  - **Material** (optional column): an exact name match links it (the units must match, else a note and no link); an unknown name is "New material: Cement 42.5R" with **Create** (default) or **Leave unlinked** (spec acceptance).
  - **Area** (optional column): matched by name to the project's areas; unknown → "No area called Block D on this project." with **Leave blank**.
- **Undo** removes exactly the items the import added (`import_job_id`), within 7 days of the import, while nothing is costed against them (slice 4's restrict FK). Items edited since are removed too and the confirm names how many (question 12). Materials it created stay (they may have rates since). The baseline isn't touched.

### Invariants (the database and the service both enforce each one)
- `amount = round(quantity × rate, 2)`, `quantity > 0`, `rate >= 0`, currency `NGN` (checks).
- A phase's `budget` equals the sum of its items at commit (deferred constraint trigger); `budget >= 0`, `original_budget >= 0`.
- An item's phase, area and import belong to its project (composite FKs `(organization_id, project_id, …)`).
- A phase with items can't be deleted (restrict FK); with an original budget above 0 it can't be deleted (trigger).
- Baseline columns: all phases' `original_budget` set exactly when the project has `budget_baselined_at` (service, plus a guard test); `original_budget` never changes once set (trigger).
- Material names unique per organization among non-archived (partial unique index); a material's unit can't change once it has a rate or a link (trigger).
- Rates: append-only (no delete, only the withdrawal columns change), `rate > 0`, `rate_on` on or before the Lagos day of `created_at`, `source = 'quote'` needs a supplier.
- An item's material has the same unit (service; the trigger refuses a link across units).
- Import rows unique per `(job_id, row_number)`; a job moves only along the state machine (trigger); `imported_at + 7 days` is the undo deadline (generated column).
- Items per project ≤ 10,000; rows per import ≤ 5,000 (question 19).

---

## 3. Draft decision records

### Draft 0033
```
# 0033 · Spreadsheet import: parsed in the browser, staged and checked on the server, saved only on Import, undone by job

- **Date:** 2026-12-01
- **Status:** proposed (owner: Projects & site slice 3 plan)

## Context
Customers arrive with Excel: the QS's BoQ (Projects slice 3), and later buyers, units, payments
to date, parcels and staff (the ImportWizard board's kinds). The product promise (DESIGN-NOTES):
nothing saves until Import, errors are fixed in the preview, and Undo removes exactly what an
import added for 7 days. Home's first load sits at 197.7 of 200 KB, the RPC body limit is 1 MiB,
and the API has no background job runner yet. Parsing .xlsx means unzipping and reading XML from
an untrusted file.

## Decision
- **The browser reads the file.** `.xlsx` with `read-excel-file` (MIT, about 17 KB gzipped,
  loaded only after a file is chosen on an import page, inside a module worker); `.csv` with a
  small hand-written RFC 4180 reader (UTF-8, falling back to Windows-1252). Up to 10 MB and
  5,000 rows. The browser picks the sheet and heading row and suggests the column mapping; the
  person confirms it.
- **The server never receives the file**, only the mapped cells as text, in batches of up to 500
  rows (`start`, `addRows`), and treats them as untrusted input: every value is parsed and
  checked on the server with the shared rules, never trusted from the browser's preview.
- **Staging:** `import_jobs` (kind, target, file name, sheet, heading row, mapping, status
  `staged → imported → undone`, or `discarded`) and `import_job_rows` (the text, the values
  worked out, status `ready | needs_fix | skipped`, problems). Fixes in the preview are server
  calls on one row or one section. Nothing touches the target tables until **Import**.
- **Import** writes every row, the target's derived numbers and one audit event in one
  transaction, and stamps each created record with the job id. **Undo** deletes exactly the
  records carrying that job id, within 7 days, in one transaction, unless something depends on
  them (restrict FKs answer that, not a copy of the rule).
- **Kinds plug in:** each brick adds an enum value, its fields and mapping hints, a row checker
  and a writer. The step indicator, upload, mapping, preview, summary and history are shared web
  components (`features/import/`).
- **Feature:** the import procedures need `platform.import` as well as the target's feature.
- **Cleanup:** staged jobs unused for 24 hours are discarded (lazily on the next start, and by a
  daily `pnpm imports sweep`); their rows are deleted. Imported jobs keep their rows (the
  history and the summary).

## Consequences
- The import page carries a parser chunk (about 17 KB plus the worker), never Home.
- Every number crosses the wire as text, so floats from Excel are turned into the shortest
  decimal that reads back the same (what Excel shows), then rounded by the field's rule.
- The original file isn't kept (name, sheet, size and a SHA-256 are); keeping source files waits
  for the Documents brick.
- Large imports are bounded by rows, not by time: 5,000 rows commit in one transaction (a few
  seconds at most); larger ones wait for a job runner.

## Alternatives considered
- SheetJS Community Edition: broad format support, but the npm release (0.18.5) is stale with
  published advisories, current builds come only from the SheetJS CDN, and it is about 140 KB
  gzipped.
- Parse on the server (exceljs or read-excel-file/node from an uploaded file): keeps the file and
  avoids batching, but parses untrusted zips in the API process with no job runner, and adds an
  upload purpose and storage for a file we then discard.
- Save rows straight into the target as drafts: no staging tables, but every target would need a
  draft state and every list a filter.
```

### Draft 0034
```
# 0034 · Phase budgets are stored sums of the BoQ; budgets weight progress; the original budget is kept once

- **Date:** 2026-12-01
- **Status:** proposed (owner: Projects & site slice 3 plan; spec questions 3 and 9)

## Context
The BoQ sets each phase's budget. Progress, the projects list, Home and (later) IFRS 15's input
method all read phase budgets, often across many projects in one query. Slice 1 stores the
project % and weights it by default weights, with a TS function and its SQL twin. Banks and MDs
ask "what was the budget when we started?", and the spec keeps the original budget at
construction start with no approval for revisions.

## Decision
- **Stored sums.** `project_phases.budget` is the sum of the phase's BoQ items, written by the
  service in the same transaction as every item change and checked at commit by a deferred
  constraint trigger. The project budget is the sum of its phases. Nobody types a budget.
- **Budgets weight progress** once a project's BoQ total is above zero; a phase without items
  weighs zero. `phaseWeights()` and the SQL `weightOf()` change together, kept equal by the
  parity test. A BoQ change refreshes the stored project % without bumping `plan_version`.
- **The MD's completion** is budget-weighted across projects; a project without a BoQ weighs as
  the average budget of those with one.
- **Original budget, once.** Saved per phase in the same transaction as Start construction when
  the BoQ total is above zero, or later by **Keep as original budget** for projects that started
  before their BoQ. Never overwritten: status moves back and forth keep it. Re-baselining (with
  an approval if banks ask) is a later decision.
- **Costs through one seam.** Committed and actual per phase are read only through
  `phaseCosts()`. Slice 3 returns zero; slice 4 sums PO lines and goods received (SQL, never
  stored); Finance later adds costs billed without a PO behind the same seam.

## Consequences
- Lists and Home read budgets from a column (indexed join on phases), not a sum over items.
- Every BoQ write locks the project row and refreshes the phase budgets and the project %.
- Importing a BoQ visibly moves a project's %, and the MD tile changes when any BoQ lands.
- IFRS 15 (R3) can use budget and actual from the same seam without reshaping.

## Alternatives considered
- Sum items on every read: no drift risk, but every list, Home and progress query sums up to
  10,000 rows per project.
- Budgets typed per phase, BoQ optional: quicker to start, but two numbers that disagree.
- Weight by budget only when every phase has one: QS BoQs rarely price Handover, so budget
  weights would almost never apply.
- Store committed and actual: drifts from POs and receipts; the sums are cheap.
```

**0030, 0031, 0032:** unchanged.

---

## 4. Tables and migrations

Every new table follows the pattern: `id()` (uuidv7), `organization_id` NOT NULL FK restrict, `unique (organization_id, id)`, composite same-organization FKs (decision 0012), `...timestamps`. New enums from shared constants: `material_group`, `rate_source`, `import_kind`, `import_status`, `import_row_kind`, `import_row_status`.

### PR 1 · `0034_costs.sql` (generated) · schema in `db/schema/costs.ts`

**`materials`**

| Column | Type / rule |
|---|---|
| `name` | text NOT NULL, 2–80 characters |
| `unit` | text NOT NULL, 1–16 characters |
| `group` | `material_group` NOT NULL |
| `version` | integer NOT NULL default 1 |
| `createdByUserId` | FK users restrict, NOT NULL |
| `archivedAt`, `archivedByUserId` | archive pair, as on projects |

- **Indexes:** partial unique `(organization_id, lower(name)) where archived_at is null`; `(organization_id, "group") where archived_at is null`; `created_by_user_id`, `archived_by_user_id`.

**`material_rates`** (append-only)

| Column | Type / rule |
|---|---|
| `materialId` | uuid NOT NULL, FK `(organization_id, material_id) → materials` |
| `rate` | numeric(14,2) NOT NULL, > 0 |
| `currency` | char(3) NOT NULL default `NGN`, check `= 'NGN'` |
| `rateOn` | date NOT NULL |
| `source` | `rate_source` NOT NULL |
| `supplierName` | text null, 2–120 characters |
| `note` | text null, ≤ 300 |
| `enteredByUserId` | FK users restrict, NOT NULL |
| `withdrawnAt`, `withdrawnByUserId`, `withdrawnReason` | all set or all null; reason 3–300 |

- **Checks:** `source <> 'quote' or supplier_name is not null`; `rate_on <= (created_at at time zone 'Africa/Lagos')::date`; `rate_on >= date '2000-01-01'`.
- **Indexes:** `(organization_id, material_id, rate_on desc, created_at desc) where withdrawn_at is null` (latest and the list's history); `(organization_id, material_id, rate_on desc)` (full history); `entered_by_user_id`, `withdrawn_by_user_id`.
- Slice 4 adds `purchase_order_line_id` (nullable, additive) and `vendor_id`.

**`boq_items`**

| Column | Type / rule |
|---|---|
| `projectId` | uuid NOT NULL, FK `(organization_id, project_id) → projects` |
| `phaseId` | uuid NOT NULL, FK `(organization_id, project_id, phase_id) → project_phases`, **restrict** |
| `areaId` | uuid null, FK `(organization_id, project_id, area_id) → project_areas` |
| `materialId` | uuid null, FK `(organization_id, material_id) → materials` |
| `importJobId` | uuid null, FK `(organization_id, project_id, import_job_id) → import_jobs` (added in PR 2's migration, additive) |
| `itemRef` | text null, ≤ 20 |
| `section` | text null, ≤ 120 |
| `description` | text NOT NULL, 2–500 |
| `specification` | text null, ≤ 500 |
| `unit` | text NOT NULL, 1–16 |
| `quantity` | numeric(14,3) NOT NULL, > 0 |
| `rate` | numeric(14,2) NOT NULL, ≥ 0 |
| `amount` | numeric(14,2) NOT NULL |
| `currency` | char(3) NOT NULL default `NGN`, check `= 'NGN'` |
| `sortOrder` | integer NOT NULL |
| `version` | integer NOT NULL default 1 |
| `createdByUserId`, `updatedByUserId` | FK users restrict |

- **Checks:** `amount = round(quantity * rate, 2)`; `quantity > 0`; `rate >= 0`.
- **Indexes:** `unique (organization_id, project_id, id)` (slice 4's PO lines); `(organization_id, project_id, phase_id, sort_order)` (the BoQ page); `(organization_id, material_id) where material_id is not null` (rates page, effect on projects); `(organization_id, import_job_id) where import_job_id is not null` (Undo); `area_id`, `created_by_user_id`, `updated_by_user_id`.

**`project_phases`** gains `budget numeric(14,2) NOT NULL default 0` (check ≥ 0) and `original_budget numeric(14,2) null` (check ≥ 0).
**`projects`** gains `budget_baselined_at timestamptz null` and `budget_baselined_by_user_id` (FK users restrict, null; both set or both null).

### PR 1 · `0035_costs_guards.sql` (custom)
Every guard name is added to `GuardName` in `lib/errors.ts`.
- `phase_budget_matches`: a `DEFERRABLE INITIALLY DEFERRED` constraint trigger on `boq_items` (insert, update, delete) and `project_phases` (update of `budget`) that checks, at commit, `budget = coalesce(sum(amount), 0)` for each phase touched.
- `phase_original_budget_fixed`: `original_budget` goes from null to a value once and never changes after.
- `project_phases_remove_unstarted` (0029) extended: also refuses when `original_budget > 0`.
- `material_rates_append_only`: no DELETE; UPDATE may change only the `withdrawn_*` columns.
- `materials_unit_fixed`: `unit` can't change once a rate or a BoQ item points at the material; `materials_never_deleted`.
- `boq_items_same_unit`: a non-null `material_id` needs `lower(unit)` equal to the material's.
- `boq_items_fixed`: `organization_id`, `project_id`, `import_job_id`, `created_by_user_id`, `created_at` never change.
- `project_children_writable` (from 0029, last replaced in 0033) extended to `boq_items`: no write while the project or its company is archived.
- TRUNCATE refused on the three new tables.

### PR 2 · `0036_imports.sql` (generated) · schema in `db/schema/imports.ts`

**`import_jobs`**

| Column | Type / rule |
|---|---|
| `kind` | `import_kind` NOT NULL (`boq`) |
| `projectId` | uuid null, FK `(organization_id, project_id) → projects`; check `kind <> 'boq' or project_id is not null` |
| `status` | `import_status` NOT NULL default `staged` |
| `fileName` | text NOT NULL, 1–200 · `fileBytes` integer · `fileSha256` char(64) |
| `sheetName` | text null, ≤ 100 · `headerRow` integer ≥ 1 |
| `mapping` | jsonb NOT NULL (column letter → field; checked by zod) |
| `rowCount` | integer NOT NULL, 1–5,000 (declared at start) |
| `summary` | jsonb null (set on import: items, materials created, per-phase totals, file total, Vento total) |
| `createdByUserId` | FK users restrict |
| `importedAt`, `importedByUserId` | set together on import |
| `undoUntil` | timestamptz generated always as `imported_at + interval '7 days'` stored |
| `undoneAt`, `undoneByUserId` | set together on undo |
| `discardedAt` | timestamptz null |

- **Checks:** status and its timestamps agree (staged: none; imported: imported pair; undone: imported and undone pairs; discarded: discarded only).
- **Indexes:** `unique (organization_id, project_id, id)` (items point here); `(organization_id, project_id, created_at desc)` (history); `(organization_id, status, created_at) where status = 'staged'` (sweep); `created_by_user_id`, `imported_by_user_id`, `undone_by_user_id`.

**`import_job_rows`**

| Column | Type / rule |
|---|---|
| `jobId` | uuid NOT NULL, FK `(organization_id, job_id) → import_jobs` on delete cascade (staging rows only) |
| `rowNumber` | integer NOT NULL ≥ 1 (the file's row) |
| `kind` | `import_row_kind` NOT NULL |
| `status` | `import_row_status` NOT NULL |
| `cells` | jsonb NOT NULL (the text received, ≤ 4 KB; check `pg_column_size`) |
| `values` | jsonb NOT NULL (worked out; shared zod shape) |
| `phase` | `project_phase` null · `materialId` uuid null (FK) · `newMaterialName` text null · `areaId` uuid null |
| `problems` | jsonb NOT NULL default `[]` |
| `version` | integer NOT NULL default 1 |

- **Indexes:** `unique (job_id, row_number)`; `(organization_id, job_id, status, row_number)`.
- The same migration adds `boq_items.import_job_id` and its FK (nullable, additive).

### PR 2 · `0037_imports_guards.sql` (custom)
- `import_jobs_flow`: status moves only `staged → imported | discarded` and `imported → undone`; the identity columns never change.
- `import_job_rows_staged_only`: rows change (insert, update) only while their job is `staged`; delete only when the job is `staged` or `discarded` (the cascade on discard, the sweep).
- `import_jobs_never_deleted` except `discarded` (the sweep deletes them after 7 days).
- TRUNCATE refused on both.

**Migration safety:**
- Additive only: new enums, tables and nullable or defaulted columns. `budget ... default 0` on `project_phases` is a constant default (no table rewrite on PG ≥ 11); every existing phase has no items, so 0 is exact and the deferred check holds.
- `projects_never_deleted` and the restrict FKs keep deletes safe.
- Test `pnpm db:migrate` from a database at `0033`. Enum values used in the same migration that adds them are cast with `::text`.
- No data migration: no project has a baseline yet; projects already in construction get **Keep as original budget** (question 7).

---

## 5. oRPC contract

Files: `packages/shared/src/projects/costs-catalog.ts` (groups, units, keywords, limits, pure rules), `costs-schema.ts`, `costs-contract.ts`, `boq-import.ts` (pure parsing rules shared by the worker and the server), `import-schema.ts`, `import-contract.ts`; `packages/shared/src/import/` (the kind-neutral job and row shapes). Everything is on `forFeature('projects.costs')`, goes through `projectScope` for project data, uses `strictObject` inputs and `paginated` lists. Money is the shared `money` string; quantities a new `quantity` string (`^\d{1,11}(\.\d{1,3})?$`).

**Shapes (sketch):**
- **`materialRow`:** `{ id, name, unit, group, latest: { rate, rateOn, source, supplierName } | null, boqRate: money | null, vsBoqPercent: string | null, history: { on, rate }[] (≤ 12, last 6 months, oldest first), archivedAt }`. `boqRate` = quantity-weighted average of the linked items' rates on open projects **in the viewer's scope**; null with none.
- **`materialDetail`** = row + `{ version, effect: { projectId, projectName, quantity, boqAmount, atTodayRates, difference }[] (open projects in scope), can: { edit, archive } }`.
- **`rateRow`:** `{ id, rate, currency, rateOn, source, supplierName, note, enteredBy: { name }, createdAt, withdrawn: { reason, byName, at } | null }`.
- **`boqItemRow`:** `{ id, phaseId, itemRef, section, description, specification, unit, quantity, rate, amount, material: { id, name, latest: { rate, rateOn } | null, changePercent } | null, area: { id, name } | null, importJobId, version }`.
- **`boqSummary`:** `{ total, originalTotal | null, baselinedAt | null, atTodayRates, phases: { phaseId, phase, budget, originalBudget | null, itemCount, atTodayRates }[], itemCount }`.
- **`budgetView`:** `{ phases: { phaseId, phase, budget, originalBudget, committed, actual, spent, remaining, usedPercent, overBy | null }[], totals: same, baselinedAt, baselinedBy, canBaseline, costsFrom: 'none' }` (`costsFrom` becomes `'purchasing'` in slice 4; the web words the empty line from it).
- **`importJobRow`:** `{ id, fileName, status, createdBy, importedAt, importedBy, itemCount, total, undoUntil, canUndo, editedSince }`. **`importRow`:** `{ rowNumber, kind, status, values, phase, material: { id, name } | { newName } | null, area, problems }`. **`importCounts`:** `{ ready, needsFix, skipped, headings, subtotals, fileTotal, total, perPhase[], newMaterials }`.

### Materials and rates (organization-wide)
| Procedure | Input (sketch) | Output | Errors |
|---|---|---|---|
| `projects.materials.list` | `paginationInput.extend({ search?, group?, archived?: boolean })` | `paginated(materialRow)` | – |
| `projects.materials.get` | `{ id }` | `materialDetail` | NOT_FOUND |
| `projects.materials.options` | `{ search?, unit?, page }` (non-archived) | `paginated({ id, name, unit, group, latest })` | – |
| `projects.materials.create` | `{ name, unit, group }` | `materialDetail` | CONFLICT `name_taken` ("There's already a material called Cement 42.5R. Open it") |
| `projects.materials.update` | `{ id, expectedVersion, name?, unit?, group? }` | `materialDetail` | CONFLICT `stale`, `name_taken`, `unit_in_use` ("Cement 42.5R already has rates or BoQ items per bag, so its unit stays."), `material_archived` |
| `projects.materials.archive` / `restore` | `{ id }` (idempotent, Undo) | `materialDetail` | CONFLICT `name_taken` (restore) |
| `projects.rates.list` | `paginationInput.extend({ materialId })` | `paginated(rateRow)` | NOT_FOUND |
| `projects.rates.add` | `{ materialId, rate, rateOn, supplierName?, note? }` | `rateRow` | NOT_FOUND; CONFLICT `material_archived`; BAD_REQUEST `future_date` ("Enter a date on or before today."), `rate_positive` |
| `projects.rates.withdraw` | `{ id, reason }` | `rateRow` | NOT_FOUND; CONFLICT `rate_from_po` (slice 4: "This rate came from PO-0007. Prices from orders can't be withdrawn.") |
| `projects.rates.restore` | `{ id }` (idempotent, Undo) | `rateRow` | NOT_FOUND |

### BoQ and budget (per project, through `projectScope`)
| Procedure | Input (sketch) | Output | Errors |
|---|---|---|---|
| `projects.boq.list` | `paginationInput (pageSize ≤ 100).extend({ projectId, phaseId?, search? })` | `paginated(boqItemRow).extend({ summary: boqSummary })` | NOT_FOUND |
| `projects.boq.addItem` | `{ projectId, phaseId, description, specification?, unit, quantity, rate, materialId?, areaId?, itemRef?, section? }` | `{ item, summary }` | NOT_FOUND (phase, area, material); CONFLICT `project_archived`, `entity_archived`, `unit_mismatch` ("Cement 42.5R is priced per bag; this item is in tonnes."), `material_archived`, `too_many_items`; BAD_REQUEST `amount_too_large` |
| `projects.boq.updateItem` | `{ id, expectedVersion, …same fields optional }` | `{ item, summary }` | as addItem, plus CONFLICT `stale` (names who) |
| `projects.boq.removeItem` | `{ id, expectedVersion }` | `{ summary, removed: addItem input }` (the web's Undo re-adds it) | CONFLICT `stale`, `item_costed` (slice 4) |
| `projects.budget.get` | `{ projectId }` | `budgetView` | NOT_FOUND |
| `projects.budget.baseline` | `{ projectId, expectedTotal: money }` | `budgetView` | CONFLICT `already_baselined`, `not_started` ("Start construction first: the original budget is the one you build to."), `empty_boq`, `stale` (the total moved since the page loaded) |

**`boq` writes, one transaction each:**
1. `loadProject(..., { lock: true })` (project `FOR UPDATE`; serialises budget refreshes) and `assertWritable`.
2. Check phase, area and material through the project and organization; units match.
3. Write the item with `amount = round(quantity × rate, 2)` from `Decimal` (`ROUND_HALF_UP`, the same as Postgres `round` for positive values; a test pins it).
4. `refreshBudgets(tx, ctx, projectId, phaseIds)`: `update project_phases set budget = (select coalesce(sum(amount), 0) …)` for the phases touched, then `refreshProgress(tx, ctx, projectId)`: the stored project % from the new weights, **without** bumping `plan_version`.
5. `recordAudit` `projects.boq.item_changed` on the project target, before → after per field.

**`onStatusChanged`** (slice 1's hook, `project-changes.service.ts`): entering `in_construction` with no baseline and a BoQ total above 0 copies each phase's `budget` to `original_budget`, sets `budget_baselined_at` and by, and audits `projects.budget.baselined` (`metadata.trigger: 'construction_started'`). Same transaction as the status move.

**`setPhases`**: removing a phase with items → CONFLICT `phase_in_use` "Substructure has 84 BoQ items. Move or remove them first."; with an original budget → `phase_in_use` "Substructure has an original budget, so it stays." Adding a phase after the baseline sets its original to 0.

### BoQ import (`forFeature('projects.costs')`, plus `platform.import` checked in the service → NOT_FOUND)
| Procedure | Input (sketch) | Output | Errors |
|---|---|---|---|
| `projects.boqImport.start` | `{ projectId, fileName, fileBytes, fileSha256, sheetName?, headerRow, mapping: Partial<Record<ImportField, columnLetter>>, rowCount ≤ 5000 }`; mapping needs description, unit, quantity and rate, or amount | `{ jobId }` (discards the caller's earlier staged job on this project) | NOT_FOUND; CONFLICT `project_archived`; BAD_REQUEST `too_many_rows` ("This file has 6,200 rows. Import up to 5,000 at a time."), `mapping_incomplete` |
| `projects.boqImport.addRows` | `{ jobId, rows: { rowNumber, cells: Partial<Record<ImportField, string ≤ 500>> }[] ≤ 500 }` (idempotent per row number) | `{ received }` | NOT_FOUND (not the caller's staged job); CONFLICT `job_not_staged`; BAD_REQUEST `too_many_rows` |
| `projects.boqImport.check` | `{ jobId }`: works out headings, sections and phases in row order, then checks every row | `importCounts` | CONFLICT `rows_missing` (fewer than declared) |
| `projects.boqImport.rows` | `paginationInput (≤ 100).extend({ jobId, status?: 'needs_fix' \| 'all' })` | `paginated(importRow)` | NOT_FOUND |
| `projects.boqImport.fixRow` | `{ jobId, rowNumber, expectedVersion, set: { phase?, description?, unit?, quantity?, rate?, material?: 'create' \| 'unlinked' \| { id }, areaId?: id \| null, skip?: boolean } }` | `{ row: importRow, counts }` | CONFLICT `stale`, `job_not_staged` |
| `projects.boqImport.fixSection` | `{ jobId, section, phase }` | `importCounts` | CONFLICT `job_not_staged` |
| `projects.boqImport.commit` | `{ jobId }` | `{ job: importJobRow, summary: boqSummary }` | CONFLICT `rows_need_fixing` ("3 rows still need fixing."), `job_not_staged`, `project_archived`, `too_many_items` ("Victoria Gardens Phase 2 would have 10,400 BoQ items. Keep it to 10,000."), `phase_removed` |
| `projects.boqImport.discard` | `{ jobId }` (idempotent) | `{ ok: true }` | – |
| `projects.boqImport.list` | `paginationInput.extend({ projectId })` | `paginated(importJobRow)` | NOT_FOUND |
| `projects.boqImport.undo` | `{ jobId }` | `{ job, summary }` | CONFLICT `undo_expired` ("Undo was available until 2 Dec 2026."), `import_costed` ("Some of these items are on purchase orders, so this import can't be undone."), `already_undone` |

- **Who sees a staged job:** only its creator (anyone else, NOT_FOUND). Imported jobs are visible in the project's history to everyone with `projects.view` on the project.
- **`commit`, one transaction:** lock the project `FOR UPDATE` and the job `FOR UPDATE`; re-check every row against today's project (phases present, areas, materials not archived); create the new materials (an existing non-archived name is linked instead); insert items in batches of 500 in file order (each phase's `sort_order` continues after its existing items); `refreshBudgets` for all phases and `refreshProgress`; job → `imported` with `summary`; audit `projects.boq.imported` (`metadata: { jobId, items, materialsCreated, total }`) and one `projects.material.created` per new material.
- **`undo`, one transaction:** lock project and job; check `now() <= undo_until`; `delete from boq_items where import_job_id = $job` (slice 4's restrict FK turns a costed item into `import_costed`); refresh; job → `undone`; audit `projects.boq.import_undone` with the count.

### Existing procedures that change
| Procedure | Change |
|---|---|
| `projects.list` | `projectRow` gains `budget: money \| null` (null without `projects.costs`) |
| `projects.get` | `projectDetail` gains `costs: { budget, originalTotal, baselinedAt, weightedBy: 'budget' \| 'default', unweightedPhases: phase[] } \| null` (null without the feature); phases gain `budget` (null without the feature) |
| `projects.home` | executive `completion` becomes budget-weighted (`weightedBy`); executive gains `budget: { items: { projectId, name, budget, originalTotal, spent, overBy }[] (≤ 6, largest variance first, then largest budget), total } \| null` (null without the feature) |
| `projects.phases.set` | the two `phase_in_use` refusals above |
| `projects.setStatus` | the baseline in `onStatusChanged` |

`common/errors.ts` adds: CONFLICT `unit_in_use`, `unit_mismatch`, `material_archived`, `too_many_items`, `item_costed`, `already_baselined`, `not_started`, `empty_boq`, `rate_from_po`, `job_not_staged`, `rows_missing`, `rows_need_fixing`, `phase_removed`, `undo_expired`, `import_costed`, `already_undone`; BAD_REQUEST `amount_too_large`, `rate_positive`, `too_many_rows`, `mapping_incomplete`.

---

## 6. Permissions

| Procedure | Module × action ("Only … can ___") | Default roles |
|---|---|---|
| `materials.list`, `get`, `options`; `rates.list`; `boq.list`; `budget.get`; `boqImport.list`; `home` parts; `list`/`get` budget fields | projects.view ("see budgets and rates") | Owner, Admin, PM, Land & legal, Sales, Finance, Facility, Viewer |
| `materials.create`; `rates.add`; `boq.addItem`; `boqImport.start`, `addRows`, `check`, `rows`, `fixRow`, `fixSection`, `commit`, `discard` | projects.create ("add BoQ items and rates") | Owner, Admin, PM |
| `boq.updateItem`, `removeItem`; `boqImport.undo` | projects.edit ("edit the BoQ") | Owner, Admin, PM |
| `materials.update`; `rates.withdraw`, `restore` | projects.edit ("edit the BoQ") **and no company or project limit** (`requireAllEntities`, owner decision B, 1 Dec 2026: "Only people with access to every company and project can change shared materials and rates.") | Owner, Admin, PM (unlimited) |
| `materials.archive`, `restore` | projects.delete ("archive materials") **and no company or project limit** (as above) | Owner, Admin, PM (unlimited) |
| `budget.baseline` | projects.edit **and settings.edit** ("keep the original budget"; owner decision A, decision 0035) | Owner, Admin |

- **Scope:** BoQ, budget and import procedures go through `projectScope` (company and project limits, decision 0030); an id outside it is NOT_FOUND. Materials and rates are organization-wide and visible to every member with `projects.view`, but **figures from projects** (`boqRate`, `vsBoqPercent`, `effect`) come only from projects in the viewer's scope (spec *Project access limit*). Halima sees the cement price, and the effect only on Victoria Gardens Phase 2.
- **Feature:** everything is NOT_FOUND without `projects.costs`; the import also without `platform.import`.
- **Default role table and Finance:** unchanged (Finance's Approve arrives with slice 4).
- **Maker-checker:** none in slice 3. Spec question 9: budget revisions need no approval in R1; the original is kept beside the current and every change is audited. Decision 0035 (1 Dec 2026): approvals for BoQ changes after the baseline, and an owner-only superseding baseline, are built before slice 4 or Finance read budgets.
- **Owner decisions after PR 1's reviews (1 Dec 2026):** A, Keep as original budget is an Owner or Admin act (decision 0035); the automatic keep at Start construction stays, and only a real start (from planning or approved) keeps it. B, members limited to companies or projects add materials and quotes but can't change, archive, restore or withdraw them.
- **Tests:** `permissions-matrix.test.ts` covers every new procedure × nine roles, plus Funmi (admin limited to Parkview) and Halima (PM limited to Victoria Gardens Phase 2).

---

## 7. Audit and approvals

**New audit actions** (labels and field labels in `audit/projects-labels.ts`; `labels.test.ts` fails without them):
- `projects.material.created`, `.updated` (before → after), `.archived`, `.restored`; target `{ type: 'material', id, label: name }`.
- `projects.rate.added`, `.withdrawn` (reason), `.restored`; target the material; `metadata.rateId`.
- `projects.boq.item_changed`: one action, `metadata.change: 'added' | 'edited' | 'removed'`, before → after per field (description, unit, quantity, rate, amount, phase, material, area); target the project. Labels "Added BoQ item …", "Changed …", "Removed …".
- `projects.boq.imported` (items, materials created, total, file name), `.import_undone` (items removed); target the project; `metadata.jobId`.
- `projects.budget.baselined` (`metadata.trigger: 'construction_started' | 'kept_by_person'`, the original total); target the project.

**Activity:** BoQ, import and baseline events appear in the project's *Activity* column (budget changes are what the MD asks about). Material and rate events don't (organization-wide; the audit log has them).

**Approvals:** none new.

---

## 8. Role homes and performance

| Part | Content |
|---|---|
| **MD *Project completion*** tile (existing) | Budget-weighted (§2). Subtext unchanged: "4 active · 1 behind plan". Tooltip "Weighted by each project's budget". |
| **MD *Budget variance*** panel (new; owner, admin, viewer; question 2) | Per project, largest first: name · "₦0 of ₦3,100,000,000 spent" · a bar (spent ÷ budget, rose with the budget marker when over) · "Revised from ₦3,050,000,000" when it differs. Up to 6, "View all" → Projects list. Empty: "No budgets yet. Import a BoQ on a project to see its budget here." → **Go to Projects**. Under the bars while `costsFrom = 'none'`: "Spending shows once purchase orders and deliveries are recorded." Follows `?entity=` and `?project=`. |
| PM home | Nothing new (slice 4 adds *POs in approval*). |

**Loading:**
- The panel rides the existing `projects` home chunk: `projects-home.ts`'s `HomeSection` renders the PM section or, for executives with `projects.costs`, the budget panel (`budget-panel.tsx`). `projects.home` stays one read.
- `home-kpis.ts`: `showsProjectsSection(access)` adds executives when `projects.costs` is available (about 30 bytes in the entry).

**Bundle (Home's first load, gzipped): at most +0.4 KB over 197.7 KB, never above 199.8 KB**, reported before and after in PR 3 and PR 4. Entry-side pieces only:
- route-tree entries for `/material-rates` and `/projects/$projectId/import-boq`, and their search parsers in `ALLOWED`;
- `boq` and `budget` in `PROJECT_TABS` and their params in `project-search.ts`;
- the `rates` nav item (flag `projects.costs`);
- the `showsProjectsSection` change.
- `FORBIDDEN` adds `features/import/`, `features/material-rates/`, `features/projects/costs/`, `read-excel-file`, `fflate`, `saxen`.

**Chunk budgets (gzipped):** *BoQ* tab ≤ 35 KB; *Budget vs actual* tab ≤ 20 KB; item sheet ≤ 15 KB; `/material-rates` route ≤ 40 KB (sheets lazy, ≤ 15 KB each); `/projects/$id/import-boq` route ≤ 45 KB without the parser; parser worker (read-excel-file + CSV reader) ≤ 22 KB, loaded on file pick; projects home chunk stays ≤ 18 KB. No Recharts: bars and the 6-month sparkline are CSS and a small inline SVG.

**API:** `boq.list` p95 ≤ 200 ms on a 10,000-item project (the phase-ordered index; one `summary` query grouped by phase; latest rates for the page's materials in one `distinct on` query, no N+1). `materials.list` computes latest, history and `boqRate` for the page's materials in three batched queries. `commit` of 5,000 rows ≤ 5 s (batched inserts of 500). Responses ≤ 50 KB a page. `EXPLAIN ANALYZE` noted in PR 1 and PR 2.

---

## 9. Web

### Routes (`apps/web/src/routes/_app/_shell/`)
- `projects/$projectId.tsx`: `tab` gains `boq` and `budget` (only with `projects.costs`); BoQ search params `phase`, `q`, `listPage`, `item=<id>|new` (the item sheet), `imports=1` (the history sheet); Budget has none.
- `projects/$projectId.import-boq.tsx` (new, lazy): the import page. Search: `job=<id>` (resume a staged job after a reload), `step`, `errors=1`, `page`. `moduleGuard('projects')` plus the two features; `staticData.projectFilter = true`.
- `material-rates.tsx` (new, lazy): `staticData.module = 'projects'`, no project filter (organization-wide). Search: `q`, `group`, `archived`, `page`, `material=<id>` (the material sheet), `sheet=quote|new`.

### Screens

| Screen | Board | Approved design? | Build from |
|---|---|---|---|
| *BoQ* tab | ProjectDetail (BoQ table only) | Yes, partly | Summary strip: "₦3,100,000,000 · 612 items" · "Revised from ₦3,050,000,000" · amber "At today's rates: +₦38,400,000" (with a "Why?" popover listing the top 5 items). **Import BoQ** (primary) · **Add item** · ⋯ **Import history**. Phase chips (All, then each phase with its total) and `SearchField` "Search items". Table per phase: Item (description, spec and ref under it) · Unit · Qty · Rate (with "₦9,800 · ↑ 14.0% since BoQ", rose up / emerald down, text not colour alone) · Amount; a phase header row with its total; server pages of 50. Row → item sheet. 375 px: cards (description, "18,400 bags × ₦8,600", amount, the rate chip), sticky **Add item**. Empty: "No BoQ yet. Import the QS's Excel file or add items." → **Import BoQ**. Read-only (no buttons) without `projects.create`/`edit` or when archived. Departures: no *Used* column (slice 4), no **Apply new rates**, no "Quote pending". |
| BoQ item sheet (`?item=`) | – | No (`pattern`) | `SheetFrame` "Add BoQ item" / "Edit BoQ item": Phase (native select, preset from the chip), Description, Specification, Unit (a datalist of common units), Quantity, Rate (`MoneyInput`), Amount (read-only, live, "18,400 × ₦8,600 = ₦158,240,000"), Material (combobox on `materials.options`, same unit only, with its latest rate; "Create material Cement 42.5R" at the end), Area (chips, Site-wide default), Item ref. **Save item** / **Save and add another** (keeps phase and section). ⋯ **Remove item** → toast "Item removed · Undo". Stale save keeps input with "Kunle Ojo changed this item a moment ago." `UnsavedChangesDialog`. Writes off offline. |
| *Budget vs actual* tab | ProjectDetail (budget bars) | Yes | Facts row: Budget · Committed · Actual · Remaining (`StatCard`), "₦0 of ₦3,100,000,000 · ₦0 committed", "Revised from ₦3,050,000,000". Per phase: name · bar (spent, budget marker; rose and "₦28,000,000 over · +5.1%" when over) · budget · original (when it differs) · committed · actual · remaining. Line while `costsFrom = 'none'`: "Committed and actual costs come from purchase orders and deliveries. They'll show here once purchasing is set up." Without a baseline in construction: info banner "This project started construction before it had a BoQ. When the BoQ is complete, keep it as the original budget." → **Keep as original budget** (confirm: "Keep ₦3,100,000,000 as the original budget? It can't be changed later."). Empty (no BoQ): "No budget yet. Import a BoQ to set each phase's budget." → **Import BoQ**. 375 px: one card per phase. |
| Project header facts and list column | ProjectDetail, Projects | Yes | Fact **Budget** "₦3.1bn" with "Revised" when it differs (full figure in its title). Projects list column **Budget** after Progress ("₦3.1bn", "—" without a BoQ); phone cards add it to the chip row. *Plan & milestones* gains the weights note when some phases have no items. |
| Import BoQ page `/projects/$id/import-boq` | ImportWizard, ImportMobile | Yes (the steps; its kinds are other bricks') | `ImportSteps` indicator Upload · Map columns · Preview & fix · Import · Summary. **Upload:** "Import the BoQ for Victoria Gardens Phase 2" · "Nothing is saved until you press Import. You can undo an import for 7 days." · `FileDrop` "Drop an .xlsx or .csv file" · "First row should be headings. Up to 5,000 rows." · **Choose file** · **Download template** (a CSV made in the browser). After reading: "VG2-BoQ-rev3.xlsx · sheet "Bill of quantities" · 612 rows · 7 columns", a sheet select when there are several, the heading row ("Headings are on row 6 · Change"). **Map columns:** "6 of 7 columns matched automatically"; rows Column in your file → Vento field (native select: Description, Specification, Unit, Quantity, Rate, Amount, Phase or bill section, Item ref, Material, Area, Don't import) → Sample; amber for unmatched. **Preview & fix:** "609 ready · 3 need fixing · 2 headings · 4 subtotals skipped"; "Show only rows that need fixing"; table Row · Phase · Description · Unit · Qty · Rate · Amount · Status, outlined cells editable in place (server `fixRow` on blur), per-problem quick fixes ("Set phase: Superstructure for all 14 rows in "Bill No. 4: Frame"", "Skip row", "Create material", "Leave unlinked", "Leave blank"); per-phase totals; "File total ₦3,100,000,012.40 · Vento total ₦3,100,000,000.00 (rates rounded to the kobo)". **Import:** "Ready to import 612 items into Victoria Gardens Phase 2 · Total ₦3,100,000,000 · 3 new materials · 2 rows skipped" · "Phase budgets and progress weights will update. You can undo this whole import until 8 Dec 2026." · **Import 612 items**. **Summary:** counts, per-phase totals, **View BoQ**, **Undo import** (confirm "Undo this import?" "Removes the 612 items it added. Items added by hand since are kept." with the edited-since count) · "Undo is available until 8 Dec 2026. It removes exactly what this import added." 375 px: steps compress to "Step 3 of 5", preview becomes problem cards. Back/Next keep the staged job (`?job=`); leaving asks before discarding. Offline: **Import** off with "You're offline. …". |
| Import history sheet (`?imports=1`) | ImportWizard (history link) | Partly | List: file · by · date · items · total · status ("Undone 2 Dec by Kunle Ojo") · **Undo** while allowed. |
| Material rates page `/material-rates` | MaterialRates, MaterialRatesMobile | Yes | `PageHeader` "Material rates" · "Latest price paid or quoted against each BoQ rate." · **Add quote** · chips All + groups, Archived · `SearchField`. Table: Material · Unit · Latest ("₦9,800") · BoQ rate · vs BoQ ("+14.0%", rose up, emerald down, with text) · 6 months (inline SVG sparkline, `aria-hidden`, the trend in words for screen readers) · Source ("BUA Distributors · 25 Nov" / "Entered · 18 Nov"). 375 px: the board's cards. Empty: "No materials yet. Add a quote to start your rates library." → **Add quote**. Departures: no **Export** (Reports), no "Rates feed the overrun warning" (AI), sources show "Quote" or "Entered" until POs (slice 4). |
| Material sheet (`?material=`) | MaterialRates (price history, effect on projects) | Yes | Name, unit, group; **Add quote** (preset); *Price history* (paginated: Date · Supplier · Rate · From, withdrawn struck through with the reason; ⋯ **Withdraw** with a reason dialog, Undo); *Effect on projects* ("Victoria Gardens Phase 2 · ₦22,080,000 over BoQ at today's rate"); ⋯ **Edit material**, **Archive**. |
| Add quote sheet (`?sheet=quote`) and New material | – | No (`pattern`) | Material (combobox with "Create material …" → name, unit, group inline), Rate (`MoneyInput`, "per bag"), Date (today, not in the future), Supplier (optional; "Leave blank for a price you've checked yourself"), Note. **Save quote** → toast "Quote saved · Cement 42.5R ₦9,800". |
| MD *Budget variance* panel | ExecutiveHome | Yes | §8. Departure: no "covenant breach" (Finance's construction finance). |
| ⌘K | – | `pattern` | "Go to Material rates" (with the feature), "Import BoQ" and "Add BoQ item" on a project's page (with create and the features). |
| Sidebar | – | `pattern` | *Material rates* under Projects for members with projects view and the feature; in More on phones. |

**Boards vs scope:** ProjectDetail's AI "Early warning" (AI add-on), **Apply new rates** (spec), *Used* column, contractors card and POs (slice 4 and Finance), "Approved by Aisha Bello" on a budget change (no approval, spec question 9); ImportWizard's other kinds (their bricks), Settings → *Imports* (when a second kind exists), **Download skipped rows** (follow-up); MaterialRates' **Export** and the AI line; ExecutiveHome's covenant breach; ExecutiveHomeAI and ProjectDetailAI unchanged. Each departure goes in CHANGES.md.

### Folders
- `features/import/` (shared, kind-neutral): `import-steps.tsx` (the indicator), `upload-step.tsx`, `map-step.tsx`, `preview-table.tsx`, `summary-step.tsx`, `read-file.ts` (starts the worker), `parse-worker.ts` (read-excel-file/browser + `csv.ts`), `csv.ts`, `heading-row.ts`, `mapping.ts` (auto-match from a kind's synonyms), `send-rows.ts` (batches of 500 with retry), `template-csv.ts`.
- `features/projects/costs/`: `boq-tab.tsx`, `boq-table.tsx`, `boq-cards.tsx`, `boq-summary.tsx`, `item-sheet.tsx`, `item-values.ts`, `budget-tab.tsx`, `budget-bars.tsx`, `baseline-banner.tsx`, `costs-words.ts`, `costs-tabs-lazy.tsx`, `import/boq-import-page.tsx`, `import/boq-fixes.tsx`, `import/import-history-sheet.tsx`.
- `features/material-rates/`: `rates-page.tsx`, `rates-table.tsx`, `rates-cards.tsx`, `sparkline.tsx`, `material-sheet.tsx`, `quote-sheet.tsx`, `material-fields.tsx`, `rates-search.ts`, `rates-words.ts`.
- `features/projects/home/budget-panel.tsx`.

**Reused:** `PageHeader`, `FilterChips`, `SearchField`, `StatusBadge`, `EmptyState`, `ConfirmDialog`, `UnsavedChangesDialog`, `StatCard`, `NativeSelect`, `FileDrop` (`components/file-drop.tsx`), `MoneyInput` and `cleanMoneyText` (`components/money-input.tsx`), `formatNaira` (`lib/format-more.ts`), `SheetFrame` (`features/team/sheet-frame.tsx`), `home-panel.tsx`, `TimelineItem` (Activity), `progress-bar.tsx`, `use-sheet-guard`, `useOverlayHistory`, `lib/connection.ts`, the slice 1 `project-filter`, `site-tabs-lazy.tsx`'s pattern for `costs-tabs-lazy.tsx`.

**States:** skeletons the size of the content; offline disables writes with "You're offline. …"; 375 px with no sideways scroll (the BoQ and preview tables become cards), 44 px targets; dark mode on tokens; tabular figures for every amount; axe in light and dark; INP ≤ 200 ms while a 5,000-row file is read (the worker).

---

## 10. Seed (golden thread)

`apps/api/src/db/seed-costs.ts` and `seed-costs-data.ts`, called after `seed-site-diary.ts`. Idempotent: the import's fixed `fileSha256` per project means a rerun finds the imported job and stops. Everything goes through the real services; dates are relative to the run day.
- **Materials** (7): Cement 42.5R (bag), Y12 rebar (tonne), Sharp sand (30 t trip), Granite ¾″ (tonne), Sandcrete blocks 9″ (pc), Roofing sheet 0.55 mm (m²), Diesel (litre). Six months of `quote` and `manual` rates (fictional suppliers Okafor Cement Depot, Apapa Iron & Steel Traders, Lekki Building Supplies, Lagos Roofing Co.); cement ends at ₦9,800 (BoQ rate ₦8,600, +14.0%); one withdrawn rate ("Typed 98,000 for 9,800").
- **Victoria Gardens Phase 2:** a BoQ of **612 items** imported through `boqImport` (job dated 60 days back, so Undo has expired), totalling **₦3,100,000,000**, phase budgets in the default proportions (site prep ₦155m, substructure ₦465m, superstructure ₦930m, roofing ₦310m, MEP ₦465m, finishing ₦465m, external works ₦217m, handover ₦93m), so the seeded **46%** stays. Each phase ends with a "Provisional sum" item (quantity 1, unit `sum`) that makes its total exact. Cement and rebar items link to their materials. The import's superstructure was ₦880m; **Keep as original budget** baselines ₦3,050,000,000; then "Additional columns, Block C" (₦50m, added by hand) gives "Revised from ₦3,050,000,000".
- **Parkview Residences:** ₦1,600,000,000, proportional, baselined at Start construction (the seed moves it through the status with a BoQ in place), no revision.
- **Lekki Pearl:** no BoQ (*BoQ* empty state; default weights; the MD tile's average-budget fill-in).
- **Abuja Heights:** planning, a small BoQ (40 items, ₦420,000,000) with **no baseline** yet.
- `seed-costs.test.ts` asserts: totals to the kobo, 46% unchanged, the MD tile's weighted %, "Revised from", the at-today's-rates figure, Halima's material effect only on her project.
- `e2e-fixtures.ts` gains `costs`: resets an e2e project's BoQ and imports between runs.
- **MD tile number changes** (35% → the weighted figure, computed in the seed test). The e2e run covers every PR, so `e2e/home/projects-home.spec.ts`'s expected figure is updated in PR 1 and again in PR 2, in the same PR as the seed change.

---

## 11. File-by-file change list, in build order

**PR 1: Rates, BoQ and budget API (~4 days)**
- `packages/shared/src/projects/costs-catalog.ts` (+ test): groups and labels, common units, limits (`MAX_BOQ_ITEMS = 10_000`, `UNDO_DAYS = 7`), `lineAmount(quantity, rate)`, `phaseBudgets(items)`, `atTodayRates(items)`, `usedPercent`, `overBy`, `projectCompletion(projects)`.
- `packages/shared/src/projects/progress.ts` (`phaseWeights` takes budgets; `projectPercent`, `plannedPercent` pass them) and `progress.test.ts`.
- `packages/shared/src/projects/costs-schema.ts` (+ test), `costs-contract.ts`; `contract.ts` (register `materials`, `rates`, `boq`, `budget`); `schema.ts` (`projectRow.budget`, `projectDetail.costs`, phase `budget`, `projectsHome.executive.budget`, `completion.weightedBy`); `common/schemas.ts` (`quantity`); `common/errors.ts`; `audit/actions.ts`, `audit/projects-labels.ts`.
- `apps/api/src/db/schema/costs.ts`, `projects.ts` (phase and baseline columns), `index.ts`; `drizzle/0034_costs.sql`, `0035_costs_guards.sql`, `meta/`; `lib/errors.ts` (guard names).
- `apps/api/src/modules/projects/`:
  - `costs-access.ts`: `loadMaterial`, `loadItem` (through `projectScope`), `assertSameUnit`;
  - `budget-writes.ts`: `refreshBudgets`, `refreshProgress`, `baselineBudget`;
  - `phase-costs.ts`: the seam (returns zero; slice 4 fills it);
  - `materials.service.ts` (+ test), `rates.service.ts` (+ test), `boq.service.ts` (+ test), `budget.service.ts` (+ test);
  - `project-progress-sql.ts` (`weightOf` reads budgets) and the parity test;
  - `project-changes.service.ts` (`onStatusChanged`), `phases.service.ts` (`phase_in_use`), `project-writes.ts` (`refreshPlan` passes budgets), `project-read.ts` (budget fields), `projects-home.service.ts` (weighted completion, budget part);
  - `projects.router.ts`;
  - `costs.guards.test.ts`, `costs.concurrency.test.ts`, `costs.scope.test.ts`, `costs.test-world.ts`.
- `apps/api/src/platform/usage.ts` (`FEATURE_RECORD_COUNTERS['projects.costs']` = BoQ items).
- `apps/api/src/test/factories.ts` (`createMaterial`, `createRate`, `createBoqItem`), `isolation.test.ts`, `permissions-matrix.test.ts`, `e2e-fixtures.ts`.
- `apps/api/src/db/seed-costs.ts`, `seed-costs-data.ts`, `seed-costs.test.ts`; `seed.ts`. PR 1 seeds the materials and rates and Parkview's and Abuja Heights' BoQs through `boq.addItem`; PR 2 adds Victoria Gardens' import.
- `apps/web/e2e/home/projects-home.spec.ts`: the MD tile's expected % (the seed changes it; the seed test states the figure). PR 2 updates it again when Victoria Gardens' BoQ lands.
- Docs: DOMAIN terms; decision 0034 and its index entry; ARCHITECTURE (budgets, the costs seam).

**PR 2: BoQ import API (~3 days)**
- `packages/shared/src/import/schema.ts` (job and row shapes), `packages/shared/src/projects/boq-import.ts` (+ test: `parseMoneyText`, `parseQuantityText`, `classifyRow`, `phaseFromSection`, `BOQ_FIELD_SYNONYMS`), `import-schema.ts` (+ test), `import-contract.ts`; `contract.ts` (`boqImport`); `common/errors.ts`; audit labels.
- `apps/api/src/db/schema/imports.ts`, `costs.ts` (`importJobId`); `drizzle/0036_imports.sql`, `0037_imports_guards.sql`; `lib/errors.ts`.
- `apps/api/src/modules/imports/`: `import-jobs.ts` (kind-neutral: create, rows, status moves, sweep), `import-jobs.test.ts`.
- `apps/api/src/modules/projects/`: `boq-import-check.ts` (row checks, sections, materials, areas), `boq-import.service.ts` (+ test: start, addRows, check, rows, fixRow, fixSection, commit, discard, list, undo), `boq-import.concurrency.test.ts`, `projects.router.ts`.
- `apps/api/src/platform/cli/main.ts`, `imports.ts` (+ test): `pnpm imports sweep`.
- `apps/api/src/test/factories.ts` (`createImportJob`), `isolation.test.ts`, `permissions-matrix.test.ts`.
- `apps/api/src/db/seed-costs.ts` (Victoria Gardens' 612-item import, baseline, the ₦50m revision), `seed-costs.test.ts`; `apps/web/e2e/home/projects-home.spec.ts` (the MD tile's figure again).
- Docs: decision 0033 and its index entry; RUNBOOK (the daily `imports sweep` beside `files sweep`); ARCHITECTURE (the import framework).

**PR 3: Rates, BoQ and budget web (~4.5 days)** (starts on PR 1's shared commit)
- `apps/web/src/features/material-rates/*` (with tests); `routes/_app/_shell/material-rates.tsx`.
- `apps/web/src/features/projects/costs/` (all but `import/`), with tests; `features/projects/detail/project-search.ts` (+ test), `project-tabs.tsx`, `project-page.tsx`, `project-facts.tsx` (+ test), `project-menu.tsx`, `plan-gantt.tsx` (weights note); `features/projects/projects-table.tsx`, `projects-cards.tsx` (Budget).
- `apps/web/src/features/projects/home/budget-panel.tsx` (+ test), `projects-home.ts`, `completion-tile.tsx`, `projects-home-words.ts` (+ test); `features/shell/home-kpis.ts` (+ test).
- `apps/web/src/features/shell/nav.ts`, `nav-paths.ts`, `nav.test.ts`; `features/projects/project-commands.tsx`.
- `apps/web/scripts/bundle-check.mjs` (`FORBIDDEN`, `ALLOWED`).
- e2e: `projects/boq.spec.ts`, `projects/budget.spec.ts`, `projects/material-rates.spec.ts`, `home/projects-home.spec.ts` (weighted tile, budget panel), `projects/accessibility.spec.ts` (new screens).
- Docs: SCREENS, CHANGES, help `docs/help/projects/material-rates.md` and `budget-vs-actual.md`.
- Item Undo (from PR 1's review): `removeItem` returns the addItem input, but the material may have been archived (or its area archived) since, which addItem refuses. Undo then re-adds the item without the link or area and says so in the toast ("Item restored without Cement 42.5R: it's archived."), or PR 3 adds an `undoOf` path; decide in PR 3.
- Decisions A and B in the UI: *Keep as original budget* only with `budgetView.canBaseline` (owners and admins); material Edit, Archive and Withdraw only with `materialDetail.can`.

**PR 4: Import BoQ web (~4 days)**
- `apps/web/package.json` (`read-excel-file` pinned, MIT); `features/import/*` (with tests: `csv`, `heading-row`, `mapping`, `send-rows`, the worker's number conversion); `features/projects/costs/import/*`; `routes/_app/_shell/projects/$projectId.import-boq.tsx`.
- `apps/web/e2e/support/make-xlsx.ts` (writes a small fictional .xlsx with fflate from the test, so no binary fixture holds real data); `e2e/fixtures/boq-sample.csv`.
- e2e: `projects/boq-import.spec.ts` (J-PRJ-01 step 4), `projects/create-project.spec.ts` (journey end), accessibility additions.
- Docs: journeys, golden thread, help `docs/help/projects/import-a-boq.md`, CHANGELOG, SCREENS (ImportWizard row), CHANGES.

---

## 12. Tests

**Shared (Vitest):**
- `lineAmount` against Postgres `round` on half-kobo cases; **600 generated lines: phase and project totals equal to the kobo** (spec acceptance), and equal to a SQL sum in the API test.
- `phaseWeights`: default without a BoQ; budget weights with one; a phase without items weighs 0; normalised over present phases.
- **Parity** (`project-progress-sql.test.ts`): `projectPercent` and `plannedPercent` equal `plannedPercentSql` and the stored value on fixtures with and without budgets.
- `projectCompletion`: weighted; the average-budget fill-in; all without a BoQ = the mean.
- `atTodayRates`, `usedPercent`, `overBy`.
- `boq-import`: money text ("₦9,800.00", "N9,800", "9 800", "(9,800)" refused, "9,8OO" refused), quantities, heading and subtotal detection, `phaseFromSection` keywords, lump sums, the ₦1 amount note, rounding note.
- Schemas: copy for every refusal; mapping needs description, unit and quantity with rate, or amount.

**API (real Postgres, `withRollback`):**
- **Materials:** create, name taken (any case), unit locked once used, archive and restore with Undo, restore when the name is taken.
- **Rates:** add (quote vs manual), future date refused (Lagos day fixed by passing `today`, never the wall clock), `po` refused from people, latest by date then entry, withdraw with reason leaves *Latest*, restore, append-only guard.
- **BoQ:** add, edit, remove; amount computed; budgets and the stored % refreshed in the same transaction **without** a `plan_version` bump (an open progress save still succeeds); stale version names who; unit mismatch; archived material refused; area of another project NOT_FOUND; 10,000-item limit; archived project or company refused (service and trigger).
- **Baseline:** Start construction with a BoQ saves originals in the same transaction and audits; with an empty BoQ saves none; **Keep as original budget** only in construction or later, once (`already_baselined`), with `expectedTotal` stale check; moving back and forward keeps it; a phase added after gets 0; a phase with an original can't be removed; one with items can't be removed (FK and message).
- **Budget view:** costs are zero through `phaseCosts`; remaining = budget; totals equal the sum of phases.
- **Home:** completion weighted; the budget part ordered and limited; parts null without the feature; follows `entityId` and `projectId`; Halima and Funmi see only their scope.
- **Import:** start (limit, mapping), addRows batches (idempotent replay of a batch, out-of-order batches), `check` (sections carried down, subtotals skipped, unknown phase → needs fix, new material, unknown area, rounding notes), `fixRow` (stale version, each fix kind), `fixSection`, `commit` (refused with rows to fix; creates materials, links existing names; items in file order after existing ones; budgets and % refreshed; one audit event), commit twice → `job_not_staged`, another person's staged job → NOT_FOUND, `discard`, the 24-hour lazy discard, `undo` (exactly its items, hand-added kept, edited-since removed and counted, after 7 days refused with the date via a time override, twice → `already_undone`), sweep CLI.
- **Concurrency:** two BoQ writes on one project serialise and the deferred budget check holds; a commit racing an `addItem` keeps totals exact; a commit racing a project archive (one wins, the other is refused).
- **Guards** (`costs.guards.test.ts`, import guards): every trigger and check in §4, including the deferred budget check failing a raw insert that skips the refresh.
- **Cross-cutting:** `isolation.test.ts` adds every material, rate, item, job and row id (another organization's → NOT_FOUND, no writes); `costs.scope.test.ts` walks every new procedure as Halima (only Victoria Gardens Phase 2; materials visible, figures only from her project); the permissions matrix; feature off → every procedure NOT_FOUND and the parts null; `platform.import` off → import NOT_FOUND, BoQ still works; `procedure-guard.test.ts` runs automatically.

**Web unit (Vitest + Testing Library):** CSV reader (quotes, commas in cells, CRLF, BOM, Windows-1252 "₦"); heading-row detection; mapping synonyms; batch sender (retry, resume from `?job=`); number conversion from Excel doubles (shortest round-trip); item sheet values and live amount; costs words ("Revised from", "₦28,000,000 over · +5.1%"); sparkline words; project search parser (`boq`, `budget`, `item`); `home-kpis` (executives with the feature get the projects section); facts; budget panel.

**e2e (Playwright on 3193/5193 with `vento_e2e`; desktop and 375 px; axe in light and dark; no assertion depends on the Lagos time of day, dates come from the fixture's `today`):**
- **`boq-import.spec.ts` (J-PRJ-01 step 4):** create a project (or use the fixture's), **Import BoQ**, drop a generated .xlsx with a title block, two bill headings (one unreadable), a subtotal, a "9,8OO" typo and a new material; the heading row found; map; preview "… need fixing"; set the section's phase once; fix the rate in place; **Import N items**; toast with Undo; phase budgets match the file's totals; Undo from the summary removes them; re-import; the history sheet shows both.
- Same spec: a .csv; a 5,001-row file refused before upload; reload mid-preview resumes the job; leaving asks; offline disables **Import**.
- **`boq.spec.ts`:** add, edit, move phase, remove with Undo; the at-today's-rates line after adding a quote; unit mismatch message; read-only for a Viewer.
- **`budget.spec.ts`:** the tab's numbers; **Keep as original budget** on a project in construction without one; Start construction on a project with a BoQ saves "Revised from" after an edit.
- **`material-rates.spec.ts`:** add a quote (new material inline), withdraw with Undo, the material sheet's history and effect; Halima sees materials but only her project's effect.
- **`home/projects-home.spec.ts`:** the weighted completion tile and the budget panel (owner), absent for the PM and without the feature.
- **`accessibility.spec.ts`:** every new screen.
- **CI:** `pnpm bundle:check` (≤ 199.8 KB reported, ≤ 200 KB enforced; no `FORBIDDEN` leak).

### Test plan: the full click-through (owner's rule)
After the Playwright journeys pass, the tester clicks through **every new or changed screen and control**, at desktop (1280 px) and 375 px, in light and dark, then hands over to the ui-designer's pass. Each control is tried in each of these **access states**: owner; PM (Kunle); Halima (PM limited to Victoria Gardens Phase 2); Viewer (view only); a member without Projects; with `projects.costs` off (screens, tabs, nav, ⌘K and Home parts absent, deep links "not found"); with `platform.import` off (Import BoQ absent, BoQ editing works); archived project (read-only).

| Screen | Controls and states to click |
|---|---|
| Project page, *BoQ* tab | Tab itself (hover preloads); **Import BoQ**; **Add item**; ⋯ **Import history**; every phase chip; search (match, no match → filtered-empty, **Clear**); pagination (next, previous, deep link `listPage`); a row → item sheet; the rate change chip (up, down, none); "At today's rates" **Why?** popover; empty state → **Import BoQ**; loading skeleton; error state with **Try again** (API stopped); offline banner and disabled writes. |
| BoQ item sheet | Every field; phase select; unit datalist; quantity and rate validation (0, negative, too many decimals, huge amount → "amount too large"); live amount; material combobox (same unit only; "Create material …" inline; archived not offered); area chips; **Save item**; **Save and add another**; ⋯ **Remove item** → toast **Undo**; close with unsaved changes → dialog (**Keep editing**, **Discard**); Back button closes; stale save (second browser) keeps input; offline save disabled. |
| *Budget vs actual* tab | Facts; each phase row; over-budget rendering (forced via a fixture with a negative remaining is impossible in slice 3, so the rose state is checked in the component test and again in slice 4); the "costs come from purchase orders" line; **Keep as original budget** banner → confirm → **Keep** and **Cancel**; "Revised from"; empty state → **Import BoQ**; error and loading. |
| Projects list | Budget column and phone card chip; "—" without a BoQ; column absent with the flag off. |
| Project header and *Plan & milestones* | Budget fact and its title; the weights note; **Start construction** on a project with a BoQ (then "Revised from" after an edit). |
| Import BoQ page | Each step indicator state; **Choose file** and drag-and-drop; wrong type (.pdf) and too-large file messages; multi-sheet select; heading row **Change**; **Download template**; every mapping select including **Don't import** and an incomplete mapping message; **Back** and **Next** on every step; "Show only rows that need fixing"; every quick fix (set phase for a section, skip row, create material, leave unlinked, leave blank area); in-place cell edit with a bad value then a good one; per-phase totals; file vs Vento total line; **Import N items**; summary **View BoQ**; **Undo import** → confirm → **Keep import** and **Remove**; reload on each step (resume); leave mid-way (confirm); offline on each step; error from the server on commit (rows changed) → message and stay. |
| Import history sheet | Rows of each status; **Undo** while allowed; expired Undo hidden with the date; empty state. |
| Material rates page | **Add quote**; every group chip and Archived; search and filtered-empty; pagination; row → material sheet; sparkline with 1 point and with 12; vs BoQ with no BoQ link ("—"); phone cards; empty state; nav entry (sidebar and More on phones); ⌘K "Go to Material rates". |
| Material sheet | **Add quote** (preset); history pagination; ⋯ **Withdraw** → reason dialog (too short, then valid) → toast **Undo**; withdrawn row display; *Effect on projects* (Halima: one project only); ⋯ **Edit material** (unit locked message once used); ⋯ **Archive** → Undo; restore from the Archived chip; name-taken on restore. |
| Add quote sheet | Material combobox, inline new material (name taken, unit, group); rate validation; date picker (future refused); supplier blank → "Entered"; **Save quote**; unsaved-changes dialog; offline. |
| Owner's Home | *Project completion* tile (weighted; tooltip); *Budget variance* panel rows, bar, "Revised from", "View all", empty state, the purchasing line; company and project filter changes; Halima and Kunle (PM) don't get the panel. |
| ⌘K | "Go to Material rates", "Import BoQ" and "Add BoQ item" on a project page; absent without the feature or permission. |

The ui-designer then reviews the BoQ tab and sheet, Budget tab, Import page (all five steps), Material rates page and sheets, and the budget panel at 375 px and 1280 px, light and dark, against the boards and the design-system excellence checklist, before each web PR is opened.

---

## 13. Docs in the same PRs

- **Decisions:** 0033 (PR 2) and 0034 (PR 1), with index entries in `docs/decisions/README.md`.
- **DOMAIN.md:**
  - **Phase:** "Budget = its BoQ items' total; original budget kept once; weights by budget once a BoQ exists, a phase without items weighs 0; can't be removed with items or an original budget."
  - **BoQ:** replace with "Items per phase: description, unit, quantity, rate, amount = quantity × rate (before VAT, NGN), optional material (same unit) and area. Budget = the total. Original budget kept at construction start or when a person keeps it; import with 7-day undo."
  - **Material** (new term) and **Material rate:** "Organization-wide; dated NGN price; sources `po`, `quote`, `manual`; latest = newest; withdrawn with a reason, never edited; never changes a BoQ or PO."
  - **Committed cost / actual cost / remaining** (new terms, from §2; actual from goods received in R1).
  - **Original budget** (new term). **Import** (new term): staged, Import, Undo within 7 days of exactly what it added.
  - **Material request / purchase order** stays for slice 4.
- **SCREENS.md:** rows 89–91 → built (with notes); new rows: BoQ item sheet (`pattern`), Import BoQ page (ImportWizard steps), Import history sheet (`pattern`), Material sheet, Add quote sheet (`pattern`); row 232 notes the BoQ kind built; the Executive home and Dashboards rows gain *Budget variance*; App shell row: *Material rates* nav; ⌘K row: the three entries; the Projects list row: Budget column; coverage counts.
- **CHANGES.md:** every departure in §9 *Boards vs scope*, plus: variance as "% used" and "over by" (question 14), sheet editing instead of inline cells (question 13), sources "Quote"/"Entered", the MD panel's purchasing line.
- **Journeys** (`03-projects-and-site.md`): J-PRJ-01 step 4 written out (import, preview fixes, budgets, Undo), status `built`, test `boq-import.spec.ts`; J-PRJ-05 behind the scenes "weighted by phase budgets once a BoQ exists"; `00-golden-thread.md` step 4: the ₦3.1bn BoQ imported, original ₦3.05bn, "Revised from".
- **Help** (`docs/help/projects/`): `import-a-boq.md`, `edit-the-boq.md`, `material-rates.md`, `budget-vs-actual.md`; the index.
- **CHANGELOG.md:** "Projects (early access): import your QS's Excel BoQ with Undo, a material rates library, and budget vs actual per phase."
- **ARCHITECTURE.md:** the import framework (`modules/imports`, `features/import`), budgets and `phaseCosts`.
- **RUNBOOK.md:** `pnpm imports sweep` daily.
- **`.env.example`:** nothing new.

---

## 14. Risks and open questions

1. **QS files vary** (merged cells, several sheets, collection pages, formulas without cached values, rates as text, amounts in "₦'000"). The preview is the safety net; the keyword list and synonyms are shared constants that grow from real files. A file whose amounts are in thousands imports wrong totals: the summary shows the file total beside Vento's, and the confirm states the total in full words.
2. **Excel numbers are binary floats.** Converting by the shortest round-trip string reproduces what Excel shows; rates with more decimals are rounded to the kobo with a note, so Vento's total can differ from the file's by naira. Shown, not hidden.
3. **Budget weights move progress** when a BoQ lands or changes, and the MD tile with it. That's intended (decision 0034) and stated on screen; seeded projects are proportional to avoid unrelated test churn, and the weighting is proven on fixtures.
4. **The deferred budget check** runs per row at commit: about 5,000 cheap checks for the largest import. Measured in PR 1; if slow, a statement-level check with transition tables replaces it (same guarantee).
5. **Slice 4 dependency:** `phaseCosts()` must become SQL sums, `boq.removeItem` and Undo must map the PO lines' restrict FK to `item_costed` / `import_costed`, `rates` gains `po` rows, and "At today's rates" narrows to unordered quantity. The Home *Budget variance* panel orders by overrun in TS over the six largest budgets read in SQL (exact while spending is ₦0); its overrun ordering must move into the SQL query together with `phaseCosts()`. Decision 0035's approvals for post-baseline BoQ changes and the owner-only superseding baseline come first. Recorded in the slice 4 at-a-glance.
6. **Organization-wide materials edited by project-limited members.** Halima (PM) can rename a material others use. Accepted for R1 (audited); if it bites, material edits can require no project limit.
7. **Flag off after use:** budgets still weight progress if `projects.costs` is switched off after a BoQ exists (the data stays). Accepted: the flag hides screens, not data's effect; noted for the flags runbook.
8. **Bundle headroom** is 2.1 KB; this slice targets +0.4 KB. PR 3 and PR 4 report numbers; the route tree grows with each route.
9. **read-excel-file** is a single-maintainer library. It is MIT, small and pinned; the worker isolates it, and the server re-checks every value, so a parser bug can't write bad data.
10. **Staged rows hold QS data for up to 24 hours** (plus 7 days for discarded jobs before the sweep). No personal data is expected in a BoQ; the sweep is in the runbook.

---

## 15. Size and split

About **15.5 developer-days** in four PRs. Each is shippable alone behind `projects.costs` (still `internal`).

| PR | Contents | Size | Parallelism |
|---|---|---|---|
| 1 · Rates, BoQ and budget API | §11 PR 1; migrations 0034–0035; decision 0034 | ~4 days, ~2,600 lines | The shared catalog, schemas and contract are the first commit; PR 3 starts on it. Migrations and guards in parallel with the services. |
| 2 · BoQ import API | §11 PR 2; migrations 0036–0037; decision 0033 | ~3 days, ~2,000 lines | After PR 1. Its shared `boq-import.ts` and contract are the first commit; PR 4 starts on it. |
| 3 · Rates, BoQ and budget web | §11 PR 3 | ~4.5 days, ~2,800 lines | Frontend only after PR 1's contract. The rates page, the BoQ tab and sheet, and the budget tab and Home panel are three parallel tracks. Tester writes `boq.spec.ts` and `budget.spec.ts` alongside; ui-designer review before opening. |
| 4 · Import BoQ web | §11 PR 4 | ~4 days, ~2,300 lines | After PR 2's contract; merges after PR 3 (shared tab and search edits). The shared `features/import` steps and the worker are parallel tracks. Tester writes `boq-import.spec.ts` from J-PRJ-01; ui-designer review before opening. |

The owner works one session at a time, so the order is PR 1 → PR 2 → PR 3 → PR 4, each merged before the next.

**Follow-ups (not planned):**
- re-baselining (with an approval if banks ask);
- a Settings → *Imports* hub and **Download skipped rows**;
- remembering a file's column mapping per organization;
- keeping the QS's original file (Documents brick);
- an import job runner for files over 5,000 rows;
- inline cell editing in the BoQ table;
- ~~material edits limited to members without project limits~~ (done in PR 1, owner decision B);
- **Reports slice:** any BoQ, import or materials export (CSV or Excel) must pass every cell through the audit log's CSV neutraliser (`csv.ts`): descriptions, bill headings and material names come from customers' spreadsheets and could carry formulas (`=`, `+`, `-`, `@`);
- the import's preview UI (PR 4) offers **Mark as item** / **Mark as subtotal** (`fixes.kind`), and shows the "Read as a subtotal of the rows above" note;
- `SET search_path` on the guard functions of migrations before 0035 (0035's own functions pin it);
- `INCLUDE (amount)` on `boq_items_phase_order_idx` if the per-phase budget check ever shows up (it runs once per phase per transaction since PR 1's fix: 10,000 items into one phase commit in about 40 ms).

---

## Questions needing the owner's decision

1. **Committed and actual in slice 3:** purchase orders and deliveries arrive in slice 4, so committed and actual are ₦0 until then. The *Budget vs actual* tab ships now with budget, original and remaining, the ₦0 columns, and the line "Committed and actual costs come from purchase orders and deliveries. They'll show here once purchasing is set up." All costs are read through one seam that slice 4 fills. *Recommended:* yes. It follows the spec ("actual comes only from goods received in this release") and slice 4 adds numbers without changing a screen.
2. **MD *Budget variance* panel now:** in slice 3 it shows each project's budget, "₦0 of ₦3,100,000,000 spent" and "Revised from ₦3,050,000,000" (with the purchasing line), and gains spending in slice 4. *Recommended:* ship it in slice 3 as the spec's slice row says. Budget creep since construction start is already worth the MD's glance.
3. **Excel parsing:** read the file in the browser with `read-excel-file` (MIT, about 17 KB gzipped, loaded only after a file is chosen, in a worker on the import page; Home is untouched) plus a small CSV reader; the server receives only the mapped cells and checks every value. Not SheetJS (the npm release is stale with published advisories and it is about 140 KB) and not server-side parsing (untrusted zips in the API with no job runner). *Recommended:* yes, as decision 0033.
4. **Two flags for the import:** Import BoQ needs `platform.import` ("Excel import", in every plan) as well as `projects.costs`; typing items needs only `projects.costs`. *Recommended:* yes. Excel import is its own plan feature, and every plan includes it today.
5. **Progress weights:** once a project's BoQ total is above zero, phases weigh by their budgets, and a phase with no BoQ items weighs 0 (the plan tab says so). *Recommended:* yes. QS BoQs rarely price Handover, so "only when every phase has a budget" would almost never apply.
6. **MD *Project completion*:** weighted by each project's budget; a project without a BoQ yet weighs as the average budget of those with one, so it still counts; with no BoQ anywhere it is the plain average (today's number). *Recommended:* yes.
7. **Original budget for projects already in construction:** Start construction keeps the original only if the BoQ exists then. A project that started before its BoQ shows "This project started construction before it had a BoQ. When the BoQ is complete, keep it as the original budget." with **Keep as original budget** (confirmed, audited). *Recommended:* yes. An automatic snapshot at the first import or item would freeze a half-entered BoQ. *Amended 1 Dec 2026 (decision 0035):* only an owner or admin keeps it; a PM sees the banner without the button.
8. **The original budget is kept once:** moving the status back and forward never overwrites it; re-baselining is a follow-up (with an approval if banks ask). *Recommended:* yes. *Amended 1 Dec 2026 (decision 0035):* an owner-only superseding baseline and approvals for post-baseline BoQ changes come before slice 4 or Finance read budgets; back to construction from completed keeps nothing.
9. **Supplier on a quote:** a typed name in slice 3; slice 4 adds the vendor link and its picker, keeping old names. *Recommended:* yes. Vendors don't exist until slice 4.
10. **Wrong rates:** the library is append-only; a wrong rate is withdrawn with a reason (Projects edit), leaves *Latest*, stays in the history struck through, and can be restored (Undo). *Recommended:* yes.
11. **Material link needs the same unit:** an item in tonnes can't link to a material priced per bag, and a material's unit is fixed once it has rates or links. *Recommended:* yes. Otherwise "↑ 14.0% since BoQ" compares different things.
12. **Undo of an import after edits:** Undo (within 7 days) removes every item the import added, including ones edited since, and the confirm says how many were edited; items added by hand are kept; materials the import created stay. *Recommended:* yes. "Exactly what the import added" stays true and predictable.
13. **Editing BoQ items in a sheet**, with **Save and add another**, rather than inline cells in the table. *Recommended:* yes for slice 3: it works the same at 375 px, offline rules and stale saves are already solved for sheets; inline editing is a follow-up.
14. **Variance wording:** each phase shows "% used" (spent ÷ budget) and, only when over, "₦28,000,000 over · +5.1%" in rose; no negative variance numbers (the board's "−12.5%" reads as a saving before the phase is finished). *Recommended:* yes.
15. **Facts in slice 3:** the project header shows **Budget** (with "Revised"), and the list a Budget column; *Budget used*, *Committed* and the BoQ's *Used* column arrive with slice 4 when they have numbers. *Recommended:* yes. Empty facts would read as "nothing spent" rather than "not tracked yet".
16. **Seeded BoQs follow the default weights** (₦3.1bn split 5/15/30/10/15/15/7/3), so Victoria Gardens stays at 46% and existing tests hold; the MD tile's seeded number changes to the budget-weighted figure. Budget weighting is proven with test projects. *Recommended:* yes.
17. **Where the import lives:** a full page under the project (`/projects/<id>/import-boq`, the ImportWizard steps) with the project's import history in the BoQ tab; the Settings → *Imports* hub waits for the second kind of import. *Recommended:* yes.
18. **The original Excel file isn't kept:** Vento keeps its name, sheet, size and fingerprint, and the imported rows; keeping source files comes with the Documents brick. *Recommended:* yes. It avoids a new upload purpose and storage for this slice.
19. **Limits:** up to 5,000 rows per import, 10 MB per file and 10,000 BoQ items per project. *Recommended:* yes. A 600-line estate BoQ is far inside them, and each import commits in one transaction.
