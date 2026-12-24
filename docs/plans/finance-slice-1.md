# Plan: Finance, slice 1 (the Finance overview and Buyers who owe)

- **Status:** built, awaiting review (owner approved 23 Dec 2026: all three [questions](#12-questions-for-the-owner) answered as recommended). PR 1 `feat/finance-overview-api` merged; PR 2 `feat/finance-overview-web` built.
- **Spec:** [finance.md](../specs/finance.md) (approved 23 Dec 2026): *Slices* (row 1), *The overview*, *Permissions* (first row), *Acceptance criteria → Overview*, *UI copy* (Overview, Buyers who owe), *Departures*, *Screens*.
- **Payments:** [payments-and-collections.md](../specs/payments-and-collections.md) slice 4 (ageing, reminders, `subscriptionMoney`). Ageing stays payments' read (decision 0042); this slice adds its "due this week" twin beside it.
- **Journeys:** J-FIN-12 *See where the money stands* (`docs/journeys/05-finance.md`, `draft` → `built (slice 1)`); J-SAL-04 is unchanged (Sales' *Overdue buyers* keeps its page). Test: `apps/web/e2e/finance/finance-overview.spec.ts`.
- **Flags:** `finance` only (`internal`). No catalog change. `finance.ledger` and the later tiles' flags are not touched.
- **Branches:** `feat/finance-overview-api` (PR 1), `feat/finance-overview-web` (PR 2, stacked on PR 1, built in its own worktree and test database while PR 1 is in review).
- **Migrations:** **none.** Every figure is read from `receipts`, `schedule_rows`, `receipt_allocations` and `subscriptions`, which exist. Latest on main is `0087_schedule_reschedules_guards`.
- **Decision records relied on:** 0014 (location filter), 0030 (project limits), 0042 (the Sales–payments seam: ageing is payments' and never stored), 0043 (nothing posts yet), **0055** (Finance opens on an overview; tiles without a source are left out), as amended by **0058** (no Profit tile in Release 1, Cash from the ledger, You owe from bills; no receivable for instalments, so *Buyers who owe* is a payments report). **No new decision record:** 0055 already makes the hard-to-reverse choice; this slice only implements it.
- **Design boards:** [Finance](../design/claude-design/Finance.dc.html) (+[FinanceDark](../design/claude-design/FinanceDark.dc.html)), [FinanceMobile](../design/claude-design/FinanceMobile.dc.html) (+[FinanceMobileDark](../design/claude-design/FinanceMobileDark.dc.html)): the header, the KPI strip and the phone's stacked cards only; the board is accountant-first (journals, FX, facilities, IFRS 15) and 0055 changed the page (CHANGES row of 23 Dec 2026). **Buyers who owe has no board:** `pattern` from *Overdue buyers* (SCREENS row 134).
- **Written:** 23 Dec 2026 by the architect.

## 1. Summary

**The jobs.**
- **Olumide (MD), 7:40 on his phone, All companies.** Taps *Finance*. Two tiles, no scrolling: **Collected this month** "₦184m · 23 receipts · last month ₦151m", with "£12,600.00 · 1 receipt" under it; **Owed to you** "₦42.6m · 9 buyers late · oldest 61–90 days". Zero taps to read, under 2 seconds on Fast 4G.
- **Aisha (finance manager), at her desk.** **Owed to you** (1) → *Buyers who owe*, on *All*: Tunde Bakare, Lekki Pearl C-09, Lekki Pearl Estates Ltd, ₦12,600,000.00 overdue, 61–90, next due 1 Jan 2027. **Send reminder** (2) → the sheet shows the email as it goes → **Send 1 reminder** (3). Toast "Reminder sent to Tunde Bakare".
- **A member limited to Victoria Gardens Dev. Ltd.** No All companies; every figure counts only that company and the projects they reach.

**Ships:**
- *Shared:* `finance.overview` and `finance.owed.list` contracts; `finance.reminders.preview` / `.send` (Q1); `dueSoonOf`, the TypeScript twin of the new due-this-week SQL; `lagosMonthOf` for this month and last.
- *Payments:* `activeDueSoonFactsSql` beside `activeOverdueFactsSql` in `payments/ageing.ts`, with parity tests against `subscriptionMoney` and the manual reminder rule.
- *Finance:* `modules/finance/overview.service.ts` (the tiles, each with its source check) and `modules/finance/owed-read.ts` (the list); the collected query moved out of `home.service.ts` so Home and the overview read the same SQL.
- *Web:* `/finance` opens the overview (the redirect to Receipts goes); tabs **Overview · Receipts · Bank accounts**; `/finance/buyers-who-owe`; Receipts takes `?from=&to=` with a removable month chip; ⌘K **Go to Finance overview** and **Go to Buyers who owe**; Home's Finance *Overdue* tile opens Buyers who owe (Q3).

**Not in this slice:** Cash (slice 4), You owe and Bills to pay (8), Spent (9), Taxes due next (10), the Profit and loss link (15); the ledger in any form; charts; bulk reminders, Call, Log call and promises on Finance's page (Sales' chase tools stay in Sales); exports.

**Codebase facts that shaped this:**
- `modules/finance/home.service.ts` already reads *Collected this month* (NGN only, count, no last month, no currency split) and the overdue totals (`overdueTotals` from `payments/ageing.ts`) in one round trip with `runQueries`, over `moneyScope` narrowed by `?entity=` / `?project=`, empty parts outside scope.
- `payments/ageing.ts` holds the one active-only overdue rule (`activeOverdueFactsSql`), `bucketSql`, `overdueDaysSql`, `overdueTotalsQuery` and `toOverdueTotals` (naira summed per sale at its own fixed rate, `approximate` when foreign). `ageing.parity.test.ts` and `ageing.perf.test.ts` guard them.
- Sales' `modules/sales/overdue/overdue-read.ts` builds a materialized `od` CTE from those helpers under `subscriptionScope`, and joins Sales' own data (calls, promises, segment). It is Sales view; Finance's page is Finance view and must not show call notes or segments to someone without Sales.
- `instalmentStatusSql` / `instalmentStatus`: a part-paid row due in 3 days reads `partially_paid`, not `due`; so "due this week" can't be "status = due" and needs its own rule (§2).
- Manual reminders (`payments/reminders/manual.ts`) are payments' service, reached today only through `sales.reminders.*` with **Sales edit**. The Finance role has Sales `viewApprove`, so Aisha can't send from there (Q1). `MANUAL_DUE_WITHIN_DAYS` and `DUE_WINDOW_DAYS` are both 7.
- Receipts' list already takes `from` / `to` (`listReceiptsInput`) but its address (`receipts-search.ts`) doesn't. Its month line counts `kind = 'receipt'`, not reversed, `received_on` from the month start to **today**; Home's counts to the month's end. The overview uses Receipts' rule so the tile and the page it opens agree to the kobo.
- `/finance` redirects to Receipts in `routes/_app/_shell/finance.tsx`; `FinanceLayout` draws the tabs. Finance routes have no project filter; Sales' Overdue buyers has `projectFilter: true`.
- Home's first load is 199.8 of 200 KB; `features/finance/` is on `bundle-check.mjs`'s FORBIDDEN list. Home's Finance tile is already behind the lazy Finance door.

## 2. Domain and read model

Nothing new is stored. The overview and the list are reads over the member's scope (`moneyScope`: organization, company limits, project limits), narrowed by `?entity=` within it. Owned by: receipts and subscriptions belong to a company (`entity_id`); every figure is per company and sums across companies only under All companies (not consolidated, nothing is eliminated).

**Collected (tile 1).** Counted receipts: `kind = 'receipt'` (openings left out), `status <> 'reversed'` (held cash counts, as on Receipts, with its held part said), `received_on` in the Lagos month up to today. Per currency: `sum(amount)` and count; NGN total: `sum(amount_ngn)` (each receipt at its own recorded rate, exact). **Last month:** the whole previous Lagos month, same rule. Under All companies, per company: NGN total and count.

**Owed to you (tile 2) and Buyers who owe.** Over **active** sales only (offered sales are Sales' deposit chase; completed can't owe; ended have no live rows), on live rows of the newest version:
- **Overdue:** exactly payments' ageing (`activeOverdueFactsSql`): Σ (amount − paid) over rows that read overdue, oldest due date, days, bucket.
- **Due this week** (new, `activeDueSoonFactsSql`): rows not void, `paid < amount`, `today ≤ due_on ≤ today + DUE_WINDOW_DAYS`; Σ (amount − paid) and the earliest such date. A part-paid row counts its remainder. Its TypeScript twin `dueSoonOf(lines, today)` in `packages/shared/src/payments/status.ts` reads `scheduleOf` lines; a parity test holds them equal, and a second test holds that every sale with a due-this-week amount and nothing overdue gets a reminder (not the skip "Nothing overdue or due in the next 7 days").
- **Next due:** the earliest unpaid live row due today or later (any distance), so an overdue-only buyer still shows when the next instalment falls.
- **Owed** = overdue + due this week, per sale in its currency; naira at the sale's own fixed rate (`coalesce(fx_rate, 1)`, half up per sale), "≈" when foreign, exactly as Sales' header.
- Tile: owed NGN (≈ when foreign), per-currency lines, **buyers late** (distinct contacts with something overdue), the **oldest bucket** (bucket of the earliest oldest-due date), and per company under All companies.

**Tiles left out (0055).** `overview.service.ts` keeps an ordered list of tiles, each with `available(ctx)`: Collected and Owed to you need `finance` (always true once the procedure answers). Later slices add Cash (`finance.ledger`), You owe and Spent (`finance.vendor_bills`), Taxes due next (`finance.tax`). An unavailable tile is **absent from the output**, not null and not zero; the web draws only what arrives. The service never runs a tile's query when its feature is off.

**Invariants (tested, not stored):** the Overdue part of Buyers who owe equals Sales' Overdue buyers totals and Home's Finance *Overdue* for the same scope and day; the Collected tile equals Receipts' month line for the same company; nothing outside the member's companies or projects is ever counted; no figure is a float (numeric in SQL, `Decimal` in TS).

## 3. Database

No migration. Queries and indexes:
- Collected: one statement grouped by `(entity_id, currency)` with `filter (where …)` for this month and last, from `receipts` joined to `subscriptions` for project limits. Uses the existing receipts `(organization_id, received_on)` index; check with `EXPLAIN ANALYZE` at 20,000 receipts.
- Owed: `subscriptions` (active, in scope) with two `left join lateral` facts (overdue, due soon), kept as payments' comments say: the date test off the index (`is true`), the newest version found once per sale. Materialized CTE as Sales does; page, totals and chip counts from the one set in one statement.
- If the perf test (§8) misses its budget, the first fix is a partial index on `schedule_rows (organization_id, subscription_id, due_on) where voided_at is null`, as its own `CREATE INDEX CONCURRENTLY` migration. Not expected; 0074–0087 indexes already serve the overdue read at 2,000 sales.

## 4. Contract (`packages/shared`, zod)

`packages/shared/src/finance/overview-schema.ts`
```ts
financeOverviewInput = z.strictObject({ entityId: id.optional() })   // outside scope: empty figures
monthFigure = z.object({ amountNgn: amount, count, heldNgn: amount,
  byCurrency: z.array(z.object({ currency, amount, count })) })        // NGN first, then A–Z
byEntity = z.array(z.object({ entityId: id, name: z.string(), amountNgn: totalText }))  // [] with ?entity=
financeOverview = z.object({
  asOf: isoDate,                                                        // the Lagos day read
  collected: z.object({ thisMonth: monthFigure, lastMonth: monthFigure, byEntity }).optional(),
  owed: z.object({ amountNgnApprox: totalText, approximate: z.boolean(),
    overdue: overdueTotals, dueSoon: overdueTotals,                    // the existing shape, reused
    buyersLate: count, oldestBucket: z.enum(OVERDUE_BUCKETS).nullable(), byEntity }).optional(),
})
```
`packages/shared/src/finance/owed-schema.ts`
```ts
OWED_SHOWS = ['all', 'overdue', 'due_soon'] as const
listOwedInput = paginationInput.extend({ entityId: id.optional(), projectId: id.optional(),
  show: z.enum(OWED_SHOWS).default('all'), q: z.string().trim().max(60).optional(),
  sort: z.enum(['oldest', 'amount']).default('oldest') })               // pageSize default 25
owedRow = z.object({ subscriptionId: id, number: z.string(),
  buyer: z.object({ id, name: z.string(), hasEmail: z.boolean() }),
  unit: z.object({ id, number: z.string() }), project: z.object({ id, name: z.string() }),
  entity: z.object({ id, name: z.string() }), currency,
  owed: moneyText, owedNgnApprox: moneyText,
  overdue: z.object({ amount: moneyText, amountNgnApprox: moneyText, rows, oldestDueOn: isoDate,
    days, bucket }).nullable(),
  dueSoon: z.object({ amount: moneyText, amountNgnApprox: moneyText, rows, firstDueOn: isoDate }).nullable(),
  nextDueOn: isoDate.nullable() })
owedList = paginated(owedRow).extend({
  totals: z.object({ overdue: overdueTotals, dueSoon: overdueTotals }),   // over the filtered set
  counts: z.object({ all: count, overdue: count, dueSoon: count }) })     // chips, ignoring `show`
```
`packages/shared/src/payments/contract.ts` (`financeContract`, all `forFeature('finance')`):
| Procedure | In → out | Errors |
|---|---|---|
| `overview` | `financeOverviewInput` → `financeOverview` | FORBIDDEN without Finance view; NOT_FOUND without `finance`; `?entity=` outside scope gives empty figures; TOO_MANY_REQUESTS (60/min) |
| `owed.list` | `listOwedInput` → `owedList` | as above; BAD_REQUEST on a bad `show`/`sort`/`q`; outside scope: an empty page; 120/min |
| `reminders.preview` | `{ subscriptionIds (1–50) }` → `ReminderPreview` (the Sales shape) | FORBIDDEN without Finance create; NOT_FOUND for the whole call if any id is outside scope; BAD_REQUEST over 50 |
| `reminders.send` | `{ subscriptionIds, requestKey }` → `SendRemindersOutput` | as preview; CONFLICT `quiet_hours`; same key → first answer |

Order: `oldest` = `coalesce(oldest_due_on, first_due_on)` ascending, then naira descending, then number; `amount` = owed naira descending. `q` matches buyer name, unit number or "SUB-0098" (`likePattern`). Reminders call `previewManual` / `sendManual` unchanged; the audit and once-a-day rule are the service's.

## 5. Permissions

| Procedure | Module × action | Default roles | Limits |
|---|---|---|---|
| `finance.overview` | `finance.view` ("see the finance overview") | Owner, Admin, Finance, Viewer | company and project limits through `moneyScope`; `?entity=` intersected |
| `finance.owed.list` | `finance.view` ("see buyers who owe") | as above | as above |
| `finance.reminders.preview`, `.send` | `finance.create` ("send reminders to buyers") (Q1) | Owner, Admin, Finance | every id in the member's companies and projects |

Two-step: Finance above view already requires it, so the reminder procedures inherit it. A project-limited member reads only their projects' receipts and sales (the Collected query joins `subscriptions` for this). A member with one company has no All companies in the switcher (the shell's rule) and the server ignores nothing: an `entityId` they don't reach returns empty figures. Opening a sale from a row needs Sales view; without it the row isn't a link (Finance role and Viewer have it).

## 6. UI

| Screen | SCREENS | Board | Route |
|---|---|---|---|
| Finance overview | row 163 (update) | Finance, FinanceMobile (+Dark): header and KPI strip only | `/finance` (index) |
| Buyers who owe | row 164 (update) | none, `pattern` from row 134 | `/finance/buyers-who-owe?show=&q=&sort=&page=&sheet=remind&sale=` |
| Receipts month chip | row of Receipts (update) | RecordReceipt list as built | `/finance/receipts?from=2026-12-01&to=2026-12-23` |

**Overview.** `PageHeader` "Finance" with the company line ("Victoria Gardens Dev. Ltd" / "All companies") and **Record receipt** for Finance create (opens `?sheet=record-receipt` on Receipts). Tabs Overview · Receipts · Bank accounts (`FinanceLayout`, Overview first). Tiles reuse `components/stat-card.tsx`, each a whole-card link (`tileLink` from `features/sales/home/sales-tile-shell`):
- **Collected this month** "₦184m" (exact value in `aria-label` and title) · "23 receipts · last month ₦151m" · per-currency lines for foreign receipts ("£12,600.00 · 1 receipt") · "₦2.0m held for review" only when held > 0. Opens Receipts with this month's `from`/`to`. Nothing this month: "No money in yet this month." with **Record receipt** (Finance create) and last month still shown.
- **Owed to you** "≈ ₦42.6m" · "9 buyers late · oldest 61–90 days" · per-currency lines. Opens Buyers who owe on *All*. Nothing owed: "Nobody owes anything this week." (ux-writing to confirm).
- Under All companies, a **By company** list under each figure (NGN per company, a disclosure on phones, open on desktop).
- Grid: 2 columns from `sm`, one column at 375 px, figures never truncated (`tabular-nums`, wrap the detail). Only tiles present in the output are drawn; the grid doesn't leave a hole for missing ones.
- Loading: two `StatCard` skeletons in the final layout (the existing `FinanceTileShell` pattern). Error: the tiles' frame stays, "Couldn't load the overview." with **Try again** (refetch keeps any cached data showing). Offline: cached data from `staleTime: 30_000`, the shell's offline banner.

**Buyers who owe.** Back link "← Finance" (tabs hidden, as on a receipt); title "Buyers who owe"; totals line "≈ ₦42,600,000 owed · ₦30,100,000 overdue · ₦12,500,000 due this week · 9 buyers late" with per-currency lines (`totalsLine`, `currencyLine` from `features/sales/overdue/overdue-words.ts`); `FilterChips` *Overdue · N*, *Due this week · N*, *All · N* (default All, Q2); `SearchField`; sort Oldest first / Largest amount first; the project filter (`staticData.projectFilter`); 25 a page with `TeamPagination` and `keepPreviousData`.
- Table: Buyer · Unit (project) · Company (hidden with `?entity=`) · Owed (overdue amount over "due 28 Dec ₦4,200,000.00", ≈ ₦ for foreign) · Oldest (bucket badge from `bucketBadge`, date · days; "—" when only due this week) · Next due · **Send reminder** (Finance create; off with "No email on file" when `hasEmail` is false). Row opens `/sales/subscriptions/$id` for Sales view.
- Phones: cards leading with the name and bucket, the owed amount on its own line, **Send reminder** as a 44 px button; no checkboxes.
- The sheet: `LazySendReminderSheet` from `features/sales/overdue/send-reminder-lazy.tsx`, given a `via: 'finance' | 'sales'` prop that picks `orpc.finance.reminders` or `orpc.sales.reminders`, and invalidates both lists. Same preview, quiet hours and refusals.
- Empty (*Overdue* or *All*): "No buyer is late. Everyone who owes is paying on time."; *Due this week*: "Nothing falls due in the next 7 days."; filtered: "No buyers match these filters" with **Clear filters**. Loading: `ContactsSkeleton` rows; error: `LoadError` with **Try again**.

**Other reuse.** `useHomeFilter` is not used: the overview follows the shell's `?entity=` only (no project filter, as Receipts); Buyers who owe follows both. ⌘K in `features/shell/finance-commands.tsx`. Dark mode: tokens only; the dark boards for spacing.

**Chunking and budgets.** Each route uses `codeSplitGroupings: [['loader', 'component']]`, loaders not awaited (skeleton at once), `preload: 'intent'` on tabs and tiles. New `CHUNK_BUDGETS` rows in `apps/web/scripts/bundle-check.mjs`: overview ≤ 20 KB, Buyers who owe ≤ 30 KB gzipped. Home's first load must not move (199.8 KB): the only Home change is a link target inside the lazy door. No new dependency; no Recharts. API: overview and list p95 ≤ 200 ms at 2,000 active sales and 20,000 receipts; list response ≤ 50 KB at 25 rows. LCP ≤ 2.5 s on a Moto G-class phone over Fast 4G; report the numbers in PR 2.

## 7. Files

**packages/shared**
- `src/finance/overview-schema.ts` (new): overview input and output.
- `src/finance/owed-schema.ts` (new): Buyers who owe input, row, list, `OWED_SHOWS`.
- `src/finance/index.ts`: export both.
- `src/payments/contract.ts`: `financeContract.overview`, `.owed.list`, `.reminders.preview`, `.reminders.send`.
- `src/payments/status.ts` (+ `status.test.ts`): `dueSoonOf(lines, today)`.
- `src/payments/dates.ts` (+ `dates.test.ts`): `lagosMonthOf(today, offset)` (this month to today; last month whole), 1 Jan and 31 Dec cases.

**apps/api**
- `src/modules/payments/ageing.ts`: `activeDueSoonFactsSql`, `nextDueSql`.
- `src/modules/payments/seam.ts`: export them for Finance and Sales alike.
- `src/modules/payments/receipts-read.ts`: `countedReceiptsWhere(ctx, from, to)` shared by the month line and the overview.
- `src/modules/finance/collected.ts` (new): the Collected query (this month, last month, per currency, per company); `home.service.ts` uses it for its own figure.
- `src/modules/finance/overview.service.ts` (new): the tile list with `available(ctx)`, `runQueries`, the output.
- `src/modules/finance/owed-read.ts` (new): the CTE, page, totals, counts.
- `src/modules/finance/home.service.ts`: use `collected.ts`; behaviour unchanged.
- `src/modules/payments/payments.router.ts`: the four procedures with `requirePermission` and `userRateLimit`.
- `src/test/isolation.test.ts`, `src/test/permissions-matrix.test.ts`: the new procedures.
- Tests listed in §8.

**apps/web**
- `src/routes/_app/_shell/finance.tsx`: drop the redirect.
- `src/routes/_app/_shell/finance/index.tsx` (new): the overview route.
- `src/routes/_app/_shell/finance/buyers-who-owe.tsx` (new): the list route.
- `src/features/finance/finance-layout.tsx`: Overview tab; tabs hidden on Buyers who owe.
- `src/features/finance/overview/overview-page.tsx`, `overview-tiles.tsx`, `overview-words.ts` (+test), `overview-queries.ts` (new).
- `src/features/finance/owed/owed-page.tsx`, `owed-table.tsx`, `owed-cards.tsx`, `owed-words.ts` (+test), `owed-search.ts`, `owed-queries.ts`, `owed-states.tsx` (new).
- `src/features/sales/overdue/send-reminder-sheet.tsx`, `use-send-reminders.ts`, `send-reminder-lazy.tsx`: the `via` prop.
- `src/features/finance/receipts/receipts-search.ts`, `receipts-page.tsx`: `from` / `to` and the month chip.
- `src/features/finance/home/finance-tile.tsx`: *Overdue* opens Buyers who owe for Finance view (Q3).
- `src/features/shell/finance-commands.tsx`, `nav.ts`: ⌘K items and paths; nav summary "Overview, receipts and bank accounts".
- `scripts/bundle-check.mjs`: the two chunk budgets.
- `e2e/finance/finance-overview.spec.ts`, `e2e/finance/finance-overview-click.spec.ts` (new).
- `apps/api/src/test/e2e-fixtures.ts`: a fixture with a GBP receipt this month, a receipt last month, an overdue sale and a sale due in 3 days, in two companies.

## 8. Tests

**Vitest, API (real Postgres, `withRollback`, factories)**
- `finance/overview.service.test.ts`: Collected counts receipts not reversed this Lagos month to today, leaves out openings and future-dated rows, counts held cash and says it; last month is the whole month; per currency NGN first; the NGN total equals Σ `amount_ngn`; 31 Dec → 1 Jan boundary in Lagos time. Owed = overdue + due this week; buyers late distinct; oldest bucket; foreign sale makes it `approximate`. **Isolation:** another organization's receipts and sales never counted; a member limited to one company sees only it; a project-limited member sees only their projects' receipts; `?entity=` outside scope → zeros, never an error. **Left out:** with only `finance` on, the output has exactly `collected` and `owed`; a tile whose `available` is false is absent and its query never runs (`counting-db.ts`).
- `finance/collected.test.ts`: the tile equals `receipts.list`'s `monthTotalNgn` for the same company and day.
- `finance/owed-read.test.ts`: chips filter and count; a part-paid row due in 3 days counts its remainder; a sale both overdue and due this week shows both; next due beyond the window; search by name, unit, SUB; both sorts stable; pagination; company column; isolation as above.
- `finance/owed.parity.test.ts`: the Overdue part equals Sales' `listOverdue` totals and `financeHome.overdue` for the same scope and day; per sale, overdue equals `subscriptionMoney`'s and due soon equals `dueSoonOf(scheduleOf(…))`; every due-this-week-only sale previews as a reminder, not a skip.
- `finance/owed.perf.test.ts`, `finance/overview.perf.test.ts`: 2,000 active sales, 48,000 rows, 20,000 receipts, under 200 ms each (the `ageing.perf.test.ts` harness).
- `payments.router` / `procedure-guard`: the four procedures refuse anonymous callers and answer NOT_FOUND without `finance`; FORBIDDEN for Facility (no Finance view) and for Viewer on `reminders.*`.
- `isolation.test.ts`: another organization's subscription id in `finance.reminders.*` → NOT_FOUND; its `entityId` / `projectId` in `overview` and `owed.list` → empty.

**Vitest, web (Testing Library)**
- `overview-words.test.ts`: short naira ("₦184m", "₦1.27bn"), per-currency lines, "≈", held line only when held, the empty sentence.
- `overview-tiles.test.tsx`: renders only tiles present; skeleton then figures; error with **Try again**; **Record receipt** only with Finance create; By company only under All companies.
- `owed-page.test.tsx`: chips write `?show=`; Send reminder hidden without Finance create and off without email; row links only with Sales view; empty, filtered-empty and error states.
- `send-reminder-sheet.test.tsx`: `via="finance"` calls `finance.reminders.*`; Sales' existing cases unchanged.

**Playwright**
- `e2e/finance/finance-overview.spec.ts` (J-FIN-12, slice 1): Aisha opens *Finance* and lands on the overview (no redirect), All companies shows Collected with the GBP line and last month, Owed to you with buyers late and oldest bucket; Collected → Receipts with the month chip and the same total; back, Owed to you → Buyers who owe on All with the tile's figure; Due this week chip; Send reminder → sheet → sent toast; switch to Victoria Gardens Dev. Ltd → figures change and Company column goes; a member limited to one company has no All companies; a month with no receipts shows "No money in yet this month." with **Record receipt**; Viewer sees both pages with no Send reminder; at 375 px the tiles stack and nothing overflows; dark mode screenshot; axe on both pages.
- `e2e/finance/finance-overview-click.spec.ts`: every button and link on both pages (tabs, tiles, By company, chips, search, sort, pagination, project filter, Send reminder, Clear filters, Try again with the route failing once, back link, ⌘K items), per the thorough-testing rule.

## 9. PRs and build order

| PR | Branch | Builder | Contents |
|---|---|---|---|
| 1 | `feat/finance-overview-api` | backend (finance for the Collected query review) | shared schemas and contract, `dueSoonOf`, `lagosMonthOf`, ageing's due-soon SQL, `collected.ts`, overview service, owed read, the four procedures, API tests, isolation and permission matrix |
| 2 | `feat/finance-overview-web` (stacked on 1) | frontend | routes, overview, Buyers who owe, tabs, the sheet's `via`, Receipts month chip, ⌘K, nav, Home tile link, chunk budgets, web tests, e2e, fixture, docs (§10) |

Parallel: PR 2 can start once PR 1's `packages/shared` part is pushed (the contract is the seam), against a stubbed client in component tests; the e2e waits for PR 1's API. Reviewer and ui-designer on each; one fix pass by the same builder; no repeat full gate after fixes.

## 10. Docs at ship (in PR 2)

- **Journey:** J-FIN-12 status `built (slice 1: Collected, Owed to you, Buyers who owe; Cash, You owe, Spent and Taxes due next with slices 4, 8–10)`; step 2 reads "Owed to you (1) → Buyers who owe: overdue and due this week, Send reminder per buyer" as built; the Profit and loss link waits for slice 15.
- **SCREENS:** row 163 `built (slice 1)` with the two tiles, tabs, By company, states; row 164 `built (pattern; needs-design)` with chips, columns, the sheet and states; Receipts row: the month chip; ⌘K row: the two Go to items; row 46: Finance *Overdue* opens Buyers who owe (if Q3 as recommended).
- **CHANGES:** Finance board, slice 1 uses the header and KPI strip only (journals, FX, intercompany and facilities panels wait for their slices); Buyers who owe has no board and leaves out Call, Log call, Select and Last contact (Sales' chase tools); Owed to you counts overdue and due in 7 days, active sales only.
- **DOMAIN.md:** **Owed to you** (what active sales' buyers owe now and in the next 7 days, from schedules; not a receivable, never in the ledger in R1) and **Due this week** (unpaid part of rows due today to 7 days on).
- **Help:** `docs/help/finance/see-where-the-money-stands.md` (the overview, what each figure counts, Buyers who owe, sending a reminder).
- **CHANGELOG:** "Finance now opens on an overview: money collected this month against last month, and what buyers owe, with a Buyers who owe page."
- No decision record (0055 covers it).

## 11. Risks

- **Two overdue pages drifting.** Both read `activeOverdueFactsSql`; the parity test fails if either changes alone. Sales' page stays the chase tool; Finance's is the money view.
- **"Due this week" disagreeing with reminders.** A buyer on *Due this week* whom Send reminder skips would read as a bug. The parity test ties the SQL to the reminder rule; `DUE_WINDOW_DAYS` and `MANUAL_DUE_WITHIN_DAYS` are asserted equal.
- **Two naira rates on one screen.** Collected is at each receipt's recorded rate (exact); Owed is at each sale's fixed rate ("≈"). The "≈" and help article say why; neither is revalued.
- **Month edges.** Lagos midnight on 31 Dec and the first of the month; tests pin `today`.
- **Held cash in Collected.** Staff-only, Finance view, as Receipts already shows; nothing buyer-facing changes, so tipping-off rules are untouched.
- **Removing the redirect.** Bookmarks to `/finance` land on the overview; the guard e2e tests (`shell/accessibility`, `shell/theme-and-preview`) still expect the 403 page and pass. Receipts' own tests open `/finance/receipts` directly.
- **Home bundle at 199.8 KB.** PR 2 changes a link target inside the lazy door only; `bundle:check` in CI enforces it.
- **Performance of two laterals per sale.** Measured in the perf tests before review; the fallback index is in §3.

## 12. Questions for the owner

Decided 23 Dec 2026: the owner accepted all three as recommended.

1. **Who can send a reminder from Buyers who owe?** Today only Sales edit can (Sales, Owner, Admin); the Finance role can't. **Recommend:** Finance create (Owner, Admin, Finance) on Finance's page, through new `finance.reminders` procedures that call the same reminder service, so Aisha can chase from her own page; the once-a-day limit and quiet hours are shared, so a buyer is never reminded twice in a day from two pages. Viewer reads only.
2. **Which chip does Buyers who owe open on?** **Recommend:** *All* (overdue and due this week), so the page total equals the Owed to you tile the person just tapped; chips stay in the spec's order (Overdue, Due this week, All).
3. **Where does Home's Finance *Overdue* tile go?** Today it opens Sales' Overdue buyers for people with Sales view and nothing otherwise. **Recommend:** for Finance view it opens Buyers who owe (the Finance home is Finance's); the Sales home's tile keeps opening Overdue buyers.
