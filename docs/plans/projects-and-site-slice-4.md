# Plan: Projects & site, slice 4 (vendors and procurement)

- **Status:** approved (owner, 2 Dec 2026: all twenty-two questions answered as recommended; decisions 0036, 0037 and 0038 accepted). Question 9: the owner confirms the 7.5% VAT rule and its start date against the gazetted Nigeria Tax Act 2025 before purchasing goes live; `projects.procurement` stays `internal` until then.
- **Spec:** [docs/specs/projects-and-site.md](../specs/projects-and-site.md) (approved). This plan uses the slice 4 row; the *How it works* sections for vendor and contractor, material request, purchase order, goods received, offline queue and budget vs actual; the *Approvals* section; the slice 4 acceptance criteria and the *Everywhere* ones; the slice 4 rows of *Role homes*; the Vendors, Request, PO and Goods received UI copy; the ContractorProfile, Contractors, MaterialRequest, POCreate, PODetail, GoodsReceived, DocPO and HomePM departures; decided spec questions 8, 10, 11, 13, 14 and 15.
- **Builds on:** the slice 3 plan ([projects-and-site-slice-3.md](projects-and-site-slice-3.md): the `phaseCosts()` seam, the restrict FK promised on `boq_items (organization_id, project_id, id)`, `rates.withdraw`'s `rate_from_po`, risk 5 and its follow-ups). Also the slice 2 plan (decision 0031, the outbox and service worker), the slice 1 plan (`onStatusChanged`, archive and company rules) and decisions 0024/0026 (approvals engine), 0025 (private files), 0030 (project limits), 0034 and 0035 (budgets).
- **Journeys:** J-PRJ-03 (completed by this slice), golden thread step 6 (MR-0012 → PO-0007 ₦21,070,000 → GRN-0003 and GRN-0004), J-PRJ-02 behind the scenes (deliveries in the offline queue).
- **Branches:** each PR branches from `main` once the one before it has merged: `feat/budget-controls` (PR 1), `feat/vendors-api` (PR 2), `feat/vendors-web` (PR 3), `feat/purchasing-api` (PR 4), `feat/purchasing-web` (PR 5), `feat/receiving-api` (PR 6), `feat/receiving-web` (PR 7).
- **Migrations** (the latest on `main` is `0037_imports_guards`):
  - PR 1: `0038_budget_controls.sql` (generated) and `0039_budget_controls_guards.sql` (custom).
  - PR 2: `0040_vendors.sql` (generated) and `0041_vendors_guards.sql` (custom, including the VAT rule seed).
  - PR 4: `0042_purchasing.sql` (generated) and `0043_purchasing_guards.sql` (custom, including Finance's Approve and the default PO rules).
  - PR 6: `0044_receiving.sql` (generated) and `0045_receiving_guards.sql` (custom).
  - If anything else lands on `main` first, take the next free numbers at PR time.
- **Decision records** (the latest is 0035):
  - **0036** *One contacts table with roles; each role's details in its own table* (new, §3; pencilled in slices 1 and 3).
  - **0037** *Documents are rendered to PDF on the server from a snapshot taken at issue, stored once, served by short link* (new, §3; pencilled in slices 1 and 3).
  - **0038** *Budget changes after the baseline wait for approval; an owner can supersede the baseline* (new, §3; builds decision 0035's two follow-ups).
  - **0005** gains an *As built* note: the `statutory_rules` table is platform configuration (decision 0015), first used here for VAT.
- **Written:** 2 Dec 2026 by the architect.

## 1. Summary

**The jobs:**
- **Halima, the site engineer,** is on site at Victoria Gardens Phase 2 with one bar of signal. Purchases tab → **Request materials** (1). She picks "Cement 42.5R" from the BoQ ("12,400 bags left at ₦8,600") and sets 2,000 bags, needed by Friday (2). The sheet says "Goes to Kunle Ojo to order. Estimate at BoQ rates: ₦17,200,000." She taps **Send request** (3). Toast "MR-0012 sent to Kunle Ojo".
- **Kunle, the PM,** sees "MR-0012 waiting for a PO · needed by 5 Dec" on Home and taps **Raise PO** (1). *New purchase order* opens pre-filled: the vendor is the one with the best recent price (BUA Distributors Ltd, ₦9,800, "On time 92% · 4 POs"), lines come from the request, VAT is 7.5% from the rule, and the total is ₦21,070,000. The approval line reads "Over ₦20,000,000: Finance, then Owner approve." He taps **Send for approval** (2), adds a reason, and taps **Send for approval** again (3). Aisha (Finance) approves from Approvals in 2 clicks and Olumide (Owner) does the same. PO-0007 is `approved`, its rate joins the library, and **Download PDF** and **Share** appear.
- **Halima receives the delivery with no signal:** Home's *Today on site* shows "Delivery due: PO-0007" → **Receive goods** (1). She accepts 1,200 bags, takes a **Photo of delivery note** (2) and taps **Save delivery** (3). Toast "Saved on phone · will sync when online". It syncs in the afternoon as GRN-0003. Substructure's *actual* rises by ₦11,760,000 and *committed* falls by the same amount in that one transaction.
- **Olumide** sees real spending in *Budget variance*, with the biggest overrun first, computed in SQL. **Aisha** gets POs to approve and, later, the goods received that Finance's bills will be checked against.

**What slice 4 ships** (behind `projects.procurement`, still `internal`; the flag now also needs `projects.costs`):
- **PR 1, budget controls (decision 0035's prerequisite, question 1):** BoQ changes that move a baselined budget go through the approvals engine. An owner can supersede a wrong baseline, with a reason, and the old one is kept.
- **Vendors and contractors:** the first `contacts` table (decision 0036), vendor profiles, registrations with expiry and a certificate, and a scorecard worked out from POs and deliveries.
- **Material requests → purchase orders → goods received**, with the `projects.po.approve` plug-in, two default rules, Finance's Approve in Projects, VAT from a dated statutory rule, the PO PDF (decision 0037), `po` rates written to the library on approval, and goods received in the offline outbox.
- **Costs:** `phaseCosts()` becomes SQL sums, so the Budget tab, Home's *Budget variance* panel and the project facts show real numbers. The BoQ gets its *Used* column.
- **Homes:** the PM's *POs in approval* tile, procurement queue items, and deliveries due in *Today on site*. The MD gets nothing new (approvals already reach *Needs attention*).

**Not in this slice:** vendor bills, WHT, payments and bank details (Finance, J-FIN-06); quotes as their own records; email to vendors; per-project PO terms and the document verify link (Documents); foreign-currency POs; price anomaly flags (AI); exports (Reports); a Statutory rules admin screen (Finance or the console; the VAT rule is changed by migration until then).

**Codebase facts that shaped the design:**
- **`phaseCosts(db, organizationId, projectIds)`** (`apps/api/src/modules/projects/phase-costs.ts`) returns an empty map, and `COSTS_SOURCE = 'none'`. It has two callers: `budget.service.ts` (`budgetView`) and `projects-home.service.ts` (`budgetPart`). `budgetPart` sorts by overrun in TypeScript over the six largest budgets it reads (`orderBy(desc(projectBudgetSql))…limit(BUDGET_PANEL_LIMIT)`). Once spending exists, a small project that has overrun would never be read at all.
- **`boq_items_org_project_id_unique (organization_id, project_id, id)`** already exists for this slice's FK. `removeBoqItem` and `undoBoqImport` (`boq-import.service.ts`) delete rows with no pre-check, and `lib/errors.ts` has no helper for foreign-key violations (only `isGuardViolation` and `isCheckViolation` for 23514).
- **`projects_org_id_entity_unique (organization_id, id, entity_id)`** exists. A PO FK on `(organization_id, project_id, entity_id)` therefore makes "Projects with purchase orders stay in their company" a database fact.
- **The approvals engine** (`apps/api/src/approvals/`): `requestOrRun`, `registerPlugin`, `approvalMetadata`; `matchRule` picks the highest threshold the amount is over; `belowThresholdLine` provides "Under ₦5,000,000: issued at once". Migration `0024_encumbrance_clear_rule.sql` is the precedent for giving Finance Approve and writing default rules for existing organizations, with audit by "System".
- **Roles:** Finance's `projects` level is `view`, and `viewApprove` exists (`access/permissions.ts`).
- **No contacts table, no statutory rules table and no PDF code exist.** The API has no React dependency. `files` purposes are `title_document`, `milestone_evidence` and `site_photo` (append-only enum).
- **The offline outbox** (`apps/web/src/features/site-diary/outbox/`, decision 0031) handles diary entries only (`OutboxEntry` has no kind). `diary_entries` is idempotent on `unique (organization_id, client_id)`. The precache script fails when the diary form's closure is missing, and offline boot lets only `/diary/new` render.
- **Home's first load is ~199.2 of the 199.8 KB ceiling** (0.6 KB headroom). The PM's third tile is a placeholder (`home-kpis.ts`: "POs in approval", no `live` key). Slice 2 added site queue items as a separate list (`siteQueue`) so that slice 1's renderers stay exhaustive. This slice follows the same pattern.
- **Record numbers:** `record_counters` + `lib/counters.ts` (P-0001 for parcels). MR-, PO- and GRN- numbers use the same counters.
- **`requireAllEntities`** (decision B in slice 3) and **`requireOwner`** exist in `access/middleware.ts`.

---

## 2. Domain model

### Contact and vendor (`contacts`, `vendor_profiles`; decision 0036)
- **Contact** (organization-wide, no company): kind `company | individual`, name (2–120), phone, email, address, RC number, TIN, VAT registered, and **roles** (`vendor`, `contractor` in this slice; Sales adds its own). Each role's details live in its own table.
- **Vendor profile** (one per contact with the `vendor` or `contractor` role): trades (1–5 from a shared list: cement and blocks, steel, aggregates, roofing, finishing, electrical, plumbing, piling and foundations, glazing, haulage, plant hire, other), default payment terms (≤ 120 characters, e.g. "30 days after delivery"). **Archived per role** (`vendor_profiles.archived_at`), so a buyer who is also a vendor isn't archived from Sales.
- Duplicates: RC number unique among non-archived contacts. A similar name shows "There's already a vendor called BUA Distributors Ltd. Open it" (CONFLICT on an exact case-insensitive match among non-archived vendors).

```
active ──Archive (projects.delete, no open or waiting PO)──▶ archived ──Restore / Undo (projects.delete)──▶ active
```

### Registration (`vendor_registrations`)
- Body `coren | corbon | arcon | other` (named when other), number, **expires on** (date), certificate file (`vendor_certificate`, required). Renewing means adding a new row. The **current** registration per body is the one with the latest expiry that hasn't been removed. **Remove** (wrong entry) takes a reason. Rows are never edited.
- **State, worked out from today in Lagos:** `valid`, `expiring` (≤ 30 days: amber "CORBON registration expires on 12 Dec 2026"), `expired` (rose), or none.
- **Expired:** **new POs to this vendor are refused** (drafting, sending and issuing): "Ikeja Piling's COREN registration expired on 1 Oct 2026. Upload the renewed certificate to raise a PO." Approval `execute` re-checks this. POs already approved continue (receiving isn't blocked).

### Scorecard (worked out, never stored)
- **On time:** the share of goods received (not reversed) on or before the PO's deliver-by date.
- **Price:** Σ(line amount × (rate ÷ library rate − 1)) ÷ Σ line amount, over approved lines with a library rate captured at approval: "+3.1% vs library".
- **Quality:** Σ accepted ÷ Σ (accepted + rejected).
- **Based on** the vendor's approved, not-cancelled POs **in the viewer's scope** with at least one delivery. Under 3 it shows "Not enough history". There is no composite score (question 8).

### Material request (`material_requests`, `material_request_lines`)
- Reference `MR-0001` per organization. Project, lines (a BoQ item, which copies its description and unit and shows its BoQ rate and quantity left, or a typed description and unit; quantity > 0), needed by (date, today or later), area (optional), note. No approval (spec question 8).
- **Quantity left** on a BoQ item = BoQ quantity − ordered (lines on approved, partially received or received POs, plus what was accepted on closed ones).
- **Estimate at BoQ rates** = Σ linked lines' quantity × BoQ rate ("₦17,200,000 + 1 line not in the BoQ").
- A request line goes onto **one** PO line (`material_request_lines.purchase_order_line_id`). Converting in parts means picking some lines.

```
open ──every line on a PO line (draft or later)──▶ ordered
ordered ──a PO holding its lines is cancelled, or a draft drops the line──▶ open
open ──Cancel with a reason (the requester, or projects.edit)──▶ cancelled
```

### Purchase order (`purchase_orders`, `purchase_order_lines`)
- Reference `PO-0001`, given when the draft is made (question 16). Belongs to the **project's company** (`entity_id`, FK with the project). Vendor, lines, deliver to (project, area, site contact name and phone, pre-filled with the last ones used on the project), deliver by (≥ PO date), payment terms (the vendor's default), NGN only.
- **Line:** kind `goods | work`, a BoQ item (optional; when set, its phase and unit are fixed by the item) or a typed description, **phase** (required), material (optional; same unit, taken from the BoQ item's material when set), quantity (`numeric(14,3)` > 0), unit, rate (> 0), amount = round(quantity × rate, 2), BoQ rate (a snapshot, for "₦1,200 above BoQ"), library rate (captured at approval, for the scorecard). Up to 100 lines.
- **Rate pre-fill:** this vendor's latest rate for the material → the material's latest → the BoQ rate (each shown with its source). A line without a BoQ item shows "Not in the BoQ".
- **Totals:** subtotal = Σ amounts. **VAT**: when the vendor is VAT registered, the rate is the `vat.standard_rate` rule effective on the PO date, and VAT = round(subtotal × rate ÷ 100, 2). Total = subtotal + VAT. The approval amount is the total. Budget and costs use amounts **before VAT** (spec question 10).
- **PO date** = the Lagos day of the last draft save or send. VAT and the approval amount are recomputed on send.

```
draft ──Issue PO (no rule matches)──────────────────────────────▶ approved
draft ──Send for approval──▶ draft · waiting ──last approval (execute)──▶ approved
                                 └── rejected / expired / request cancelled ──▶ draft (the comment shows)
approved ──goods received, some──▶ partially_received ──the rest──▶ received
partially_received | received ──a reversal──▶ approved | partially_received
approved | partially_received ──Close PO with a reason (projects.edit)──▶ closed
draft | approved (nothing received) ──Cancel with a reason (projects.edit)──▶ cancelled
```
- **Approved POs don't change** (a database guard). To order more, raise another PO.
- **Committed** per line = round((quantity − Σ accepted) × rate, 2) while the PO is `approved` or `partially_received`, and 0 otherwise. Closing a PO releases what's left; cancelling leaves nothing.
- On approval, each line with a material adds a **`po` rate** to the library (rate, the Lagos day, the vendor and its name, the line). The library rate is captured first, excluding this PO's lines.
- **PDF:** made from a snapshot frozen at approval (company letterhead details, vendor, lines, VAT, approvers) on the first download, then stored (decision 0037).

### Goods received (`goods_receipts`, `goods_receipt_lines`, `goods_receipt_photos`)
- Reference `GRN-0001`, given on the server (offline entries get one when they sync). One PO. Per line: accepted and rejected quantities (rejected needs a reason: `damaged`, `wrong_item`, `short`, `other` with a note), and value = round(accepted × PO line rate, 2), stored and checked. Delivery note number (optional), **1–10 photos** (`delivery_note`), signed for by (a name; defaults to the member), received on (the phone's save day; on or before today; not before the PO was approved; at most 30 days before it reaches the server when queued).
- **Over-receipt refused:** accepted ≤ ordered − already accepted, per line, with the PO row locked: "Only 400 bags are left on PO-0007. Raise another PO for the extra." Rejected quantity doesn't use up what's left, because the vendor can redeliver (question 12).
- **Work lines** are "work certified", entered as a quantity or as a % of the line. The % is turned into a quantity on the phone (3 decimals), and the server stores only the quantity.
- **Idempotent:** `unique (organization_id, client_id)`. A replay by the same person returns the stored receipt; anyone else gets CONFLICT.

```
recorded ──Reverse with a reason (projects.delete; PO not closed; not billed)──▶ reversed
```
- A reversed receipt stops counting towards actual, the PO status and the scorecard. "Not billed" is a seam (`isBilled()` returns false) that Finance fills.

### Budget controls (PR 1; decision 0038, building 0035)
- **On a baselined project**, a BoQ change that **moves money** (adding an item, removing one, editing quantity, rate or phase, an import, an import's Undo) runs through `projects.boq.change` (`requestOrRun`). Wording-only edits (description, specification, ref, section, area, material link) run at once. The amount is the money moved: the item's amount for add, remove or a phase move; |new − old| for an edit; the import's total for an import or its Undo.
- While a change waits: the item shows "Waiting for approval by Olumide Bankole" and further edits to it are refused (`waiting_for_approval`). A waiting add shows in the phase's *Waiting for approval* strip. A waiting import's job is `waiting`, which the 24-hour sweep skips. Rejection, expiry or cancel returns it to `staged`, with 24 fresh hours.
- **Supersede baseline** (owner only, a reason of 10–300 characters, the total as shown): a new `budget_baselines` row (version n+1, `superseded`). The phases' `original_budget` is rewritten **only in the transaction that inserts it** (guard). The old baseline stays readable in the history.

```
baseline v1 (construction_started | kept_by_person) ──Supersede (owner, reason)──▶ v2 (superseded) ──▶ …
```

### Costs (`phaseCosts`, never stored)
- **Committed** (per phase) = Σ over lines of approved or partially received POs of round((quantity − Σ accepted, not reversed) × rate, 2).
- **Actual** = Σ value of goods-received lines that aren't reversed.
- Lines count towards **their own** `phase_id`. Costed BoQ items can't move phase (question 11), so the item and its lines never disagree.

### Invariants (database and service)
- Amounts: line `amount = round(quantity × rate, 2)`; PO `subtotal = Σ lines` (deferred trigger), `vat_amount = round(subtotal × vat_rate / 100, 2)` or 0 without VAT, `total = subtotal + vat_amount`; GRN line `value = round(quantity_accepted × rate, 2)` with `rate` equal to its PO line's; currency `NGN` everywhere (checks).
- Σ accepted (not reversed) ≤ line quantity (constraint trigger with the PO row locked by the service).
- A PO's project, phase, area, BoQ item and request lines belong to the same project (composite FKs `(organization_id, project_id, …)`). The vendor has a vendor profile (FK to `vendor_profiles (organization_id, contact_id)`). The company is the project's (FK `(organization_id, project_id, entity_id)` → projects, on update restrict).
- `boq_items` referenced by a PO line or request line can't be deleted (**restrict**). Phases with PO lines can't be removed (restrict).
- A PO's lines and money columns change only while `draft`. `approved` needs `approved_at`, a basis (`no_rule` or `rule` with an approved request for this PO) and a snapshot. The status moves only along the machine above (trigger).
- Receipts and their lines are append-only (only the reversal columns change, once). Photos are fixed.
- `po` rates need `purchase_order_line_id`, and only `po` rates have one. The unit lock on materials (`materials_unit_fixed`) also counts PO lines.
- A vendor with an open or waiting PO can't be archived.
- Statutory rules for one code and jurisdiction never overlap in time (trigger).

---

## 3. Draft decision records

### Draft 0036
```
# 0036 · One contacts table with roles; each role's details in its own table

- **Date:** 2026-12-02
- **Status:** proposed (owner: Projects & site slice 4 plan)

## Context
DOMAIN says every external person or company (buyer, lead, contractor, vendor, surveyor, valuer,
JV partner, agent, resident) is a *contact* in one table with roles. Vendors and contractors are
the first contacts (Projects slice 4). Sales adds buyers and leads, Realtors add agents, Facility
adds residents. One company is often several of these (a contractor who also buys a unit; a buyer
who refers others). Each role brings its own fields and rules: KYC with encrypted IDs for buyers,
registrations and scorecards for contractors, bank details for Finance, and NDPA duties on all of
them.

## Decision
- **`contacts`** holds the identity shared by every role: kind (`company`, `individual`), name,
  phone, email, address, RC number, TIN, VAT registered, `roles contact_role[]` (a Postgres enum
  that only grows), version, archive pair. Organization-wide: a contact isn't owned by a company;
  the records about it (POs, subscriptions, bills) are.
- **One table per role for that role's details**, keyed by `(organization_id, contact_id)` and
  holding its own archive pair: `vendor_profiles` now (trades, default payment terms); Sales adds
  `buyer_profiles`, Finance bank details in its own table. Other tables reference the role table,
  so a PO can only name a contact that is a vendor (composite FK).
- **Roles are added by the module that needs them** and removed only when that role's table has
  no history. Archiving a role (a vendor) doesn't archive the contact; archiving the contact (a
  later Contacts screen) needs every role archived.
- **Duplicates:** RC number unique among non-archived contacts; exact name matches within a role
  are refused with "Open it".
- **Personal data:** only what a role needs (NDPA); never BVN; KYC IDs live encrypted in Sales'
  table, bank details in Finance's; contacts are archived, never deleted, while any record holds
  them.

## Consequences
- Sales extends the enum and adds its table without touching vendors; a buyer who is a contractor
  is one contact with two roles.
- Every module filters by role (GIN index on `roles`); a shared *Contacts* screen arrives with Sales.
- Merging duplicates is a later tool; the RC rule prevents the common case.

## Alternatives considered
- A `vendors` table now, `buyers` later: simplest today, but one company becomes two records and
  merging later rewrites every reference.
- One wide `contacts` table with every role's columns: nullable sprawl, and KYC and bank data
  beside a vendor's phone number.
- Role details as JSONB on contacts: no constraints, no foreign keys.
```

### Draft 0037
```
# 0037 · Documents are rendered to PDF on the server from a snapshot taken at issue, stored once, served by short link

- **Date:** 2026-12-02
- **Status:** proposed (owner: Projects & site slice 4 plan)

## Context
The purchase order PDF is the first document Vento produces. Offer and allocation letters,
receipts, statements, WHT notes and board packs follow, all on the developer's letterhead
(DESIGN-NOTES *Legal documents*). A document must read the same for everyone who opens it and
stay as it was issued even after the company's address or a vendor's name changes. Home's first
load is at 199.2 of 199.8 KB, site phones are mid-range Android on weak networks, and files are
private with 5-minute links (decision 0025).

## Decision
- **Rendered on the server** with `@react-pdf/renderer` (MIT) in `apps/api/src/documents/pdf/`:
  shared letterhead, key-facts table, lines table, clauses and footer components; Inter embedded
  from the repo (SIL OFL). The web never bundles a PDF library.
- **From a snapshot frozen at issue** (for a PO: at approval, in the approving transaction):
  company name, RC, address and contact line; vendor name, address and TIN; lines; VAT; approvers.
  Rendering reads only the snapshot and the record's immutable rows.
- **Stored once:** the first download renders (under a second for one page, inside the request,
  with the record row locked so two clicks don't render twice), stores the file in private
  storage under a generated-only purpose (`purchase_order_pdf`, never uploadable), and records its
  id on the record. Every download after that gets the stored file through the usual 5-minute
  link, audited. Template changes affect only documents issued later.
- **Heavy documents** (statements, board packs) move to a background job once a job runner
  exists; this decision covers how they're drawn, not when.

## Consequences
- `react` and `@react-pdf/renderer` become API dependencies (server only); fonts live in the repo.
- Issued documents are immutable files; "verify this document" (Documents brick) can hash them.
- Snapshots must be written wherever a document is issued.

## Alternatives considered
- In the browser (react-pdf or jsPDF on a lazy chunk): no API work, but 200 KB+ on phones, output
  differs by device, and nothing to hand a vendor or keep as issued.
- Headless Chromium (HTML → PDF): best HTML fidelity, but a ~300 MB image, high memory per render,
  cold starts and a browser to patch in the API.
- pdfkit: proven and smaller, but imperative layout means much more code per document type.
- pdf-lib: no text layout.
```

### Draft 0038
```
# 0038 · Budget changes after the baseline wait for approval; an owner can supersede the baseline

- **Date:** 2026-12-02
- **Status:** proposed (owner: Projects & site slice 4 plan, question 1; builds decision 0035's two follow-ups)

## Context
Decision 0035 requires, before purchasing or Finance read budgets: (1) approvals for BoQ changes
after the baseline, and (2) an owner-only correction for a wrong baseline. Slice 4's PO approval
shows approvers "Substructure: ₦18,400,000 left after this PO", so a budget moved quietly before
a PO would mislead them. Project managers change quantities often; most edits are wording.

## Decision
- **Catalog action `projects.boq.change`** ("Change a baselined budget"; module Projects; feature
  `projects.costs`; amount = the money the change moves; `whenNoRule: run`, so owners can narrow
  or remove it; `whenNoApprover: sole_owner`, so a one-owner developer can still work; the maker
  excluded). Default rule: any amount, step 1 Owner or Admin (question 2).
- **Only changes that move money on a baselined project wait:** add, remove, quantity, rate or
  phase edits, an import and an import's Undo. Wording-only edits and projects without a baseline
  run at once.
- **One pending change per item** (subject = the item; a new item's subject is a phone-made change
  id; an import's is its job). Waiting imports are `waiting` jobs the sweep skips.
- **Supersede baseline** (owners only, with a reason): `budget_baselines` keeps every version
  (v1 from the existing columns, backfilled); `project_phases.original_budget` is rewritten only in
  the transaction that inserts the superseding version (guard); "Revised from" reads the current
  version; the history lists all.

## Consequences
- Every money-moving BoQ edit after the baseline needs a second person by default; the strip and
  the item's waiting state make it visible.
- Imports on baselined projects wait as one request with the import's total.
- Decision 0034's "original budget is kept once" now means "kept, and only an owner supersedes it,
  with the old one kept".

## Alternatives considered
- Approve every BoQ edit: wording fixes would queue for the MD.
- Flag changes after the fact instead of waiting: doesn't meet 0035 or non-negotiable 12.
- Let owners edit `original_budget`: loses what the bank was shown.
```

**0005:** add an *As built (Projects slice 4)* note: `statutory_rules` is platform configuration (no `organizationId`, read-only to customers, changed by migration until the Statutory rules screen ships); first rule `vat.standard_rate`.

---

## 4. Tables and migrations

Every new organization table follows the pattern: `id()` (uuidv7), `organization_id` NOT NULL FK restrict, `unique (organization_id, id)`, composite same-organization FKs (decision 0012), `...timestamps`. New enums come from shared constants: `contact_kind`, `contact_role`, `vendor_trade`, `registration_body`, `material_request_status`, `purchase_order_status`, `po_line_kind`, `po_approval_basis`, `reject_reason`, `baseline_trigger`, `statutory_unit`. Enum values added: `import_status += 'waiting'`; `file_purpose += 'vendor_certificate', 'delivery_note', 'purchase_order_pdf'`. Each guard name goes into `GuardName` (`lib/errors.ts`). `lib/errors.ts` also gains `isForeignKeyViolation(error, constraint)` (23503).

### PR 1 · `0038_budget_controls.sql` (generated) · `db/schema/costs.ts`

**`budget_baselines`** (append-only)

| Column | Type / rule |
|---|---|
| `projectId` | uuid NOT NULL, FK `(organization_id, project_id) → projects` |
| `version` | integer NOT NULL ≥ 1; `unique (project_id, version)` |
| `trigger` | `baseline_trigger` NOT NULL (`construction_started`, `kept_by_person`, `superseded`) |
| `total` | numeric(14,2) NOT NULL ≥ 0 |
| `phases` | jsonb NOT NULL (`[{ phaseId, phase, budget }]`, shared zod) |
| `reason` | text null, 10–300; check `trigger <> 'superseded' or reason is not null` |
| `keptByUserId` | FK users restrict, NOT NULL |

- **`projects`** gains `budget_baseline_id uuid null` (FK `(organization_id, budget_baseline_id) → budget_baselines`).
- `import_status` gains `waiting`. `import_jobs` gains `approval_request_id uuid null`.
- **Indexes:** `(organization_id, project_id, version desc)`; `kept_by_user_id`.

### PR 1 · `0039_budget_controls_guards.sql` (custom)
- **Backfill:** one `budget_baselines` v1 per baselined project from `project_phases.original_budget`, `budget_baselined_at` and `_by` (`trigger` from the `projects.budget.baselined` audit metadata, defaulting to `kept_by_person`); set `projects.budget_baseline_id`. Idempotent (`where budget_baseline_id is null`).
- `phase_original_budget_fixed` **replaced**: `original_budget` goes from null to a value once (as before), **or** changes when the project has a `budget_baselines` row with `created_at = now()` and `trigger = 'superseded'` (inserted in this transaction).
- `budget_baselines_append_only`; `projects_budget_baseline_forward` (the pointer moves only to a higher version of the same project).
- `import_jobs_flow` replaced: adds `staged → waiting → imported | staged`; the sweep's delete never touches `waiting`.
- Default rule `projects.boq.change` (any amount, step 1 Owner or Admin) for every organization with an active owner and no rule for the action, written as in 0024, with "System" audit events.
- TRUNCATE refused on `budget_baselines`.

### PR 2 · `0040_vendors.sql` (generated) · `db/schema/contacts.ts`, `db/schema/statutory.ts`

**`contacts`**

| Column | Type / rule |
|---|---|
| `kind` | `contact_kind` NOT NULL |
| `name` | text NOT NULL, 2–120 |
| `phone` | text null, ≤ 20 · `email` text null, ≤ 254 · `address` text null, ≤ 300 |
| `rcNumber` | text null, ≤ 20 · `tin` text null, ≤ 20 |
| `vatRegistered` | boolean NOT NULL default false |
| `roles` | `contact_role[]` NOT NULL, check `cardinality(roles) >= 1` |
| `version` | integer NOT NULL default 1 |
| `createdByUserId` | FK users restrict |
| `archivedAt`, `archivedByUserId` | archive pair |

- **Indexes:** partial unique `(organization_id, upper(rc_number)) where archived_at is null and rc_number is not null`; GIN `(roles)`; `(organization_id, lower(name))`; user FKs.

**`vendor_profiles`**

| Column | Type / rule |
|---|---|
| `contactId` | uuid NOT NULL, FK `(organization_id, contact_id) → contacts`; `unique (organization_id, contact_id)` (POs point here) |
| `trades` | `vendor_trade[]` NOT NULL, 1–5 |
| `paymentTerms` | text null, ≤ 120 |
| `version` | integer NOT NULL default 1 |
| `archivedAt`, `archivedByUserId` | the role's archive pair |

- **Indexes:** `(organization_id) where archived_at is null`; GIN `(trades)`.

**`vendor_registrations`**

| Column | Type / rule |
|---|---|
| `contactId` | FK `(organization_id, contact_id) → vendor_profiles (organization_id, contact_id)` |
| `body` | `registration_body` NOT NULL · `bodyOther` text null, 2–40, required when `other` |
| `number` | text NOT NULL, 2–40 |
| `expiresOn` | date NOT NULL, ≥ 2000-01-01 |
| `certificateFileId` | uuid NOT NULL, FK `(organization_id, file_id) → files`, unique |
| `addedByUserId` | FK users restrict |
| `removedAt`, `removedByUserId`, `removedReason` | all set or none; reason 3–300 |

- **Indexes:** `(organization_id, contact_id, body, expires_on desc) where removed_at is null`; `(organization_id, expires_on) where removed_at is null`.

**`statutory_rules`** (platform; no `organization_id`, decision 0015)

| Column | Type / rule |
|---|---|
| `code` | text NOT NULL (`vat.standard_rate`) |
| `jurisdiction` | text NOT NULL default `NG` |
| `value` | numeric(9,4) NOT NULL · `unit` `statutory_unit` (`percent`, `naira`) |
| `effectiveFrom` | date NOT NULL · `effectiveTo` date null (check `> effective_from`) |
| `source` | text NOT NULL (act or circular and section) |
| `verifiedAt` | timestamptz null · `verifiedBy` text null (both or neither) |

- `unique (code, jurisdiction, effective_from)`.

**`material_rates`** gains `vendor_id uuid null` (FK `(organization_id, vendor_id) → vendor_profiles (organization_id, contact_id)`), index `(organization_id, vendor_id, material_id, rate_on desc) where withdrawn_at is null`.

### PR 2 · `0041_vendors_guards.sql` (custom)
- `contacts_never_deleted`, `vendor_profiles_never_deleted`; `vendor_registrations_append_only` (only the `removed_*` columns change, once); `vendor_registrations_purpose` (the certificate's purpose is `vendor_certificate`).
- `contacts_roles_kept`: a role can't be removed while its table has a row for the contact.
- `statutory_rules_no_overlap` (same code and jurisdiction, overlapping `[from, to)`); `statutory_rules_fixed` (only `effective_to`, `verified_*` change).
- **Seed** `vat.standard_rate`, NG, 7.5000 percent, from 2026-01-01, source "Nigeria Tax Act 2025, Chapter Six (VAT), charging section to be confirmed against the gazetted text", `verified_at` null. Idempotent `on conflict do nothing`. Finance confirms the value before `projects.procurement` leaves `internal` (question 9).
- TRUNCATE refused on the three organization tables.

### PR 4 · `0042_purchasing.sql` (generated) · `db/schema/procurement.ts`

**`material_requests`**: `projectId` (FK projects), `reference` text NOT NULL (`unique (organization_id, reference)`), `status` `material_request_status` default `open`, `neededBy` date NOT NULL, `areaId` null (FK `(organization_id, project_id, area_id) → project_areas`), `note` ≤ 500, `requestedByUserId`, `cancelledAt/ByUserId/Reason` (all or none, reason 3–300), `version`. `unique (organization_id, project_id, id)`. **Indexes:** `(organization_id, project_id, status, needed_by)`; `(organization_id, status, needed_by) where status = 'open'`.

**`material_request_lines`**: `projectId`, `requestId` (FK `(organization_id, project_id, request_id)`), `position` (unique per request), `boqItemId` null (FK `(organization_id, project_id, boq_item_id) → boq_items`, **restrict**), `description` 2–500, `unit` 1–16, `quantity` numeric(14,3) > 0, `purchaseOrderLineId` null (FK `(organization_id, purchase_order_line_id) → purchase_order_lines`). **Indexes:** `(organization_id, request_id, position)`; `(organization_id, boq_item_id) where boq_item_id is not null`; partial unique `(organization_id, purchase_order_line_id) where purchase_order_line_id is not null`.

**`purchase_orders`**

| Column | Type / rule |
|---|---|
| `entityId`, `projectId` | NOT NULL; FK `(organization_id, project_id, entity_id) → projects (organization_id, id, entity_id)` on update restrict |
| `reference` | text NOT NULL, `unique (organization_id, reference)` |
| `vendorId` | FK `(organization_id, vendor_id) → vendor_profiles (organization_id, contact_id)` |
| `status` | `purchase_order_status` NOT NULL default `draft` |
| `poDate`, `deliverBy` | date NOT NULL; check `deliver_by >= po_date` |
| `areaId` | null, FK `(organization_id, project_id, area_id)` |
| `siteContactName` ≤ 80, `siteContactPhone` ≤ 20, `paymentTerms` ≤ 120 | text null |
| `currency` | char(3) NOT NULL default `NGN`, check `= 'NGN'` |
| `subtotal`, `vatAmount`, `total` | numeric(14,2) NOT NULL; checks above |
| `vatRuleId` | uuid null FK `statutory_rules` · `vatRate` numeric(7,4) null (both or neither) |
| `approvalBasis` | `po_approval_basis` null (`no_rule`, `rule`) · `approvalRequestId` null FK `(organization_id, approval_request_id) → approval_requests` |
| `approvedAt`, `approvedByUserId` | set together, with the basis |
| `issuedSnapshot` | jsonb null (set with `approved_at`) · `pdfFileId` null FK files |
| `closedAt/ByUserId/Reason`, `cancelledAt/ByUserId/Reason` | pairs, reasons 3–300 |
| `createdByUserId`, `updatedByUserId`, `version` | as elsewhere |

- `unique (organization_id, project_id, id)`. **Indexes:** `(organization_id, project_id, status, created_at desc)`; `(organization_id, vendor_id, status)`; `(organization_id, status, deliver_by) where status in ('approved','partially_received')`; `(organization_id, entity_id, status)`; user FKs.

**`purchase_order_lines`**

| Column | Type / rule |
|---|---|
| `projectId`, `purchaseOrderId` | FK `(organization_id, project_id, purchase_order_id) → purchase_orders` |
| `position` | integer, unique per PO |
| `kind` | `po_line_kind` NOT NULL |
| `boqItemId` | uuid null, FK `purchase_order_lines_boq_item_fk (organization_id, project_id, boq_item_id) → boq_items (organization_id, project_id, id)` **ON DELETE RESTRICT** |
| `phaseId` | uuid NOT NULL, FK `(organization_id, project_id, phase_id) → project_phases`, restrict |
| `materialId` | null FK materials |
| `description` 2–500, `unit` 1–16 | text NOT NULL |
| `quantity` | numeric(14,3) > 0 · `rate` numeric(14,2) > 0 · `amount` numeric(14,2), check `= round(quantity * rate, 2)` |
| `boqRate`, `libraryRate` | numeric(14,2) null |

- **Indexes:** `(organization_id, project_id, phase_id)` (phaseCosts); `(organization_id, boq_item_id) where boq_item_id is not null` (Used, item_costed); `(organization_id, material_id) where material_id is not null`; `unique (purchase_order_id, position)`.

**`material_rates`** gains `purchase_order_line_id uuid null` (FK `(organization_id, purchase_order_line_id) → purchase_order_lines`, unique). Check `(source = 'po') = (purchase_order_line_id is not null)`.

### PR 4 · `0043_purchasing_guards.sql` (custom)
- `purchase_orders_flow` (the machine in §2, with each status's columns consistent); `purchase_orders_approved_by_engine` (`approval_basis = 'rule'` needs an `approval_requests` row for subject (`purchase_order`, id), action `projects.po.approve`, status `approved`); `purchase_orders_fixed_after_draft` (vendor, project, entity, dates, money and VAT columns change only while `draft`); `purchase_order_lines_draft_only` (insert, update and delete only while the PO is `draft`); `purchase_order_subtotal_matches` (deferred constraint trigger).
- `purchase_orders_never_deleted`, `material_requests_never_deleted`; request lines are deleted only while the request is `open` with no PO line (an edit).
- `project_children_writable` extended to the four new tables. `materials_unit_fixed` extended to PO lines.
- **Finance's Approve in Projects** for every system `finance` role, audited by "System" (copy of 0024 part b, module `projects`), matching `DEFAULT_ROLES` (Finance: `projects: 'viewApprove'`).
- **Default PO rules** for every organization with an active owner and no `projects.po.approve` rule: *Over ₦5,000,000* · step 1 Finance; *Over ₦20,000,000* · step 1 Finance → step 2 Owner; all companies (copy of 0024 part a).
- TRUNCATE refused on the four tables.

### PR 6 · `0044_receiving.sql` (generated) · `db/schema/procurement.ts`

**`goods_receipts`**: `entityId`, `projectId`, `purchaseOrderId` (FK `(organization_id, project_id, purchase_order_id)`), `vendorId` (FK vendor_profiles; trigger checks it equals the PO's), `reference` (`unique (organization_id, reference)`), `clientId` uuid NOT NULL (`unique (organization_id, client_id)`), `receivedOn` date, `deliveryNoteNumber` ≤ 40 null, `signedForBy` 2–80, `recordedByUserId`, `savedOnDeviceAt` timestamptz, `receivedAt` timestamptz default now(), `queued` boolean, `reversedAt/ByUserId/Reason` (all or none). **Indexes:** `(organization_id, purchase_order_id, received_on)`; `(organization_id, project_id, received_on desc)`; `(organization_id, vendor_id, received_on)`.

**`goods_receipt_lines`**: `receiptId` (FK), `purchaseOrderLineId` (FK `(organization_id, purchase_order_line_id)`), `quantityAccepted`, `quantityRejected` numeric(14,3) ≥ 0 (check sum > 0), `rejectReason` `reject_reason` null (needed when rejected > 0), `rejectNote` ≤ 200 (needed for `other`), `rate` numeric(14,2), `value` numeric(14,2) check `= round(quantity_accepted * rate, 2)`. `unique (receipt_id, purchase_order_line_id)`; index `(organization_id, purchase_order_line_id)`.

**`goods_receipt_photos`**: `receiptId`, `fileId`, `thumbFileId` (unique each), `position` 0–9.

### PR 6 · `0045_receiving_guards.sql` (custom)
- `goods_receipts_append_only` (only the `reversed_*` columns change, once); `goods_receipt_lines_fixed`; `goods_receipt_photos_fixed`; `goods_receipt_photos_purpose` (`delivery_note`).
- `goods_receipt_lines_rate_matches` (equals the PO line's rate); `goods_receipt_within_order` (constraint trigger: Σ accepted on not-reversed receipts ≤ the line's quantity); `goods_receipts_po_open` (insert only while the PO is `approved` or `partially_received`).
- TRUNCATE refused.

**Migration safety:** additive only (new enums, tables and nullable columns). Enum values used in the same migration are cast with `::text`. The 0039 backfill and the 0043 role and rule inserts are idempotent and tested from a database at `0037` (`budget-controls.migration.test.ts`, `purchasing.migration.test.ts`, as `encumbrance-clear-rule.migration.test.ts` does). `ON UPDATE RESTRICT` on the PO → project company FK is intended. No table rewrites.

---

## 5. oRPC contract

Files: `packages/shared/src/contacts/` (kind, roles, `contactBase`), `packages/shared/src/statutory/codes.ts`, `packages/shared/src/projects/procurement-catalog.ts` (zod-free: trades, bodies, reject reasons, limits `MAX_PO_LINES = 100`, `MAX_REQUEST_LINES = 50`, `MAX_DELIVERY_PHOTOS = 10`, `EXPIRY_WARNING_DAYS = 30`, `SCORECARD_MIN_POS = 3`, `GOODS_MESSAGES`; pure `lineAmount`, `poTotals(lines, vatRate)`, `leftOnLine`, `registrationState(expiresOn, today)`, `scoreWords`), `vendors-schema.ts`, `vendors-contract.ts`, `procurement-schema.ts`, `procurement-contract.ts`, `goods-schema.ts`, `goods-contract.ts`; `costs-schema.ts` and `costs-contract.ts` (PR 1). Procurement procedures are on `forFeature('projects.procurement')`; PR 1's are on `forFeature('projects.costs')`. All use `strictObject` inputs and `paginated` lists. Project data goes through `projectScope`.

**Shapes (sketch):**
- **`vendorRow`:** `{ id, name, kind, trades, registration: { body, number, expiresOn, state } | null, scorecard: { onTimePercent, priceVsLibraryPercent, acceptedPercent, basedOn } | null, openPos: { count, total }, archivedAt }`. The scorecard and open POs come from the viewer's scope.
- **`vendorDetail`** = row + `{ phone, email, address, rcNumber, tin, vatRegistered, paymentTerms, registrations: [...current and past], recentPos: poRow[] (≤ 10, in scope), version, can: { edit, archive } }`.
- **`requestRow`:** `{ id, reference, project, status, neededBy, area, requestedBy, lines: { id, boqItemId, description, unit, quantity, boqRate, quantityLeft, onPo: { poId, reference } | null }[], estimate, notInBoq: number, cancelled }`.
- **`poRow`:** `{ id, reference, project, entity, vendor: { id, name }, status, waiting: { requestId, waitingOn: string } | null, lastDecision: { outcome: 'rejected' | 'expired', by, comment, at } | null, total, received: { accepted, of, unit } | null, deliverBy, poDate }`.
- **`poDetail`** = row + `{ lines: { …, leftQuantity, aboveBoq: money | null, notInBoq }, subtotal, vat: { rate, amount } | null, deliverTo, paymentTerms, receipts: grnRow[], request: { id, reference } | null, approvedBy: { name, at }[], approvalBasis, warnings: ('no_tin' | 'registration_expiring' | 'registration_expired')[], can: { edit, send, close, cancel, receive, download }, version }`.
- **`grnRow`:** `{ id, reference, receivedOn, lines: { poLineId, description, accepted, rejected, rejectReason, value }[], value, photos: { fileId, thumbFileId }[], signedForBy, recordedBy, queued, reversed: { reason, by, at } | null }`.
- **`goodsSetup`** (offline cache): `{ openPos: { id, reference, project: { id, name }, vendorName, deliverBy, lines: { id, kind, description, unit, quantity, left }[] }[] (≤ 50, in scope, approved or partially received), signedForDefault }`.

### Budget controls (PR 1)
| Procedure | Change |
|---|---|
| `projects.boq.addItem` / `updateItem` / `removeItem` | input gains optional `changeId` (phone-made uuid, add only) and `reason?` (≤ 300); output gains `waiting: { requestId, waitingOn } \| null` (null when it ran). CONFLICT `waiting_for_approval`, plus the engine's refusals |
| `projects.boq.list` | `summary` gains `pending: { requestId, kind, description, phaseId, amount, waitingOn, mine }[]` |
| `projects.boqImport.commit` / `undo` | output gains `waiting`; CONFLICT `job_waiting` on a second commit |
| `projects.budget.get` | `budgetView` gains `baselines: { version, trigger, total, reason, by, at }[]` and `canSupersede` |
| `projects.budget.supersede` (new) | `{ projectId, expectedTotal, reason }` → `budgetView`; CONFLICT `not_baselined`, `stale`, `empty_boq` |

### Vendors (PR 2)
| Procedure | Input (sketch) | Output | Errors |
|---|---|---|---|
| `projects.vendors.list` | `paginationInput.extend({ search?, role?: 'vendor' \| 'contractor', registration?: 'expiring' \| 'expired', archived?: boolean })` | `paginated(vendorRow)` | – |
| `projects.vendors.get` | `{ id }` | `vendorDetail` | NOT_FOUND |
| `projects.vendors.options` | `{ search?, materialIds?: id[] ≤ 20, page }` (not archived) | `paginated({ id, name, registration, scorecard, latest: { materialId, rate, rateOn }[] })` | – |
| `projects.vendors.create` | `{ kind, name, roles, trades, phone?, email?, address?, rcNumber?, tin?, vatRegistered, paymentTerms? }` | `vendorDetail` | CONFLICT `name_taken`, `rc_taken` |
| `projects.vendors.update` | `{ id, expectedVersion, …same optional }` | `vendorDetail` | CONFLICT `stale`, `name_taken`, `rc_taken`, `vendor_archived` |
| `projects.vendors.archive` / `restore` | `{ id }` (idempotent, Undo) | `vendorDetail` | CONFLICT `vendor_has_open_pos` ("BUA Distributors Ltd has 2 open POs. Close or cancel them before archiving."), `name_taken` (restore) |
| `projects.vendors.addRegistration` | `{ vendorId, body, bodyOther?, number, expiresOn, certificateFileId }` | `vendorDetail` | NOT_FOUND (file not the caller's ready `vendor_certificate`); BAD_REQUEST `body_other_needed` |
| `projects.vendors.removeRegistration` | `{ id, reason }` | `vendorDetail` | CONFLICT `already_removed` |
| `projects.rates.add` | gains `vendorId?` (sets `supplierName` from the vendor) | `rateRow` (+ `vendor`) | NOT_FOUND (vendor) |

### Requests and POs (PR 4)
| Procedure | Input (sketch) | Output | Errors |
|---|---|---|---|
| `projects.requests.list` | `paginationInput.extend({ projectId?, status? })` | `paginated(requestRow)` | NOT_FOUND (project) |
| `projects.requests.get` | `{ id }` | `requestRow` | NOT_FOUND |
| `projects.requests.create` | `{ projectId, neededBy, areaId?, note?, lines: ({ boqItemId, quantity } \| { description, unit, quantity })[] 1–50 }` | `requestRow` + `goesTo: { name }[]` | NOT_FOUND; CONFLICT `project_archived`, `not_in_construction`? (no: any open project); BAD_REQUEST `needed_by_past` |
| `projects.requests.cancel` | `{ id, reason }` | `requestRow` | CONFLICT `request_ordered` ("MR-0012 is on PO-0007. Cancel the PO first."), FORBIDDEN (not requester and no edit) |
| `projects.po.list` | `paginationInput.extend({ projectId?, vendorId?, status?, search? })` | `paginated(poRow)` | – |
| `projects.po.get` | `{ id }` | `poDetail` | NOT_FOUND |
| `projects.po.suggest` | `{ projectId, vendorId?, lines: ({ boqItemId } \| { materialId })[] }` | `{ lines: { rate, source: 'vendor' \| 'library' \| 'boq', rateOn }[], vendors: vendorOption[] (best recent price first) }` | NOT_FOUND |
| `projects.po.create` | `{ projectId, vendorId, requestLineIds?, deliverBy, areaId?, siteContactName?, siteContactPhone?, paymentTerms?, lines: ({ requestLineId?, boqItemId?, phaseId, kind, description, unit, quantity, rate, materialId? })[] 1–100 }` | `poDetail` | NOT_FOUND; CONFLICT `registration_expired`, `vendor_archived`, `project_archived`, `unit_mismatch`, `request_line_taken`, `phase_mismatch` (BoQ item in another phase), `vat_rule_missing` |
| `projects.po.update` | `{ id, expectedVersion, …same optional }` (draft, not waiting) | `poDetail` | CONFLICT `stale`, `not_draft`, `waiting_for_approval` ("Cancel the approval request to change PO-0007.") |
| `projects.po.send` | `{ id, expectedVersion, reason? }` → `requestOrRun` | `{ po: poDetail, outcome: 'approved' \| 'waiting', notice }` | as update, plus the engine's `no_approver` ("Nobody else can approve this in Victoria Gardens Dev. Ltd. …"), `registration_expired` |
| `projects.po.close` | `{ id, reason }` | `poDetail` | CONFLICT `po_not_open` |
| `projects.po.cancel` | `{ id, reason }` (cancels a waiting request too) | `poDetail` | CONFLICT `po_partly_received` ("Part of this order has arrived. Close it instead."), `po_not_open` |
| `projects.po.pdfLink` | `{ id }` | `{ url, expiresAt, fileName: 'PO-0007.pdf' }` | NOT_FOUND; CONFLICT `po_not_issued` |

- **`send` and execute:** lock the PO, recompute the PO date, VAT (rule on that date) and totals, and bump the version. Then `requestOrRun(tx, ctx, poApprovePlugin, { payload: { poId, version, total }, reason })`. **Execute** (as the maker, in the approving transaction): lock and re-check `draft`, `version`, total, the vendor not archived, registration not expired (today), the project writable, and the VAT rule unchanged (else `StaleError` "PO-0007 changed after this was asked"). Capture each line's library rate, write `po` rates, set `approved`, the basis, `approved_at`/`_by` and `issued_snapshot`, and audit `projects.po.approved` with `approvalMetadata(meta)` (or "No approval needed under ₦5,000,000").

### Goods received (PR 6)
| Procedure | Input (sketch) | Output | Errors |
|---|---|---|---|
| `projects.goods.setup` | `{}` | `goodsSetup` | – |
| `projects.goods.receive` | `{ clientId, expectedUserId, purchaseOrderId, receivedOn, savedOnDeviceAt, queued, deliveryNoteNumber?, signedForBy, lines: { poLineId, accepted, rejected, rejectReason?, rejectNote? }[], photos: { fileId, thumbFileId }[] 1–10 }` | `{ receipt: grnRow, po: poRow, replayed }` | NOT_FOUND; CONFLICT `over_receipt` (names the line and what's left), `po_not_open` ("PO-0007 was closed on 3 Dec."), `client_id_taken`, `wrong_user`; BAD_REQUEST `photo_needed` ("Add a photo of the delivery note."), `reject_reason_needed`, `date_out_of_window`, `before_approval` |
| `projects.goods.list` | `paginationInput.extend({ projectId?, purchaseOrderId? })` | `paginated(grnRow)` | – |
| `projects.goods.get` | `{ id }` | `grnRow` | NOT_FOUND |
| `projects.goods.reverse` | `{ id, reason }` | `{ receipt, po }` | CONFLICT `already_reversed`, `po_closed`, `goods_billed` ("Finance has billed this delivery. Ask finance to reverse the bill first.", unreachable until Finance) |

- **`receive`, one transaction:** look up `(organization_id, client_id)` first (replay: same author → stored, `replayed: true`; anyone else → CONFLICT). Lock the PO `FOR UPDATE`. Check each line's left, rejected reasons, photos (the caller's ready `delivery_note` files), and dates (received on ≤ Lagos today of `received_at`, ≥ the PO's approval day, and ≥ received_at − 30 days when queued, else ≥ today − 7). Insert the receipt, lines (rate copied, value computed with `Decimal`) and photos, then the PO status (`partially_received` / `received`). Audit `projects.goods.received` (`metadata: { poId, value, lines, queued }`). Committed and actual move through `phaseCosts` reads, and the scorecard through its SQL: all in the same commit (nothing is stored).

### Existing procedures that change
| Procedure | Change |
|---|---|
| `projects.get` | `costs` gains `committed: money`, `actual: money` (from `phaseCosts`; `'0.00'` without procurement), `can.archive` reflects open POs |
| `projects.boq.list` | items gain `used: { quantity, percent } \| null` (accepted, not reversed; null without procurement); `atTodayRates` narrows to the unordered quantity |
| `projects.boq.removeItem` / `updateItem` (phase) | CONFLICT `item_costed` ("PO-0007 uses this item, so it stays. Change its quantity instead."; pre-checked, with `isForeignKeyViolation(e, 'purchase_order_lines_boq_item_fk')` as the backstop) |
| `projects.boqImport.undo` | CONFLICT `import_costed` (pre-checked with one `exists` over PO and request lines on the job's items; the FK is the backstop) |
| `projects.phases.set` | `phase_in_use` "Substructure has purchase orders." |
| `projects.archive` | CONFLICT `po_open` "Close or cancel PO-0007 before archiving this project." (approved, partially received, or draft with a pending request) |
| `projects.update` (company) | CONFLICT `project_has_pos` "Projects with purchase orders stay in their company." (pre-check; the FK is the backstop) |
| `projects.rates.withdraw` | `rate_from_po` becomes reachable |
| `projects.home` | `pm` gains `procurement: { inApproval: { count, total, focus: { poId, reference, waitingOn } \| null }, queue: { items: procurementQueueItem[], total }, deliveriesToday: { poId, reference, project, vendorName, summary }[] (≤ 8) } \| null`; executive `budget` is unchanged in shape and ordered in SQL |

**`procurementQueueItem`** (its own union, as `siteQueueItem` is): `request_waiting` (due = needed by; rose when past, amber within 2 days, else slate) · `delivery_due` (due = deliver by, only when ≤ today; rose when past) · `po_rejected` (due = the decision day; amber; leaves once the PO is edited, sent or cancelled) · `registration_expiring` (vendors with an open PO or a PO in the last 90 days in view; due = expiry; amber, rose once expired).

`common/errors.ts` adds the CONFLICT codes above plus `waiting_for_approval`, `not_baselined`, `job_waiting`, and BAD_REQUEST `needed_by_past`, `photo_needed`, `reject_reason_needed`, `date_out_of_window`, `before_approval`, `body_other_needed`.

### The costs seam (hooks 1 and 2, PR 4 and PR 6)
`phase-costs.ts` keeps one exported read and gains one SQL fragment:
- **Signature:** `phaseCosts(db, ctx: { organizationId, features }, projectIds)`. It returns the empty map when `projects.procurement` isn't available (flag behaviour, §6). `COSTS_SOURCE` becomes `costsSource(ctx)`: `'purchasing'` with the feature, else `'none'`. Both callers pass `ctx`.
- **Body** (PR 4 ships the committed half with `accepted = 0`; PR 6 adds the receipts join):
  ```sql
  with received as (
    select grl.purchase_order_line_id as line_id,
           sum(grl.quantity_accepted) as qty, sum(grl.value) as value
    from goods_receipt_lines grl
    join goods_receipts gr on gr.organization_id = grl.organization_id and gr.id = grl.receipt_id
    where grl.organization_id = $org and gr.reversed_at is null and gr.project_id = any($ids)
    group by 1)
  select l.phase_id,
    coalesce(sum(round((l.quantity - coalesce(r.qty, 0)) * l.rate, 2))
      filter (where po.status in ('approved','partially_received')), 0)::numeric(14,2) as committed,
    coalesce(sum(r.value), 0)::numeric(14,2) as actual
  from purchase_order_lines l
  join purchase_orders po on po.organization_id = l.organization_id and po.id = l.purchase_order_id
  left join received r on r.line_id = l.id
  where l.organization_id = $org and l.project_id = any($ids)
    and po.status in ('approved','partially_received','received','closed')
  group by l.phase_id
  ```
  This uses `purchase_order_lines (organization_id, project_id, phase_id)` and `goods_receipt_lines (organization_id, purchase_order_line_id)`. Cancelled and draft POs never count.
- **`projectSpentSql`** (new export): the same sums grouped by `project_id` as a correlated sub-select, for Home.
- **`budgetPart` (hook 2):** select `spent = projectSpentSql` and `over_by = greatest(spent − budget, 0)` in the ordering query and `orderBy(desc(overBy), desc(projectBudgetSql), asc(projects.id)).limit(BUDGET_PANEL_LIMIT)`. Delete the TypeScript `items.sort` and the second `phaseCosts` call. `overBy` on each item comes from the shared `overBy(spent, budget)` (Decimal) for wording parity. The response shape is unchanged.
- **`budgetView`:** unchanged code path. It now shows numbers, and `costsFrom` reads `costsSource(ctx)`. The Budget tab and the panel need no new shapes. The project header facts need the two additive `projects.get` fields above (question 19).

---

## 6. Permissions

| Procedure | Module × action ("Only … can ___") | Default roles |
|---|---|---|
| `vendors.list`, `get`, `options`; `requests.list`, `get`; `po.list`, `get`, `suggest`, `pdfLink`; `goods.list`, `get`; home parts; facts and *Used* | projects.view ("see purchases") | Owner, Admin, PM, Land & legal, Sales, Finance, Facility, Viewer |
| `vendors.create`; `requests.create`; `po.create`, `po.update` (draft); `goods.setup`, `goods.receive` | projects.create ("add vendors, request materials, draft POs and receive goods") | Owner, Admin, PM |
| `vendors.update`, `addRegistration`, `removeRegistration` | projects.edit **and no company or project limit** (`requireAllEntities`, as decision B for materials; question 6) | Owner, Admin, PM (unlimited) |
| `vendors.archive`, `restore` | projects.delete **and no limit** | Owner, Admin, PM (unlimited) |
| `requests.cancel` | projects.create for the requester's own request, else projects.edit (checked in the service) | Owner, Admin, PM |
| `po.send`, `po.close`, `po.cancel` | projects.edit ("send and close purchase orders") | Owner, Admin, PM |
| `goods.reverse` | projects.delete ("reverse goods received") | Owner, Admin, PM |
| Approving `projects.po.approve` | projects.approve, named in the rule's step, with access to the PO's company (engine) | Finance and Owner by default rules; Admin and PM if rules name them |
| PR 1: BoQ writes on a baselined project | unchanged permissions; money-moving changes go through `projects.boq.change` | – |
| PR 1: approving `projects.boq.change` | projects.approve, named in the step (default Owner or Admin) | Owner, Admin |
| PR 1: `budget.supersede` | projects.edit **and owner** (`requireOwner("Only owners can supersede the original budget.")`) | Owner |

- **Scope:** requests, POs and goods go through `projectScope` (company and project limits, decision 0030). Outside it, they are NOT_FOUND. Vendors are organization-wide and visible to every member with `projects.view`. Scorecards, open POs and recent POs count only projects in the viewer's scope (spec *Project access limit*). Halima sees BUA's scorecard from Victoria Gardens Phase 2's POs only.
- **Entity:** a PO belongs to the project's company. The approval request carries that `entityId`, so approvers need that company. The `?entity=` filter narrows lists and Home.
- **Default roles:** `DEFAULT_ROLES` Finance `projects: 'view' → 'viewApprove'`. Migration 0043 updates existing organizations.
- **Maker-checker:** `projects.po.approve` (spec table); `projects.boq.change` (PR 1). Nothing else (spec question 9): requests, receipts and reversals are evidential and audited.
- **Tests:** `permissions-matrix.test.ts` covers every new procedure × nine roles, plus Funmi (admin limited to Parkview), Halima (PM limited to Victoria Gardens Phase 2) and Aisha (Finance: views and approves, can't draft).

### Flag behaviour
| State | What happens |
|---|---|
| `projects.procurement` off (or `projects.costs` off, which it requires) | Every procurement procedure answers NOT_FOUND. Hidden: the *Vendors* nav item, `/vendors*`, `/purchase-orders*`, `/goods/new`, the *Purchases* tab and ⋯ **Raise PO** / **Request materials**, ⌘K entries, the PM tile (back to the placeholder "—" with `kpiNote`), `procurement` null on Home, the BoQ *Used* column (`used: null`), the facts' committed and actual (shown only with the feature). The Budget tab reads ₦0 with the "once purchasing is set up" line (`costsFrom: 'none'`). *Add quote* falls back to a typed supplier. The PO rules are hidden on Approval rules (catalog `feature`). Waiting PO requests can't be decided (NOT_FOUND), and the inbox hides them. Queued deliveries on phones are refused on sync with "Purchasing isn't available in Vento Homes Ltd right now." and kept. The data stays. |
| `projects.costs` off | PR 1's `projects.boq.change` and supersede are absent with the BoQ (as slice 3). |
| `projects.site_diary` off, procurement on | The outbox runner, chip, service worker and offline start still run for members who can receive goods (the rule changes from "diary" to "diary or goods"). |

---

## 7. Audit and approvals

**New audit actions** (labels and field labels in `audit/projects-labels.ts`; `labels.test.ts` fails without them):
- `projects.vendor.created`, `.updated` (before → after), `.archived`, `.restored`, `.registration_changed` (`metadata.change: 'added' | 'removed'`, body, number, expiry); target `{ type: 'vendor', id, label: name }`.
- `projects.request.created` (lines, estimate), `.cancelled` (reason); target the project, `metadata.requestId`.
- `projects.po.created`, `.updated` (draft, before → after per line and field), `.sent` (outcome), `.approved` (with `approvedBy` or `noRule`; `ratesAdded`), `.closed` (reason, released amount), `.cancelled` (reason); target the project, `metadata: { poId, reference, entityId, total }`.
- `projects.goods.received` (`metadata: { poId, receiptId, value, queued }`), `.reversed` (reason, value); target the project.
- PR 1: `projects.budget.superseded` (from → to total, reason, version); `projects.boq.item_changed` and `.imported` gain `approvalMetadata(meta)`.
- Files: `projects.file.link_issued` for certificates, delivery notes and the PO PDF.

**Activity:** request, PO, goods and budget events show in the project's *Activity* column. Vendor events show in the audit log and on the vendor profile's history line (not in a project).

**Approvals (registered in `approvals/registry.ts`):**

| Key | Module · feature | Amount | whenNoApprover | whenNoRule | Excluded | Defaults |
|---|---|---|---|---|---|---|
| `projects.po.approve` | projects · `projects.procurement` | PO total incl. VAT (NGN) | `refuse` | `run` | the maker | Over ₦5,000,000: Finance; over ₦20,000,000: Finance → Owner |
| `projects.boq.change` (PR 1) | projects · `projects.costs` | money moved | `sole_owner` | `run` | the maker | Any amount: Owner or Admin |

- **`po` describe:** title "PO-0007 · Cement, 2,000 bags · BUA Distributors Ltd" (the first line and "+ 2 more"), project, company, lines (Field · Before · After as "Line 1: 2,000 bags × ₦9,800 = ₦19,600,000"), VAT, total, "Substructure: ₦18,400,000 left after this PO" per phase (budget − spent − this PO before VAT), the vendor's scorecard and registration, "Not in the BoQ" lines and "₦1,200 above BoQ" lines, and a link to the PO. `approveLabel`: "Approve ₦21,070,000 PO". `appliesTo` reads the PO's company.
- **`boq.change` describe:** "Victoria Gardens Phase 2 · Superstructure · Additional columns, Block C", before → after quantity, rate and amount, "Budget ₦3,100,000,000 → ₦3,150,000,000 · original ₦3,050,000,000".
- **Plug-in tests** (`po.approvals.test.ts`, `boq-change.approvals.test.ts`) through the real service: no rule runs at once; a rule waits and changes nothing; the last approval runs it; an edited PO, an expired registration or a changed VAT rule expires the request; the maker can't approve; "nobody else" refuses before saving. **An API call can't set `approved` outside `execute`**: inputs are strict, and a raw update fails `purchase_orders_approved_by_engine`.

---

## 8. Role homes and performance

| Part | Content |
|---|---|
| **PM *POs in approval*** (tile 3, `live: 'projects_pos'`) | "₦21.1M" (total waiting, compact, full in the title) · "PO-0007 with Olumide Bankole" (with several: "3 POs · oldest PO-0005 with Finance") · none: "Nothing waiting" with **New purchase order** for those who can draft. Follows `?entity=` and `?project=`. |
| **PM queue** | The four `procurementQueueItem`s merged with `queue` and `siteQueue` by `byDueThenImpact`: "MR-0012 waiting for a PO · needed by 5 Dec" → **Raise PO** · "Delivery due today · PO-0007, 2,000 bags cement" → **Receive goods** · "PO-0007 rejected by Aisha Bello" → **Open PO** · "Ikeja Piling's COREN expires in 17 days" → **Open vendor**. |
| **PM *Today on site*** | Deliveries due today (or overdue and open) per project under the diary entries: "Delivery due · PO-0007 · BUA Distributors · 2,000 bags" → **Receive goods**. |
| **PM phone** | Purchases tab sticky **Request materials**; queue actions open `/goods/new?po=` and the request sheet. |
| **Site engineer** | The same, fixed to her project. |
| **MD** | Nothing new. *Budget variance* now shows spending, ordered by overrun in SQL. |

**Loading:** procurement home parts ride the projects home chunk (`projects-home.ts` → `pm-section.tsx`). `projects.home` stays one read (the procurement part runs in the same `runQueries` batch).

**Bundle (Home's first load, gzipped): from ~199.2 KB, never above 199.8 KB**, reported before and after in PRs 1, 3, 5 and 7. *Update 6 Dec 2026:* after PR 3 it measured 199.8 KB; replacing tailwind-merge with our own class merge (decision 0039) brought it to 193.9 KB, so PRs 5 and 7 have 5.9 KB under the 199.8 KB ceiling. Entry-side additions only:
- route-tree entries for `/vendors`, `/vendors/$vendorId`, `/purchase-orders/new`, `/purchase-orders/$poId`, `/goods/new` (five; requests are sheets on the project page, not routes) and their search parsers in `ALLOWED` (reusing the shared `pageSearch` parser, so no new code);
- `purchases` in `PROJECT_TABS` and its params; the *Vendors* nav item reusing an icon already in the entry (`ClipboardCheck`, the tile's icon); the `projects_pos` live key; the boot rule's `/goods/new` path. **Estimate: +0.4–0.5 KB.**
- **If the measured total passes 199.8 KB, trim in this order** (each is a known saving, decided in the PR, logged in CHANGES.md if user-visible): (1) `/purchase-orders/new` becomes `/purchase-orders/$poId` with `$poId = 'new'` (one route entry fewer, ~90 B); (2) the vendor profile becomes a sheet on `/vendors` (`?vendor=`), as the material sheet is (~90 B; a departure from the ContractorProfile page); (3) `kpiNote`'s module list moves into the lazy home chunk (~150 B). If all three aren't enough, stop and ask the owner (question 20).
- `FORBIDDEN` adds `features/vendors/`, `features/procurement/`, `features/goods/`, `@react-pdf` (must never appear in web).

**Chunk budgets (gzipped):** `/vendors` ≤ 35 KB; `/vendors/$id` ≤ 30 KB; vendor and registration sheets ≤ 15 KB each; *Purchases* tab ≤ 25 KB; request sheets ≤ 18 KB; `/purchase-orders/new` ≤ 45 KB; `/purchase-orders/$id` ≤ 35 KB; `/goods/new` ≤ 38 KB **without zod or decimal.js** (zod-free `GOODS_MESSAGES` and plain-integer milli-unit arithmetic for "left", as the diary form does), precached; projects home chunk ≤ 22 KB (from ≤ 18).

**API:** `po.list` and `vendors.list` p95 ≤ 200 ms with 5,000 POs (scorecard and received sums in one grouped query per page; no N+1); `phaseCosts` for 50 projects ≤ 30 ms; `goods.receive` ≤ 150 ms; `pdfLink` first render ≤ 1 s, later ≤ 100 ms. `EXPLAIN ANALYZE` noted in PRs 4 and 6 (budget panel, phaseCosts, scorecard).

**Server-side PDF:** `@react-pdf/renderer` in `apps/api` only (decision 0037). Inter Regular and SemiBold TTF (Latin) in `apps/api/src/documents/fonts/`.

---

## 9. Web

### Routes (`apps/web/src/routes/_app/_shell/`)
- `vendors.tsx` (lazy): `staticData.module = 'projects'`, no project filter. Search: `q`, `role`, `registration`, `archived`, `page`, `sheet=new`.
- `vendors/$vendorId.tsx` (lazy): `sheet=edit|registration`.
- `purchase-orders/new.tsx` (lazy): search `project`, `request` (pre-fill), `vendor`. Project filter shown.
- `purchase-orders/$poId.tsx` (lazy): `grn=<id>` (receipt sheet), `dialog=close|cancel`.
- `goods/new.tsx` (lazy, precached, offline start): search `po`.
- `projects/$projectId.tsx`: `tab` gains `purchases` (with the feature); params `request=new|<id>`, `status`, `listPage`.

### Screens

| Screen | Board | Approved design? | Build from |
|---|---|---|---|
| Vendors list `/vendors` | Contractors, ContractorsMobile | Yes | `PageHeader` "Vendors and contractors" · "18 vendors · 2 registrations expire in 30 days" · **Add vendor** · chips All, Vendors, Contractors, Expiring, Expired, Archived · `SearchField` "Search vendors". Columns Vendor (name, kind) · Trade · Registration ("COREN · Expires 31 Mar 2027"; amber "Expires 12 Dec 2026"; rose "Expired 1 Oct 2026") · Score ("On time 92% · Price +3% · Accepted 99%" or "Not enough history") · Open POs ("2 · ₦31.4M") · Status. 375 px: cards with a chip row and sticky **Add vendor**. Empty: "No vendors yet. Add the suppliers and contractors you buy from." → **Add vendor**. Departures: one list for both roles, no "new contracts blocked" (POs), no star score. |
| Vendor profile `/vendors/$id` | ContractorProfile (+Mobile) | Yes, partly | Header: name · trades · RC · TIN ("No TIN" amber) · VAT registered; ⋯ **Edit vendor**, **Archive**; primary **New purchase order**. Expiry banner (amber or rose, with **Add renewed certificate**). *Registration* card (current per body; past ones under "History"; ⋯ **Remove** with a reason; **Add registration**; certificate preview by 5-minute link). *Scorecard* (three measures with "Based on 4 POs"). *Purchase orders* (recent 10 in scope → PO). Departures: no CAC verified, insurance, bank, payments, WHT, contracts, safety or paperwork reviews, **Request renewal**, **Contact**. |
| Vendor sheet (`?sheet=new\|edit`) | – | No (`pattern`) | `SheetFrame` "Add vendor" / "Edit vendor": Kind (company or individual), Name, Vendor and/or Contractor, Trades (chips, up to 5), Phone, Email, Address, RC number, TIN, VAT registered (switch, "VAT is added to their POs"), Payment terms. **Save vendor**. `UnsavedChangesDialog`. Name taken → "Open it". |
| Registration sheet (`?sheet=registration`) | – | No (`pattern`) | Body (COREN, CORBON, ARCON, Other + name), Number, Expires on (date), Certificate (`FileDrop`, PDF or photo, 25 MB). **Save registration**. Renewal copy: "Add the renewed certificate. The old one stays in the history." |
| *Purchases* tab | ProjectDetail (Contractors & POs card) | Partly | Three sections. **Requests** (open first): "MR-0012 · 2,000 bags cement · needed by 5 Dec · Halima Yusuf" · "Waiting for a PO" / "On PO-0007" → request sheet. **Purchase orders**: chips All, Waiting, Open, Received, Closed · rows "PO-0007 · BUA Distributors · ₦21,070,000 · 1,200 of 2,000 bags · Deliver by 5 Dec" with `StatusBadge` → PO page. **Deliveries**: GRN rows. Primary **Request materials**; **New purchase order** for editors. Empty: "No purchases yet. Request materials from site, or raise a PO." 375 px: cards, sticky **Request materials**. |
| Request materials sheet (`?request=new`) | MaterialRequest, MaterialRequestMobile | Yes | Title "Request materials" · project (fixed from the page) · items picker (BoQ search: description, "12,400 bags left at ₦8,600"; **Add item not in the BoQ**: description, unit) · quantity per line · "Needed on site by" (date, today default + 3 days) · Area chips · Note. Footer: "Goes to Kunle Ojo to order. Estimate at BoQ rates: ₦17,200,000." **Send request**. Departure: no "Over your ₦5m limit / goes to Finance and MD" (requests need no approval). Offline: **Send request** off with "You're offline. Requests need a connection; deliveries can be saved offline." |
| Request sheet (`?request=<id>`) | MaterialRequest (detail) | Yes | Lines with "On PO-0007" or "Waiting for a PO", estimate, requester, needed by. **Raise PO** (editors; pick lines when converting in parts, default all waiting) · ⋯ **Cancel request** (reason dialog). Departure: no **Reject**. |
| New purchase order `/purchase-orders/new` | POCreate | Yes | `ProcurementSteps` (Material request ✓ · Purchase order · Goods received · Bill and pay muted). Header "New purchase order from MR-0012". **Vendor** picker (`vendors.options` for the lines' materials: name, last price, scorecard, registration; expired disabled with its message). **Lines** table: description, phase (select; fixed for BoQ items), qty, unit, rate (`MoneyInput`, source chip "BUA · 25 Nov" / "Library" / "BoQ"; "₦1,200 above BoQ" amber), amount; **Add line**. Deliver to (area, site contact), Deliver by, Payment terms. Totals: subtotal, "VAT 7.5%", total. Approval line from `approvals.preview`: "Over ₦20,000,000: Finance, then Owner approve." / "Under ₦5,000,000: issued at once." Warnings: "No TIN for BUA Distributors Ltd. Finance will deduct WHT at the higher rate unless one is added." **Save draft** · primary **Send for approval** (opens the shared *Send for approval* sheet with **Why?**) or **Issue PO**. 375 px: line cards, sticky primary. Departures: quote comparison from the rates library (no quotes record); "Your limit (PM)" replaced by the rule line. |
| PO detail `/purchase-orders/$id` | PODetail, PODetailMobile | Yes | Header "PO-0007" · status ("Draft", "Waiting for approval by Finance", "Approved · awaiting delivery", "Partly received", "Received", "Closed", "Cancelled") · vendor, lines summary, project. Actions by state: draft → **Edit** (opens the create page in edit mode), **Send for approval** / **Issue PO**, ⋯ **Cancel PO**; waiting → `WaitingForApproval` with **Cancel request**; approved+ → **Download PDF**, **Share** (phones), **Receive goods**, ⋯ **Close PO**, **Cancel PO** (nothing received). Steps indicator. Stat tiles Ordered (incl. VAT) · Received ("1,200 of 2,000") · Billed and Paid muted "With Finance". Lines with received per line. *Deliveries* (GRN rows → sheet). *History* (TimelineItem from the audit). Rejected: rose note "Rejected by Aisha Bello · "Use Lekki Building Supplies"" with **Edit** and **Send again**. |
| Close / Cancel PO dialogs | – | No (`pattern`) | `ConfirmDialog` with reason (3–300): "Close PO-0007? The 400 bags not delivered leave committed cost." **Close PO** / "Cancel PO-0007? Nothing has arrived, so the whole order is cancelled." **Cancel PO**. |
| Receive goods `/goods/new?po=` | GoodsReceived, GoodsReceivedMobile | Yes | "Receive goods · PO-0007" · vendor · ordered. Per line: Accepted (pre-filled with what's left; stepper and input), Rejected, Why rejected (chips Damaged, Wrong item, Short, Other + note); work lines: "Work certified" as quantity or % toggle. Delivery note number, **Photo of delivery note** (camera; up to 10; compressed as site photos), Signed for by (default the member). **Save delivery** / **Save delivery (offline)**. PO picker when opened without `?po=` (cached open POs). Offline banner. Departure: "Signed for by" is a name; no automatic short-delivery note. |
| Receipt sheet (`?grn=`) | GoodsReceived (detail) | Partly | Lines accepted/rejected with reasons and values, photos (preview), who, when, "Saved offline · synced 18:02". ⋯ **Reverse** (delete permission; reason dialog). Reversed: struck through with the reason. |
| Outbox chip and queue sheet (changed) | OfflineBanner | `pattern` (built) | Rows gain "Delivery · PO-0007 · 1 photo · 0.4 MB"; refused delivery: reason + **Edit and send again** (opens `/goods/new` with the queued values and photos) and **Remove from this phone**. Sign-out warning counts deliveries too. |
| PO PDF | DocPO | Yes | Letterhead (company name, RC, address, contact line from the snapshot), "Purchase order PO-0007", date, vendor block with TIN, Deliver to, Deliver by, Payment terms, lines, VAT 7.5%, Total, fixed terms (Quote, Short or damaged, Bank details), Requested by (MR) and Approved by blocks, "PO-0007 · Page 1 of 1". Departures: no "less WHT 2%", no verify link (Documents). |
| Approval detail (PO, BoQ change) | Approvals | Yes (engine) | From `describe`. Nothing new in the web beyond chip text. |
| *BoQ* tab (changed) | ProjectDetail (BoQ) | Yes | *Used* column ("1,200 of 18,400 bags · 7%"); PR 1: rows "Waiting for approval by Olumide Bankole" with **Cancel request**; per-phase strip "2 changes waiting for approval" listing pending adds; item sheet's save opens *Send for approval* when a rule applies ("This project's original budget is kept, so this change needs approval."). |
| *Budget vs actual* tab (changed) | ProjectDetail | Yes | Real committed and actual; over-budget rose state; PR 1: *Original budget* history ("v2 · superseded 3 Dec by Olumide Bankole · "QS re-measured the frame"") and owner's ⋯ **Supersede original budget** (dialog: total, reason, "The current original budget stays in the history."). |
| Import BoQ, *Import* step (changed, PR 1) | ImportWizard | Yes | On a baselined project: "The original budget is kept, so this import goes to Olumide Bankole for approval." → **Send for approval**; summary "Waiting for approval". |
| Project header (changed) | ProjectDetail | Yes | Facts **Budget used** ("₦1.2bn · 39%") and **Committed** ("₦186M"); ⋯ **Request materials**, **Raise PO**; Archive refusal names the PO. |
| PM Home parts | HomePM, HomePMMobile | Yes | §8. Departures: queue items leave when the record changes; no "waiting to sync" row (the chip). |
| ⌘K | – | `pattern` | "Request materials", "New purchase order", "Receive goods", "Go to Vendors"; PO search by reference (`po.list search`) and vendor search by name (`vendors.list search`), each a group of up to 5. |
| Sidebar | – | `pattern` | *Vendors* under Projects (after Material rates), in More on phones. |
| Material rates (changed) | MaterialRates | Yes | Source "PO-0007 · BUA · 26 Nov" links to the PO; *Add quote* supplier becomes a vendor picker ("or type a name"); withdraw hidden for PO rates. |
| Approval rules (changed) | ApprovalRules | built | Two new actions listed by the catalog; no new UI. |

**Boards vs scope** (each in CHANGES.md): ContractorProfile's CAC verified, insurance, bank, payments, WHT, contracts, site reviews, Request renewal, Contact; Contractors' "contracts" wording and star score; MaterialRequest's limit line and Reject; POCreate's quotes record and "Your limit (PM)"; PODetail's Billed and Paid (muted), "awaiting delivery" ≠ *ordered*; GoodsReceived's truck plate field (folded into the delivery note number) and short-delivery note; DocPO's WHT line and verify link.

### Folders
- `features/vendors/`: `vendors-page.tsx`, `vendors-table.tsx`, `vendors-cards.tsx`, `vendor-page.tsx`, `registration-card.tsx`, `scorecard.tsx`, `vendor-sheet.tsx`, `registration-sheet.tsx`, `vendor-picker.tsx` (used by POs and Add quote), `vendors-search.ts`, `vendor-words.ts`.
- `features/procurement/`: `purchases-tab.tsx`, `purchases-tab-lazy.tsx`, `request-sheet.tsx`, `request-new-sheet.tsx`, `request-values.ts`, `po-form-page.tsx`, `po-lines.tsx`, `po-totals.tsx`, `po-values.ts`, `po-page.tsx`, `po-actions.tsx`, `po-dialogs.tsx`, `receipt-sheet.tsx`, `procurement-steps.tsx`, `pdf-share.ts` (link → blob → `navigator.share({ files })`, falling back to download), `procurement-words.ts`.
- `features/goods/`: `goods-page.tsx`, `goods-form.tsx`, `goods-lines.tsx`, `goods-values.ts` (zod-free), `goods-setup.ts` (cache), `goods-outbox.ts` (payload builder).
- `features/site-diary/outbox/`: `types.ts` (`kind`), `db.ts` (version bump), `sync.ts` (dispatch by kind), `classify.ts` (goods refusals); `offline/boot.ts` (`/goods/new`); `sw-register.ts` (who); `scripts/sw-precache.mjs` (the goods closure).
- `features/projects/home/`: `pos-tile.tsx`, `procurement-queue.tsx`, `today-panel.tsx` (deliveries).
- `features/projects/costs/`: PR 1's `pending-strip.tsx`, `supersede-dialog.tsx`, `baseline-history.tsx`; `boq-table.tsx` (*Used*).

**Reused:** `PageHeader`, `FilterChips`, `SearchField`, `StatusBadge`, `EmptyState`, `ConfirmDialog`, `UnsavedChangesDialog`, `StatCard`, `NativeSelect`, `FileDrop`, `MoneyInput`/`cleanMoneyText`, `formatNaira`, `SheetFrame` (`features/team/sheet-frame.tsx`), the shared *Send for approval* sheet and `WaitingForApproval` (approvals feature), `TimelineItem`, `progress-bar.tsx`, `home-panel.tsx`, `queue-link.tsx`, the diary's photo pipeline (`site-diary/photos/prepare`), the outbox engine, `use-sheet-guard`, `useOverlayHistory`, `lib/connection.ts`, `ImportSteps` styling for `ProcurementSteps`.

**States:** skeletons the size of the content; offline disables online-only writes with "You're offline. …" (requests, POs, approvals: money and approvals never queue); 375 px with no sideways scroll, 44 px targets; dark mode on tokens; tabular figures; axe in light and dark.

---

## 10. Seed (golden thread)

`apps/api/src/db/seed-procurement.ts` and `seed-procurement-data.ts`, called after `seed-costs.ts`, through the real services and the engine. Idempotent: stops when PO-0007 exists. Dates are relative to the run day.
- **PR 1:** Victoria Gardens' ₦50m "Additional columns, Block C" goes through `projects.boq.change` (Kunle asks, Olumide approves), so the seed proves the flow. The baseline history shows v1.
- **Vendors (PR 2):** BUA Distributors Ltd (VAT registered, TIN), African Steel Mills, Lekki Building Supplies, Lagos Roofing Co. (COREN valid), Bayo Finishes Ltd (CORBON expiring in 10 days), Ikeja Piling Services (COREN expired 60 days ago). Cement and rebar quotes are relinked to vendors where the typed names match.
- **POs (PR 4):** history POs PO-0001 to PO-0006 (BUA ×3 received on time and late, so BUA's scorecard shows; one closed with "10 torn bags not replaced"; one cancelled). **MR-0012** by Halima (2,000 bags cement). **PO-0007** to BUA at ₦9,800: ₦19,600,000 + VAT ₦1,470,000 = **₦21,070,000**, sent by Kunle, approved by Aisha then Olumide.
- **Receipts (PR 6):** GRN-0003 1,200 bags (queued offline, synced), GRN-0004 800 bags; PO-0007 `received`. Substructure **actual +₦19,600,000**.
- `seed-procurement.test.ts` asserts: the PO totals to the kobo, VAT from the rule, substructure actual and committed, BUA's scorecard, the MD panel's order, Halima's scope (her project's POs only, BUA's scorecard from them), and that the cement rate's latest is the `po` rate.
- `e2e-fixtures.ts` gains `procurement` (resets the e2e project's requests, POs and receipts) and returns the server's Lagos `today`.
- `e2e/home/projects-home.spec.ts`: the budget panel's spent figures (updated in PRs 4 and 6 with the seed).

---

## 11. File-by-file change list, in build order

**PR 1: Budget controls (API and web, ~4 days)**
- `packages/shared/src/approvals/catalog.ts` (`projects.boq.change`); `audit/actions.ts`, `audit/projects-labels.ts`; `projects/costs-schema.ts` (+ test: `pending`, `waiting`, `baselines`, `supersedeInput`), `costs-contract.ts` (`budget.supersede`), `import-schema.ts` (`waiting` status); `common/errors.ts`.
- `apps/api/src/db/schema/costs.ts` (`budget_baselines`), `projects.ts` (`budget_baseline_id`), `imports.ts` (status, `approval_request_id`); `drizzle/0038_budget_controls.sql`, `0039_budget_controls_guards.sql`, `meta/`; `lib/errors.ts` (guards, `isForeignKeyViolation`).
- `apps/api/src/modules/projects/`: `boq-change.approvals.ts` (plug-in; payload union add/edit/remove/import/undo) and `.test.ts`; `boq-change-apply.ts` (the executors moved out of `boq.service.ts` and `boq-import.service.ts`: `applyAddItem`, `applyUpdateItem`, `applyRemoveItem`, `applyCommit`, `applyUndo`); `boq.service.ts`, `boq-import.service.ts` (`requestOrRun` when baselined and money moves); `boq-read.ts` (`pending`); `budget-writes.ts` (`baselineBudget` writes a v1 row; `supersedeBaseline`); `budget.service.ts` (+ test); `projects.router.ts`; `budget-controls.guards.test.ts`, `budget-controls.migration.test.ts`.
- `apps/api/src/approvals/registry.ts`; `modules/imports/import-jobs.ts` (sweep skips `waiting`).
- `apps/web/src/features/projects/costs/`: `pending-strip.tsx`, `supersede-dialog.tsx`, `baseline-history.tsx`, `use-item-save.ts` (preview → *Send for approval*), `boq-table.tsx` (waiting rows), `budget-tab.tsx`; `costs/import/` summary and import steps (waiting).
- e2e `projects/budget-controls.spec.ts`. Seed: the ₦50m revision through approval.
- Docs: decision 0038, 0035 *As built*, DOMAIN (*Original budget*, *Budget change approval*), SCREENS, CHANGES.

**PR 2: Vendors API (~2.5 days)**
- `packages/shared/src/contacts/*`, `statutory/codes.ts`, `projects/procurement-catalog.ts` (+ test), `vendors-schema.ts` (+ test), `vendors-contract.ts`; `projects/costs-schema.ts` (`rates.add.vendorId`); `files/purposes.ts` (`vendor_certificate`, `delivery_note`, `purchase_order_pdf` with `uploadable: false`); `features/catalog.ts` (`projects.procurement` requires `projects.costs`); `contract.ts`; `common/errors.ts`; audit labels.
- `apps/api/src/db/schema/contacts.ts`, `statutory.ts`, `costs.ts` (`vendor_id`), `index.ts`; `drizzle/0040_vendors.sql`, `0041_vendors_guards.sql`; `lib/errors.ts`.
- `apps/api/src/platform/statutory.ts` (`ruleOn(db, code, onDate)`: NOT_FOUND-free, throws `vat_rule_missing` when none) and `.test.ts`.
- `apps/api/src/modules/projects/`: `vendors-access.ts`, `vendors.service.ts` (+ test), `vendors-read.ts` (list, detail, options; scorecard SQL returning zeros until PR 4/6 tables exist, filled there), `rates.service.ts` (vendor link), `projects.router.ts`; `vendors.guards.test.ts`, `vendors.scope.test.ts`.
- `apps/api/src/modules/files/*` (purpose rules: `uploadable`), `platform/usage.ts` (`FEATURE_RECORD_COUNTERS['projects.procurement']` = POs, from PR 4; vendors until then).
- `apps/api/src/test/factories.ts` (`createVendor`, `createRegistration`), `isolation.test.ts`, `permissions-matrix.test.ts`. Seed vendors.
- Docs: decision 0036, 0005 *As built*, DOMAIN (*Contact*, *Contractor / vendor*, *Vendor scorecard*, *Statutory rule*).

**PR 3: Vendors web (~2.5 days)**
- `apps/web/src/features/vendors/*` (with tests); `routes/_app/_shell/vendors.tsx`, `vendors/$vendorId.tsx`; `features/shell/nav.ts`, `nav-paths.ts`, `nav.test.ts`; `features/material-rates/quote-sheet.tsx` (vendor picker); `features/projects/project-commands.tsx` ("Go to Vendors", vendor search); `scripts/bundle-check.mjs`.
- e2e `projects/vendors.spec.ts`; accessibility additions. Docs: SCREENS (rows 95 and 97 merged), CHANGES, help `docs/help/projects/vendors.md`.

**PR 4: Requests, POs and PDF API (~5 days)**
- `packages/shared/src/projects/procurement-schema.ts` (+ test), `procurement-contract.ts`; `approvals/catalog.ts` (`projects.po.approve`); `access/default-roles.ts` (Finance `viewApprove`) and its test; `projects/schema.ts` (`costs.committed/actual`, `procurement` home part, `procurementQueueItem`); `common/errors.ts`; audit labels.
- `apps/api/src/db/schema/procurement.ts`; `drizzle/0042_purchasing.sql`, `0043_purchasing_guards.sql`; `lib/errors.ts`.
- `apps/api/src/modules/projects/`: `requests.service.ts` (+ test), `po-access.ts`, `po-values.ts` (totals with Decimal, VAT via `ruleOn`), `po.service.ts` (+ test: create, update, send, close, cancel, suggest), `po-read.ts`, `po.approvals.ts` + `po-approve.ts` (`applyPoApproval`: re-checks, library rate capture, `po` rates, snapshot) + `po.approvals.test.ts`; **`phase-costs.ts`** (committed SQL, `projectSpentSql`, `costsSource`); `budget.service.ts`, **`projects-home.service.ts`** (`budgetPart` ordered in SQL; `procurementPart` in a new `projects-home-procurement.ts`); `boq.service.ts` (`item_costed`, phase move), `boq-import.service.ts` (`import_costed`), `boq-read.ts` (`used`, unordered at-today's rates), `phases.service.ts`, `project-changes.service.ts` (archive `po_open`, company `project_has_pos`), `project-read.ts` (facts); `projects.router.ts`; `purchasing.guards.test.ts`, `purchasing.concurrency.test.ts`, `purchasing.scope.test.ts`, `purchasing.migration.test.ts`, `procurement.test-world.ts`.
- `apps/api/src/documents/pdf/` (new: `render.ts`, `letterhead.tsx`, `po-document.tsx`, `fonts/`), `apps/api/src/modules/projects/po-pdf.service.ts` (+ test: renders, stores once under lock, link audited, snapshot only); `apps/api/package.json` (`react`, `@react-pdf/renderer` pinned); `tsconfig` JSX for `src/documents`.
- `apps/api/src/approvals/registry.ts`; `approvals/pending.ts` (`latestDecision(db, org, subject)` if missing); `modules/files/` (`storeGenerated`).
- `apps/api/src/test/factories.ts`, `isolation.test.ts`, `permissions-matrix.test.ts`, `e2e-fixtures.ts`; seed POs; `e2e/home/projects-home.spec.ts` (panel figures).
- Docs: decision 0037, DOMAIN (*Material request*, *Purchase order*), ARCHITECTURE (procurement, costs seam filled, PDFs).

**PR 5: Requests and POs web (~5 days)**
- `apps/web/src/features/procurement/*` (with tests); routes `purchase-orders/new.tsx`, `purchase-orders/$poId.tsx`; `features/projects/detail/project-search.ts` (+ test), `project-tabs.tsx`, `project-page.tsx`, `project-facts.tsx` (+ test), `project-menu.tsx`, `phone-action.tsx`; `features/projects/costs/boq-table.tsx`, `boq-cards.tsx` (*Used*), `budget-tab.tsx` (numbers); `features/projects/home/pos-tile.tsx`, `procurement-queue.tsx`, `pm-section.tsx`, `projects-home-words.ts` (+ test); `features/shell/home-kpis.ts` (+ test: `projects_pos`); `project-commands.tsx`; `scripts/bundle-check.mjs`.
- e2e `projects/purchase-order.spec.ts` (J-PRJ-03 up to the PDF), `projects/procurement-approvals.spec.ts`, `home/projects-home.spec.ts` (tile, queue), accessibility.
- Docs: SCREENS (row 96 split, 262 DocPO, Approvals), CHANGES, help `request-materials.md`, `purchase-orders.md`.

**PR 6: Goods received API (~3 days)**
- `packages/shared/src/projects/goods-schema.ts` (+ test), `goods-contract.ts`; `procurement-catalog.ts` (`GOODS_MESSAGES`, `leftOnLine` in milli-units); audit labels.
- `apps/api/src/db/schema/procurement.ts`; `drizzle/0044_receiving.sql`, `0045_receiving_guards.sql`.
- `apps/api/src/modules/projects/`: `goods.service.ts` (+ test: receive, replay, reverse, setup), `goods-read.ts`, `goods-billing.ts` (`isBilled` seam), **`phase-costs.ts`** (the receipts join), `vendors-read.ts` (scorecard on-time and quality; `basedOn` switches from PR 4's issued, not-cancelled POs to those with at least one delivery, per §2), `boq-read.ts` (`used`), `projects-home-procurement.ts` (deliveries), `po-read.ts` (received); `receiving.guards.test.ts`, `receiving.concurrency.test.ts` (two receipts racing for the last 400 bags), `receiving.scope.test.ts`.
- Factories, isolation, matrix; seed GRNs; `e2e/home/projects-home.spec.ts`.
- Docs: DOMAIN (*Goods received*), 0031 *As built* note (second kind, server side).

**PR 7: Goods received web and offline (~4.5 days)**
- `apps/web/src/features/goods/*` (with tests); route `goods/new.tsx`; `features/site-diary/outbox/{types,db,sync,classify,outbox}.ts` (+ tests), `offline/boot.ts`, `sw-register.ts`, `chip/` (labels), `setup/` (goods setup); `scripts/sw-precache.mjs`; `features/procurement/receipt-sheet.tsx`, `po-page.tsx` (**Receive goods**); `features/projects/home/today-panel.tsx`.
- e2e `projects/goods-received.spec.ts`, `projects/goods-received-offline.spec.ts`, `projects/purchase-order.spec.ts` (journey end), accessibility.
- Docs: journeys (J-PRJ-03 `built`), golden thread step 6, help `receive-goods.md`, CHANGELOG, SCREENS, CHANGES, decision 0031 *As built*.

---

## 12. Tests

**Shared (Vitest):** `poTotals` (VAT rounding half-up at the kobo against Postgres `round`; 100 lines sum exactly), `lineAmount` on 3-decimal quantities, `leftOnLine` in milli-units equal to Decimal, `registrationState` on the boundary days (expires today = expiring, yesterday = expired; dates passed in, never the clock), scorecard words and the "Not enough history" threshold, schema copy for every refusal, `GOODS_MESSAGES` equal to the zod schema's messages (the diary's agreement test pattern).

**API (real Postgres, `withRollback`; `today`/`now` passed in, never the Lagos wall clock):**
- **Budget controls:** wording edits run at once; money edits on a baselined project wait and change nothing; approval applies (budget, %, audit with approvers); a stale item expires the request; one pending change per item (`waiting_for_approval`); waiting import skipped by the sweep and back to `staged` on reject; `sole_owner` lets a one-owner organization proceed; supersede (owner only, reason, v2 row, originals rewritten, the guard refuses a raw `original_budget` update without a v2 row); backfill migration from 0037.
- **Vendors:** create, name and RC taken, edit (limited member refused), archive with open POs refused, restore; registrations (renewal is a new row, current per body, remove with reason, certificate purpose, another person's file NOT_FOUND); `rates.add` with a vendor.
- **Statutory:** `ruleOn` picks the rule effective on the date; none → `vat_rule_missing`; overlap refused by the guard.
- **Requests:** create from BoQ items and typed lines, quantity left, estimate, cancel by requester vs PM vs Viewer, `request_ordered`, line taken by two POs refused, status back to `open` when the PO is cancelled.
- **POs:** draft with rates pre-filled (vendor → library → BoQ), unit and phase checks, expired registration refused at create, send and execute; under ₦5m issued at once (audited "No approval needed"); ₦21.07m waits for Finance then Owner; rejection leaves `draft` with `lastDecision`; edits while waiting refused; changed PO expires the request; VAT rule changed between send and approve expires it; nobody-else refusal before saving; **raw `update purchase_orders set status = 'approved'` fails the guard**; approved PO lines immutable; `po` rates written with library rate captured first; `rates.withdraw` of a PO rate refused; close releases committed; cancel after a receipt refused; project archive and company change refused (service and FK); phase with PO lines can't be removed; **BoQ item on a PO can't be removed (`item_costed`) or moved; import Undo refused with `import_costed`** (pre-check and FK backstop each tested by bypassing the other).
- **Costs:** `phaseCosts` committed and actual per phase across draft, approved, partial, received, closed, cancelled and reversed cases; project totals equal Σ phases to the kobo on 200 generated lines; `budgetView` numbers; **budget panel ordering in SQL: a seventh, smallest-budget project with the largest overrun comes first** (it would have been missed before); feature off → zeros and `'none'`.
- **Goods:** receive partial then rest (status moves); over-receipt refused naming what's left; rejected needs a reason; photos required and must be the caller's `delivery_note` files; date window (queued 30 days, unqueued 7, never after today, never before approval); **replay returns the same receipt; another user's replay CONFLICT**; two receipts racing for the last 400 bags: one wins, the other `over_receipt` (concurrency test); PO closed while queued → `po_not_open`; reverse (status back, actual falls, scorecard excludes it), reverse on a closed PO refused.
- **PDF:** renders from the snapshot (a later company address change doesn't alter it), stores once under two concurrent calls, link audited, 5-minute expiry, non-approved PO refused.
- **Home:** tile total and focus, queue items appear and leave when the record changes, deliveries today, follows `entityId`/`projectId`, Halima sees only her project, feature off → `procurement: null`.
- **Cross-cutting:** `isolation.test.ts` adds every contact, vendor, registration, request, line, PO, PO line, receipt, receipt line, photo and baseline id; `*.scope.test.ts` walks every new procedure as Halima and Funmi; permissions matrix; feature off → every procedure NOT_FOUND; `procedure-guard.test.ts` and `registry.test.ts` run automatically.

**Web unit (Vitest + Testing Library):** PO values (totals, rate source chips, above-BoQ), request values, goods values (left, % → quantity), outbox: IndexedDB upgrade keeps diary entries as `kind: 'diary'`; dispatch by kind; goods refusal classification; **Edit and send again** restores values and photos; per-person keying; home tile words; facts; project search (`purchases`, `request`).

**e2e (Playwright, desktop and 375 px, axe light and dark; dates from the fixture's server `today`, so nothing depends on the Lagos time of day; "due today" items are created with `deliverBy = today` from the fixture in the same test):**
- **`purchase-order.spec.ts` (J-PRJ-03):** Halima (375 px) requests 2,000 bags → Kunle's Home queue → **Raise PO** (pre-filled) → **Send for approval** → Aisha approves → Olumide approves (separate contexts) → **Download PDF** (a PDF response, its text contains PO number and total) → Halima receives 1,200 → Kunle receives 800 → PO `Received`; Budget tab substructure actual; BoQ *Used*.
- **`procurement-approvals.spec.ts`:** under ₦5m issued at once; rejection shows the comment and **Send again**; Cancel request.
- **`goods-received-offline.spec.ts`** (the slice 2 harness): load `/goods/new?po=` online, `context.setOffline(true)`, enter quantities and a photo, **Save delivery (offline)**, chip "1 queued", reload while offline (still queued), back online → synced toast and GRN visible; a second context receives the remaining quantity first → the queued one is refused with "Only 0 bags are left…" and **Edit and send again**; another user signs in on the same browser and sees nothing queued.
- **`vendors.spec.ts`**, **`budget-controls.spec.ts`**, **`home/projects-home.spec.ts`** (tile, queue, deliveries, the MD panel's ordering), **`accessibility.spec.ts`** (every new screen).
- **CI:** `pnpm bundle:check` (≤ 199.8 KB reported, ≤ 200 enforced, no `FORBIDDEN` leak); the precache step fails without the goods closure.

### Test plan: the full click-through (owner's rule)
After the Playwright journeys pass, the tester clicks through **every new or changed screen and control** at 1280 px and 375 px, in light and dark, then hands over to the ui-designer. **Access states** for each: Owner (Olumide); Admin; PM Kunle; Halima (PM limited to Victoria Gardens Phase 2); Finance (Aisha); Viewer; a member without Projects (HR); `projects.procurement` off; `projects.costs` off; offline; archived project; a vendor with an expired registration.

| Screen | Controls and states to click |
|---|---|
| Vendors list | **Add vendor**; every chip (All, Vendors, Contractors, Expiring, Expired, Archived); search match and no match → **Clear filters**; pagination and deep link; row → profile; registration cells (valid, amber, rose, none); score cell with and without history; open POs cell (Halima: her project's only); empty state; loading; error **Try again**; nav entry (sidebar and More); ⌘K "Go to Vendors" and vendor search; absent with the flag off and for HR. |
| Vendor profile | ⋯ **Edit vendor**, **Archive** (with open POs → message; without → Undo toast), **Restore**; **New purchase order** (expired → disabled with the message); expiry banner and **Add renewed certificate**; **Add registration**; certificate preview and download (5-minute link); ⋯ **Remove** registration (reason too short, then valid); history toggle; scorecard with "Not enough history"; recent PO rows → PO; No TIN amber; Halima can view but not edit (buttons absent; direct call refused). |
| Vendor sheet | Every field; kind switch; roles (none picked → message); trades up to 5; RC taken; name taken → **Open it**; VAT switch; **Save vendor**; unsaved changes dialog (**Keep editing**, **Discard**); Back closes; offline disabled. |
| Registration sheet | Body Other needs a name; number; expiry date picker (past allowed, shows "Expired"); `FileDrop` wrong type and too large; upload progress; **Save registration**; unsaved changes. |
| *Purchases* tab | Tab (hover preloads); each section; PO chips; rows → sheets and pages; **Request materials** (sticky on phone); **New purchase order** (editors only); empty state; loading; error; absent with the flag off; archived project read-only. |
| Request materials sheet | BoQ search, pick, quantity (0, negative, over left → allowed with "More than the BoQ quantity left" amber); **Add item not in the BoQ**; remove line; needed-by (past refused); area chips; note; estimate line updates; "Goes to Kunle Ojo"; **Send request** → toast; offline disabled; Viewer has no button. |
| Request sheet | **Raise PO** (all lines, then a subset); ⋯ **Cancel request** (reason) by Halima (own) and Kunle; refused for a request on a PO; "On PO-0007" link. |
| New purchase order | Vendor picker (search, best price first, expired disabled, no TIN warning); line rate source chips; edit rate above BoQ; phase select (fixed for BoQ items); unit mismatch message; **Add line** to 100 (101 refused); deliver by before today refused; area and site contact; payment terms default; totals and VAT line (VAT-registered vs not); rule line for ₦4m, ₦6m, ₦21m; **Save draft**; **Send for approval** → sheet → **Why?** → send; **Issue PO** under ₦5m; nobody-else refusal (single-member org fixture); unsaved changes; offline disabled. |
| PO detail | Each status's header and actions; **Edit**; **Send for approval** / **Issue PO**; **Cancel request** while waiting; rejected note and **Send again**; **Download PDF**; **Share** (phone, with and without Web Share support); **Receive goods**; ⋯ **Close PO** (reason, released amount line) and **Cancel PO** (after receipt → message); steps indicator; stat tiles; lines with received; deliveries → receipt sheet; history; Finance (Aisha) sees no edit actions; Halima can receive but not send. |
| Close / Cancel dialogs | Reason validation; **Close PO** / **Cancel PO**; **Keep** returns. |
| Receive goods (phone first) | PO picker without `?po=`; accepted stepper and input (over left → message on the phone); rejected with each reason chip and Other note; work line % ↔ quantity; delivery note number; **Photo of delivery note** (camera, gallery, 11th refused, remove); signed for by; **Save delivery** online; offline → **Save delivery (offline)** and the toast with **Undo**; save with no photo → "Add a photo of the delivery note."; Viewer and Finance can't open it (refused route). |
| Outbox chip and queue sheet | Chip count with a diary entry and a delivery queued; rows by kind; **Try again**; refused delivery → **Edit and send again** and **Remove from this phone** (confirm); sign-out warning counts both; another user on the same phone sees nothing. |
| Receipt sheet | Photos preview; values; "Saved offline · synced"; ⋯ **Reverse** (reason) → struck through; reverse on a closed PO refused; Halima (no delete permission by default? she is PM: allowed) and Viewer (absent). |
| PO PDF | Open in the browser viewer from **Download PDF**; content against DocPO (letterhead, vendor TIN, lines, VAT 7.5%, total, approvers, page footer); dark mode irrelevant; second download is instant (stored). |
| Approvals inbox (PO and BoQ change) | Waiting for me as Aisha then Olumide; detail Field · Before · After, budget-left lines, scorecard; **Approve ₦21,070,000 PO** and **Reject** with a comment; My requests as Kunle with **Cancel**; Halima's project limit doesn't show other projects' requests. |
| *BoQ* tab (changed) | *Used* column values and phone card; costed item ⋯ **Remove** → `item_costed` message; phase move refused; PR 1: save on a baselined project opens *Send for approval*; waiting row and **Cancel request**; pending strip; wording-only edit saves at once. |
| *Budget vs actual* (changed) | Real numbers; over-budget rose bar (fixture); "Revised from"; baseline history; owner ⋯ **Supersede original budget** → dialog (reason too short, total stale) → saved; absent for Admin and PM. |
| Import BoQ (changed) | On a baselined project: step 4 wording, **Send for approval**, summary "Waiting for approval"; Undo on a costed import → message. |
| Project header and list | Facts *Budget used* and *Committed*; ⋯ **Request materials**, **Raise PO**; **Archive** with an open PO → message; company change with POs → message. |
| PM Home | *POs in approval* tile (none, one, several; title tooltip), each queue item's action, *Today on site* deliveries, company and project filters, Halima's fixed project, flag off → placeholder tile and no items. |
| MD Home | *Budget variance* with spending, order, "View all", Aisha and Kunle don't get it. |
| Material rates | PO-sourced row links to the PO; withdraw hidden; *Add quote* vendor picker and typed fallback. |
| ⌘K | "Request materials", "New purchase order", "Receive goods", "Go to Vendors", PO search ("PO-0007"), vendor search ("BUA"); absent without the feature or permission. |
| Team → Roles | Finance shows Projects "View + Approve". Approval rules list the two new actions with their defaults. |

The ui-designer then reviews the vendors list, profile and sheets, the Purchases tab, the request sheets, the new PO page, the PO page, the receive page (with offline states), the PDF, the PM home parts and PR 1's BoQ and budget changes at 375 px and 1280 px, light and dark, against the boards and the design-system excellence checklist, before each web PR is opened.

---

## 13. Docs in the same PRs

- **Decisions:** 0036 (PR 2), 0037 (PR 4), 0038 (PR 1), with index entries; *As built* notes on 0005 (PR 2), 0031 (PRs 6–7) and 0035 (PR 1).
- **DOMAIN.md:**
  - **Contact:** "organization-wide; roles `vendor`, `contractor` (Sales adds its own); each role's details in its own table; archived per role."
  - **Contractor / vendor:** replace with the spec's domain change (registration, expiry, expired refuses new POs, bank and payments are Finance's).
  - **Vendor scorecard:** "worked out from POs and deliveries in the viewer's scope: on time, price against the rates library, share accepted; shown from 3 POs; no composite score."
  - **Material request** (new detail), **Purchase order** (status without `ordered`, PO-0001, company, VAT rule, approved POs don't change, over-receipt refused), **Goods received** (new), **Committed cost / actual cost** (seam filled), **Statutory rule** (new: platform configuration, dated, sourced, verified), **Original budget** (supersede, history), **Budget change approval** (new).
  - **Approvable action:** *Approve a purchase order*, *Change a baselined budget*. **Approval rule:** the three new defaults. **Permission defaults:** Finance View + Approve in Projects.
- **SCREENS.md:** rows 95–97 → one *Vendors and contractors* row plus profile, sheets; row 96 split into request sheets, new PO, PO detail, receive goods, receipt sheet; row 262 DocPO built; the Approvals row notes the new actions; PM home row (tile 3, queue, deliveries); Project detail row (Purchases tab, facts); BoQ and Budget rows (PR 1); App shell (Vendors nav); ⌘K row; offline row (deliveries); coverage counts.
- **CHANGES.md:** every departure in §9 *Boards vs scope*, plus the request sheet on the project page instead of a page, the no-composite score and (if used) any bundle trim.
- **Journeys:** `03-projects-and-site.md` J-PRJ-03 rewritten to the built flow (no limit, rules, no "Mark as ordered", over-receipt refused, offline receipt), status `built`, test `purchase-order.spec.ts`; `00-golden-thread.md` step 6 per the spec.
- **Help** (`docs/help/projects/`): `vendors.md`, `request-materials.md`, `purchase-orders.md`, `receive-goods.md`, `budget-changes-after-the-baseline.md`; the index.
- **CHANGELOG.md:** "Projects (early access): vendors and contractors with registration expiry and scorecards; material requests, purchase orders with approval and PDF, and goods received (also offline), with committed and actual costs in budget vs actual. BoQ changes after the original budget now need approval."
- **ARCHITECTURE.md:** `contacts`, procurement tables, the filled costs seam, `documents/pdf`, `statutory_rules`. **RUNBOOK.md:** VAT rule change by migration and its verification; the PDF fonts.
- **`.env.example`:** nothing new.

---

## 14. Risks and open questions

1. **The VAT rule isn't verified.** The seed (7.5% from 1 Jan 2026, Nigeria Tax Act 2025) matches published summaries, but the charging section number isn't confirmed. `verified_at` stays null until finance checks the gazetted text, and procurement can't leave `internal` before then (question 9).
2. **Bundle headroom was 0.6 KB.** The trims in §8 are pre-agreed and measured in PRs 3, 5 and 7. After PR 3 it was 12 B; the tailwind-merge trim (decision 0039, 6 Dec 2026) brought Home to 193.9 KB, about 5.9 KB of headroom.
3. **React in the API** (decision 0037). It's server only, but it is a new dependency surface: render time and memory are measured in PR 4. A render failure answers "We couldn't make the PDF. Try again." and never blocks approval.
4. **Costed BoQ items are permanent.** Any PO line, even on a cancelled PO, keeps its item, because the restrict FK is unconditional. Accepted (history wins). The `item_costed` copy says to change the quantity instead.
5. **Offline receipts can race.** Two people receiving the same PO is resolved at sync by the PO lock. The loser keeps their entry with **Edit and send again** (question 14).
6. **Approval latency vs the 24-hour import sweep:** waiting imports are excluded from the sweep and get 24 fresh hours when they return to `staged`.
7. **Project limits and approvals:** a PM limited to a project can be a rule's approver only for that project's company. The engine checks company, not project. Accepted as in decision 0030 (approvals are company-scoped).
8. **Entity archive with open POs:** `project_children_writable` blocks receiving on an archived company's project. Check in PR 4 whether the Entities archive already refuses with active projects. If it doesn't, add `po_open` there too.
9. **Scorecard per scope** means Halima and Kunle can see different numbers for one vendor. This is intended by the spec and stated on the card ("From POs on your projects").
10. **`files.storeGenerated`** is a new path in the files module (server-written, no upload session). The security review covers it.
11. **Feature flag off after use:** costs disappear from the budget screens while the data stays (§6). Noted for the flags runbook.

---

## 15. Size and split

About **26.5 developer-days** in seven PRs. Each one is shippable alone behind its flag (`projects.costs` for PR 1, `projects.procurement` for the rest, still `internal`).

| PR | Contents | Size | Parallelism |
|---|---|---|---|
| 1 · Budget controls | §11 PR 1; migrations 0038–0039; decision 0038 | ~4 days, ~2,200 lines | API first, web on its shared commit. Must merge before PR 4 (decision 0035). |
| 2 · Vendors API | §11 PR 2; 0040–0041; decision 0036 | ~2.5 days, ~1,800 lines | Shared schemas and contract first; PR 3 starts on them. |
| 3 · Vendors web | §11 PR 3 | ~2.5 days, ~1,600 lines | After PR 2's contract. Tester writes `vendors.spec.ts` alongside; ui-designer review before opening. |
| 4 · Requests, POs and PDF API | §11 PR 4; 0042–0043; decision 0037 | ~5 days, ~3,000 lines | After PR 1 and PR 2. The PDF module and the plug-in are parallel tracks after the tables. |
| 5 · Requests and POs web | §11 PR 5 | ~5 days, ~2,800 lines | After PR 4's contract. The Purchases tab and sheets, the PO pages, and the Home parts are three tracks. |
| 6 · Goods received API | §11 PR 6; 0044–0045 | ~3 days, ~1,900 lines | After PR 4. |
| 7 · Goods received web and offline | §11 PR 7 | ~4.5 days, ~2,400 lines | After PR 6's contract and PR 5 (shared PO page). The outbox generalisation and the receive form are parallel tracks. Tester owns the offline e2e. |

The owner works one session at a time, so the order is PR 1 → 2 → 3 → 4 → 5 → 6 → 7, each merged before the next. A session can hand off after any PR.

**Follow-ups (not planned):** POs split to stay under an approval threshold (owner, 6 Dec 2026): flag "N POs to this vendor this week" to approvers; a Statutory rules screen (Finance or the console); per-PO VAT treatment set by Finance; quotes as records with comparison; vendor email of the PDF (Documents); background sync of the outbox; a shared Contacts screen and duplicate merging (Sales); verify links on documents (Documents); vendor bills from goods received (Finance, J-FIN-06), which fills `isBilled`; Reports exports of POs and receipts through the CSV neutraliser. Finance billing: decide how per-receipt rounding drift against the PO line amount is settled (last receipt takes the remainder, or a rounding account).

---

## Questions needing the owner's decision

1. **Decision 0035's follow-ups (approvals for BoQ changes after the baseline; an owner-only superseding baseline): in this slice?**
   - A) PR 1 of this slice, before any PO work.
   - B) A separate mini-slice first.
   - C) Amend 0035 and defer them to Finance.

   *Recommended:* **A**. 0035 is accepted and says "before purchasing", and the PO approval shows approvers the budget left on each phase. Putting them in this slice keeps one plan and one flag story.
2. **Default rule for budget changes after the baseline:**
   - A) Any amount, step 1 Owner or Admin.
   - B) Over ₦1,000,000 only.
   - C) No default rule (owners add one).

   *Recommended:* **A**. It follows 0035's intent. Only money-moving edits on baselined projects wait, and owners can raise the threshold on Approval rules.
3. **Which BoQ changes wait:** only those that move money (add, remove, quantity, rate, phase, import, import Undo), or every edit? *Recommended:* money only. Wording fixes shouldn't queue for the MD.
4. **Superseding the baseline:** owner only with a reason and no second approval, or owner plus a second owner? *Recommended:* owner only, with a reason, the old baseline kept and the action audited (0035 says owner-only).
5. **Contacts design (decision 0036):** one `contacts` table plus a table per role (`vendor_profiles` now), or a separate `vendors` table? *Recommended:* contacts plus role tables, as DOMAIN already says.
6. **Who can change shared vendor records:** the same rule as materials (decision B: members limited to companies or projects add vendors but can't edit, archive or change registrations), or any PM? *Recommended:* same as decision B.
7. **PDF approach (decision 0037):**
   - A) `@react-pdf/renderer` on the server, stored once on first download.
   - B) pdfkit.
   - C) Headless Chromium.
   - D) In the browser.

   *Recommended:* **A**.
8. **Scorecard display:** three measures (on time %, price vs library %, accepted %) with "Based on N POs", or a 0–5 composite like the board? *Recommended:* three measures. A composite needs weights nobody has agreed.
9. **VAT rule:** a platform-wide `statutory_rules` table seeded at 7.5% from 1 Jan 2026 (Nigeria Tax Act 2025), unverified until your finance lead confirms the gazetted text, with `projects.procurement` not leaving `internal` before then. *Recommended:* yes. Who confirms it, and by when?
10. **WHT:** not computed in this slice. Only the "No TIN" warning shows, and Finance applies WHT on bills. *Recommended:* yes (spec, Finance owns WHT).
11. **Costed BoQ items:** an item on any PO line can't be removed or moved to another phase (quantity and rate can still change). *Recommended:* yes. It keeps budget vs actual coherent per phase.
12. **Rejected quantities:** don't use up what's left on the PO (the vendor can redeliver), and **Close PO** releases the rest. *Recommended:* yes.
13. **Request lines:** each goes onto one PO line, and a draft PO counts as "on a PO" (the queue item leaves when the PO is drafted). *Recommended:* yes.
14. **A delivery refused on sync** (someone received first, or the PO was closed): kept with the reason and **Edit and send again** (pre-filled with the queued quantities and photos), or only **Remove**? *Recommended:* **Edit and send again**. The delivery-note photo isn't lost.
15. **Received-on window:** the phone's save day, up to 30 days back when queued (7 when not), never before the PO's approval. *Recommended:* yes, matching the diary (decision 0031).
16. **PO numbers at draft:** given when the draft is made, so a cancelled draft leaves a gap. The alternative gives the number at approval, so drafts read "Draft PO". *Recommended:* at draft. The spec and boards name drafts "PO-0007" in approval titles.
17. **Reversing goods received:** `projects.delete` with a reason and no approval, refused on a closed PO. *Recommended:* yes (spec question 9: receipts are evidential and audited).
18. **Vendor registration items in the PM queue:** only vendors with an open PO or a PO in the last 90 days in view. *Recommended:* yes. Every expiring vendor would flood the queue.
19. **Project facts:** add *Budget used* and *Committed* to the header now, using two additive fields on `projects.get` (the Budget tab and Home panel need no shape changes). *Recommended:* yes. Slice 3 question 15 promised them with real numbers.
20. **Bundle:** five new routes (requests as sheets on the project page), with the pre-agreed trims in §8 if Home passes 199.8 KB. Trim 2 turns the vendor profile page into a sheet (a board departure). *Recommended:* yes. If all trims together aren't enough, I'll come back to you before raising the ceiling.
21. **Costs when the procurement flag is off:** the budget screens show ₦0 with the "once purchasing is set up" line while the data stays. *Recommended:* yes. The flag hides the feature, and turning it off after use is an internal or plan change.
22. **Contractor work:** received as "work certified" by quantity or % of the line (stored as a quantity), with a certificate photo in place of a delivery note. *Recommended:* yes (spec question 13).

Sources (VAT rate check for question 9):
- [Baker McKenzie: Nigeria VAT/GST rates](https://resourcehub.bakermckenzie.com/en/resources/vatgst-rates--thresholds/emea-noneu/nigeria/topics/vat--gst)
- [BDO: Nigeria new legislation includes important changes to VAT rules](https://www.bdo.global/en-gb/insights/tax/indirect-tax/nigeria-new-legislation-includes-important-changes-to-vat-rules)
- [Forvis Mazars: VAT & Nigeria 2025 Tax Reforms](https://www.forvismazars.com/ng/en/services/tax/nigeria-s-tax-reform-in-focus/2025-nta-vat-key-business-changes)
- [LookupTax: VAT Act codification 2025](https://lookuptax.com/tax-changes/nigeria/vat-act-codification-2025)
