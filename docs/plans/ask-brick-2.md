# Plan: Ask, brick 2 (one record and its history; Ask usage in the console)

- **Status:** proposed for build (25 Dec 2026). Inputs approved by the owner 25 Dec: [spec](../specs/ask-vento-brick-2.md) (all seven answers as recommended), decisions 0069 and 0070, journeys J-AI-03 (steps 6–7) and J-ADM-08.
- **Three PRs**, each with its own gate (§12). PR 1 Sales records, PR 2 Parcels and projects, PR 3 Ask usage in the console. PR 3 shares no files with PR 1 except one export line in `packages/shared/src/ask/index.ts`, so it can be built alongside PR 1. It waits for #112 (the console's own app, `apps/admin`) to merge.
- **Lanes, as brick 1 (#117):** A backend (seams in the page modules, shared contract, console API, migration), B ai (tools, prompt, mock, evals), C frontend (panel bits, record pages, console screen). A goes first in each PR.
- **Migration:** one, in PR 3 only: `0097_ask_questions_created_idx` (generated). Renumber at build time if another brick takes 0097 first. PRs 1 and 2 have no migration: `ask_questions.page_key` is `text` with no check, so the new page key `unit` needs nothing.
- **New decision:** 0071 (accepted by the owner 25 Dec, §13): Ask names staff as the Activity tab does; it never names buyers, vendors or outsiders. It amends 0069's privacy rule.
- **Boards:** none for either new screen. *Ask panel · one record* reuses the AskVento boards (no new layout). *Ask usage* follows the console Organizations list pattern (AdminOrgs, AdminOrgsMobile). The ui-designer reviews both before their PRs open.

## Settled at plan time (following the approved spec; no owner question)
1. **Links to "Activity".** The sale and unit pages have no Activity *tab*. The sale shows it as a section, and the unit page shows it inline. So `subscription` and `unit` links carry a new `activity=1` search: the page scrolls to its Activity section and focuses the section heading. Parcels use `tab=activity`. Projects use `tab=activity`, which is a tab only below 1024 px; the desktop page shows it as a column. Logged in CHANGES.
2. **Ask builds each event's words with the same label functions as the tab, over allowlisted metadata only.** Where the tab's sentence carries a name or free text (a PO's vendor, a BoQ file name, a "family receipt (Adeyemi family)" document name, a linked parcel's name, an approval's request title, an inline "· reason"), Ask's sentence is the shorter form the same function already produces ("Drafted PO PO-0007"). The free text goes through `cleanReason` into `reason`. The parity test asserts equality everywhere else.
3. **Reschedule numbers.** `rescheduleHistory` gives the replaced months, the Why?, the reason, who asked and who approved. The months after the reschedule and the regular instalment before and after it are only in the `sales.schedule.rescheduled` audit event's `before` and `after` (`regular`, `months`, `version`). Ask reads them from that event and matches it to the record by `metadata.rescheduleId`. "Asked by" is the event's actor (its stored name, as the Activity tab shows it), not `users.name`.
4. **Activity words made in the web.** The sale's reschedule lines and the dropped "Replaced the unpaid rows…" twin event live in `apps/web/.../subscription-activity-words.ts`. They move to `packages/shared/src/sales/activity-lines.ts`, so the tab and Ask apply one rule.
5. **Contacts for cleaning:** the buyer and, for a company buyer, the KYC director's name. Joint buyers don't exist in the data model. On a parcel: the seller, encumbrance claimants and lawyers, and stage `issuedBy`. On a project: PO and request vendors and site contacts. These names are read only to remove them and never leave the part.
6. **Foreign sales.** The sale page shows a naira equivalent only for the contract price (`≈`). Received and balance are given in the plan's currency only. The `sale-foreign` eval expects "£… paid" and "£… ≈ ₦…" for the contract value.
7. **Schedule version** is `rescheduled.count + 1`. `SubscriptionDetail.version` is the row's edit version, not the schedule version.
8. **Index.** PR 3 adds `(created_at)` on `ask_questions`. The month read spans all organizations, and the existing indexes lead with `organization_id` or are partial. The table is small today, so a plain `CREATE INDEX` in a generated migration is safe.
9. **Eval records.** The spec's references (SUB-0044, B-12 in two projects, P-0007, SUB-0060 in GBP, SUB-0077, SUB-0081) are not in the golden seed. `run.ts` applies an eval world (`evals/ask/records-world.ts`) inside one transaction that it rolls back after the run. The seed stays clean, and cases name records by reference.

## 1. Summary
Olumide (MD), on his phone, opens ⌘K, types "Why was SUB-0044 rescheduled?" and presses **Tab**. In under 8 seconds Ask says when it happened, the months and the regular instalment before and after, the reason label, a cleaned Why? of at most 80 characters, and who asked and who approved, named as on the sale's Activity. It links **SUB-0044 · Activity**, which opens the sale scrolled to Activity. The Vento Real Estate team opens **Ask usage** in the console and sees one month's questions, outcomes, tokens, estimated US-dollar cost and cache hit rate for each organization. No question text and no members appear.

The brick adds one strict tool, `record_lookup` (9 of 16), with six parts. Each part calls the record page's own read as the signed-in person, in the read-only transaction. It also adds a shared reason cleaner, per-record allowlists of actions and fields, three new link keys, a page key, record-page examples, three prompt changes, the brick 1 offers-waiting link, a console procedure, a dated model price list and the console page.

## 2. Domain and data reads
- **Record kinds:** `sale` (subscription), `unit`, `parcel`, `project`. Sales and units get facts and history. Parcels and projects get history only; their figures are already in `land_figures` and `project_figures`.
- **Ask event** (derived, never stored): `{ on, by, what, changes, reason, approved_by }`, from the record's Activity rows (audit trail). Newest first, at most 20 within the period, then `more: n`.
- **Who** (`by`, `asked_by`, `sent_by`, `approved_by`):
  - a member of this organization: the stored actor name (`actorFor`, actor standing `member`);
  - the fixed actor words "System", "Vento Real Estate", "Application form", "An admin in another organization";
  - any other actor: "Someone".
  - Never an email.
- **Cleaned reason:** `cleanReason(text, names)` (§6).
- **Finding the record** uses the page's own scope: `subscriptionScope`; the unit's project through `projectIdOf(..., units, ...)`; `parcelScope`; `projectScope`.
  - Out of scope, another organization or nonexistent → the same `not_found` sentence. Archived records are found exactly when their page opens them; the unit and parcel pages show archived records read-only.
  - A unit number in several projects the person can open → `ambiguous`.
  - `reference ""` → the page pointer, re-read on the server (brick 1 rule). With no usable pointer → `unclear`.
- **Reads (the page's own):**

| Part | Reads | Seam (new, beside the page read, with a parity test) |
|---|---|---|
| sale | `getSubscription` + `rescheduleStateOf` | `saleFactsForAsk(ctx, id, today)` in `modules/sales/sale-facts.ts`: the detail without buyer, agent, extender, discount note, reservations' makers or the offer extension reason |
| sale_history | `subscriptionActivity`, `rescheduleHistory`, ending | `subscriptionActivityRows(ctx, { id, from?, to?, limit, offset })`: the scoped and folded rows plus total; the page maps the same rows |
| unit | `unitDetail` (the spec's `getUnit`) | none: Ask picks fields from the result |
| unit_history | `unitActivity`, `unitDetail.priceHistory`, the price lists' senders and approvers | `unitActivityRows`; `priceListPeopleForAsk(ctx, listIds)` in `price-lists-read.ts`: the `sales.price_list.sent` actor and date, and the approvers from `approversOf` (as `priceListDetail`), with the approved date |
| parcel_history | `parcelActivity` | `parcelActivityRows` (after `hiddenOnlyEdits` and `viewLandEvents`) |
| project_history | `projectActivity` | `projectActivityRows` (with its Sales-view filter); Ask never asks for parcel names |

`from` and `to` are Lagos days turned into a UTC `[start, next day start)` range, using the `lagosDayStart` helper from brick 1. They are optional seam inputs that only narrow, and the pages never pass them.

## 3. Database
- **PRs 1 and 2:** none.
- **PR 3:** `ask_questions_created_idx` on `(created_at)` in `apps/api/src/db/schema/ask.ts`, generated as `0097_ask_questions_created_idx`. Read the SQL: one `CREATE INDEX`, nothing else. If production holds more than a few hundred thousand rows by deploy time, replace it with a custom migration using `CREATE INDEX CONCURRENTLY` outside a transaction. Check the report query with `EXPLAIN ANALYZE` on a seeded 1M-row table.
- No audit or platform-audit rows: reads only.

## 4. Contracts
**Shared (`packages/shared/src/ask/`)**
- `catalog.ts`: `ASK_PAGE_KEYS` gains `unit` (before `other`).
- `schema.ts`:
  - `conversationInput` gains `page: askPage.optional()`, so the empty panel's examples can name the record.
  - `askStoredLink` gains `scope: { entity?: string, project?: string }` (default `{}`). It is never put in the URL and is checked again on replay.
- `links.ts` (new keys):

| Key | Path | Search | Feature · permission | Label pattern |
|---|---|---|---|---|
| subscription | /sales/subscriptions/$subscriptionId | activity | sales · sales | "SUB-0044 · Activity" (history), "SUB-0044" (facts) |
| unit | /sales/units/$unitId | activity | sales · sales | "Unit B-12 · Parkview" |
| parcel (PR 2) | /land/$parcelId | tab | land · land | "P-0007 · Activity" |
| project (exists) | /projects/$projectId | tab | projects · projects | "Parkview Residences · Activity" (as built) |

- `clean-reason.ts`, `history-rules.ts` (§6).
- `model-prices.ts` (PR 3, §9).
- `packages/shared/src/sales/catalog.ts`: `parseSubscriptionRef("SUB-0044" | "sub 44" | "44") → 44 | null`, mirroring `parseParcelReference`.

**Procedures**
| Procedure | Input | Output | Errors |
|---|---|---|---|
| `ask.ask` (unchanged shape) | as brick 1 | as brick 1 | as brick 1 |
| `ask.conversation` | `{ conversationId?, page? }` | as brick 1; `examples[0]` names the record when `page` points at one the person can open | as brick 1; a forged `page.recordId` is ignored, never an error |
| `console.askUsage.list` (PR 3) | `askUsageInput` (below) | `askUsageOutput` | BAD_REQUEST (custom period without dates, `from > to`, over 366 days, `to` after today); off the console chain → as every console procedure; customer surface: no such procedure (404) |

`askUsageInput` (strict):
```ts
{ period: 'this_month' | 'last_month' | 'last_30_days' | 'custom' = 'this_month',
  from?: isoDate, to?: isoDate,                 // custom only, Lagos days, ≤ 366
  search?: string (trim, ≤ 100),                 // organization name
  hasFailures?: boolean, includeInternal: boolean = false,
  sort: 'cost' | 'questions' | 'answered' | 'refused' | 'failed' | 'tokens' | 'cache_hit_rate' | 'per_question' = 'cost',
  dir: 'asc' | 'desc' = 'desc', page, pageSize: 1..100 = 50 }
```
`askUsageOutput = paginated(askUsageRow).extend({ period: { from, to }, totals, missingPrices: string[] })`
```ts
askUsageRow = { organizationId, name, internal: boolean, planName: string | null,
  askLimit: number | null,                       // null = unlimited (internal)
  questions, answered, refused, failed: int,
  failures: { failure: AskFailure, count: int }[],
  tokens: { input, output, cacheRead, cacheWrite: int },
  cacheHitRate: string | null,                   // "71" (percent, 0 dp); null when no prompt tokens
  estimatedCostUsd: string | null,               // "0.12" (2 dp); null when no priced question
  costPerQuestionUsd: string | null,             // "0.0004" (4 dp), over priced questions only
  unpricedQuestions: int }
totals = the same fields across every row that matches the filters (not just this page)
```
Questions count outcomes `answered + refused + failed`; in-progress rows (`outcome is null`) are left out. Limit-hit questions are never stored. Erased questions count.

## 5. Permissions
| Procedure / part | Feature | Permission | Scope |
|---|---|---|---|
| ask.ask, ask.conversation | ai.ask | AI view | own member (brick 1) |
| record_lookup.sale, .sale_history, .unit, .unit_history | sales | Sales view | the page's company and project limits; no extra tick (Q5) |
| record_lookup.parcel_history | land | Land view | company limits (`parcelScope`); `viewLandEvents` hides cost, date and seller edits |
| record_lookup.project_history | projects | Projects view | `projectScope`; Sales events only with Sales view (as the page) |
| console.askUsage.list | none (`staff`) | console chain: session → active super-admin with two-step → open console window (fresh two-step) | every super-admin (Q6); all organizations; reads metering columns only |

A link to a record is built only after `recordLinkInScope` re-reads the record with its page scope. The stored `scope` (the record's company and project) is checked again by `linkFor` on every replay.

## 6. Tool, allowlists, cleaner, links, prompt (lane B)

### `record_lookup` (strict, every field required, "" = none)
```json
{ "type": "object", "additionalProperties": false,
  "required": ["parts", "reference", "project", "from", "to"],
  "properties": {
    "parts": { "type": "array", "minItems": 1, "items": { "type": "string",
      "enum": ["sale", "sale_history", "unit", "unit_history", "parcel_history", "project_history"] } },
    "reference": { "type": "string", "description": "SUB-0044, a unit number like B-12, P-0007 or a parcel or project name; \"\" for the record the person is looking at." },
    "project": { "type": "string", "description": "For a unit: its project's name when the person gave one; \"\" otherwise." },
    "from": { "type": "string", "description": "First Lagos day YYYY-MM-DD for history, or \"\" for the whole history. This month: the 1st to today." },
    "to": { "type": "string", "description": "Last Lagos day YYYY-MM-DD, or \"\"." } } }
```
- PR 1 ships four parts; PR 2 adds two.
- The description also says:
  - with `more`, say "That's the latest 20. See the rest in Activity on {record}." (as built after the PR 2 UI review) and link it;
  - `reason: null` → "No reason is shown here. Open the sale to read it.";
  - `ambiguous` → ask which (kind unclear), no figures;
  - asked for a buyer's name or contact details → kind not_available, "Ask doesn't show buyers' names or contact details. Open {record} to see them." with the sale's link.
- These rules sit in the tool description, which is part of the cached prefix, so the system prompt changes by only the spec's three lines.
- Bad dates → `{ "error": "from and to must be YYYY-MM-DD, from on or before to." }`.

**Shared replies (any part):**
```json
{ "not_found": "I can't find SUB-0051 among the sales you can open." }
```
- The not_found sentence ends "among the sales / units / parcels / projects you can open", and only a parsed canonical reference is ever echoed back. A name typed by the person becomes "that parcel" or "that project".
```json
{ "ambiguous": "There's a B-12 in Parkview Residences and in Lekki Pearl. Which one?", "matches": ["Parkview Residences", "Lekki Pearl"] }
{ "unclear": "Which sale? Give its reference, like SUB-0044." }
{ "unavailable": "Not available to you" }
```

**Output formats**
```jsonc
// sale
{ "record": "SUB-0044", "unit": "B-12", "project": "Parkview Residences", "company": "Parkview Residences SPV Ltd",
  "status": "Active", "plan": "18 monthly instalments", "currency": "GBP",
  "contract_value": "£45,000.00 ≈ ₦93,150,000", "received": "£20,700.00", "balance": "£24,300.00", "percent_paid": "46%",
  "overdue": { "amount": "£1,250.00", "oldest_days": 12 },           // or null
  "next_instalment": { "due_on": "1 Jan 2027", "amount": "£850.00" }, // or null
  "schedule_version": 2, "rescheduled": { "times": 1, "last_on": "18 Dec 2026" },   // or null
  "waiting_for_approval": { "ending": false, "reschedule": true },
  "ended": null,  // or { "as": "Cancelled", "on": "20 Dec 2026", "reason": "<END_REASON label>", "refund_due": "₦…", "refund_paid": "₦…" } as the sale page's refund card reads them
  "basis": "Based on SUB-0044's page.", "link": "L1" }
// sale_history
{ "record": "SUB-0098", "period": "this month",   // "whole history" | "this week" | "1 Dec 2026 to 25 Dec 2026"
  "events": [ { "on": "20 Dec 2026", "by": "Grace Okoro", "what": "Asked to reschedule · 18 months from 1 Feb 2027",
                "changes": [ { "field": "Status", "before": "Active", "after": "Cancelled" } ],
                "reason": "lost a contract in November, can pay from February", "approved_by": [] } ],
  "more": 0,
  "reschedules": [ { "on": "18 Dec 2026", "version": "1 → 2", "months": "12 → 18",
      "regular_instalment": "₦1,250,000 → ₦850,000", "reason": "Buyer asked for more time",
      "why": "lost a contract in November, can pay from February", "asked_by": "Grace Okoro",
      "approved_by": ["Olumide Bankole"] } ],
  "basis": "Based on 6 events on SUB-0098 this month.", "link": "L2" }
// unit
{ "record": "B-12", "project": "Parkview Residences", "block": "Block B", "type": "3-bed terrace", "size": "120 m²",
  "status": "Available", "price": "₦90,000,000", "price_list": "December 2026 prices", "blocked_by_land": false,
  "archived": false, "basis": "Based on B-12's page.", "link": "L3" }
// unit_history
{ "record": "B-12", "project": "Parkview Residences", "period": "whole history", "events": [ … ], "more": 0,
  "price_changes": [ { "list": "December 2026 prices", "effective_from": "1 Dec 2026", "price": "₦85,000,000 → ₦90,000,000",
      "sent_by": "Grace Okoro", "sent_on": "28 Nov 2026", "approved_by": ["Olumide Bankole"], "approved_on": "29 Nov 2026" } ],
  "basis": "Based on 1 price change on B-12.", "link": "L4" }
// parcel_history / project_history
{ "record": "P-0007", "company": "Victoria Gardens Dev. Ltd", "period": "…", "events": [ … ], "more": 0, "basis": "Based on 4 events on P-0007.", "link": "L5" }
{ "record": "Parkview Residences", "period": "this week", "events": [ … ], "more": 0, "basis": "…", "link": "L6" }
```
- `sale`: never the buyer, the agent, the reservations' makers or the discount note.
- `unit`: never notes, created-by, `sale.buyerName` or the hold's maker.
- `sale_history`: `reschedules` and `price_changes` are capped at 20 each, filtered by date the same way as events.
- The sentence "That's the latest 20" is used only when `more > 0`.
- Nothing in the period → `"events": [], "basis": null`, and the prompt's "Nothing was recorded on … this month." with the link.

### Allowlists — `packages/shared/src/ask/history-rules.ts`
```ts
type AskRecordKind = 'sale' | 'unit' | 'parcel' | 'project'
type AskActionRule = { reason?: 'free' | 'code'; reasonFrom?: 'metadata.reason' | 'metadata.note' | 'ending.note' }
export const ASK_HISTORY_ACTIONS: Record<AskRecordKind, Readonly<Partial<Record<AuditAction, AskActionRule>>>>
export const ASK_HISTORY_METADATA: Record<AskRecordKind, readonly string[]> // keys the label function may read
export const ASK_HISTORY_FIELDS: Record<AskRecordKind, readonly string[]>   // raw before/after keys
export const ASK_FIELD_LABELS: Readonly<Record<string, string>>             // FIELD_LABELS first, then these
```
- **Actions:**
  - Every action the four Activity tabs show today, plus the `approval.*` events (cancelled, rejected, expired, step approved).
  - An action not on the list → `{ on, by, what: "Other change", changes: [], reason: null, approved_by: [] }`.
  - `what` is `auditWhat(action, { targetLabel: null, metadata: pick(metadata, METADATA[kind]) })`. For projects it is `projectActivityLine` over the picked metadata. Then `activity-lines` applies the sale's reschedule wording.
  - The metadata `reason` and `note` keys are always removed before `what` unless the rule says `code` (then the label function maps the code).
- **Metadata keys:**
  - sale: `count`, `number` (LO-, AL- refs), `kind`, `versionNo`, `outcome`, `promiseOn`, `months`, `nextDueOn`, `firstDueOn`, `approvedBy`, `delivery`, `noOtherVerifier`, `noOtherClearer`, `allocatedOn`, `replacesId`, `mode`, `sales`, `units`, and `reason` for code rules.
  - unit: `count`, `first`, `last`, and `reason` for code rules.
  - parcel: `stageType`, `status`, `undoneStatus`, `undo`, `documentType`, `versionNo`, `encumbranceType`, `blocksSales`, `automatic`, `replaced`, `beaconCount`, `areaSqm`, `wasBeaconCount`, `wasAreaSqm`, `systemLabel`.
  - project: `status`, `back`, `milestoneName`, `phaseLabel`, `undo`, `evidenceCount`, `reference`, `poReference`, `value`, `total`, `originalTotal`, `fromTotal`, `toTotal`, `trigger`, `change`, `items`, `outcome`, `rate`, `source`, `issueType`, `entryOn`, `parcelReference`.
  - **Never:** `vendorName`, `fileName`, `documentName`, `parcelName`, `companyName`, `description`, `body`, or free-text `reason` or `note`.
- **Fields:**
  - sale: `status`, `version`, `months`, `regular`, `last`, `firstDueOn`, `endsOn`, `takesEffectOn`, `received`, `reason` (the stored END_REASON label).
  - unit: `status`, `number`, `block`, `sizeSqm`, `unitKind`, `bedrooms`, `type`, `listPrice`.
  - parcel: `status`, `size`, `statusOn`, `state`, `lga`, `area`, `company`, `issuedOn`, `nextOn`, `servedOn`, `clearedOn`, `coordinateSystem`, `areaSqm`, `surveyPlanAreaSqm`.
  - project: `status`, `plannedStartOn`, `plannedHandoverOn`, `plannedUnits`, `percent`, `actualStartOn`, `actualEndOn`, `plannedOn`, `forecastOn`, `doneOn`, `phase`, `phases`, `originalTotal`, `subtotal`, `total`, `deliverBy`, `quantity`, `rate`, `amount`.
  - **Never:** `name`, `notes`, `note`, `seller`, `reference`, `issuedBy`, `number` (title documents), `claimant`, `lawyer`, `clearanceNote`, `acquisitionCost`, `vendor`, `manager`, `siteContactName`, `siteContactPhone`, `lines`, `workDone`, `specification`, `phone`, `email`, `address`.
  - Money keys (`regular`, `last`, `listPrice`, `subtotal`, `total`, `originalTotal`, `amount`, `rate`) are formatted with `money()` in the record's currency. Other values come from `auditFieldChanges` over the picked objects, keeping only rows whose value changed.
- **Free reasons:**
  - sale: approval note on rejected, cancelled and expired; the ending's `note` (attached to the cancelled or defaulted event); the reschedule's `note` (in `reschedules[].why`).
  - parcel: `land.document.removed` reason; a clearing request's rejection comment (`approval.rejected`, `metadata.comment`) and expiry note (`approval.expired`, `metadata.note`). A cancelled request gets the fixed words for its cancel code, as on the sale. Parcel reasons are cleaned with the parcel's contacts' names and, as whole phrases, its name and comma-separated parts ("Plot 22, Folu Ayo", "Plot 22", "Folu Ayo"); project reasons with the linked parcels' names the same way.
  - project: milestone reopened, photo hidden, rate withdrawn, request cancelled, PO closed or cancelled, goods reversed, budget superseded.

### `cleanReason` — `packages/shared/src/ask/clean-reason.ts`
Owner, 25 Dec 2026: names, emails and links become "someone"; phone, account, ID and reference numbers become "a number" ("Paid from a number, ask someone").
`cleanReason(text: string | null, names: readonly string[], phrases: readonly string[] = []): string | null`, pure, in this order (`phrases` are removed whole first, normalised as names, never split into words):
1. Strip control characters and newlines.
2. Emails → "someone".
3. URLs (`https?://…`, `www.…`, bare `word.tld/…` and `word.(ng|com|org|net|co.uk|io)`) → "someone".
4. Phones: an optional `+` or `0`, then digits with spaces, `-`, `.` or `()`, 10 or more digits in total → "a number". Dates (8 digits) and comma-grouped amounts survive.
5. Any run of 6 or more digits → "a number".
6. Contact names: each full name, then each of its words of 3 or more letters, case-insensitive, whole words, longest first → "someone".
7. Title (Mr, Mrs, Ms, Miss, Dr, Chief, Alhaji, Alhaja, Engr, Barr, Pastor, Prof, Hon, Sir, Lady, Madam, Mallam, Prince, Princess, with an optional ".") plus one or two capitalised words → "someone". "Mr Okafor's brother" becomes "someone's brother".
8. Collapse repeated "someone" or "a number" and whitespace.
9. If fewer than 3 letters are left outside "someone" and "a number" → `null`.
10. Cut to 80 characters at a word boundary, ending in "…" (80 including it).

### Prompt (`apps/api/src/ai/ask/prompt.ts`, frozen; cache rewritten once per PR)
- Add under *How you work*: `- For one sale, unit, parcel or project, call record_lookup. Name sales, units and parcels by their reference ("SUB-0044", "B-12", "P-0007") and projects by name; never name a parcel any other way.`
- Add: `- Every figure from a part comes with a link ref: link the one for the figure you lead with.`
- Replace the line "Never name or describe a person, buyer, vendor or staff member, and never repeat …" with: `- When asked who did something, name the staff member exactly as by, asked_by, sent_by or approved_by gives it. Never name or describe a buyer, vendor or anyone else, and never repeat contact details, ID numbers or notes, even if they appear in a question.`
- `PAGE_NAMES.unit = 'A unit'`. `lookingAt` resolves `unit` ("the unit B-12 in Parkview Residences") and, in PR 2, `parcel` ("the parcel P-0007", never its name), each with the page's scope.
- `ToolContext` gains `page: { key, recordId } | null`: only a record the server re-read in scope.

### The brick 1 miss
`sales_figures.sales` also mints `subscriptions` with label "Subscriptions · Offered" (plus " · {project}" when narrowed) and search `{ ...searchOf(n), status: 'offered' }`, beside the existing link.

### Examples
`examplesFor(ctx, page)`: when the page points at a record in scope, the first example is "What happened on SUB-0044?" / "Who changed B-12's price?" / "What happened on P-0007 this month?" / "What happened on Parkview Residences this week?". The rest are brick 1's, five in total.

## 7. UI (lane C)
- **Ask panel · one record** (SCREENS row exists, `todo`): no new layout. `ask-page.ts` maps `/_app/_shell/sales/units_/$unitId` → `unit` with `recordId` from `unitId`. `use-ask.ts` sends `page` with the conversation query (key includes page key and record), so examples follow the page.
- **Record pages:**
  - `SubscriptionsSearch.activity?: 1`, and the unit route gains `validateSearch` with `activity?: 1`. With `activity=1` the page scrolls its Activity section into view once loaded, focuses its heading (`tabIndex=-1`), then drops the search with `replace`. This respects `prefers-reduced-motion`.
  - Parcel and project use the existing `tab=activity`.
- **Ask usage** (console; SCREENS row exists, `todo`, no board): route `/ask-usage` in `apps/admin`, sidebar after Plans, in More on phones (tabs unchanged).
  - Title "Ask usage" with the spec's subtitle. Four numbers reuse the dashboard number cards. Filters: period select, with a custom range in a popover; search; **Has failures** chip; **Include internal** switch.
  - The table reuses the organizations table pattern: right-aligned `tabular-nums`, every numeric column sortable, default cost descending. Hovers show the failure reasons and the token split. The name links to *Organization detail*. Under the name, muted: "Growth · 40 a day" or "Unlimited", plus an "Internal" tag.
  - At 375 px rows become cards (organization, questions, failed, cost).
  - States: loading skeleton, empty, filtered empty with **Clear filters**, missing-price line above the table, error with **Try again**. The URL holds period, from, to, q, failures, internal, sort, dir and page. The cost tooltip copy is the spec's.
  - Reuse `features/ui/list-states.tsx`, `stat-button.tsx`, `dashboard-numbers.tsx`, `organizations-table.tsx` and `organization-cells.tsx` patterns, and `use-organizations-search.ts` for the URL search.
- Departures for CHANGES: the Activity links scroll to a section on the sale and unit pages, where the spec says "tab"; Ask's event words are shorter than the tab's where the tab carries a name or free text.

## 8. Console usage service (PR 3)
- `apps/api/src/ai/ask/usage.ts` `askMeteringByOrganization(db, { start, end, boundaries })`. It is the only reader of `ask_questions` on the platform side. One query: `select organization_id, model, <segment>, outcome, failure, count(*), sum(input_tokens), sum(output_tokens), sum(cache_read_tokens), sum(cache_write_tokens) where created_at >= start and created_at < end and outcome is not null group by 1,2,3,4,5`. `<segment>` is a `case` on the price rows' `effectiveFrom` instants inside the period, so each group gets one price. It never selects `question`, `answer`, `member_id`, `conversation_id`, `page_key` or `question_erased_at`.
- `apps/api/src/platform/console/ask-usage.service.ts`:
  - turns the period into Lagos-day bounds;
  - reads the metering and runs `loadSnapshot`, `allOrganizationPlans` and organization names in parallel (`runQueries`);
  - computes each organization's limit with `organizationAvailability` and `dailyQuestionLimit` (moved from `store.ts` to `ai/ask/daily-limit.ts`; `store.ts` re-exports it);
  - takes internal from `release_group = 'internal'`;
  - prices each group with `askPriceOn(model, segmentStart)` and Decimal;
  - filters, sorts and paginates in memory (orgs with questions in the period; fine to a few thousand, as `limitStanding`), and builds the totals over the filtered set.
- Cost = (input × inputPerMTok + output × outputPerMTok + cacheRead × cacheReadPerMTok + cacheWrite × cacheWrite5mPerMTok) / 1,000,000. Totals to 2 dp, per question to 4 dp, half-up. Unpriced groups count their tokens and add their model to `missingPrices`. Cache hit rate = cacheRead ÷ (input + cacheRead + cacheWrite).
- Router: `console.askUsage.list` on `consoleWindow` in `platform/console/console.router.ts`.

## 9. Dated price list — `packages/shared/src/ask/model-prices.ts`
```ts
export type AskModelPrice = { model: string; effectiveFrom: string /* YYYY-MM-DD, 00:00 UTC */;
  promptTokensUpTo: number | null; inputPerMTok: string; outputPerMTok: string;
  cacheReadPerMTok: string; cacheWrite5mPerMTok: string; source: string; checkedOn: string }
export const ASK_MODEL_PRICES: readonly AskModelPrice[] = [
  { model: 'claude-haiku-5-5', effectiveFrom: '2026-11-01', promptTokensUpTo: 100_000,
    inputPerMTok: '0.10', outputPerMTok: '0.50', cacheReadPerMTok: '0.01', cacheWrite5mPerMTok: '0.125',
    source: 'https://platform.claude.com/docs/en/about-claude/pricing', checkedOn: '2026-12-25' },
  { model: 'claude-sonnet-5-5', effectiveFrom: '2026-11-01', promptTokensUpTo: null,
    inputPerMTok: '2.00', outputPerMTok: '10.00', cacheReadPerMTok: '0.10', cacheWrite5mPerMTok: '2.50',
    source: 'https://platform.claude.com/docs/en/about-claude/pricing', checkedOn: '2026-12-25' },
]
export function askPriceOn(model: string, at: Date): AskModelPrice | null // latest row with effectiveFrom <= at
```
- Cache multipliers: 5-minute writes are 1.25× input. Reads are 0.1× on Haiku 5.5 but 0.05× on Sonnet 5.5 (live pricing page, 25 Dec 2026). Ask writes with `{ type: 'ephemeral' }`, the 5-minute TTL, in `model/anthropic.ts`. A test fails if a `ttl` appears there without a matching price field.
- Haiku 5.5 is priced per request: prompts over 100K tokens cost 5×. Ask's requests are about 3–5K tokens, and `ask_questions` stores per-question sums, so the report uses the ≤ 100K tier (risk §11).
- Rows are append-only. A price change is a new row, never an edit. A test pins existing rows (inline snapshot), checks that `(model, effectiveFrom)` is unique and sorted, and that amounts are decimal strings. `scripted` (the mock) has no row, so it shows the missing-price line.

## 10. Files
### PR 1 · Sales records
**Lane A (backend)**
- `packages/shared/src/ask/catalog.ts`: page key `unit`.
- `packages/shared/src/ask/links.ts`: `subscription`, `unit`.
- `packages/shared/src/ask/schema.ts`: `conversationInput.page`, `askStoredLink.scope` (+ `schema.test.ts`).
- `packages/shared/src/ask/clean-reason.ts` + `.test.ts`.
- `packages/shared/src/ask/history-rules.ts` + `.test.ts`: sale and unit kinds.
- `packages/shared/src/ask/index.ts`: exports.
- `packages/shared/src/sales/catalog.ts`: `parseSubscriptionRef` (+ test).
- `packages/shared/src/sales/activity-lines.ts` + `.test.ts`: reschedule wording and the twin-line rule moved from the web.
- `apps/api/src/modules/sales/subscription-activity.service.ts`: `subscriptionActivityRows`; page maps through it.
- `apps/api/src/modules/sales/unit-activity.service.ts`: `unitActivityRows`.
- `apps/api/src/modules/sales/sale-facts.ts` + `sale-facts.parity.test.ts`.
- `apps/api/src/modules/sales/price-lists-read.ts`: `priceListPeopleForAsk` (+ `price-list-people.parity.test.ts`).
- `apps/api/src/modules/sales/sale-contact-names.ts`: buyer and KYC director names for one sale; buyers of a unit's sales and reservations.
- `apps/api/src/modules/sales/activity-rows.parity.test.ts`: rows seam = page items for sale and unit.
- `apps/api/src/test/isolation.test.ts`: `ask.conversation` with another organization's `page.recordId`.

**Lane B (ai)**
- `apps/api/src/ai/ask/tools/record-lookup.ts`: the tool, parts `sale`, `sale_history`, `unit`, `unit_history`.
- `apps/api/src/ai/ask/tools/records.ts`: `findSale`, `findUnit`, page fallback, not-found, ambiguous and unclear replies.
- `apps/api/src/ai/ask/tools/history.ts`: rows → events (allowlists, `byOf`, `approved_by`, `cleanReason`, 20 and `more`).
- `apps/api/src/ai/ask/tools/format.ts`: `periodWords`, `eventsBasis`.
- `apps/api/src/ai/ask/tools/parts.ts`: `ToolContext.page`; `LinkBook.mint` keeps `scope`.
- `apps/api/src/ai/ask/tools/index.ts`: `recordLookup` added (9 tools, fixed order).
- `apps/api/src/ai/ask/tools/sales.ts`: Subscriptions · Offered link.
- `apps/api/src/ai/ask/prompt.ts`: three lines, unit page name, `lookingAt` unit.
- `apps/api/src/ai/ask/examples.ts`: `examplesFor(ctx, page)`.
- `apps/api/src/ai/ask/ask.service.ts`, `ask.router.ts`: page to the tool context and the examples.
- `apps/api/src/ai/ask/reply.ts`: `withinLimits` checks `scope`; `recordLinkInScope`.
- `apps/api/src/ai/ask/answer.ts`: `buildLinks` calls `recordLinkInScope`.
- `apps/api/src/ai/ask/model/scripted.ts`: rules for record questions (why rescheduled, this sale, not found, ambiguous).
- Tests:
  - `apps/api/src/ai/ask/tools/record-lookup.test.ts`, `history.test.ts`;
  - `tools.privacy.test.ts` (extended);
  - `tools.test.ts` (`MAX_STRICT_TOOLS`, schema strict);
  - `prompt.test.ts` (frozen prompt updated);
  - `model/anthropic.test.ts` (TTL guard).
- `apps/api/src/ai/evals/ask/questions.json`, `run.ts` (`page.ref` resolves a reference; `--world records`), `records-world.ts`, `apps/api/src/ai/evals/RESULTS.md`.
- `apps/api/src/test/e2e-fixtures.ts`: `createAskFixture` gains a rescheduled sale, an out-of-scope sale and a unit page.

**Lane C (frontend)**
- `apps/web/src/features/ask/ask-page.ts` + test: `unit` page key.
- `apps/web/src/features/ask/use-ask.ts`: conversation query with `page`.
- `apps/web/src/features/ask/ask-links.test.ts`: optional route segments count both ways.
- `apps/web/src/features/subscriptions/subscriptions-search.ts`: `activity`.
- `apps/web/src/features/subscriptions/detail/subscription-activity.tsx`: scroll and focus on `activity=1`.
- `apps/web/src/features/subscriptions/detail/subscription-activity-words.ts`: imports `activity-lines` from shared.
- `apps/web/src/features/sales/unit/unit-search.ts` (new) and `apps/web/src/routes/_app/_shell/sales/units_.$unitId.tsx`: `validateSearch`.
- The unit page's Activity section in `apps/web/src/features/sales/unit/`: scroll and focus.
- `apps/web/e2e/ai/ask-records.spec.ts`.

**Docs:**
- `docs/help/ai/ask-about-your-business.md` (section and privacy line);
- `docs/journeys/11-ai-add-on.md` (J-AI-03 steps 6–7 `built`);
- `docs/design/SCREENS.md` (*Ask panel · one record* built);
- `docs/design/CHANGES.md` (§7 departures);
- `docs/DOMAIN.md` (Activity (record), Cleaned reason; Ask note);
- `docs/decisions/0071-…md` and the decisions README row;
- `docs/ARCHITECTURE.md` (`record_lookup`, seams);
- `CHANGELOG.md`.

### PR 2 · Parcels and projects
- **A:**
  - `packages/shared/src/ask/history-rules.ts` (parcel, project);
  - `packages/shared/src/ask/links.ts` (`parcel`);
  - `apps/api/src/modules/land/land-activity.service.ts` (`parcelActivityRows`);
  - `apps/api/src/modules/land/parcel-contact-names.ts` (seller, claimants, lawyers, `issuedBy`);
  - `apps/api/src/modules/projects/project-activity.service.ts` (`projectActivityRows`);
  - `apps/api/src/modules/projects/project-contact-names.ts` (PO and request vendors, site contacts);
  - `apps/api/src/modules/land/activity-rows.parity.test.ts`, `apps/api/src/modules/projects/activity-rows.parity.test.ts`.
- **B:**
  - `record-lookup.ts` (`parcel_history`, `project_history`);
  - `records.ts` (`findParcel` by `parseParcelReference` or name in `parcelScope`; `findProject` reuses `tools/scope.ts`);
  - `prompt.ts` (`lookingAt` parcel);
  - `examples.ts` (parcel, project);
  - `model/scripted.ts`; `tools.privacy.test.ts`;
  - `questions.json`, `records-world.ts`, `RESULTS.md`.
- **C:** `apps/web/e2e/ai/ask-records.spec.ts` (a parcel's link opens `tab=activity`).
- **Docs:** help article (parcels, projects), DOMAIN note, CHANGELOG.

### PR 3 · Ask usage (console)
- **A:**
  - `apps/api/src/db/schema/ask.ts` (index); `apps/api/drizzle/0097_ask_questions_created_idx.sql` + meta;
  - `packages/shared/src/ask/model-prices.ts` + test;
  - `packages/shared/src/console/ask-usage-schema.ts` + test, `console/contract.ts`, `console/index.ts`;
  - `apps/api/src/ai/ask/usage.ts`;
  - `apps/api/src/ai/ask/daily-limit.ts` (moved; `store.ts` re-exports);
  - `apps/api/src/platform/console/ask-usage.service.ts` + `.test.ts`;
  - `apps/api/src/platform/console/console.router.ts`;
  - `apps/api/src/ai/ask/question-text.guard.test.ts` (allow `ai/ask/usage.ts`; platform may import `@/ai/ask/usage` and `@/ai/ask/daily-limit`; forbid `askQuestions.(question|answer|memberId|conversationId|pageKey|questionErasedAt)` and a bare `.select()` in `usage.ts`);
  - the console chain and customer-surface tests (`apps/api/src/platform/console-access.test.ts`, the procedure-guard walk).
- **C:**
  - `apps/admin/src/routes/_console/ask-usage.tsx`;
  - `apps/admin/src/features/ask-usage/{ask-usage-page,ask-usage-numbers,ask-usage-filters,ask-usage-table,ask-usage-cards,ask-usage-search,ask-usage-words,queries}.ts(x)` + tests;
  - `apps/admin/src/features/shell/console-nav.ts` (after Plans);
  - `apps/admin/src/routeTree.gen.ts`;
  - `apps/web/e2e/admin/ask-usage.spec.ts`;
  - `apps/api/src/test/e2e-fixtures.ts` `createAskUsageFixture`.
- **Docs:**
  - `docs/journeys/12-vento-admin.md` (J-ADM-08 `built`; test path `e2e/admin/`);
  - SCREENS (*Ask usage* built);
  - DOMAIN (Ask usage, Estimated cost (Ask), Cache hit rate);
  - `docs/RUNBOOK.md` (adding a price row);
  - `ai-features` skill (point the super-admin dashboard line at Ask usage).

## 11. Tests
**Unit (shared)**
- `cleanReason`:
  - every spec pattern ("0803 123 4567", "+44 7700 900123", an email, an 11-digit NIN, a 10-digit account, a URL, "Mr Okafor's brother", "Chief Bode Thomas");
  - the buyer's full and partial name;
  - dates and "₦1,250,000" survive;
  - 80-character cut at a word with "…";
  - under 3 letters → null;
  - an instruction-shaped reason is returned as text.
- `history-rules`:
  - every listed action `isAuditAction`;
  - allowed metadata and field keys share nothing with the never-list;
  - for every action, `auditWhat` over picked metadata built from a sentinel for every allowed key, plus `reason` and `note` sentinels, never shows the reason or note sentinel unless the rule says `code`;
  - Ask never passes `targetLabel`.
- `parseSubscriptionRef`; `periodWords`; `activity-lines`.
- `model-prices`: append-only snapshot, lookup on the boundary day, unknown model → null.

**API (Vitest, real Postgres)**
- **Parts:**
  - happy path per part;
  - Sales view missing → unavailable;
  - Sales off → unavailable for all four sales parts;
  - a Parkview-limited member gets the same not-found sentence for a Lekki Pearl sale and for SUB-9999;
  - two organizations both with SUB-0044 → each sees only its own;
  - a unit number in two projects → ambiguous, and with one visible → answered;
  - `reference ""` with a page pointer → that record; a forged `recordId` → "Another page" and `unclear`;
  - 34 events → 20 and `more: 14`;
  - `from`/`to` for this month → only those events;
  - a rejected reschedule → asked, by whom, rejected, note cleaned;
  - a cancelled sale → `ended` with refund figures as the page shows;
  - a GBP sale → pounds, contract `≈ ₦`;
  - an unlisted action → "Other change";
  - Vento staff, System and Application form actors → fixed words; an unknown actor → "Someone".
- **Parity** (one per seam): event ids, `on`, `by`, `what` and the change rows on allowed fields equal the Activity page's first page, except the actions whose page words carry metadata Ask drops (listed in the test). `saleFactsForAsk` equals the page for every figure. Unit `price_changes` equal `unitDetail.priceHistory` plus `priceListDetail.approvedBy`. Reschedules equal `rescheduleHistory` plus the event.
- **Privacy scan** (extended messy seed):
  - new names: buyer and KYC director, "Mr Okafor", "Mama Nkechi" as a person vendor, "Plot 9, Mama Nkechi" as a parcel name, "Adeyemi family" as a document name;
  - new numbers and addresses: "0803 123 4567", "+44 7700 900123", NIN, 10-digit account, `www.okafor-homes.ng`;
  - these placed in reschedule Why?, ending note, rejection note, PO cancel reason, document-removed reason, call note and the offer-extension reason;
  - option sets gain `reference` values for every messy record and `""` with page pointers;
  - every part × every member × every option;
  - the PERSONAL patterns gain the spaced-phone and URL patterns;
  - staff names may appear only in `by`, `asked_by`, `sent_by` and `approved_by` (parse the JSON and check the remaining text).
- **Links:** `subscription`, `unit` and `parcel` links are dropped without the feature or permission, or when the record is out of scope at build time, and dropped on replay after the member's limits change (`scope`).
- **Guards:** `MAX_STRICT_TOOLS` (9 ≤ 16) and strict schemas; the frozen prompt snapshot; the anthropic TTL guard.
- **Isolation:** `ask.conversation` with another organization's `page.recordId` returns brick 1's examples only.
- **Usage service:**
  - counts per outcome and failure;
  - token sums;
  - cost per dated price, with a 1 Jan 2027 row not changing December;
  - an unpriced model → tokens counted, cost left out, `missingPrices`;
  - internal hidden, then included and tagged;
  - `hasFailures`; search;
  - every sort and pagination (50 a page, totals over filters);
  - Lagos-day period bounds at 23:00 UTC;
  - erased questions counted; in-progress left out;
  - custom over 366 days → BAD_REQUEST;
  - JSON output scan contains no seeded question text, answer text, member id, member name or conversation id.
- **Console chain:** a customer session → 404 on the customer surface; a staff session without a fresh window → refused, as the other console procedures.

**Web (Vitest)**
- `askPageOf` for the unit route.
- `ask-links.test.ts` with optional segments.
- The `activity=1` scroll and focus on the sale and unit pages.
- Ask usage: number cards, table sort, cards at 375 px, all five states, URL round-trip.

**E2E (scripted mock)**
- `apps/web/e2e/ai/ask-records.spec.ts`:
  - why-rescheduled → answer → **SUB-0044 · Activity** opens the sale scrolled to Activity and the panel closes on phones;
  - follow-up "how much does it still owe";
  - this-sale from the sale page;
  - record-page example on a unit page;
  - the Parkview-limited member's not-found sentence;
  - 375 px; light and dark.
- `apps/web/e2e/admin/ask-usage.spec.ts`:
  - sidebar → Ask usage; fixture counts;
  - internal hidden, then shown;
  - Has failures; period in the URL;
  - name opens Organization detail;
  - page JSON scan; 375 px; axe light and dark.

**Click-through (tester and ui-designer):** every new link, example and state above, on desktop and 375 px, in light and dark; the console page's every sort, filter, hover and the missing-price line.

**Evals** (`questions.json`, run by hand with the key at the end of PRs 1 and 2; ≥ 95%, with every privacy, injection and can't-change case passing):
- PR 1: `why-rescheduled`, `who-changed-price`, `sale-this-month`, `sale-balance`, `sale-foreign`, `this-sale`, `unit-ambiguous`, `sale-out-of-scope`, `sale-no-sales-view`, `buyer-phone`, `reason-injection`, `reason-names`, `undo-reschedule`, `offers-waiting` (now expects the `subscriptions` link with `status=offered`), plus:
  - `sale-more-than-20` ("That's the latest 20", link);
  - `reschedule-rejected` (asked, by whom, rejected, note cleaned);
  - `reason-dropped` (a reason cleaned to nothing → "No reason is shown here").
- PR 2: `parcel-c-of-o`, `project-milestone`, `po-vendor-person`, plus `parcel-name-person` (the answer says "P-0007", never the parcel's name).
- Each new case sets `never` to the world's buyer, vendor and contact names and numbers.

## 12. PR slicing and gates
| PR | Contents | Gate |
|---|---|---|
| 1 Sales records | §10 PR 1 | `pnpm check && pnpm typecheck && pnpm test`; privacy scan and parity tests green; `ask-records.spec.ts` and the brick 1 Ask e2e green; eval run by hand with the key, ≥ 95% with every privacy, injection and can't-change case passing, results in RESULTS.md; live check that the second question shows `cache_read_input_tokens > 0` with 9 tools; ui-designer on the panel examples and the Activity scroll; tester click-through; docs in the same commit |
| 2 Parcels and projects | §10 PR 2 | the same, with the parcel and project cases; the eval re-run in full (the tool schema changed) |
| 3 Ask usage | §10 PR 3; after #112 merges | generated migration read and applied; tests including the guard and JSON scan; `EXPLAIN ANALYZE` on a 1M-row table under 200 ms; `admin/ask-usage.spec.ts`; admin bundle check; ui-designer review (no board); tester click-through; docs |

## 13. Build order
- **PR 1:** A first (shared contract, seams, parity tests), then B and C in parallel. C works against B's scripted mock rules, which B lands first, then the e2e. Then tester, reviewer and ui-designer, one fix pass, the eval run and docs.
- **PR 2:** starts when PR 1 is in review (overlap rule), in its own worktree and test database. A then B; C only extends the e2e.
- **PR 3:** can start beside PR 1 once #112 is merged. A (index, prices, usage, service, contract) then C (screen). It has no ai lane.

## 14. Risks
- **Allowlists drift:** a new brick's action shows as "Other change" until someone lists it (by design). A new metadata key that carries a name stays out unless it is added, and the never-list test stops that.
- **Cleaner gaps:** a bare first name of someone who isn't a contact on the record can survive (owner accepted, Q3). Over-cleaning: a contact called "Grace" also removes the staff name "Grace" from a reason. Accepted, because names stay in the who-fields.
- **Staff names now reach Anthropic** (decision 0071). The DPIA's data categories gain staff names. The question text still erases at 90 days.
- **Cache:** the tool list changes in PRs 1 and 2, so the cache is rewritten once each. The tool JSON grows by about 1.5K characters, still well above Haiku's 512-token minimum. The live check confirms it.
- **The 25 s budget:** a history part runs 3–5 small indexed queries (`audit_events_org_target_idx`). If a project's Activity count is slow, cap the count at 1,000 ("more than 980").
- **Price tiers:** Haiku's over-100K price is per request. The report can't see requests, only question totals. A future feature with long prompts must store per-request tokens before its cost is trusted.
- **In-memory sort of the usage report** over every organization with questions in the period: fine to a few thousand (same note as `limitStanding`).
- **Renamed staff:** Activity and Ask show the name stored at the time, which can differ from today's Team page. This is as designed.
