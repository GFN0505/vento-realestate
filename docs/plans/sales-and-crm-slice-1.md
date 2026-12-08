# Plan: Sales & CRM, slice 1 (units and price lists)

- **Status:** approved (owner, 7 Dec 2026: all 13 questions in *Questions needing the owner's decision* answered as recommended; decision 0040 accepted)
- **Spec:** [docs/specs/sales-and-crm.md](../specs/sales-and-crm.md) (approved 7 Dec 2026). This plan uses the slice 1 row, *How it works* (unit type, unit, which units a block covers, price list, charges), the slice 1 acceptance criteria, *Approvals* (`sales.price_list.approve`), *Permissions*, *Role homes* (slice 1 rows), *UI copy*, *Seed data*, *Departures* and *Domain changes*.
- **Journeys:** J-SAL-01 (built by this slice), golden thread step 7.
- **Branches:** `feat/sales-units-api` (PR 1) and `feat/sales-units-web` (PR 2), both from `main` at `06f6240`.
- **Migrations:** `0046_sales.sql`, `0047_sales_guards.sql` (PR 1) and `0048_parcel_status_retire.sql` (PR 2). `0045_receiving_guards` is the latest on `main`.
- **Decision records:** **0040** *List prices are worked out from dated, approved price lists* (§2), accepted. The spec's two requested records wait: *Encrypted personal IDs* comes with slice 2 (the first NIN or passport stored) and *The Sales–payments seam* with slice 3, planned together with payments' first slice. Slice 1 stores no personal data and moves no money.
- **Written:** 7 Dec 2026 by the architect.

## 1. Summary

**The jobs:**
- **Grace (sales manager)** sets up Victoria Gardens Phase 2's 60 units in under 3 minutes. Project → **Units** tab → **Add units** (1) → three rows (Block A, A-01 to A-20, *3-bed terrace* added inline, 180 m²; Block B; Block C with *4-bed terrace*) → **Preview** (2): "60 units will be created", clashes read "Exists · skipped" → **Create 60 units** (3). Toast: "60 units added to Victoria Gardens Phase 2".
- **She prices them:** **New price list** or **Schedule next phase** (raise by 8%, round to ₦1,000,000) → name, effective from, a price per type, per-unit premiums (A-01 corner), charges (legal fee 5% with the deposit), note → **Send for approval** → *Why?* → **Send for approval**.
- **Aisha (finance)** approves from Approvals in 2 clicks. The approval reads "3-bed terrace ₦85,000,000 → ₦92,000,000 · +8.2%" and "Reprices 31 available units". The list becomes current on its date.
- **An agent on a phone** opens Sales → Units: one tile per unit with number and status label, four tiles a row at 375 px. A tile opens the unit sheet: list price, type, size, block, the land block ("Blocked · caveat on Plot 22").
- **Ngozi (land & legal)** sees *Encumbrances blocking sales* gain "24 units · ₦600m". On Projects, unlinking a blocked parcel from a project with units is refused.
- **Olumide and Admin** set the discount limit in Settings → Sales. It is stored now and used in slice 3.

**What slice 1 ships (behind `sales`, still `internal`):**
- Six tables: `unit_types`, `units`, `price_lists`, `price_list_prices`, `price_list_charges` and `sales_settings`. A guards migration with the default rule *Change a price list* (Any: Finance) for every organization.
- Shared pure rules (`packages/shared/src/sales/`): unit-number ranges, raise and round, charge amounts, and the price-list phase by Lagos date (the TS twin of one SQL fragment).
- About 22 procedures on `forFeature('sales')`, the `sales.price_list.approve` plug-in, and a Sales home chunk (the *Units available* tile and the *Availability* panel).
- Touchpoints in other modules:
  - Land: *Encumbrances blocking sales* gains units and value.
  - Projects: unlinking a blocked parcel from a project with units is refused; removing a block that units use is refused; the header reads "Units 60" and there is a **Units** tab.
- The setup checklist item "Add units to {project}" and ⌘K entries.
- The unused parcel statuses are retired: code in PR 1, the enum in PR 2 (§3, question 1).

**Not in this slice:** buyers and KYC (2), reservations and subscriptions, the discount approval and letters (3), import (4), allocation (5), overdue buyers and ending a sale (6), leads and commissions (R2), foreign-currency display of prices (needs Finance's rates), unit media, estate layout, AI.

**Codebase facts that shaped the design:**
- **Home's first load is 195.3 of 199.8 KB.** Module home parts reach Home only through `apps/web/src/features/shell/home-doors.tsx` (one `LOADERS` entry, about 50 bytes). Pages, sheets and search parsers are route chunks; `scripts/bundle-check.mjs` forbids `features/<module>/` and allows only the named search parsers.
- **Approvals have a proven "send a draft" pattern** (`modules/projects/po.approvals.ts`, `po-approve.ts`, `po-read.ts`):
  - the record stays `draft` while a request is pending; "waiting" is read from `approval_requests`;
  - `lastDecision` shows a rejection with its comment;
  - `approval_basis` and `approval_request_id` are stored at approval;
  - a trigger (`purchase_orders_approved_by_engine`, 0043) makes approval impossible outside the engine;
  - the default rules come from a data migration plus `seedDefaultRules` at sign-up.
  
  Price lists copy all of it.
- **The land block is ready to use:** `blockedParcels` and `assertParcelsNotBlocked` (`modules/land/sales-block.ts`). Projects' `parcelPart` (`project-parcels-read.ts`) already turns a block into a banner, and a parcel the viewer can't see keeps only its type (`seesParcel`).
- **`projectScope(ctx)`** (`modules/projects/project-access.ts`) is the single scope for company and project limits (decision 0030). `loadProject(..., { lock: true })` locks the project, then its company. Units have no company of their own: scope always comes through the project join.
- **Projects' `applyAreas` archives every area the edit sheet leaves out** (`project-changes.service.ts`), with only `projects.version` as the stale guard. If Sales adds "Block D" without bumping that version, a PM's open Edit project would silently archive it.
- **The finance role already has `sales: 'viewApprove'`** (`packages/shared/src/access/default-roles.ts`), so no role migration is needed. The feature `sales` already exists and requires `projects` (`features/catalog.ts`); there is no catalog change.
- **`in_development` and `sold_out` are both dead values.** Projects stopped storing `in_development` (DOMAIN). Nothing sets either. They are named in `land-home.service.ts` SQL (`not in ('titled','in_development','sold_out')`), `parcel-changes.service.ts#SET_ELSEWHERE`, `parcel-form.tsx`, `land-words.ts` and the tests.
- **Lagos "today"** is `lagosTodayIso()` (`packages/shared/src/projects/days.ts`) on the server and `todayInLagos` on the web. The database runs in UTC, so SQL never uses `current_date`.

---

## 2. Data model

### Unit type (`unit_types`)
- **Per project:** name (2–60 characters, unique per project ignoring case), kind (`plot`, `house`, `flat`, `shop`, `other`), bedrooms (0–20, optional), size m² (`numeric(10,2)` > 0).
- **Up to 30 per project**, checked under the project lock.
- **Edited:** a new size doesn't change existing units, which copy the size when created.
- **Removed** only while unused: no unit and no price row (FK restrict, then CONFLICT `type_in_use`). There is no archive (question 9).

### Unit (`units`)
- **Fields:**
  - project; block (an area of the same project, optional); type (same project);
  - number: 1–12 characters of letters, digits, `-` or `/`, unique per project ignoring case, **archived units included** (question 5);
  - size m² (from the type, editable); notes (≤ 300 characters);
  - `version`; `created_by_user_id`; `archived_at` / `archived_by_user_id`.
- **No `entity_id`:** the company is the project's, by join (as Projects' children). Slice 3's subscriptions carry `entity_id` with `(organization_id, project_id, entity_id) → projects (organization_id, id, entity_id)`, which also freezes the project's company once something is sold.

**Status (stored; slice 1 moves only the first line):**
```
bulk create ─▶ available ⇄ not_released          Release / Hold back (Undo = the inverse call)
available ─▶ reserved ─▶ subscribed ("Sold") ─▶ allocated ─▶ handed_over      slices 3, 5, R4
reserved ─▶ available                              release, expiry, lapse (slice 3)
archivedAt: only while available or not_released (slice 3 adds "never reserved or sold")
```
- All six enum values are created now, so later slices add no enum change.
- Hold back and archive are refused for `reserved`, `subscribed`, `allocated` and `handed_over` with CONFLICT `has_sale`: "A-14 has a sale. Only available units can be held back."
- In slice 1 only the number, block, type and size of `available` and `not_released` units are editable (a sold unit's number is on its letters, from slice 3). Notes are always editable.

**Worked out, never stored:**
- **List price** = this unit's price on the current list, else its type's price on the current list, else none ("No price").
- **Blocked** = `status = 'available'` and any parcel linked to the unit's project is blocked (decision 0027).
- **Needs a parcel** = Land is available to the organization and the project has no linked parcel ("Link the land … before selling its units"). It is shown in slice 1 and refused in slice 3.
- **Sellable** (slice 3 uses it; slice 1 shows its parts) = available ∧ list price ∧ ¬blocked ∧ ¬needs a parcel ∧ the project and its company not archived.

### Price list (`price_lists`, `price_list_prices`, `price_list_charges`)
- **Fields:** per project, name (2–60), **effective from** (`date`), note (≤ 300), `version`. Prices per type and optional per-unit prices, NGN only, `numeric(14,2)` > 0. Up to 10 charges, each:
  - name;
  - `fixed` (₦ amount) or `percent` (`numeric(7,4)`, 0 < p ≤ 100);
  - due `with_deposit` or `with_last_instalment`.
- **Stored status: `draft | approved`.**
  - "Waiting for approval by Finance" is the pending engine request, read in one query like POs (question 2).
  - Rejected, expired or cancelled leaves an editable draft showing "Rejected by Aisha Bello: {comment}" until the next edit or send.
- **State machine:**
```
create ─▶ draft ──Send for approval──▶ draft + pending request ──last approval, or no rule──▶ approved
            ▲  edit / delete                │ reject · expire · cancel
            └───────────────────────────────┘ (lastDecision shown; edits refused while pending)
approved ─▶ current | scheduled | superseded    from dates, Lagos, never stored
```
- **Invariants (database and service):**
  - one draft per project (partial unique);
  - two approved lists can't share a date (partial unique);
  - approved lists and their prices and charges never change or go (trigger);
  - a list becomes approved only through its approved request, or when no rule applies (trigger, as 0043 does for POs);
  - prices and units belong to the list's project (composite FKs carry `project_id`).
- **Send** refuses a past date (`past_date`, "Pick today or a later date."), a taken date (`date_taken`), and a list with no price (`no_prices`).
- **Approved after its date** (the request waited past it): `execute` moves `effective_from` to the approval day (Lagos), audited with before and after, so "current" stays one rule (question 3). If that day is already taken, the request expires: "Phase 2 prices already start on 7 Dec 2026."
- **Phase by date** (shared `listPhase(list, approvedLists, today)` and SQL `currentListSql(today)`, kept equal by a parity test):
  - *current* = approved, effective ≤ today, and the latest such;
  - *scheduled* = approved, effective > today;
  - *superseded* = the rest of the approved lists.
- **Schedule next phase:** the web pre-fills **New price list** from the current list, else the latest approved one. It uses shared `raiseBy(price, percent, roundTo)` with Decimal half-up to the nearest ₦100,000 or ₦1,000,000. 85,000,000 × 1.08 → 92,000,000; 98,000,000 → 106,000,000; the A-01 corner 90,000,000 → 97,000,000.
- **"A type left without a price"**: the draft's `missingTypes` gives "4-bed terrace has no price. Its units can't be sold under this list." It is a warning; sending is still allowed.
- **A signed price never changes:** slice 3 copies list price, discount and charges onto the subscription. Nothing reads a price list after signing.

### Sales settings (`sales_settings`)
- One row per organization. A missing row means the defaults.
- Slice 1 has only `discount_limit_percent numeric(5,2)` (default 5.00, 0–100). Hold, offer days and the allocation threshold arrive as columns in slices 3 and 5 (question 10).
- This is a product setting, not a statutory rule (rule zero doesn't apply).

### Areas (blocks): the seam with Projects
- **Bulk create and unit edit match a block by name**, ignoring case, among the project's live areas. New names are created in the same transaction, following Projects' rules: ≤ 50 per project, 1–40 characters, not "Site-wide".
- **Creating one is a project change:** it bumps `projects.version` and audits `projects.project.updated` with areas before and after (`metadata.by = 'sales'`). A PM's Edit project opened earlier then gets the stale message naming Grace instead of archiving "Block D" (question 4).
- **Projects refuses removing an area that live units use:** CONFLICT `area_has_units`, "Block A has 20 units. Move them to another block first." (in `applyAreas`, under the project lock).

### How the land block reaches the grid
- `sales/unit-blocks.ts#projectBlocks(db, ctx, projectIds)` makes **two queries for any number of units**:
  1. the `project_parcels` rows of those projects;
  2. `blockedParcels(parcelIds)` on `encumbrances_blocking_idx`.
- The result is one banner per project (`ProjectBanner` `blocked` kind, the same visibility as `parcelPart`), plus `needsParcel`.
- The grid and the unit sheet carry the block **once per project**. A tile is blocked when `status === 'available' && grid.block`.
- The list's *Blocked* chip and the counts use one correlated `exists` (`project_parcels` ⋈ `encumbrances` where active ∧ `blocks_sales`) on `project_parcels_project_parcel_unique` and `encumbrances_blocking_idx`.
- Nothing about a block is written to a Sales table. A test records and clears a caveat and checks the Sales tables' row counts and `updated_at` are unchanged.

### Decision record 0040
Accepted and written as [0040](../decisions/0040-list-prices-from-dated-approved-price-lists.md): a unit's list price is never stored; it comes from the project's approved list with the latest date on or before today in Lagos.

---

## 3. Tables and migrations

All tables are organization-scoped: `id()` (uuidv7), `organization_id` NOT NULL FK restrict, `unique (organization_id, id)`, composite same-organization FKs (decision 0012) and `...timestamps`. File: `apps/api/src/db/schema/sales.ts`, re-exported from `index.ts`. Enums come from shared constants: `unit_kind`, `unit_status`, `price_list_status`, `price_charge_basis`, `price_charge_due`, `price_list_approval_basis`.

### `unit_types`
- **Columns:**
  - `projectId`, `name`, `kind`;
  - `bedrooms` smallint null (0–20);
  - `sizeSqm` numeric(10,2) NOT NULL > 0;
  - `createdByUserId`.
- **Keys:**
  - `unique (organization_id, project_id, id)` (units and prices point here);
  - FK `(organization_id, project_id) → projects`;
  - unique `(project_id, lower(name))`;
  - index `(organization_id, project_id)`.

### `units`
- **Columns:**
  - `projectId`, `areaId` null, `unitTypeId`;
  - `number` text;
  - `sizeSqm` numeric(10,2) > 0;
  - `status` `unit_status` default `available`;
  - `notes` text null (≤ 300);
  - `version` int default 1;
  - `createdByUserId`, `archivedAt`, `archivedByUserId`.
- **FKs:**
  - `(organization_id, project_id) → projects`;
  - `(organization_id, project_id, area_id) → project_areas (organization_id, project_id, id)` (the unique already exists);
  - `(organization_id, project_id, unit_type_id) → unit_types` (restrict).
- **Checks:**
  - `number ~ '^[A-Za-z0-9][A-Za-z0-9/-]{0,11}$'`;
  - `archived_at is null or status in ('available','not_released')`;
  - archived-by only when archived.
- **Indexes:**
  - `unique (organization_id, project_id, id)` (prices now, reservations later);
  - unique `(project_id, lower(number))`;
  - `(organization_id, project_id, status) where archived_at is null` (grid, counts, Home);
  - `(organization_id, project_id, unit_type_id)`;
  - `(organization_id, project_id, area_id)`;
  - `(organization_id, updated_at)` (list sort);
  - `created_by_user_id`, `archived_by_user_id`.

### `price_lists`
- **Columns:**
  - `projectId`, `name`;
  - `effectiveFrom` date NOT NULL;
  - `status` default `draft`;
  - `note`, `version`, `createdByUserId`;
  - `approvalBasis` null, `approvalRequestId` null, `approvedAt` null.
- **FKs:** `(organization_id, project_id) → projects`; `(organization_id, approval_request_id) → approval_requests`.
- **Checks:**
  - `(status = 'approved') = (approved_at is not null)` and `= (approval_basis is not null)`;
  - `approval_basis is distinct from 'rule' or approval_request_id is not null`.
- **Indexes:**
  - `unique (organization_id, project_id, id)`;
  - partial unique `(project_id) where status = 'draft'`;
  - partial unique `(organization_id, project_id, effective_from) where status = 'approved'` (also serves the current-list lookup);
  - `(organization_id, project_id, created_at)`;
  - `approval_request_id`, `created_by_user_id`.

### `price_list_prices`
- **Columns:**
  - `projectId`, `priceListId`;
  - `unitTypeId` null, `unitId` null;
  - `price` numeric(14,2) > 0;
  - `currency` char(3) default `NGN`, check `= 'NGN'` (spec: all in NGN).
- **FKs:** `(organization_id, project_id, price_list_id) → price_lists`, `… unit_type_id → unit_types`, `… unit_id → units` (all composite with `project_id`, so a price can't name another project's type or unit).
- **Checks:** `num_nonnulls(unit_type_id, unit_id) = 1`.
- **Indexes:** partial unique `(price_list_id, unit_type_id) where unit_type_id is not null`; partial unique `(price_list_id, unit_id) where unit_id is not null`; `(organization_id, unit_id)`, `(organization_id, unit_type_id)`.

### `price_list_charges`
- **Columns:**
  - `priceListId` (FK `(organization_id, price_list_id)`);
  - `position` smallint, `name`;
  - `basis`, `amount` numeric(14,2) null, `percent` numeric(7,4) null;
  - `currency` char(3) `NGN`;
  - `due`.
- **Checks:** `fixed` has amount > 0 and no percent; `percent` has 0 < percent ≤ 100 and no amount.
- **Indexes:** unique `(price_list_id, position)`.

### `sales_settings`
- **Columns:** `discountLimitPercent` numeric(5,2) NOT NULL default 5.00 (0–100), `version`, `updatedByUserId`.
- **Indexes:** unique `(organization_id)`.

### Migrations
- **`0046_sales.sql`** (`pnpm db:generate --name sales`): the six enums and six tables. Read the SQL: no drops. **The parcel enum must not change here**: `db/schema/land.ts` keeps `pgEnum('parcel_status', [...PARCEL_STATUSES, ...RETIRED_PARCEL_STATUSES])` and `status.$type<ParcelStatus>()` until PR 2.
- **`0047_sales_guards.sql`** (`--custom`; triggers raise `check_violation` naming the guard, added to `GuardName` in `apps/api/src/lib/errors.ts`):
  - `sales_children_writable`: INSERT, UPDATE or DELETE on the five Sales tables is refused when the project or its company is archived. It backs up `assertWritable`.
  - `units_never_deleted` (archive instead); `unit_types` delete only through FK restrict.
  - `price_lists_approved_frozen`:
    - an approved list can't be updated or deleted;
    - its prices and charges can't be inserted, updated or deleted;
    - the only allowed update is `draft → approved` (which may move `effective_from` forward to the approval day).
  - `price_lists_approved_by_engine`: `draft → approved` needs either `approval_basis = 'rule'` with the matching approved request (`payload->>'version'` = OLD.version, last step approved), or no rule for `sales.price_list.approve` applying to the project's company (copied from 0043's PO trigger, without amounts).
  - Immutable on every table: `organization_id`, `project_id`, `price_list_id`, `unit_type_id` on prices. TRUNCATE is refused on all six.
  - **Data:** the default rule *Change a price list* (any amount; step 1 Finance; all companies) for every organization with an active owner and no rule yet. It is one statement with audit `approval_rule.created` by System, exactly as 0043. New organizations get it at sign-up from `APPROVAL_ACTIONS[...].defaults` (`seedDefaultRules`).
- **`0048_parcel_status_retire.sql`** (PR 2, generated after `RETIRED_PARCEL_STATUSES` leaves the pgEnum, then hand-checked; question 1):
  - first a `DO` block that raises when any parcel has `status::text in ('in_development','sold_out')`;
  - then drizzle's enum swap: drop default → column to text → drop type → create the 4-value type → column `USING status::parcel_status` → default back;
  - `parcels_org_status_idx` is rebuilt by the type change.
  - Safe because PR 1 removed every code reference first (code before drop, per the `db-migration` skill), so an old instance still running during PR 2's deploy never names a dropped value. The table rewrite is small (parcels).
- **Migration safety (0046 and 0047):** additive (new enums and tables, one data insert). Test `pnpm db:migrate` from a database at `0045`, and `0048` from one at `0047` with and without a planted `sold_out` row (it must refuse). If another branch lands a migration first, renumber by journal position before merging (Projects plan risk 1).

---

## 4. oRPC contract (`packages/shared/src/sales/schema.ts`, `contract.ts`)

Every procedure is on `forFeature('sales')`. Inputs are `strictObject`. Money is `money` (decimal string). Dates are `isoDate`. Lists use `paginationInput` / `paginated`.

**Shapes (sketch):**
- **`unitTile`:** `{ id, number, areaId|null, typeId, status, listPrice: money|null, priceSource: 'unit'|'type'|null }`. Kept small: types and areas come once per page.
- **`unitGrid` = `paginated(unitTile)` (pageSize ≤ 300, default 300) plus:**
  - `project { id, name, entityName, readOnly }`;
  - `types[] { id, name, kind, bedrooms, sizeSqm }`, `areas[] { id, name }`;
  - `counts { total, available, reserved, sold, notReleased, blocked, noPrice }`;
  - `currentList { id, name, effectiveFrom } | null`;
  - `block: { encumbranceType, parcelId|null, parcelName|null, reference|null } | null`, `needsParcel`;
  - `can { create, edit, delete }`.
- **`unitRow`** (list): `{ id, number, project { id, name }, area { id, name }|null, type { id, name }, sizeSqm, status, listPrice|null, blocked, archivedAt }`.
- **`unitDetail` = `unitRow` plus:**
  - `notes`, `version`, `createdAt`, `createdBy { name }`;
  - `priceHistory[] { listId, name, effectiveFrom, phase, price, source }`;
  - `block`, `needsParcel`, `currentList`;
  - `can { edit, release, holdBack, archive, restore }`, `refusals { holdBack?: string, archive?: string }` (reasons shown in place);
  - `readOnly: 'archived'|'project_archived'|'entity_archived'|null`.
- **`priceListDetail`:**
  - `{ id, projectId, name, effectiveFrom, status, phase|null, note, version }`;
  - `prices[] { type { id, name, unitCount }, price|null, currentPrice|null, changePercent|null }`;
  - `unitPrices[] { unit { id, number }, price, typePrice|null }`, `charges[]`, `missingTypes[]`;
  - `waiting { requestId, waitingFor, isOwn } | null`, `lastDecision { outcome, by, comment, at } | null`;
  - `approvedAt`, `approvedBy: { name, position }[]`, `repricesAvailable`;
  - `can { edit, send, delete }`.

| Procedure | Input (sketch) | Output | Errors |
|---|---|---|---|
| `sales.unitTypes.list` | `{ projectId }` + pagination (≤ 30) | `paginated({ id, name, kind, bedrooms, sizeSqm, unitCount })` | NOT_FOUND (project) |
| `sales.unitTypes.create` | `{ projectId, name, kind, bedrooms?, sizeSqm }` | type | CONFLICT `type_name_taken`, `project_archived`, `entity_archived`; BAD_REQUEST `too_many_types` |
| `sales.unitTypes.update` | `{ id, name?, kind?, bedrooms?, sizeSqm? }` | type | NOT_FOUND; CONFLICT `type_name_taken` |
| `sales.unitTypes.remove` | `{ id }` | `void` | CONFLICT `type_in_use` ("3-bed terrace has 40 units. It can't be removed.") |
| `sales.units.preview` | `{ projectId, rows: { blockName?, from, to?, typeId? \| newTypeKey?, sizeSqm? }[] ≤ 20, newTypes?: { key, name, kind, bedrooms?, sizeSqm }[] ≤ 10 }` | `{ items[] { number, blockName, typeName, sizeSqm, listPrice\|null, result: 'new'\|'exists' }, newCount, existsCount, totalSqm, newBlocks[] }` | BAD_REQUEST `range_invalid` ("From and To need the same start and a number at the end, like A-01 and A-20."), `too_many_units` ("Add up to 500 units at a time."), `duplicate_in_run` ("A-05 is in two rows."); CONFLICT `type_name_taken` |
| `sales.units.bulkCreate` | same as preview | `{ created, skipped: string[], projectUnits }` | as preview, plus `project_archived`, `entity_archived`, `too_many_areas` |
| `sales.units.grid` | `{ projectId, typeId?, status?: 'available'\|'reserved'\|'sold'\|'not_released'\|'blocked'\|'no_price' }` + pagination | `unitGrid` | NOT_FOUND |
| `sales.units.list` | `paginationInput.extend({ projectId?, entityId?, q? ≤ 40, typeId?, status?: …\|'archived', sort: 'number'\|'price'\|'status'\|'updated', dir })` (also ⌘K search, pageSize 5) | `paginated(unitRow).extend({ counts })` | – (out-of-scope ids give an empty list) |
| `sales.units.get` | `{ id }` | `unitDetail` | NOT_FOUND |
| `sales.units.update` | `{ id, expectedVersion, number?, blockName? \| null, typeId?, sizeSqm?, notes? }` | `unitDetail` | CONFLICT `stale` (names who), `number_taken`, `has_sale`, `project_archived`, `entity_archived` |
| `sales.units.setReleased` | `{ ids: id[] 1..500, released: boolean }` (one project) | `{ changed: id[], unchanged: id[], refused: { id, number, reason }[] }` | NOT_FOUND (any id outside scope; nothing changes); BAD_REQUEST `mixed_projects` |
| `sales.units.archive` / `restore` | `{ id }` (idempotent, Undo-safe) | `unitRow` | CONFLICT `has_sale` ("A-14 has a sale. Only available or unreleased units can be archived."), `number_taken` (restore) |
| `sales.units.activity` | `{ id, page, pageSize }` | `paginated(timelineEvent)` | NOT_FOUND |
| `sales.priceLists.list` | `{ projectId }` + pagination | `paginated({ id, name, status, phase, effectiveFrom, waiting, lastDecision, approvedAt })` | NOT_FOUND |
| `sales.priceLists.overview` | `{ projectId }` | `{ columns[] (latest superseded, current, each scheduled, the draft) { id, name, phase\|'draft', effectiveFrom, waiting }, rows[] { type, unitCount, prices: (money\|null)[], change\|null }, unitPrices[], charges by column }` | NOT_FOUND |
| `sales.priceLists.get` | `{ id }` | `priceListDetail` | NOT_FOUND |
| `sales.priceLists.create` | `{ projectId, name, effectiveFrom, note?, prices: { typeId, price }[], unitPrices: { unitId, price }[] ≤ 500, charges: { name, basis, amount?, percent?, due }[] ≤ 10 }` | `priceListDetail` | CONFLICT `draft_exists` ("Phase 3 prices is already a draft for this project. Open it."), `date_taken`; BAD_REQUEST `past_date` |
| `sales.priceLists.update` | `{ id, expectedVersion, …create fields }` (full replace of prices and charges) | `priceListDetail` | CONFLICT `stale`, `waiting_for_approval`, `prices_locked` ("Approved prices don't change. Schedule the next phase instead."), `date_taken`; BAD_REQUEST `past_date` |
| `sales.priceLists.remove` | `{ id }` (draft, not waiting) | `void` | CONFLICT `waiting_for_approval`, `prices_locked` |
| `sales.priceLists.send` | `{ id, expectedVersion, reason? ≤ 500 }` | `{ outcome: 'approved'\|'waiting', list: priceListDetail }` | CONFLICT `stale`, `waiting_for_approval`, `date_taken`, `no_approver` (engine); BAD_REQUEST `past_date`, `no_prices` |
| `sales.settings.get` | `{}` | `{ discountLimitPercent, version }` | – |
| `sales.settings.update` | `{ expectedVersion, discountLimitPercent }` | same | CONFLICT `stale`; FORBIDDEN (not every company) |
| `sales.home` | `{ entityId?, projectId? }` | `salesHome` (§7) | – (outside scope gives empty parts) |

**Changes to other contracts:**
- `projects.get` → `projectDetail.units: { total, sold } | null`. Null unless `sales` is available, the viewer has `sales.view` and the project has units.
- `projects.parcels.unlink`: CONFLICT `parcel_blocks_units`, "Plot 22 has an active caveat. Clear it before unlinking it from a project with units."
- `projects.update`: CONFLICT `area_has_units`.
- `land.home` → `encumbrances.unitsBlocked: { count, value: money, unpriced } | null`. Null unless `sales` is available and the viewer has `sales.view`.
- `common/errors.ts` adds:
  - CONFLICT `type_name_taken`, `type_in_use`, `number_taken`, `has_sale`, `draft_exists`, `date_taken`, `prices_locked`, `parcel_blocks_units`, `area_has_units`;
  - BAD_REQUEST `range_invalid`, `too_many_units`, `too_many_types`, `too_many_areas`, `duplicate_in_run`, `past_date`, `no_prices`, `mixed_projects`;
  - `stale`, `waiting_for_approval`, `project_archived`, `entity_archived` already exist.
- `ChecklistItemKey` gains `first_units`. `PARCEL_STATUSES` drops `in_development` and `sold_out` (§3).

**Shared pure functions** (`packages/shared/src/sales/`, all Decimal, no floats):
- `expandUnitRange(from, to?)`: same non-digit prefix, the width of `from`'s digits, `to ≥ from`.
- `normaliseUnitNumber`.
- `raiseBy(price, percent, roundTo)`.
- `chargeAmount(charge, price)`.
- `listPhase` / `currentList(lists, today)`.
- `priceChangePercent` (one decimal place, "+8.2%").

---

## 5. Permissions

| Procedure | Module × action ("Only … can ___") | Default roles |
|---|---|---|
| `unitTypes.list`, `units.grid`, `units.list`, `units.get`, `units.activity`, `priceLists.list`, `overview`, `get`, `settings.get`, `home` | sales.view ("see units and prices") | Owner, Admin, Sales, Finance, Land & legal, PM, Facility, Viewer |
| `unitTypes.create`, `units.preview`, `units.bulkCreate` | sales.create ("add units") | Owner, Admin, Sales |
| `unitTypes.update`, `unitTypes.remove`, `units.update`, `units.setReleased`, `priceLists.create`, `update`, `remove`, `send` | sales.edit ("edit units" / "change price lists") | Owner, Admin, Sales |
| `units.archive`, `units.restore` | sales.delete ("archive units") | Owner, Admin |
| Approving *Change a price list* | sales.approve, named in the rule's step (engine) | Finance (default rule); Owner and Admin when a rule names them |
| `settings.update` | settings.edit + `requireAllEntities` | Owner, Admin |

- **Scope:**
  - Every Sales read and write joins `projects` and applies `projectScope(ctx)`, so company limits and project limits (decision 0030) both apply.
  - A unit, type or list outside it is NOT_FOUND.
  - `entityId` and `projectId` inputs are intersected with it (decision 0014).
  - Funmi (admin limited to Parkview) sees only Parkview's units. Halima (limited to Victoria Gardens Phase 2) sees only its units, if her role views Sales.
- **Blocks on hidden parcels:** the type only, never the parcel's name, reference or id (Projects plan risk 13).
- **Bulk create's areas:** the new-area write uses Sales' create permission, not projects.edit. It is a side effect of adding units, bounded by Projects' area rules and audited as a project change (question 4).
- **`projects.parcels.unlink`** keeps projects.edit and land.view. The new refusal applies whether or not `sales` is available (question 8): units existing is the fact that matters.
- **Maker-checker:** *Change a price list*. Units, types and settings are reversible and audited (spec).
- **Tests:** `permissions-matrix.test.ts`: every procedure × nine roles, plus Funmi and Halima.

---

## 6. Audit and approvals

**Audit actions** (`packages/shared/src/audit/actions.ts`; labels in a new `audit/sales-labels.ts`, re-exported by `labels.ts`; `labels.test.ts` fails on a missing label):
- **Target project** `{ type: 'project', id, label }`, so it shows in the project's Activity with sentences added to `projects-activity.ts`:
  - `sales.unit_type.created`, `.updated`, `.removed`;
  - `sales.units.created`, once per run, with `{ count, first, last, blocks, typeNames }`.
  - Project Activity hides `sales.*` events from viewers without sales.view.
- **Target unit** `{ type: 'unit', label: 'A-14 · Victoria Gardens Phase 2' }`: `sales.unit.updated` (before and after per field), `.released`, `.held_back`, `.archived`, `.restored`.
- **Target price list:**
  - `sales.price_list.created`, `.updated`, `.deleted`, `.sent` (with the reason);
  - `.approved`, with `approvalMetadata(meta)` (approvers in order, request id) and, when moved, `effectiveFrom` before and after.
- **Target organization:** `sales.settings.updated`.
- **Rejection:** the spec's `sales.price_list.rejected` is the engine's own rejection event on the request. The plug-in contract has no actor-bearing hook for it, and `released()` has no decider (question 2).
- **Metadata always carries** `projectId` and `entityId`. No buyer data exists yet.

**Approval plug-in `sales.price_list.approve`:**
- **Catalog entry** (`packages/shared/src/approvals/catalog.ts`):
  - `module 'sales'`, `feature 'sales'`;
  - label *Change a price list*, doing *Changing a price list*, chip *Prices*;
  - `hasAmount false`, `irreversible false`, `whenNoApprover 'refuse'`, `whenNoRule 'run'`;
  - `extraCondition 'Not whoever drafted or changed it'`, `rulesFrom null`;
  - `approveLabel: s => \`Approve ${s.recordLabel}\`` ("Approve Phase 3 prices");
  - `defaults: [{ minAmount: null, steps: [['finance']] }]`.
- **Plug-in** (`modules/sales/price-list.approvals.ts`):
  - `permission` sales.edit;
  - `payload { priceListId, projectId, version }`;
  - `subject { type: 'price_list', id }`.
  - `describe`:
    - title "Phase 3 prices · Victoria Gardens Phase 2", record link `/sales/price-lists?project=…&list=…`;
    - changes: "From 1 Feb 2027"; one line per type ("3-bed terrace ₦85,000,000 → ₦92,000,000 · +8.2%", or "new"); per-unit prices; charges; "Reprices 31 available units";
    - the project's company and project.
  - `excluded`: the drafter and everyone who changed the draft (from `created_by_user_id` and `sales.price_list.updated` events), "Drafted or changed these prices".
  - `appliesTo`: the list's project, read from the record (security M4).
- **`execute` → `applyPriceListApproval`** (`price-list-approve.ts`):
  1. `loadProject(lock)`, then the list `FOR UPDATE`;
  2. StaleError unless it is still `draft` at the same version and the maker still has sales.edit;
  3. `effective_from = greatest(effective_from, lagosToday)`; StaleError "Phase 2 prices already start on {date}" when that date is taken (the unique index backs it up);
  4. set `approved`, basis, request and `approved_at`, and audit `sales.price_list.approved`.
- **Service:** `send` locks the project and the list, validates, audits `.sent`, then `requestOrRun`. The router sends the engine's emails after commit (`sendAll`).
- **Lock order:** organization (engine), request, project, list. This matches PO approvals, so there are no crossings.
- **Registered** in `apps/api/src/approvals/registry.ts`.
- **Web:** **Send for approval** opens the shared *Send for approval* sheet (`features/approvals/send/send-for-approval-sheet.tsx`) when `approvals.preview` says a rule applies. The draft then shows `WaitingForApproval` with **Cancel request**.

---

## 7. Role homes, checklist, ⌘K

**One Home read:** `sales.home({ entityId?, projectId? })` follows `?entity=` and `?project=`, with p95 ≤ 200 ms. It is two grouped queries (counts and values per project with the current-list fragment, and the blocks) plus `projectBlocks`:
```
salesHome = {
  unitsAvailable: { count, value, unpriced, byProject: { id, name, count, value }[] (top 3) },
  availability: { projectId, name, available, reserved, sold, notReleased, blocked, total }[] (≤ 8, more → Units)
}
```

| Part | Who | Slice 1 content |
|---|---|---|
| **Units available** tile (Sales home tile 2, `live: 'sales_units_available'`) | role `sales` (and custom roles whose set includes it) | "60 · ₦5.4bn" · "Victoria Gardens Ph 2 60 · Lekki Pearl 12". Available, not archived and **not blocked**; the value sums units with a list price, plus "3 without a price" (question 7). None: "No units yet" → **Add units** (with sales.create). Opens Sales → Units. |
| **Availability** panel (Sales home) | role `sales` with sales.view | Per project: a stacked bar (available, reserved, sold, not released, blocked), counts, the name links to the grid. Empty: "No units yet" → **Add units**. |
| Land & legal **Encumbrances blocking sales** tile | `land_legal` (existing tile) | Adds the line "24 units · ₦600m" = available units on blocked land in view. Absent while `unitsBlocked` is null. Rendered inside the land chunk (`encumbrances-tile.tsx`), so no new chunk. |

**Sales role KPI set** (`features/shell/home-kpis.ts`) becomes the spec's: *Sold this month*, *Units available* (live), *Offers waiting*, *Overdue*. The other three stay "—" until slices 3 and 6. `LiveKpi` adds `'sales_units_available'`, plus `showsSalesSection(access)` and `needsSalesHome(access)`.

**Loading, adding nothing to Home's entry beyond the door:**
- `home-doors.tsx#LOADERS` adds `sales: () => import('@/features/sales/home/sales-home')`. The chunk exports `HomeTile` and `HomeSection`.
- Home's loader (`routes/_app/_shell/index.tsx`) calls `loadHomeChunk('sales')` and `void import('@/features/sales/home/sales-home-prefetch')` for `needsSalesHome`, the land and projects pattern.
- Skeletons hold the space (CLS 0). A failed chunk falls back to the plain "—" tile.

**Budget:**
- Today: 195.3 of 199.8 KB. The entry gains:
  - the door (≈ 0.05 KB);
  - KPI labels (≈ 0.1);
  - five route definitions (`/sales` layout, `/sales/units`, `/sales/units/$unitId`, `/sales/price-lists`, `/settings/sales`, ≈ 0.4);
  - two hand-written search parsers (`features/sales/units/units-search.ts`, `features/sales/prices/price-lists-search.ts`, ≈ 0.4).
- **Target ≤ +1.0 KB (≤ 196.3).** PR 2 reports the before and after numbers. Over 199.8 blocks the merge.
- `bundle-check.mjs` FORBIDDEN adds `features/sales/`; ALLOWED adds those two parsers exactly.
- **Chunk budgets (gzip):**
  - Units route ≤ 45 KB (grid, list, sheet frame);
  - unit detail ≤ 30 KB;
  - price lists route ≤ 40 KB;
  - add-units sheet ≤ 20 KB (lazy, preloaded on intent);
  - price-list sheet ≤ 20 KB (lazy);
  - unit edit sheet ≤ 10 KB;
  - project Units tab: the grid module shared with the Units route (`project-units-tab-lazy.tsx`);
  - `sales-home` ≤ 10 KB;
  - `sales-commands` ≤ 4 KB.

**Setup checklist** (`apps/api/src/modules/checklist/items.ts`):
- The item is `first_units`, feature `sales`, visible to viewers with sales.create, and only once a project exists in scope. A new optional `relevant(facts)` on `ChecklistEntry` lets it hide until the step is actionable.
- Label "Add units to {firstProjectName}", action **Add units** → `/sales/units?project=<id>&sheet=add`.
- It is done when any unit exists in `projectScope` (detail "60 units in Victoria Gardens Phase 2").
- New facts in `checklist.service.ts#loadFacts`: `unitCount`, `firstUnitsProject`. Both are scope-limited, one query.

**⌘K** (`features/sales/sales-commands.tsx`, loaded with the palette from `command-results.tsx`):
- "Go to Units", "Add units" (sales.create), "New price list" (sales.edit);
- unit search "A-14 · Victoria Gardens Phase 2" on `units.list({ q, pageSize: 5 })` (≥ 2 characters, debounced 200 ms);
- on a project page: "Add units to this project".

---

## 8. Web

**Routes** (`apps/web/src/routes/_app/_shell/`):
- **`sales.tsx`** becomes the layout (`moduleGuard('sales')`, tabs **Units** · **Price lists**; Buyers and Subscriptions arrive in slices 2–3), replacing `ComingSoonPage`. `sales/index.tsx` redirects to `/sales/units`.
- **`sales/units.tsx`:**
  - `staticData.projectFilter = true`;
  - `validateSearch: validateUnitsSearch`: `view=list`, `type`, `status`, `q`, `sort`, `dir`, `page`, `unit=<id>` (sheet), `sheet=add|edit|types`;
  - lazy loader.
- **`sales/units_.$unitId.tsx`:** unit detail (no search params beyond the shell's).
- **`sales/price-lists.tsx`:** `projectFilter`, `validatePriceListsSearch` (`list=<id>`, `sheet=new|next|edit`).
- **`settings/sales.tsx`:** Sales settings (orgWide).
- **`projects/$projectId.tsx`:** `project-search.ts` adds the tab `units`.

**Screens**

| Screen | Board | Build from |
|---|---|---|
| Unit availability grid (Sales → Units, Grid) | Sales, SalesMobile (approved) | `PageHeader` "Units", subtitle "Victoria Gardens Phase 2 · 60 units · 0 sold · 0 reserved · 60 available", **Add units**; view toggle Grid / List; `FilterChips` Type, Status; a legend with counts; Land's rose banner (reuse `features/projects/detail/banner-words.ts`) and "Link the land … before selling" when `needsParcel`. Tiles grouped by block (CSS grid, `content-visibility: auto` per block, no virtualisation up to 300): number, status label in words (never colour alone), list price or "No price"; blocked tiles slate with a rose line and a lock. **All projects:** per-project availability cards (the Home panel component) to pick one, which sets `?project=` (question 12). 375 px: four tiles a row, 44 px targets. |
| Unit sheet (`?unit=<id>`) | Sales (aside) | "Unit A-14 · Available", "3-bed terrace · 180 m² · Block A", "List price ₦85,000,000.00" (or "No price on Phase 2 prices"), the block line with **View parcel** (with land.view), **Release for sale** / **Hold back** (Undo toast), **Edit**, ⋯ Archive, **Open unit**. Start subscription and Reserve are hidden until slice 3. Full screen on phones. |
| Units list (List view) | Units (+Mobile) (approved) | `DataTable`: Unit (number, type · size) · Project (under All projects) · Block · Price · Status. Server pagination 50, sort, `SearchField` "Search units", row multi-select → **Release** / **Hold back** (refusals listed in the toast's detail). Buyer · plan and Paid columns come in slice 3 / payments. Cards on phones. Empty: "No units yet. Units are what you sell: plots, houses, flats or shops, each with a price." → **Add units**. Filtered: "No units match these filters." → **Clear filters**. |
| Unit detail | UnitDetail (+Mobile) (approved) | Header "Unit A-14" with status badge; facts (type, size, block, project, list price, current list); **Price history** (each approved list: name, from, price, phase); **Activity** (`TimelineItem`). Payments, documents, buyer, *Open on site plan* and *Transfer* are hidden (spec departures). |
| Add units sheet (bulk) | BulkCreateUnits (+Mobile) (approved) | `SheetFrame`, three steps (Describe · Preview · Create). Rows: Block (combobox of the project's areas or a new name), From, To, Type (**New type** inline: name, kind, bedrooms, size), Size (m², from the type); **Add row**; "Nothing is created until you confirm." **Preview** calls `units.preview`: a table with New / "Exists · skipped", totals (count, m², value at current prices), "New block: Block D". **Create 60 units** → toast; the grid refreshes. No per-row price or status (question 6). Input kept on error. Unsaved changes ask. Writes are off offline. |
| Edit unit sheet | Main (edit side sheet) (approved) | Number, Block, Type, Size, Notes; stale message with **Check the latest**. |
| Unit types (`?sheet=types`) | – (`pattern`) | List with unit counts; edit; remove when unused (refusal in place). |
| Price lists page | PriceList (+Mobile) (approved) | `PageHeader` "Price lists", subtitle "Victoria Gardens Phase 2 · Phase 2 prices · current from 1 Nov 2026"; **New price list**, **Schedule next phase**. Matrix: Unit type (units) × columns (superseded, Current, Scheduled, Draft with "Waiting for approval by Finance" or "Rejected by …: comment"), Change % on the last column; per-unit prices below; charges per list ("Legal fee · 5% · with the deposit"); "A signed price never changes." On phones each list is a card. |
| Price list sheet (`?sheet=new\|next\|edit&list=`) | PriceList (schedule modal) | Name, Effective from (Lagos today minimum), price per type (`MoneyInput`), per-unit prices (unit picker), charges (≤ 10), note. *Schedule next phase*: **Raise by** %, **Round to** (₦100,000 / ₦1,000,000) pre-fills from the current list with the change shown per row. Missing-type warnings in place. **Save draft**; **Send for approval** opens the shared sheet with *Why?*. Approved lists open read-only with "Approved prices don't change. Schedule the next phase instead." **Delete draft** with `ConfirmDialog`. |
| Units tab on project | – (`pattern`, new SCREENS row) | Lazy; the same grid for the project, **Add units**, a "Price lists" link, Land's banner. Shown when `sales` is available and the viewer has sales.view. The project header shows "Units 60" instead of planned units once units exist. |
| Sales settings | – (`pattern`; the SCREENS row "Fee and sales defaults" renamed) | `/settings/sales`: "Discount limit" (%) with "Discounts up to this need no approval. Used when subscriptions arrive." **Save**. Owner and Admin with every company; read-only otherwise. |
| Home parts | HomeSales (+Mobile), HomeLand | `StatCard` tile; the *Availability* panel in the `home-panel.tsx` frame; the Land tile line. |
| Approval detail | Approvals | Generic: the engine's `changes` render as is. |

**Reused:**
- `PageHeader`, `FilterChips`, `SearchField`, `StatusBadge`, `EmptyState`, `ConfirmDialog`, `UnsavedChangesDialog`, `NativeSelect`, `MoneyInput` (`components/money-input.tsx`), `TimelineItem`, `StatCard`, `HomeQueue`;
- `SheetFrame` (`features/team/sheet-frame.tsx`), `useOverlayHistory`, `lib/connection.ts`;
- `send-for-approval-sheet.tsx`, `waiting-for-approval.tsx`, projects' `banner-words.ts`, `todayInLagos`, `uuidParam` / `oneOf` (`lib/search-params`);
- the `detail-sheets-lazy.tsx` / `site-tabs-lazy.tsx` preload-on-intent pattern.

**Unit status colours** (DESIGN-NOTES): Available violet outline, Reserved amber, Sold blue (emerald or rose from payments later), Not released slate, Blocked slate tile with a rose line and a lock, No price muted with text. Status words are always written on the tile.

**States:** content-sized skeletons; inline errors with **Try again**; offline reads from cache with writes off ("You're offline. …"); 375 px with no sideways scroll; dark mode on tokens; axe in light and dark.

---

## 9. Seed (golden thread), `apps/api/src/db/seed-sales.ts` + `seed-sales-data.ts`

- **How it runs:** called from `seed.ts` after `seed-projects.ts`, through the real services as Grace Umeh (`bulkCreate`, `create`, `send`) and Aisha (engine `decide`), so audit, approvals and guards are what the app writes. It is idempotent: it skips a project that already has units.
- **Dates are relative to the seed day** (question 11). The services refuse past effective dates, and the spec's fixed 1 Nov 2026 / 1 Feb 2027 would break once those days pass.

| Project | Units | Prices |
|---|---|---|
| **Victoria Gardens Phase 2** | Blocks A–C (existing areas): A-01–A-20 and B-01–B-20 *3-bed terrace* (house, 3 bed, 180 m²); C-01–C-20 *4-bed terrace* (house, 4 bed, 220 m²) = 60 | **Phase 2 prices** from the seed day, sent by Grace and approved by Aisha: 3-bed ₦85,000,000, 4-bed ₦98,000,000, A-01 ₦90,000,000; legal fee 5% with the deposit. **Phase 3 prices** from +56 days (Schedule next phase +8%, ₦1m: ₦92,000,000 and ₦106,000,000; A-01 ₦97,000,000), sent and **waiting for Aisha**. |
| **Parkview Residences** | Block B: B-01–B-12 *3-bed flat* (flat, 3 bed, 142 m²) | Current: ₦82,320,000 |
| **Lekki Pearl** | Block C: C-01–C-12 *3-bed semi-detached* (house, 3 bed, 240 m²); caveat on P-0012 cleared, so they sell | Current: ₦72,000,000 |
| **Abuja Heights** (on P-0018, active caveat) | Block A: AH-01–AH-24 *plot* (600 m²) | Current: ₦25,000,000. All 24 tiles show "Blocked · caveat" |

- **Results:**
  - Land & legal tile "24 units · ₦600m". The spec's "48 units · ₦4.1bn" is board art.
  - Grace's *Units available* "84 · ₦7.3bn" (Abuja Heights excluded as blocked).
  - Sales settings are left at the default 5%.
- **Assumptions to verify in PR 1:**
  - the seed organization gets the default price-list rule (`seedDefaultRules` at sign-up, or 0047 when seeded before migrating);
  - Aisha has two-step for approving.
- `seed-sales.test.ts` asserts the counts, the current and scheduled lists, the waiting request and the blocked tiles. `e2e-fixtures.ts` gains a `sales` command that creates an empty "E2E Gardens" project with areas, so J-SAL-01's e2e never clashes with seed units.
- Slices 2–3 seed Adaeze, Chidi, Ifeoma, Tunde and Bola's discount on top of these units.

---

## 10. File-by-file change list, in build order

**PR 1: Sales API, land and projects touchpoints, parcel-status code retirement, seed (no screens)**
- Docs:
  - `docs/decisions/0040-list-prices-from-dated-approved-price-lists.md` and its `README.md` row (already written with this plan; mark it built).
- `packages/shared/src/sales/`:
  - `catalog.ts`: kinds, statuses, labels, colours, limits `MAX_UNITS_PER_RUN = 500`, `MAX_TYPES = 30`, `MAX_CHARGES = 10`, `ROUND_TO`;
  - `units.ts` (+ test): ranges, numbers;
  - `prices.ts` (+ test): `raiseBy`, `chargeAmount`, `listPhase`, `currentList`, `priceChangePercent`;
  - `schema.ts` (+ test), `contract.ts`, `index.ts`.
- `packages/shared/src/index.ts`, `contract.ts` (register `sales`).
- Other shared files:
  - `common/errors.ts`;
  - `approvals/catalog.ts` (+ `catalog.test.ts`);
  - `audit/actions.ts`, `labels.ts`, new `audit/sales-labels.ts`, `projects-activity.ts` (units and types sentences);
  - `team/schema.ts` (`first_units`);
  - `projects/schema.ts` (`projectDetail.units`);
  - `land/catalog.ts`, `land/status.ts`, `land/land.test.ts`, `land/schema.ts` (`unitsBlocked`; status values retired).
- `apps/api/src/db/schema/sales.ts`, `index.ts`; `land.ts` (`RETIRED_PARCEL_STATUSES` kept in the enum, `$type<ParcelStatus>()`).
- `apps/api/drizzle/0046_sales.sql`, `0047_sales_guards.sql`, `meta/`; `apps/api/src/lib/errors.ts` (`GuardName`).
- `apps/api/src/modules/sales/`:
  - `sales-access.ts`: `unitScope` join on `projectScope`, `loadUnit({ lock })`, `loadPriceList({ lock })`, `assertSalesWritable`, `staleConflict` / `lastChangedBy` for unit and list events, targets;
  - `price-sql.ts`: `currentListSql(today)`, `listPriceColumns` (+ parity test with shared `currentList`);
  - `unit-blocks.ts` (+ test): `projectBlocks`, `needsParcel`;
  - `areas.ts`: `ensureAreas(tx, ctx, project, names)`, which bumps `projects.version` and audits;
  - `unit-types.service.ts` (+ test);
  - `units-create.service.ts` (+ test): preview, bulkCreate (`insert … on conflict do nothing` on the number index under the project lock);
  - `units-read.ts`: grid, list, get;
  - `units.service.ts` (+ test): update, setReleased, archive, restore;
  - `unit-activity.service.ts` (+ test);
  - `price-lists.service.ts` (+ test): create, update, remove, send;
  - `price-lists-read.ts`: list, overview, get, waiting and lastDecision (as `po-read.ts`);
  - `price-list-approve.ts`, `price-list.approvals.ts` (+ `price-list.approvals.test.ts`);
  - `sales-settings.service.ts` (+ test);
  - `sales-home.service.ts` (+ test);
  - `project-units.ts`: schema-only imports, so Projects and Land import it without a cycle: `unitCounts`, `areaHasUnits`, `projectHasUnits`, `unitsOnBlockedParcels`;
  - `sales.router.ts`;
  - `sales.test-world.ts`, `sales.guards.test.ts`, `sales.concurrency.test.ts`, `sales.scope.test.ts`.
- `apps/api/src/approvals/registry.ts`; `apps/api/src/router.ts`.
- `apps/api/src/modules/projects/`:
  - `project-parcels.service.ts` (`unlinkParcel` refusal);
  - `project-changes.service.ts` (`applyAreas` refusal);
  - `project-read.ts` (`units`);
  - `project-activity.service.ts` (hide `sales.*` without sales.view);
  - tests.
- `apps/api/src/modules/land/`:
  - `land-home.service.ts` (status list positive: `in ('prospect','under_acquisition','acquired')`);
  - `land-home-encumbrances.ts` (`unitsBlocked`);
  - `parcel-changes.service.ts` (`SET_ELSEWHERE` gone);
  - tests (`parcel-changes.service.test.ts`, `title-stages.service.test.ts` drop the retired values).
- `apps/api/src/platform/usage.ts` (`FEATURE_RECORD_COUNTERS.sales`: live units).
- `apps/api/src/modules/checklist/items.ts`, `checklist.service.ts` (+ test).
- `apps/api/src/test/factories.ts` (`createUnitType`, `createUnits`, `createPriceList`), `isolation.test.ts`, `permissions-matrix.test.ts`, `e2e-fixtures.ts`.
- `apps/api/src/db/seed.ts`, `seed-sales.ts`, `seed-sales-data.ts`, `seed-sales.test.ts`.
- `apps/web/src/features/land/parcel-sheet/parcel-form.tsx`, `features/land/land-words.ts` (retired values; needed for typecheck).
- `docs/DOMAIN.md`, `docs/ARCHITECTURE.md` (`modules/sales`, the price fragment, the project seams).

**PR 2: Sales web, home parts, Units tab, settings, ⌘K, the enum drop, e2e, docs**
- `apps/web/src/features/shell/home-doors.tsx` (`sales` loader), `home-kpis.ts` (+ test), `home-page.tsx`; `routes/_app/_shell/index.tsx`.
- `apps/web/src/features/sales/`:
  - `units/`: `units-search.ts` (+ test), `units-queries.ts`, `units-page.tsx`, `unit-grid.tsx` (+ test), `unit-tile.tsx`, `unit-legend.tsx`, `units-table.tsx`, `units-cards.tsx`, `units-toolbar.tsx`, `units-states.tsx`, `project-picker-cards.tsx`, `unit-words.ts` (+ test), `use-release.ts`;
  - `unit/`: `unit-sheet.tsx` (+ test), `unit-sheet-lazy.tsx`, `unit-page.tsx`, `unit-facts.tsx`, `price-history.tsx`, `unit-activity.tsx`, `edit-unit-sheet.tsx` (+ test), `unit-types-sheet.tsx`;
  - `bulk/`: `add-units-sheet.tsx` (+ test), `add-units-lazy.tsx`, `add-units-values.ts` (+ test), `new-type-fields.tsx`, `preview-table.tsx`;
  - `prices/`: `price-lists-search.ts` (+ test), `price-lists-page.tsx`, `price-matrix.tsx` (+ test), `price-list-sheet.tsx` (+ test), `price-list-lazy.tsx`, `price-list-values.ts` (+ test), `charges-fields.tsx`, `price-words.ts` (+ test);
  - `settings/sales-settings-page.tsx`;
  - `home/`: `sales-home.ts`, `sales-home-prefetch.ts`, `units-available-tile.tsx`, `availability-panel.tsx`, `sales-home-words.ts` (+ test);
  - `project-units-tab.tsx`, `project-units-tab-lazy.tsx`;
  - `sales-commands.tsx`.
- `apps/web/src/features/land/home/encumbrances-tile.tsx`, `land-home-words.ts` (+ test): the units line.
- `apps/web/src/features/projects/detail/project-search.ts` (+ test), `project-tabs.tsx`, `project-page.tsx`, `project-facts.tsx` (Units fact).
- Checklist: `apps/web/src/features/checklist/` (item `first_units`).
- `apps/web/src/features/shell/command-results.tsx`.
- Routes: `apps/web/src/routes/_app/_shell/sales.tsx`, new `sales/index.tsx`, `sales/units.tsx`, `sales/units_.$unitId.tsx`, `sales/price-lists.tsx`, `settings/sales.tsx`; settings index link.
- `apps/web/scripts/bundle-check.mjs` (FORBIDDEN, ALLOWED).
- `apps/api/src/db/schema/land.ts` (`RETIRED_PARCEL_STATUSES` removed), `apps/api/drizzle/0048_parcel_status_retire.sql`, `meta/`, `apps/api/src/db/parcel-status-retire.migration.test.ts`.
- `apps/web/e2e/sales/units-and-prices.spec.ts`, `price-approval.spec.ts`, `accessibility.spec.ts`; `e2e/support/sales.ts`; `e2e/home/` (Sales tile, Land line); `e2e/projects/` (Units tab, unlink refusal).
- Docs (§12).

---

## 11. Tests

**Shared:**
- `expandUnitRange`: A-01..A-20 (20, widths kept); 1..9 and 01..10; `to` < `from`; prefixes differ; `/` numbers ("12/3"); a single unit; 501 refused.
- `raiseBy`: the seed figures; half-up at exactly ₦500,000; 0%; ₦100,000 rounding; Decimal only (a float regression case).
- `chargeAmount`: 5% of ₦85,000,000 = ₦4,250,000.00; a fixed charge.
- `listPhase`: current, scheduled, superseded around today; the latest wins; a list approved today; no approved list.
- `priceChangePercent`: "+8.2%", "new".
- Schema copy: number pattern, past date, ≤ 10 charges, percent bounds.

**Services (real Postgres, `withRollback`):**
- **Bulk create:**
  - 60 in one transaction as `available` with block, type and size;
  - `sales.units.created` once with the count;
  - inline types and new blocks in the same transaction (a bad row rolls back everything);
  - clashes in any case skipped and unchanged;
  - 501 refused;
  - duplicates across rows refused;
  - a new block bumps `projects.version` and a stale `projects.update` then names Grace;
  - an archived project or company is refused (service and trigger).
- **Units:**
  - edit with a stale version names who;
  - number taken (archived included);
  - hold back and archive refused for `reserved` / `subscribed` (rows set by factory);
  - Release / Hold back Undo round trip;
  - `setReleased` across projects refused;
  - archive and restore idempotent.
- **Prices:**
  - list price = unit override, else type, else null;
  - **SQL/TS parity** on fixtures across days, including 23:30 UTC (already tomorrow in Lagos);
  - a type without a price shows "No price" and is in `missingTypes`.
- **Price lists:**
  - one draft per project;
  - past date and taken date refused at create, update and send;
  - edits refused while waiting (`waiting_for_approval`) and once approved (`prices_locked`, service and trigger);
  - delete a draft;
  - Schedule next phase values equal shared.
- **Approvals** (`price-list.approvals.test.ts`, through the real service):
  - no rule runs at once (`approval_basis 'no_rule'`);
  - the default rule waits and changes nothing;
  - the last approval approves, and `.approved` names the approvers;
  - an edit before approval expires the request (stale version);
  - approval after the effective date moves it to today;
  - a date taken meanwhile expires it with the reason;
  - the drafter, editors and maker can't approve;
  - no Finance member → `no_approver` refusal;
  - a direct `update set status='approved'` is refused by the trigger.
- **Block:** a caveat on P-0018 shows on the grid, list and sheet with Sales' rows untouched; clearing through the engine removes it with no Sales writes (row counts and `updated_at`); a hidden parcel gives the type only; `needsParcel` with Land on and off.
- **Projects touchpoints:**
  - unlink a blocked parcel from a project with units → `parcel_blocks_units`; allowed without units, when not blocked, and with `sales` unavailable but units present still refused (question 8);
  - removing an area with live units → `area_has_units`;
  - `projectDetail.units` per access.
- **Land:** `unitsBlocked` per entity filter, with and without sales.view and the feature; the land-home pipeline is unchanged after the status change (snapshot of counts before and after).
- **Home:** tile and panel per entity and project; blocked excluded; unpriced counted; Funmi sees only Parkview; Halima only her project.
- **Settings:** non-all-company admin refused; stale.
- **Checklist:** `first_units` hidden without a project, without the feature, or without sales.create; done from data.

**Guards (`sales.guards.test.ts`):** every trigger in 0047: writes under an archived project or company for each table, approved lists frozen (including children), approval outside the engine, unit delete, immutable columns, TRUNCATE.

**Concurrency (`sales.concurrency.test.ts`):**
- two bulk creates with overlapping numbers: the union, no duplicates, each reports its skips;
- `send` vs `update` of the same draft: one is stale;
- two approvers on one request: one approves, the other is told (two lists can't race for a date: a project has one draft; a date taken meanwhile is covered in the approvals test);
- unlink of a blocked parcel vs bulk create on the same project: both orders, the loser gets its refusal (project lock first in both);
- a Projects area edit vs bulk create adding a block: the edit is stale.

**Cross-cutting:**
- `isolation.test.ts`: every id-taking procedure (type, unit, list, `projectId` on grid, preview, bulkCreate, create, overview; `home` with a foreign `projectId` or `entityId`; `approvals.preview` with a foreign `price_list` subject) gets NOT_FOUND or empty, with no writes.
- `permissions-matrix.test.ts`; `procedure-guard.test.ts` (automatic); `registry.test.ts` (the plug-in exists and has its test).
- Feature off: every procedure is NOT_FOUND, `projectDetail.units` and `unitsBlocked` are null, the checklist item is hidden.
- Migration tests: 0046 and 0047 from 0045; 0048 refuses with a planted retired value and converts cleanly without one.
- `EXPLAIN ANALYZE` for grid and list noted in PR 1; the grid response for 300 units ≤ 50 KB.

**Web unit:**
- the search parsers (unknown values dropped);
- tile words and colours per status (blocked, no price);
- add-units values (rows → preview input, new types);
- price-list values (raise and round, missing types, dirty state);
- the matrix columns and change %;
- the unit sheet buttons per `can`;
- `home-kpis` live mapping and `needsSalesHome`;
- the Land tile line.

**e2e (desktop and 375 px; axe light and dark):**
- `sales/units-and-prices.spec.ts` (J-SAL-01) on the fixture project:
  - Grace: Units tab → **Add units** → three rows with **New type** → Preview "60 units will be created" (plus a planted clash "Exists · skipped") → **Create 60 units** → toast; the grid shows "No price";
  - **New price list** → prices and a corner premium and a charge → **Send for approval** → *Why?* → toast "Sent to Finance for approval";
  - a second context as Aisha → Approvals → **Approve {name}**;
  - back as Grace: the list is current and tiles show prices; **Schedule next phase** +8% → ₦92,000,000 shown.
- `sales/price-approval.spec.ts`: rejection returns an editable draft with the comment; the approved list is read-only with the copy; a past date shows "Pick today or a later date."
- Blocked: Abuja Heights' grid shows "Blocked · caveat" tiles and the banner; Projects (Kunle) unlinking P-0018 from Abuja Heights shows the refusal.
- Hold back → Undo; archive (as owner); ⌘K "Add units"; Settings → Sales saves 5 → 7.
- Home: Grace's *Units available* tile and *Availability* panel; Ngozi's tile line.
- `pnpm bundle:check` in CI: ≤ 199.8 KB and no FORBIDDEN leak.
- Per the thorough-testing rule, the tester and ui-designer click every button on every new screen, not only the happy paths.

---

## 12. Docs in the same PRs

- **Decision 0040** (§2): written with this plan; PR 1 marks it built.
- **DOMAIN.md** (PR 1):
  - **Unit:** the number rule (archived included); block is an area created on the fly; size from the type; status moves for slice 1; archive and hold-back rules; *Blocked*, *No price*, *Needs a parcel* and *Sellable* worked out.
  - **Unit type:** limits; removable while unused.
  - **Price list:** stored `draft | approved`, "waiting" shown from the engine (as POs); one draft per project; a late approval takes the approval day; charges (fixed or %, with the deposit or the last instalment); Schedule next phase (raise by, round to).
  - **List price** (new term): unit override, else type, on the current list by Lagos date.
  - **Area:** "Sales may add one while adding units; removing one that units use is refused".
  - **Land parcel:** the "pending" `sold_out` note replaced by "statuses `prospect`, `under_acquisition`, `acquired`, `titled`"; `in_development` and `sold_out` retired (0048).
  - **Sales settings** (new term): the discount limit.
  - **Units available** (Home): its definition.
- **SCREENS.md §4** (PR 2), each with Status `built (slice 1)` and departures in CHANGES:
  - Unit availability grid (+ unit sheet);
  - Units list, unit detail (slice 1 parts);
  - Add / bulk-create units, edit unit (+ unit types `pattern` row);
  - Price lists;
  - Units tab on project detail;
  - the "Fee and sales defaults" row renamed **Settings → Sales** (discount limit built);
  - Home rows (Sales *Units available*, *Availability*, Land & legal line);
  - App shell (project filter on Sales pages).
- **CHANGES.md** (PR 2):
  - the spec's slice 1 departures;
  - plus: no per-row price or status in bulk create; no *Numbering pattern* field; no KPI strip on Units beyond Available (sold, collected, overdue come with slices 3 and payments); no Price chip; no foreign-currency line until Finance has rates; no "Download PDF" of price lists; superseded lists show "from–to" from dates instead of named closed periods; the PriceList board's "Who can change / Discounts / Foreign currency" rows become Charges and Settings → Sales.
- **DESIGN-NOTES.md:** unit status colours (§8); "the project filter appears on Sales pages".
- **Journeys:**
  - `docs/journeys/04-sales.md` J-SAL-01 rewritten to the build (three clicks, **New type** inline, Preview, Send for approval, Aisha approves, Schedule next phase), status `built (slice 1)`, test `e2e/sales/units-and-prices.spec.ts`;
  - `00-golden-thread.md` step 7 unchanged in substance (adds "on the date Aisha approves");
  - `01-onboarding-and-access.md` notes the checklist item "Add units to {project}".
- **Help:** `docs/help/sales/add-units.md`, `docs/help/sales/set-unit-prices.md`; index in `docs/help/README.md`.
- **CHANGELOG.md:** "Sales (early access): add units in bulk, price them with approved price lists, and see what's available and what's blocked by the land."
- **ARCHITECTURE.md:** `modules/sales`, `price-sql.ts` as the one place list prices are worked out, `project-units.ts` as the seam Projects and Land import, the `sales` home door.

---

## 13. Risks and open questions

1. **Spec vs code, price-list status.** The spec stores `waiting_approval`; the codebase's proven pattern (POs) derives it from the engine and keeps the record a draft. The plan follows the code, so there is no `released()` bookkeeping and no stored status drifting from the request (question 2).
2. **Spec vs code, `sales.price_list.rejected`.** The engine records rejections itself; a plug-in has no hook with the decider. The spec's event is that one (question 2).
3. **Spec vs code, areas.** "Block A is created as an area if new" races with Projects' Edit project, which archives areas left out. Fixed by bumping `projects.version` and refusing removal of used areas (question 4).
4. **Spec vs reality, seed dates.** Fixed dates can't go through services that refuse past dates; they are relative instead (question 11).
5. **Spec, "archive only with no reservation or subscription ever".** Untestable until slice 3's tables exist. Slice 1 checks status; slice 3 adds the history check to `archive` (and a test).
6. **`whenNoApprover: refuse` with a Finance-only default rule.** An organization without a Finance member can't approve price lists until an owner edits the rule. The engine's refusal says so ("…ask an owner to change the rule in Approval rules"). Accepted per the spec; watch at pilot.
7. **Retiring parcel statuses.** The enum swap rewrites `parcels`. It is safe only because PR 1 removes every reference first and 0048 refuses if a row holds a retired value. drizzle-kit's generated swap must be read line by line.
8. **Home budget.** The +1.0 KB estimate rests mostly on route parsers. If it overruns, the parsers shrink first (one shared `salesSearch`). The CI gate decides. **Outcome (PR 2, 7 Dec 2026):** Home's first load is **196.8 KB** (195.6 before PR 2's web, +1.2 KB against the +1.0 target; 3.0 KB under the 199.8 KB ceiling). The reviewer found no clean 0.5 KB cut: the five route definitions, two address parsers (already spelt out, not imported from shared's catalog), the door, the KPI set and Settings → Sales' section are the whole of it. The review-fix pass kept it at 196.8 KB.
9. **Grid size.** One page holds up to 300 units; larger projects page with "Show the next 300". Virtualisation is a follow-up if a project passes 600. Measured in PR 1 through the real app with compression on (`sales.grid-size.test.ts`): 300 units with prices are about 6.2 KB gzipped (raw JSON about 70 KB), well under the 50 KB budget, so `priceSource` stays on every tile.
10. **Natural sort of numbers.** Sorting is `lower(number)` within block order, which is right for zero-padded numbers ("A-01"); "A-2" sorts after "A-10". Follow-up: a sort key if pilots number without padding.
11. **Module coupling.** Projects and Land import `modules/sales/project-units.ts` (schema-only); Sales imports Land's `sales-block.ts` and Projects' `project-access.ts`. A test fails if `project-units.ts` imports a service (Projects' `parcel-links.ts` precedent).
12. **Lagos midnight.** A list scheduled for tomorrow becomes current at 00:00 Lagos (23:00 UTC). Every reader passes `lagosTodayIso()`; tested at 23:30 UTC.
13. **Project activity leaks.** `sales.*` events on a project's Activity are hidden from viewers without sales.view (custom roles).

---

## 14. Size and split

About **8–9 developer-days**, in two PRs behind `sales` (still `internal`):

| PR | Contents | Size | Backend / frontend parallelism |
|---|---|---|---|
| 1 · Sales API, touchpoints, seed, parcel-status code retirement | §10 PR 1 | ~4 days, ~2,800 lines | `packages/shared/src/sales/` (catalog, pure rules, schemas, contract) is the first commit. The frontend starts PR 2's grid, sheets and matrix against it the same day with fixture tests. Migrations and guards go in parallel with the services. The parcel-status code change is its own commit. |
| 2 · Sales web, home, Units tab, settings, ⌘K, 0048, e2e, docs | §10 PR 2 | ~4.5 days, ~3,000 lines | Bundle-check entries and the home door first (they gate merging). The Units page and sheets go in parallel with the price-list page and home parts. The tester writes `units-and-prices.spec.ts` from J-SAL-01 alongside. 0048 merges only after PR 1 is deployed. |

- PR 1 needs a **security** look: `projectScope` on every Sales query, the approved-by-engine trigger, hidden parcels in blocks, the seam writes into Projects.
- PR 2 needs the **ui-designer** on the grid at 375 px, the unit sheet, the add-units flow, the matrix and Home.
- **Follow-ups (not planned):** unit virtualisation over 600; a natural sort key; per-row status in bulk create; a price-list PDF; foreign-currency display once Finance has rates (slice 3 needs it anyway).

---

## Questions needing the owner's decision (decided)
The owner accepted every recommendation on 7 Dec 2026.

Recommendations follow the spec unless stated otherwise.

1. **Retire parcel statuses (spec: drop `sold_out`).** Also drop `in_development`, which Projects already stopped storing? Do it in slice 1 in two steps: PR 1 removes every code reference, PR 2's migration 0048 drops both enum values (refusing if any row holds one). *Recommended:* yes. Same cost as one value; code-before-drop keeps a running old instance from naming a dropped value.
2. **Price-list status (new).** Store `draft | approved`, show "Waiting for approval" from the engine (as POs), return a rejected list to an editable draft with the comment, and let the engine's rejection event stand for `sales.price_list.rejected`? *Recommended:* yes. It is the proven pattern, with no second source of truth.
3. **Late approval (new).** A list approved after its effective date takes the approval day as its effective date (audited)? *Recommended:* yes. "Current" stays one rule, and history shows when prices actually applied.
4. **Blocks and Projects' areas (new).** Adding a block from Sales counts as a project change (a PM's open edit becomes stale), and Projects refuses removing a block that units use ("Block A has 20 units. Move them to another block first.")? *Recommended:* yes. Otherwise an edit silently archives the block.
5. **Unit numbers (new).** Unique per project including archived units, so a mistake is restored, not re-created? *Recommended:* yes. One number, one history.
6. **Bulk create (board departure).** From/To share a prefix and zero-pad to From's width ("A-01" to "A-20"); no per-row price (prices come only from price lists) or status (hold back afterwards); a number in two rows is refused? *Recommended:* yes. Every quoted price stays an approved one.
7. **Home figures (new).** *Units available* = available, not archived, not blocked, valued at list prices, with unpriced units counted and noted; Land & legal's line = available units on blocked land? *Recommended:* yes. It counts what can be sold today.
8. **Unlink refusal (new).** Projects refuses unlinking a blocked parcel from a project with units even while `sales` is unavailable to the organization? *Recommended:* yes. Otherwise turning Sales off and on dodges the block.
9. **Unit types (new).** Editable; removable only while unused; no archive? *Recommended:* yes. Lean, and the FK already protects used types.
10. **Sales settings (new).** Slice 1 stores only the discount limit; hold, offer period and allocation threshold arrive with slices 3 and 5? *Recommended:* yes. No setting appears before it does anything.
11. **Seed dates (spec seed).** Price-list dates relative to the seed day (Phase 2 current from the seed day, Phase 3 in +56 days) instead of 1 Nov 2026 / 1 Feb 2027? *Recommended:* yes. The real services refuse past dates, and fixed dates rot.
12. **Grid under "All projects" (new).** The grid is always one project; under All projects the Units page shows per-project availability cards to pick from? *Recommended:* yes. One project's blocks fit a phone; many don't.
13. **Decision 0040** *List prices are worked out from dated, approved price lists*: accept? *Recommended:* yes. It is cross-module (letters, payments, analytics) and hard to reverse.

---

## Later slices at a glance

**Slice 2 · Buyers and KYC (`sales`).**
- Tables: the `buyer` contact role; `buyer_profiles` (country, segment worked out, KYC status, ID type, encrypted ID and last 4, expiry, address, occupation, source of funds, PEP, verified by and at); file purpose `kyc_document`.
- Statutory rule `aml.source_of_funds_threshold`, the value for compliance to confirm.
- **Decision record *Encrypted personal IDs*:** envelope encryption with a key from the environment (rotation), masked "•••••3921", never in logs, audit or exports, a test that greps outputs.
- The duplicate check on the normalised phone and lowercased email across contacts.

**Slice 3 · Reserve and subscribe (with payments' first slice).**
- Tables: `reservations`; `subscriptions` with `entity_id` via `(organization_id, project_id, entity_id) → projects`; `subscription_charges`; `sales_documents` (`LO-` counter); `project_letter_terms`.
- Sales settings gains hold and offer.
- `sales.discount.approve`.
- Every sell path calls `assertParcelsNotBlocked` and checks `needsParcel` and sellable, under a unit row lock.
- The expiry job every 15 minutes (plus on read).
- Unit archive adds "never reserved or sold".
- **Decision record *The Sales–payments seam*:** `subscriptionMoney`, `onMoneyChanged`, `schedules.create` and `onSubscriptionEnded` in-transaction.
- The rest of the Sales home and the MD tile.

**Slice 4 · Sales register import** (`platform.import`, decision 0033's framework). **Slice 5 · Allocation and signed contract** (`AL-` counter, the threshold setting). **Slice 6 · Overdue buyers and ending a sale** (`sales.subscription.end`, refuse with no rule). **Slices 7–8 (R2):** leads, realtors and commissions.
