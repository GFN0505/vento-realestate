# Plan: Finance, slice 4 (ledger views)

- **Status:** approved by the owner, 25 Dec 2026: the eight [questions](#13-questions-for-the-owner) answered as recommended; 0072 and 0073 accepted.
- **Spec:** [finance.md](../specs/finance.md) (approved 23 Dec 2026). Relevant parts: *Slices* (row 4), *The ledger (slice 2)* ("Reports are worked out from lines"), *Sources and events*, *The overview* (Cash tile), *Bank statement import → Balance check* (only the ledger read it needs), *Statements → Trial balance*, *Permissions*, *Acceptance criteria → Ledger and books* ("trial balance for any date … each account opens to its lines and sources"), *UI copy* (Journals, Entry detail, Trial balance, Overview).
- **Decisions relied on:** 0014 (location filter), 0030, 0055, 0056 (entries are append-only and keyed), 0057, **0059** (one chart, bank children), **0060** (Accounting is company-level, FORBIDDEN vs NOT_FOUND), 0063, 0064, **0065** (JE numbers per company, in posting order), **0066** (lines name sales and buyers with no FK), 0068. **New:** [0072](../decisions/0072-ledger-reports-read-lines-in-one-order-and-roll-the-year-on-read.md) (one ledger order; the financial year rolls when reports are read), [0073](../decisions/0073-bank-balances-and-cash-are-finance-figures-read-from-the-ledger.md) (bank balances and Cash are Finance figures read from the ledger).
- **Built on:**
  - Slices 2–3 API on main: `modules/ledger/*` (`books.ts`, `links.ts`, `access.ts` `requireCompanyLevel`, `accounting.router.ts`, `books-settings.ts`, `catch-up/*`, `system-actor.ts`), migrations 0088–0093.
  - Slice 3 web on `feat/books-start-web` (#118, not merged): `accounting-nav.ts`, `books/*`, `opening-words.ts` `postedLine`, `line-fields.tsx` / `line-pickers.tsx` (native selects).
- **Journeys:** new J-FIN-13 *Check the books*. Changed: J-FIN-05, J-FIN-09, J-FIN-10 (its "Done when" becomes testable), J-FIN-12 (§11).
- **Flags:** every Accounting read is on `forFeature('finance.ledger')`. Bank balances use `forFeature('finance.ledger')`. The overview's Cash tile needs both `finance` and `finance.ledger`.
- **Branches:** four PRs (§10). Migrations are `0097` and `0098`: they started at `0094`, and were renumbered after the Ask brick (#117) took `0094`–`0096` on main.
- **Written:** 25 Dec 2026 by the architect.

## 1. Summary

**The jobs.**
- **Tunde (accountant) finds RCT-0031's entry in 3 clicks.**
  - Accounting → **Journals** (1). Victoria Gardens Dev. Ltd is pre-picked. The header reads "Numbered in the order posted".
  - He types "RCT-0031" and gets JE-0214 · 12 Dec 2026 · "Receipt RCT-0031 · Adaeze Okonkwo" · Wema ··6789 → Buyer money held +1 · ₦29,750,000.00. He opens the row (2).
  - The entry shows "From receipt RCT-0031 · Open receipt", "Posted 12 Dec 2026, 10:41 by Aisha Bello" and "Balanced", with three lines carrying SUB-0142, the buyer and the project. **Open receipt** (3).
- **Tunde checks the month in 2 clicks.**
  - **Trial balance** (1) opens "Trial balance · Victoria Gardens Dev. Ltd · as at 25 Dec 2026", year to date. The period opens on 1 Dec 2026, the books' first day, so the opening balances sit in *Opening*.
  - Columns: Opening · Debits · Credits · Closing. The footer says "Debits equal credits".
  - Clicking *1100-01 Wema ··6789* (2) opens its **Account ledger** for 1–25 Dec. It shows a running balance that carries across pages.
- **Olumide (MD) reads cash on his phone with no clicks.** The overview's **Cash** tile reads "Cash ₦1.27bn · 4 accounts" and "£168,450.00 at booked rates". It opens **Bank accounts**, where each card now shows its ledger balance.
- **Anything unfinished says so.**
  - While the catch-up runs, every view reads "Still posting records since 1 Dec 2026 · 120 of 214. Figures will change until it's done."
  - A company whose books haven't started shows that, never ₦0.

**Ships:**
- Journals list and entry detail, with source links and reversal wording.
- Account ledger with exact running balances across pages.
- Trial balance as at a date, rolling the year on read, with CSV export (Q2).
- Ledger balances on Bank accounts and the Cash tile.
- Two indexes (0097, 0098).
- A shared `Combobox` in `@vento/ui` (Q7), used for the account picker and swapped into the opening-balance line sheet.
- The "Posted as JE-0001 · View" links from Books settings and Opening balances.
- Two seam reads for slice 14's balance check.

**Not in this slice:**
- Manual journals, **Reverse journal**, and the chips *Manual* / *Waiting for approval* (slice 5).
- Month locking and the close checklist (6). The trial balance only says "December 2026 isn't locked yet."
- Revaluation and FX rates (7). Foreign balances stay at booked rates and are labelled that way.
- P&L, balance sheet, and Excel or PDF exports (15).
- The balance check UI (14).
- A project filter on the trial balance.

**Codebase facts that shaped this:**
- `journal_lines_account_date_idx (org, entity, account, entry_date)` exists but has no amounts, so every sum fetches the row from the table. drizzle-orm 0.45 can't express `INCLUDE`, and the migrator runs inside a transaction, so `CONCURRENTLY` isn't available (§3).
- Lines don't carry the JE number. "Ledger order" therefore joins to the entry for the number. The running balance is worked out with seek sums, not a window over the whole period (§5).
- `organizations.financial_year_start_month` already exists (default 1, edited in Settings). The `retained_earnings` posting role already maps to 3100. No new column is needed for the year roll (0072).
- An original that a live reversal posts first is posted by `SYSTEM_ACTOR` (`posted_by_user_id` null) in the same transaction as the reversal, so the two share `posted_at`. That is enough to word it (§5) without a schema change.
- `openingRound.posted` on #118 already carries `entryId`, so the View link needs no API change.
- `@vento/ui` has `ui/command.tsx` (cmdk), and `radix-ui` provides Popover. The only combobox today is `features/audit-log/person-filter.tsx`.
- `audit.export` shows the server-side CSV pattern (`z.file()`, a 50,000-row cap with the count in the refusal, the export audited).
- The finance overview's `OVERVIEW_TILES` registry already says "Later slices add Cash (`finance.ledger`)".

## 2. Domain model

No new entities. This slice adds read models over `journal_entries`, `journal_lines`, `posting_links`, `books_settings` and `ledger_accounts`. Every record belongs to one company (entity). There are no writes apart from the export audit events.

| Read model | Per | Notes |
|---|---|---|
| **Journal row** | entry | Number, entry date, posted at, description, source reference, Σ debits, the first debit and credit accounts with "+N", reversal links |
| **Entry detail** | entry | Header, source, who posted it (or "Posted automatically"), approval (opening balances), reversal wording; lines in pages |
| **Account ledger line** | line | Ledger order, debit or credit, currency amount and rate, dimensions, **running balance** (NGN; also in the account's currency for a foreign bank child) |
| **Trial balance row** | account × company × (from, as at) | Opening, debits, credits, closing; currency closing for accounts with a currency; the retained earnings row adds earlier years' result |
| **Bank balance** | collection account | The ledger balance of its own ledger account (0059) as at a day: NGN at booked rates plus the currency amount |
| **Books status** | company | What every view shows: `not_started`, `sent`, `posting` (done / total), `stopped`, `ready` |

### Books status (display only, from `books_settings`)
```
not_started ─send─▶ sent ─approve─▶ posting ─last batch─▶ ready
     ▲                │                │  ▲
     └────released────┘                ▼  │ Try again / cron
                                    stopped
```
- `sent` = `opening_sent_at` set and `started_at` null.
- `posting` = `started_at` set and `catch_up_finished_at` null, no stop.
- `stopped` = `catch_up_stopped_at` set.

### Reversal states on an entry (read from keys and links)
| Case | How it's known | Shown on the original | Shown on the reversal |
|---|---|---|---|
| Mirror | `reverses_entry_id` | "Reversed by JE-0230 on 9 Jan 2027" | "Reverses JE-0214 of 12 Dec 2026" |
| Covered original (`reversed_covered`) | key's `recorded` link is `covered` | – (no entry) | "Reverses receipt RCT-0007 of 28 Nov 2026, which is in the opening balances (JE-0001). Posted as a new entry because there is no entry to mirror." |
| **Original first** (slice 3 §5) | original's `posted_by_user_id` null, same `posted_at` as its reversal, reversal posted by a person | "Posted together with its reversal JE-0102: RCT-0057 was reversed before the catch-up reached it." | "Its receipt posted just before it as JE-0101, out of date order." |
| Source removed (0066) | the source row is gone (register Undo) | label "Sales register import · removed by import undo", no link | – |

### Invariants of the reads (tested, not stored)
1. **Ledger order** (0072) is (entry date, JE number, line position), ascending, everywhere: account ledger, exports and the drill-down.
2. A row's running balance = the period's opening + Σ (debit − credit) of every earlier row in ledger order, for any page and page size. The last row's balance equals the closing.
3. Trial balance for any (company, from, as at): Σ closing debit balances = Σ closing credit balances. Each row's closing = opening + debits − credits. Each row's closing equals its account ledger's closing for the same dates.
4. Income and expense accounts open at zero at each financial-year start. Earlier years' result is added to the opening of the account mapped to `retained_earnings`. The total never changes (0072).
5. A bank balance equals its account ledger's closing as at the same day. Cash equals the sum of the bank balances in scope.
6. Nothing is read from another organization, from a company outside the member's scope, or for a member limited to projects.

## 3. Database

**`0097_ledger_read_indexes`** (generated). Adds `index('journal_entries_source_idx').on(org, entity_id, source_type, entry_date, number)` for the source chips and their counts. The existing `journal_entries_date_idx` serves the unfiltered list, `journal_entries_number_unique` serves JE search, `journal_entries_key_unique` serves RCT/GRN search, and `journal_lines_subscription_idx` serves SUB search.

**`0098_ledger_lines_cover`** (custom SQL; the Drizzle schema keeps the same name and columns, with a comment pointing here):
```sql
create index if not exists journal_lines_account_date_cover
  on journal_lines (organization_id, entity_id, account_id, entry_date)
  include (debit, credit, currency_amount);
drop index if exists journal_lines_account_date_idx;
alter index journal_lines_account_date_cover rename to journal_lines_account_date_idx;
```
- **What it serves.** Opening, closing and per-day sums for the account ledger, the trial balance's single grouped pass, and bank balances. All become index-only scans; `journal_lines` is append-only, so the visibility map stays all-visible after vacuum.
- **Why replace rather than add.** One index on the hottest insert path, not two.

**Migration safety.**
- 0097 is small (entries only).
- 0098 builds inside the migrator's transaction, so it blocks inserts into `journal_lines` (every posting) while it runs. Production ledgers are tiny today: `finance.ledger` is `internal` and only pilots and seeds have started books.
- The PR description must give devops the row count. If there are more than about 1M lines, devops runs the `create index concurrently if not exists …` by hand before deploying; the migration's `if not exists` and the rename then finish in milliseconds. Deploy off-peak.
- No column is added and nothing is rewritten.

No other schema change. **Q1** adds one refusal in `organization.service.ts`; it is a service check, not a column.

## 4. Contract (`packages/shared/src/ledger/views.ts`, `periods.ts`, zod)

```ts
signedMoney = z.string().regex(/^-?\d{1,18}\.\d{2}$/)       // sums can pass numeric(14,2)
booksStatus = z.object({ state: z.enum(['not_started','sent','posting','stopped','ready']),
  ledgerStartOn: isoDate.nullable(), catchUp: catchUp.nullable(), lockedThrough: isoDate.nullable() })
sourceRef = z.object({ type: ledgerSource, event: ledgerEvent, label: z.string(),     // "Receipt RCT-0031"
  target: z.discriminatedUnion('kind', [
    { kind: 'receipt', receiptId }, { kind: 'subscription', subscriptionId },
    { kind: 'purchase_order', purchaseOrderId, goodsReceiptId }, { kind: 'opening_balances', entityId },
  ]).nullable() })                                                                  // null = removed or none
journalSourceFilter = z.enum(['receipts', 'refunds', 'goods', 'openings'])          // slice 5 adds 'manual'
listJournalsInput = paginationInput.extend({ entityId: id, from: isoDate.optional(), to: isoDate.optional(),
  source: journalSourceFilter.optional(), q: z.string().trim().max(20).optional(),  // JE-, RCT-, GRN-, SUB-
  sort: z.enum(['date', 'posted']).default('date') })                               // pageSize ≤ 100, default 50
journalRow = z.object({ id, number: z.string(), entryDate: isoDate, postedAt: isoDateTime, description,
  source: sourceRef, totalNgn: money, foreign: z.array({ currency, amount: money }),
  debit: { name, more: int }, credit: { name, more: int },
  reversedBy: { id, number, on: isoDate }.nullable(), reverses: { id, number }.nullable() })
journalList = paginated(journalRow).extend({ books: booksStatus })
entryDetail = journalRow.extend({ entityId, companyName, postedBy: z.string().nullable(), lineCount: int,
  approvedBy: z.string().nullable(), covered: { receiptRef, openingEntry: { id, number } }.nullable(),
  postedWithReversal: { id, number }.nullable(), postedEarlyFor: { id, number }.nullable(),
  totals: { debits: money, credits: money } })
entryLine = z.object({ position: int, account: { id, code, name }, debit: money, credit: money, currency,
  currencyAmount: signedMoney, fx: { rate, source: fxRateSource, date: isoDate }.nullable(),
  project: { id, name }.nullable(), phase: z.string().nullable(),
  sale: { id, ref: z.string(), buyer: z.string().nullable(), removed: z.boolean() }.nullable(),
  contact: { id, name }.nullable(), otherCompany: z.string().nullable(), bankAccount: z.string().nullable(),
  memo: z.string().nullable() })
balance = z.object({ ngn: signedMoney, currency: { code: currency, amount: signedMoney }.nullable() })
accountLinesInput = paginationInput.extend({ entityId: id, accountId: id, from: isoDate, to: isoDate })
accountLine = z.object({ lineId: id, entryId: id, number, entryDate, description, source: sourceRef,
  debit: money, credit: money, currencyAmount: signedMoney, fx: …nullable(), sale: …nullable(),
  project: …nullable(), memo: …nullable(), balance })
accountLedger = paginated(accountLine).extend({ account: { id, code, name, class, currency: currency.nullable(),
  on: z.boolean() }, from, to, opening: balance, closing: balance, debits: money, credits: money, books: booksStatus })
trialBalanceInput = z.strictObject({ entityId: id, asAt: isoDate, period: z.enum(['year', 'month']).default('year'),
  show: z.enum(['with_balance', 'all']).default('with_balance'), page, pageSize ≤ 500 default 500 })
trialBalanceRow = z.object({ account: { id, code, name, class, parentId: id.nullable(), isControl },
  opening: signedMoney, debits: money, credits: money, closing: signedMoney,
  earlierYears: signedMoney.nullable(),                                              // the retained earnings row only
  currencyClosing: { code: currency, amount: signedMoney }.nullable() })
trialBalance = paginated(trialBalanceRow).extend({ companyName, asAt, from, yearStart,
  totals: { openingDr, openingCr, debits, credits, closingDr, closingCr }, balanced: z.boolean(), books: booksStatus })
bankBalancesInput = z.strictObject({ ids: z.array(id).min(1).max(100) })
bankBalances = z.object({ items: z.array({ collectionAccountId: id, balance, lastEntryOn: isoDate.nullable() }),
  notStarted: z.array({ entityId: id, name: z.string() }) })
cashTile = z.object({ amountNgn: totalText (signed), accounts: count, byCurrency: [{ currency, amount }],
  byEntity: [{ entityId, name, amountNgn, accounts }], notStarted: [{ entityId, name }],
  unfinished: [{ entityId, name, state: 'posting' | 'stopped', done, total }] })      // financeOverview.cash
```

**`periods.ts`** (pure, unit-tested):
- `yearStartOf(asAt, fyStartMonth)`.
- `trialBalanceFrom(asAt, period, fyStartMonth, ledgerStartOn)`: start at the period's start. If the books' start S falls on or after that day and `asAt > S`, start at S + 1 instead, so the opening entry is in *Opening*. If `asAt ≤ S`, keep the period's start (the opening entry is the movement).
- `ledgerPresets(today, S)`: This month · Last month · Year to date · Since the books started (from S).

**Procedures.** `accountingContract` gains `journals`, `ledger` and `trialBalance`. `financeContract.collectionAccounts` gains `balances` (built on `forFeature('finance.ledger')`). `financeOverview` gains `cash` (optional, absent when not available).

| Procedure | In → out | Errors |
|---|---|---|
| `journals.list` | `listJournalsInput` → `journalList` | NOT_FOUND: company outside scope or organization. FORBIDDEN `company_level_required`. BAD_REQUEST `period_order` "The start of the period is after its end." A `q` that isn't a reference returns an empty page with the hint. |
| `journals.get` | `{ id }` → `entryDetail` | NOT_FOUND: another organization's entry, or a company outside scope |
| `journals.lines` | `paginationInput.extend({ id })` (≤ 100) → `paginated(entryLine)` | as `get`. The opening entry can have 10,000+ lines. |
| `ledger.accountLines` | `accountLinesInput` (≤ 100, default 50) → `accountLedger` | NOT_FOUND: account or company outside scope or organization. `period_order`. An account never on in the company returns an empty ledger with `on: false`. |
| `ledger.export` (Q2) | `accountLinesInput` minus paging → `z.file()` CSV | BAD_REQUEST `too_many_lines` "Narrow the dates to export. This period has 64,210 lines." (50,000 cap) |
| `trialBalance.get` | `trialBalanceInput` → `trialBalance` | NOT_FOUND as above. A not-started company returns empty rows with `books.state`. |
| `trialBalance.export` (Q2) | `trialBalanceInput` minus paging → `z.file()` CSV | as `get` |
| `finance.collectionAccounts.balances` | `bankBalancesInput` → `bankBalances` | Ids outside scope or organization are left out. A project-limited member gets empty items. |

**Seam additions** (`ledger/seam.ts`, the only import other modules may use):
- `bankBalances(tx, { organizationId, entityIds, on })`, for the overview and Bank accounts.
- `ledgerBalanceOn(tx, { organizationId, collectionAccountId, on })`, slice 14's balance check. Its "Agrees / Differs by" stays with slice 14.
- `anyBooksStarted(tx, organizationId)`, for Q1.

## 5. Services and queries (`modules/ledger/views/`)

**Shared steps.** Every read:
- runs the read scope check (`companyInScopeForRead` from `openings/round.ts`, with `entityScope`): like `companyInScope` but an **archived company stays readable**, since its books must remain available for audit and tax. PR 1's journals and entry use it, and so do PR 2's account ledger, trial balance, exports and balances. Writes keep `companyInScope`, which refuses archived companies;
- reads `books_settings` without a lock to build `booksStatus`;
- filters every query by `organization_id` from context first, then `entity_id`.

**Sources** (`views/sources.ts`). For a page of entries (or lines), group by source type and run **one query per type** with `inArray`. There is no N+1.

| Type | Reads | Label | Target |
|---|---|---|---|
| `receipt` | `receipts` | "Receipt RCT-0031" / "Reversal of receipt RCT-0031" | receipt |
| `refund` | `refunds` → `subscriptions` | "Refund due · SUB-0098" | subscription |
| `refund_payment` | `refund_payments` → refund → subscription | "Refund paid · SUB-0098" | subscription |
| `grn` | `goods_receipts` | "Goods received GRN-0003" / "Reversal of goods received GRN-0003" | purchase order |
| `opening_position` | `receipts` (kind `opening`) → subscription | "Sales register import · SUB-0142"; a missing row is "… · removed by import undo" | subscription or null |
| `opening_balance` | `opening_balances` | "Opening balances" / "Opening balances adjustment 2" | opening balances |

Labels live in `packages/shared/src/ledger/words.ts`. The web shows the link only when the viewer can view that module (`finance`, `sales`, `projects`); this is cosmetic, and the target page checks again.

**Journals list** (`views/journals.ts`).
- **Query.** One query over `journal_entries` for the company with the filters.
  - Sort `date` = entry date desc, then number desc. Sort `posted` = number desc.
  - `q` is parsed into one branch: `JE-0214` (number), `RCT-…` / `GRN-…` (resolve the number to an id, then the key index), `SUB-…` (resolve the subscription, then `journal_lines_subscription_idx` for distinct entry ids).
  - `count(*)` comes from the same filter.
- **Then** one lines query for the page's entries (`journal_lines_entry_idx`) gives Σ debits, foreign currencies and the first debit and credit account with "+N". One query gives reversals (`reverses_entry_id in page`, plus the page's own `reverses`). Sources as above.
- **Budget:** p95 ≤ 200 ms and ≤ 50 KB per page of 50 at 200,000 entries in the company.

**Entry detail** (`views/entry.ts`).
- `get` reads the header, the poster's name, the approval's decider (opening balances), reversal links, the covered link for `reversed_covered`, and the original-first test (§2).
- `lines` pages by `(entry_id, position)` with the dimension names joined. Subscriptions and contacts are left-joined (0066); a missing one is `removed: true`.
- **Budget:** each ≤ 100 ms, including the 10,000-line opening entry.

**Account ledger with running balances** (`views/account-ledger.ts`; pure assembly in `views/running.ts`).
1. **In parallel:**
   - `opening` = Σ(debit − credit), Σ currency_amount where `entry_date < from`.
   - `closing` = the same where `entry_date ≤ to`.
   - `total` = count where `from ≤ entry_date ≤ to`.
   - Period debits and credits.

   All four are index-only scans on `journal_lines_account_date_idx`.
2. **Page rows.** Lines joined to entries for `number`, in ledger order, `limit n offset o`. When `o > total / 2` the service reads in reverse (desc, offset `total − o − n`, clamped) and flips the rows, so the last pages ("Latest") cost the same as the first.
3. **`before`.** Σ(debit − credit) where `entry_date < first.entry_date` (index-only), plus Σ over that one day's lines where `(number, position) < (first.number, first.position)`. The second part joins only that day.
4. **Running balances.** In TS with Decimal: `balance_i = before + Σ_{j≤i}(debit_j − credit_j)`. For an account with a currency (a foreign bank child) the same is done on `currency_amount`. Other accounts show each foreign line's own currency amount and a naira-only running balance.

5. **The year roll (0072), as the trial balance.** Every balance shown (opening, each row, closing) adds a shift for the financial year its day falls in, so the ledger and the trial balance always agree. Income and costs: minus every own line before that year start, so they open at zero. The account the `retained_earnings` role maps to: plus the company's income and costs before that year start. Other accounts: none. A period that crosses a year start resets there: an income account's balance drops to zero at the new year's first line and retained earnings steps up by the closed year's result. Debits and credits are the lines' own, so opening + debits − credits equals the closing only inside one financial year. Built in PR 2 (`views/year-roll.ts`).
6. **Page reach.** The account ledger's page is capped at `ACCOUNT_LEDGER_MAX_PAGE` (1,000,000), not the lists' `MAX_PAGE` (10,000): its page cost doesn't grow with the offset, and at 50 a page the 10,000 cap stopped at line 500,000.

Why not one window over the period: its cost grows with the period (2200 can hold 200,000 lines a year), while these seek sums cost the same on any page.

**Budgets:** p95 ≤ 200 ms and ≤ 50 KB on any page at 1,000,000 lines on the account. A day with 5,000 lines on 2200 (a catch-up day) is ≤ 250 ms.

**Trial balance** (`views/trial-balance.ts`). One grouped pass over the company's range of the covering index, `entry_date ≤ asAt`:
```sql
select account_id,
  sum(debit - credit) filter (where entry_date < :yearStart)                    as before_year,
  sum(debit - credit) filter (where entry_date >= :yearStart and entry_date < :from) as in_year,
  sum(debit)  filter (where entry_date >= :from) as debits,
  sum(credit) filter (where entry_date >= :from) as credits,
  sum(currency_amount)                           as currency_closing
from journal_lines where organization_id = :org and entity_id = :entity and entry_date <= :asAt
group by account_id
```
- **Then** join `ledger_accounts` (code, name, class, parent, currency, control) and `ledger_posting_roles` (`retained_earnings`).
- **Opening and closing.** Income and expense rows: opening = `in_year`, and their `before_year` is summed into `earlierYears` on the retained earnings row. Other rows: opening = `before_year + in_year`. Closing = opening + debits − credits.
- **Display rules.**
  - `show = with_balance` leaves out rows that are zero in every column.
  - Bank children sit under 1100 / 1150 (parent rows are headings with a subtotal; totals count leaf rows only).
  - `balanced` is checked in TS. If it is ever false, the page shows "Debits and credits differ by ₦X" and the error is logged. It can't happen while 0090's guard holds, and the page never hides it.
- **Budgets:** p95 ≤ 300 ms at 1,000,000 lines in the company; ≤ 900 ms at 3,000,000 (risk §12).

**Exports** (`views/exports.ts`, Q2).
- CSV with plain numbers ("29750000.00", no ₦).
- A header block: company, as at, from, books status, "Not locked".
- The account ledger includes the running balance.
- Audited `finance.trial_balance.exported` / `finance.account_ledger.exported` with company, account, period and row count, never amounts.
- Rate limit 10 a minute.

**Bank balances and Cash** (`views/balances.ts`).
- Group lines on bank children (`ledger_accounts.collection_account_id is not null`) for the companies in scope with `started_at` set, as at the Lagos today (index-only).
- `lastEntryOn` = max entry date.
- Companies not started are named in `notStarted`.
- The overview's `cash` tile:
  - available = `finance.ledger` and the member is not limited to projects;
  - its read returns nothing (the tile is left out) when no company in scope has started;
  - `unfinished` lists companies still posting or stopped.
  - It is registered in `OVERVIEW_TILES` and read in the same `runQueries` batch.
- **Budget:** `balances` ≤ 50 ms; the overview adds ≤ 30 ms p95.

**Q1 (financial year fixed).** `organization.update` refuses a change to `financialYearStartMonth` when `anyBooksStarted`, with CONFLICT `financial_year_fixed`: "Your companies' books have started in Vento Real Estate, so the financial year can't move. Ask Vento Real Estate support."

## 6. Permissions

| Procedure | Module × action | Default roles | Limits |
|---|---|---|---|
| `journals.list`, `.get`, `.lines`, `ledger.accountLines`, `trialBalance.get` | `accounting.view` ("see the ledger") | Owner, Admin, Finance | `requireCompanyLevel()`: a project-limited member gets FORBIDDEN `company_level_required` (0060). Company in scope, else NOT_FOUND. Rate limit 120 a minute. |
| `ledger.export`, `trialBalance.export` | `accounting.export` ("export the ledger") | Owner, Admin, Finance | Same, plus two-step (Accounting above view, built). 10 a minute. |
| `finance.collectionAccounts.balances` | `finance.view` (0073) | Owner, Admin, Finance, Viewer | Company-level: empty for project-limited members. Only companies in scope. |
| `finance.overview` → `cash` | `finance.view` | as today | Left out for project-limited members. Company scope as the other tiles. |
| `organization.update` (Q1 refusal) | unchanged | – | – |

- Missing Accounting answers FORBIDDEN: "Only people with Accounting can see the ledger. Ask your organization owner."
- `finance.ledger` unavailable answers NOT_FOUND before any permission check.
- A line's buyer name is shown to Accounting viewers. They already see it on receipts.
- The procedure-guard, isolation and permissions-matrix walks gain every new procedure (§9).

## 7. UI

| Screen | SCREENS | Board | Route |
|---|---|---|---|
| Journal entries list | row 180 (update: list and detail; manual journal stays todo) | [Finance](claude-design/Finance.dc.html) "Ledger & journals" tab (list only) | `/finance/accounting/journals?entity=&from=&to=&source=&q=&sort=&page=` |
| Entry detail | row 180 | none: `pattern`, needs-design | `/finance/accounting/journals/$entryId?page=` |
| Account ledger | row 176 | none: `pattern`, needs-design | `/finance/accounting/ledger?entity=&account=&from=&to=&page=` |
| **Trial balance** | **new row** (split from 189, which keeps P&L, balance sheet, cash flow) | [Statements](claude-design/Statements.dc.html) (trial balance tab) | `/finance/accounting/trial-balance?entity=&asAt=&period=&show=` |
| Bank accounts and balances | row 182 | [Finance](claude-design/Finance.dc.html), [FinanceMobile](claude-design/FinanceMobile.dc.html) | `/finance/bank-accounts` (exists) |
| Finance overview (Cash tile) | row 163 | Finance, FinanceMobile | `/finance` |
| Accounting sub-menu | row 167 | none | registry gains Journals, Trial balance, Account ledger |

**Shared parts.**
- **Accounting sub-menu** (`accounting-nav.ts`): Journals · Trial balance · Account ledger · Chart of accounts · Books settings. `/finance/accounting` lands on Journals on a computer.
- **Pick a company** (Q3): with *All companies*, Journals, Account ledger and Trial balance show one card per company in scope with its books status (the `books-companies.tsx` pattern). A member with one company never sees it.
- **`BooksNotice`** (polite live region; `Alert`), on every view and on the Cash tile's lines:

  | State | Words |
  |---|---|
  | not started | "Victoria Gardens Dev. Ltd's books haven't started in Vento Real Estate." **Start the books** (Accounting edit), or "Ask your accountant to start them in Books settings." |
  | sent | "Opening balances for Victoria Gardens Dev. Ltd are waiting for approval. Nothing posts until they're approved." |
  | posting | "Still posting records since 1 Dec 2026 · 120 of 214. Figures will change until it's done." (polls `books.get` every 3 s while posting, as #118's banner does) |
  | stopped | warning: "Posting stopped at receipt RCT-0057, so these figures are missing 94 records. **Open Books settings** to fix it." |
- **Money.**
  - Accounting pages show full kobo ("₦29,750,000.00"); the overview shows compact amounts with the exact figure on hover and to screen readers.
  - A foreign amount sits under its naira: "£12,600.00 at ₦1,960.00 · CBN official · 13 Dec 2026".
  - Adjustment lines (currency amount 0): "No currency amount (adjustment)".
  - A rounding line is named by its account.
- **Combobox** (`@vento/ui/components/combobox.tsx`, Q7), generalised from `person-filter.tsx`:
  - Popover + cmdk, searchable by code or name, grouped (by class here).
  - Keyboard: ↑↓ ↵ Esc. 44 px rows on touch; trigger width; the popover fills the width at 375 px.
  - Labelled and announced; options passed in as data.
  - Swapped into the opening-balance line sheet's Account field (`line-fields.tsx`). Project and company stay native selects (a handful of options).

**Journals.**
- `PageHeader` "Journals" · company name · "Numbered in the order posted".
- Filters:
  - Source chips: **All · N**, **Receipts**, **Refunds**, **Goods received**, **Opening balances**.
  - A period (presets, then From / To).
  - Search "JE, RCT, GRN or SUB number".
  - Sort **Entry date** / **Order posted**.
  - All in the URL.
- **Table** (lg+): Date · Entry · Description · Accounts ("Wema ··6789 → Buyer money held +1") · Amount (with foreign under it) · Source (link). Badges *Reversed*, *Reversal*.
- **Rows** open the entry and prefetch on intent. Pages of 50 with `keepPreviousData`.
- **Phones:** cards (number and date, description, amount, source), each card 44 px tappable.
- **States:**
  - Skeleton in the final layout.
  - `LoadError` with **Try again**.
  - Empty: "No entries yet. Entries appear here as receipts, bills and deliveries are recorded."
  - Filtered empty: "No entries match these filters" with **Clear filters**.
  - A search that isn't a reference: "Search by a JE, RCT, GRN or SUB number, like RCT-0031."
- Departures from the board (CHANGES): under Accounting; no Status column, bulk select or **Post selected** (everything is posted; slice 5 adds drafts); no saved views; no Export; no "debits = credits ✓" footer (the database guarantees it; the trial balance carries the check).

**Entry detail.**
- Back link **Journals**.
- Header "JE-0214 · 12 Dec 2026", the description, then:
  - "From receipt RCT-0031 · **Open receipt**";
  - "Posted 12 Dec 2026, 10:41 by Aisha Bello" (system entries: "Posted automatically");
  - the opening entry: "Approved by Olumide Bankole · **Open opening balances**";
  - the *Balanced* badge.
- Reversal wording per §2 as an `Alert` (info), each JE a link.
- **Lines table:** # · Account (code and name; a link to its account ledger for the entry's month) · Debit · Credit · Details (project and phase, "SUB-0142 · Adaeze Okonkwo", vendor or buyer, other company, bank account, memo, FX). Totals row.
- More than 100 lines: "Lines 1–100 of 10,214" with pages.
- No ⋯ menu in slice 4 (**Reverse journal** is slice 5).
- **Phones:** lines become cards (account, side and amount, details folded); the totals stick to the foot.
- **States:** skeleton; NOT_FOUND shows the shared not-found page ("This entry isn't in this company's books.").

**Account ledger.**
- `PageHeader` "Account ledger".
- **Account** (Combobox over the company's accounts, `chart.list` pageSize 500, active and archived marked).
- Period presets: This month · Last month · Year to date · Since the books started; then From / To.
- **Summary strip:** "Opening at 1 Dec 2026 ₦150,000,000.00 Dr" · Debits · Credits · "Closing at 25 Dec 2026 ₦612,480,150.00 Dr". A foreign bank child adds "£168,450.00".
- **Table:** Date · Entry · Description (source link; sale and project under) · Debit · Credit · Balance (with Dr/Cr). Oldest first.
- **Pages** carry the balance across: "Balance brought forward ₦X" heads every page after the first. **Latest** jumps to the last page.
- An account switched off in the company shows *Off in this company* but still lists its history.
- **Phones:** cards (date and JE, description, signed amount, balance), the summary strip as two rows.
- **States:**
  - No account picked: "Pick an account to see its lines." The Combobox has focus.
  - Empty period: "No entries on 1100-01 Wema ··6789 from 1 to 25 Dec 2026." Opening and closing still show.
  - Skeleton; Try again.
- **Export CSV** (Q2, Accounting export) with its toast "Account ledger exported".

**Trial balance.**
- `PageHeader` "Trial balance · Victoria Gardens Dev. Ltd · as at 25 Dec 2026" · **Export** (Q2).
- Controls: as-at date (default today); **Year to date** / **This month** (Q8); "Show accounts with no balance" switch.
- Line under the header: "Opening at 1 Dec 2026, the books' first day" or "Opening at 1 Jan 2027". Then "December 2026 isn't locked yet. Figures can still change." (until slice 6).
- **Table:** Account (code and name; class headings Assets · Liabilities · Equity · Income · Costs; bank children indented, with currency closing under) · Opening · Debits · Credits · Closing.
- The retained earnings row shows "Includes ₦X result of earlier years". 3200 with a balance shows the amber note "Opening balance equity should be nil".
- **Footer:** "Closing debit balances ₦X · credit balances ₦X · **Debits equal credits**".
- Each row opens the account ledger for (from, as at).
- **Phones:** cards per account (code and name, closing large, "Opening · Dr · Cr" under), class headings sticky, footer totals stacked.
- **States:** not started shows the notice and no table; skeleton; Try again.
- Departures from the Statements board (CHANGES): opening and closing columns beside the movement (spec); per company only, not consolidated; no budget compare or board pack.

**Bank accounts and balances** (`bank-accounts-page.tsx`, `account-groups.tsx`).
- Each account row gains its **balance** ("₦612,480,150.00"; foreign "£168,450.00 · ₦330,162,000.00 at booked rates"). Each company card gains "₦796,701,050.00 in 2 accounts".
- ⋯ gains **View ledger** (Accounting view only).
- Not-started company: muted "Balances show once the books start" (link to Books settings for Accounting edit).
- Archived accounts keep showing their balance.
- No "Reconciled" line until slice 14 (CHANGES).
- Balances load after the cards (a skeleton in the figure's place only).

**Cash tile** (`overview-tiles.tsx`).
- "Cash ₦1.27bn · 4 accounts", a line per foreign currency "£168,450.00 at booked rates". It opens **Bank accounts**.
- **By company** under All companies (as the other tiles).
- Not-started companies: "Parkview Homes Ltd's books haven't started" (one line; "2 companies' books haven't started" beyond one).
- Unfinished: "Still posting for Victoria Gardens Dev. Ltd", or the warning tone for stopped.
- Left out when no company in scope has started.

**Elsewhere.**
- **"Posted as JE-0001 · View"** on Books settings' Opening balances card and in `opening-notices.tsx`'s posted alert (round 1 and adjustments), linking to the entry. #118 logged the missing link in J-FIN-10's "changed" note; that note goes.
- Chart of accounts row ⋯ **View ledger** (needs a company chosen; under All companies it goes to Pick a company).
- ⌘K: "Go to Journals", "Go to Trial balance", "Go to Account ledger". Typing "JE-0214" offers "Open JE-0214 in Victoria Gardens Dev. Ltd" (current company only).
- Home's Finance role tile *Cash, all companies* goes live from the same read (Q6).

**Budgets.**
- Route chunks: journals ≤ 30 KB gzip, entry ≤ 20 KB, account ledger ≤ 25 KB, trial balance ≤ 25 KB.
- Combobox ≤ 6 KB in the shared chunk (cmdk is already shipped for ⌘K).
- No new dependency.
- The ui-designer reviews all four screens before PR 4 opens. The entry detail and account ledger have no board.

## 8. Files

**packages/shared**
- `src/ledger/views.ts`, `periods.ts` (+test) (new): the §4 schemas, presets, year start, trial balance from.
- `src/ledger/contract.ts`: `journalsContract`, `ledgerContract`, `trialBalanceContract` in `accountingContract`.
- `src/ledger/words.ts` (+test): source labels, reversal sentences, books notice words, trial balance and ledger copy, export refusal.
- `src/finance/overview-schema.ts`: `cashTile`. `src/payments/accounts-schema.ts`, `payments/contract.ts`: `balances`.
- `src/audit/labels.ts`: `finance.trial_balance.exported`, `finance.account_ledger.exported`.
- `src/organization/…` words: `financial_year_fixed` (Q1).

**packages/ui**
- `src/components/combobox.tsx` (+ `combobox.test.tsx`) (new).

**apps/api**
- `drizzle/0097_ledger_read_indexes.sql` (generated), `0098_ledger_lines_cover.sql` (custom), meta.
- `src/db/schema/ledger.ts`: `journal_entries_source_idx`; a comment on `journal_lines_account_date_idx` pointing to 0098.
- `src/modules/ledger/views/sources.ts`, `journals.ts`, `entry.ts`, `account-ledger.ts`, `running.ts` (+test), `trial-balance.ts`, `balances.ts`, `exports.ts`, `status.ts` (new).
- `src/modules/ledger/seam.ts`: `bankBalances`, `ledgerBalanceOn`, `anyBooksStarted`.
- `src/modules/ledger/accounting.router.ts`: the new procedures with view, export, `companyLevel`, rate limits.
- `src/modules/payments/payments.router.ts`: `collectionAccounts.balances` (through the ledger seam).
- `src/modules/finance/overview.service.ts`: `cash` tile. `home.service.ts`: Finance home's cash (Q6).
- `src/modules/organization/organization.service.ts`: the Q1 refusal.
- `src/test/isolation.test.ts`, `permissions-matrix.test.ts`, `src/test/e2e-fixtures.ts` (a started company with a reversal, a covered reversal, an original-first pair and a GBP account).

**apps/web**
- Routes (new): `src/routes/_app/_shell/finance/accounting/journals/index.tsx`, `journals/$entryId.tsx`, `ledger.tsx`, `trial-balance.tsx`.
- `src/features/finance/accounting/company-pick.tsx`, `books-notice.tsx` (+test) (new).
- `…/accounting/journals/journals-page.tsx`, `journals-table.tsx`, `journals-cards.tsx`, `journals-search.ts`, `journals-queries.ts`, `source-link.tsx`, `journals-words.ts` (+test) (new).
- `…/accounting/journals/entry/entry-page.tsx`, `entry-header.tsx`, `entry-reversal.tsx`, `entry-lines.tsx`, `entry-words.ts` (+test) (new).
- `…/accounting/ledger/ledger-page.tsx`, `ledger-table.tsx`, `ledger-cards.tsx`, `account-picker.tsx`, `period-picker.tsx`, `ledger-search.ts`, `ledger-queries.ts`, `use-ledger-export.ts`, `ledger-words.ts` (+test) (new).
- `…/accounting/trial-balance/tb-page.tsx`, `tb-table.tsx`, `tb-cards.tsx`, `tb-search.ts`, `tb-queries.ts`, `use-tb-export.ts`, `tb-words.ts` (+test) (new).
- `…/accounting/accounting-nav.ts` (+test): three items. `chart/account-row-menu.tsx`: View ledger.
- `…/accounting/books/opening-words.ts`, `opening-card.tsx`, `opening/opening-notices.tsx`: View link. `opening/line-fields.tsx`: Combobox.
- `src/features/finance/accounts/bank-accounts-page.tsx`, `account-groups.tsx`, `account-menu.tsx`, `accounts-queries.ts`: balances.
- `src/features/finance/overview/overview-tiles.tsx`, `overview-words.ts` (+test): Cash.
- `src/features/shell/finance-commands.tsx`: ⌘K. `home-kpis.ts`: live cash (Q6).
- `scripts/bundle-check.mjs`: four route budgets.
- `e2e/finance/ledger-views.spec.ts`, `ledger-views-click.spec.ts` (new). `finance-overview.spec.ts`, `books-start.spec.ts`, `reverse-receipt.spec.ts`, `plans-and-accounts.spec.ts` (changed).

## 9. Tests

**Running balance** (`running.test.ts`, `account-ledger.property.test.ts`):
- Golden: Wema ··6789 across 1–25 Dec with page sizes 1, 7 and 50 gives identical balances per line.
- Property over 200 random worlds (many lines on one day, foreign and NGN, reversals): every row's balance equals a naive window over the full history. The first row of page p+1 minus its amount equals the last row of page p. The last row equals closing. Reversed reads (the second half of the pages) equal forward reads.
- Currency running balance on a GBP child.

**Trial balance** (`trial-balance.test.ts`, property):
- Debits equal credits for random dates.
- Each row's closing equals its account ledger's closing.
- The roll: income posted in 2026 opens at zero on 1 Jan 2027 and adds to 3100's opening as "earlier years". The total is unchanged.
- A financial year starting April (`financial_year_start_month = 4`).
- From = S + 1 when the start falls in the period; as at S shows the opening entry as movement.
- J-FIN-10's check: as at 30 Nov 2026 equals the fixture's trial balance plus the worked-out lines.
- Month period.
- `with_balance` hides all-zero rows only.
- A not-started company gives empty rows with its status.

**Journals and entry** (through the real services):
- Each source label and target.
- A register import undone gives "removed by import undo" with no link.
- Searches JE, RCT, GRN and SUB; an unknown `q` gives empty.
- Source chips and their counts.
- Both sorts.
- The reversal wording:
  - a mirror (both directions);
  - `reversed_covered` naming the opening entry;
  - **original first**: a live reversal during a catch-up posts JE-0101 and JE-0102 with one `posted_at`, and the words show;
  - a catch-up batch with original and reversal both posted by system doesn't claim it.
- Lines paging on a 10,000-line opening entry.
- Posted by a person vs "Posted automatically".
- The opening entry's approver.
- No N+1: `counting-db.ts` shows a fixed number of queries for 50 entries of 6 source types.

**Bank balances and Cash:**
- A balance equals the account ledger's closing today.
- Foreign at booked rates with currency.
- Not-started companies named and left out.
- A posting company in `unfinished`.
- The tile is left out when none has started, and for a project-limited member.
- A company-limited member counts only their companies.
- `ledgerBalanceOn` for a past day.

**Q1:** changing the financial year is refused once any company's books have started, allowed before.

**Exports (Q2):** CSV columns and plain numbers; the 50,000 cap with the count in the message; audited without amounts; `accounting.export` required; two-step enforced.

**Isolation and permissions:**
- Another organization's or an out-of-scope company's `entityId`, entry id, account id or collection account id in every procedure gives NOT_FOUND (balances leave them out).
- Matrix: Viewer, Sales and Facility get FORBIDDEN on Accounting reads with the Accounting words. Viewer *sees* bank balances and Cash (0073). Project-limited members get FORBIDDEN `company_level_required` and empty balances.
- `finance.ledger` off gives NOT_FOUND first.
- The procedure-guard walk covers every new procedure.

**Migrations:** 0098 leaves one index named `journal_lines_account_date_idx` with the INCLUDE columns (catalog check). The planner uses an index-only scan for the opening sum and the trial balance pass (`EXPLAIN` asserted in the perf test).

**Performance** (the `*.perf.test.ts` harness, 1M and 3M lines):
- journals list ≤ 200 ms p95;
- entry ≤ 100 ms;
- account ledger ≤ 200 ms on first, middle and last pages;
- trial balance ≤ 300 ms at 1M, ≤ 900 ms at 3M;
- balances ≤ 50 ms;
- responses ≤ 50 KB.

**Web (Testing Library):**
- Combobox: keyboard, search by code and by name, groups, empty, a11y names, 375 px.
- Notice per books state.
- Words tests.
- Ledger page: brought-forward line, Latest.
- Trial balance footer and the 3200 note.
- Bank card balances.
- Cash tile lines.
- The View link on the posted round.

**Playwright** `e2e/finance/ledger-views.spec.ts` (J-FIN-13):
1. Tunde opens Accounting and lands on Journals for Victoria Gardens.
2. He searches RCT-0031, opens JE-0214, sees its lines, opens the receipt, and comes back.
3. Trial balance as at today: debits equal credits; he opens Wema ··6789's ledger; page 2's brought-forward equals page 1's last balance; he opens an entry and then its source.
4. A reversed receipt shows both sentences.
5. Bank accounts shows balances; Cash on the overview opens Bank accounts.
6. A Viewer sees Cash and balances but no Accounting tab.
7. 375 px, dark mode, axe.

`ledger-views-click.spec.ts` clicks every chip, preset, sort, page link, Latest, Export, Combobox option, source link, View ledger, ⌘K item, the View link on the opening balances, and Try again with the route failing once.

`books-start.spec.ts` gains the trial balance check and the View link. `reverse-receipt.spec.ts` gains the mirror in Journals.

## 10. PRs and build order

| PR | Branch | Builder | Contents | Size (non-test) |
|---|---|---|---|---|
| 1 | `feat/ledger-views-foundations` | finance | All shared schemas, contract, words and periods (pushed first); 0097 and 0098; `views/sources.ts`, `journals.ts`, `entry.ts`, `status.ts`; router for journals; isolation, permission and perf tests for them | ~900 |
| 2 | `feat/ledger-views-balances` (on 1) | finance | `account-ledger.ts`, `running.ts`, `trial-balance.ts`, `exports.ts` (Q2), `balances.ts`, seam reads, `collectionAccounts.balances`, the Cash tile in `overview.service.ts` (and Home, Q6), the Q1 refusal; property, perf and isolation tests. PR 1 wrote these procedures' schemas and contract objects but left them out of the tree (the router must implement every procedure in it), so PR 2 mounts `accounting.ledger` (`accountLedgerContract`), `accounting.trialBalance` (`trialBalanceContract`) and `finance.collectionAccounts.balances` (`collectionAccountBalances`), and replaces `financeOverview` with the cash version (`financeOverviewWithCash` becomes `financeOverview`, so there is one schema) with its reader in `OVERVIEW_TILES` | ~1,100 |
| 3 | `feat/ledger-views-web-journals` (on #118 and PR 1's shared part) | frontend | `@vento/ui` Combobox and its swap into the opening line sheet; nav items; Pick a company; `BooksNotice`; Journals; entry detail; source links; the View links; ⌘K; budgets; web tests | ~1,200 |
| 4 | `feat/ledger-views-web-reports` (on 3) | frontend | Account ledger, Trial balance, exports, Bank accounts balances, Cash tile, Chart View ledger, Home tile (Q6); both e2e specs and the changed specs; docs (§11) | ~1,300 |

**Parallel.**
- PR 1 pushes its `packages/shared` commit first.
- PR 2 (finance) then builds in its own worktree and test database while PR 1 finishes review.
- PR 3 starts against a stubbed client as soon as #118 merges.
- PR 4 follows PR 3's shared pieces (Combobox, notice, company picker) and its e2e waits for PR 2.
- One fix pass per PR by the same builder (memory: overlap PRs, no repeated full gate).
- The ui-designer reviews PR 3's and PR 4's screens before each opens.

## 11. Docs at ship (PR 4)

- **SCREENS:**
  - Row 180 → `built (slice 4: list and entry detail; manual journal slice 5)`, board Finance (list only).
  - Row 176 → `built (slice 4)`, `pattern, needs-design`.
  - **New row** "Trial balance (finance spec slice 4: per company as at a date, opening, movement, closing, year rolled on read, export)" → Statements board, built. Row 189 stays todo for P&L, balance sheet and cash flow.
  - Row 182: balances built.
  - Row 163: Cash tile built.
  - Row 167: the three new items.
- **CHANGES** (departures):
  - Finance board journals tab: under Accounting; no Status, bulk select, Post selected, saved views, Export or debits-equal-credits footer.
  - Statements board trial balance: opening and closing columns; per company only; no budget compare.
  - Finance and FinanceMobile bank cards: ledger balance at booked rates, not today's rate; no Reconciled line until slice 14.
- **DOMAIN.md:**
  - Drop "(Proposed)" from *Ledger / journal entry*.
  - New terms:
    - **Ledger order**: entry date, then JE number, then line.
    - **Account ledger**.
    - **Running balance**: the balance after each line in ledger order, the same on any page.
    - **Trial balance**: per company as at a date; opening at the start of the financial year or month, or the books' first day.
    - **Financial year (in reports)**: income and costs start at zero each year; earlier years' result shows in retained earnings; nothing is posted.
    - **Bank balance**: the ledger balance of the bank account's own ledger account, foreign at booked rates until revaluation.
    - **Cash (overview)**.
    - **Booked rate**.
  - *Organization*: "financial year start can't change once any company's books have started" (Q1).
- **Journeys:**
  - New **J-FIN-13 · Check the books** (accountant; steps as the e2e; target "an entry from its receipt number in 3 clicks; the trial balance in 1"; test `e2e/finance/ledger-views.spec.ts`; status built).
  - J-FIN-10 *Done when*: "the trial balance as at 30 Nov 2026 equals the old books' closing balances with the worked-out lines, and December's receipts appear in Journals"; remove the "no View link" note.
  - J-FIN-12: Cash built.
  - J-FIN-09: balances on Bank accounts.
  - J-FIN-05 *Behind the scenes*: "Journals shows the mirror; a receipt from before the books' start shows a new entry naming the opening balances."
  - J-FIN-08: step 4's trial balance built (lock and statements later).
- **Help:** `docs/help/finance/journals-and-trial-balance.md` covers finding an entry, sources, reversals and "posted together", the account ledger and running balances, the trial balance's opening and the year roll, exports, what "still posting" means, and bank balances at booked rates. Add it to `docs/help/README.md`.
- **CHANGELOG:** "Accounting (early access): journals, each entry's source, account ledgers with running balances and the trial balance per company; bank balances and a Cash figure on the Finance overview."
- **Decisions:** 0072 and 0073 accepted; README rows.

## 12. Risks

- **The trial balance and cash at very large sizes.** Everything is summed from lines on each read (spec: never stored totals). The covering index keeps 1M lines at about 300 ms; 3M+ approaches a second. Follow-up after slice 6: month-end balances for **locked** months only (they can't change), under a new decision record.
- **Bank balances and Cash past their budgets at 1M lines on one account (measured in PR 2, a departure).** The 50 ms (bank balances) and 30 ms (Cash) budgets hold at 200,000 lines on an account (about 41 and 33 ms). With 1,000,000 lines on one bank account each read sums that account's whole history: about 190–200 ms for bank balances and 185–320 ms for Cash on a loaded laptop (446 ms before the per-account LATERAL sum). The perf test keeps the 50/30 ms assertions at 200,000 lines and holds 1M lines to regression ceilings of 300 ms (bank balances) and 350 ms (Cash). The follow-up is the same as above: month-end balances for locked months, under a new decision record. It also covers the trial balance at 3M lines.
- **0098 blocks postings while it builds.** It is small today. Devops pre-builds it concurrently if the line count is large (§3).
- **Foreign balances at booked rates.** Cash and the GBP account read the naira at receipt rates until slice 7's revaluation, so they won't match "today's" naira. It is labelled "at booked rates" everywhere.
- **The year roll depends on the organization's financial year start.** Q1 freezes it once books start. Group companies with different year ends aren't supported in R1. Per-company year ends would be a later column and a new record.
- **Opening P&L lines.** A mid-year start brings the old books' income and costs dated S. They count as this year's in the trial balance and roll at the year end, which is correct only if the old trial balance wasn't already closed. The accountant confirms (below).
- **Out-of-date-order numbers** (catch-up, original first) can surprise an auditor. "Numbered in the order posted" is on Journals and the reversal sentences explain each pair.
- **Removed sources (0066).** Lines can name sales and buyers that a register Undo deleted. Every join is a left join with "removed by import undo"; a test covers it.
- **Combobox swap on #118's sheet.** It touches merged slice 3 tests. PR 3 updates them in the same PR.
- **Archived companies with started books.** A company can be archived after its books start; its ledger stays readable (`companyInScopeForRead`), but nothing stops the archive. Whether archiving should be refused once a company's books have started (or while it has balances) is left as a later owner question.
- **Archived collection accounts with a balance** can be archived today (payments). They show their balance; refusing archive with a balance is a follow-up for payments, not this slice.

### For the accountant to confirm
- Income and costs open at zero at the organization's financial year start, with earlier years' result shown inside retained earnings (no closing entry).
- An opening trial balance typed mid-year carries this year's income and costs to date (not already closed to retained earnings).
- Bank balances at booked rates are acceptable on the overview until slice 7.

## 13. Questions for the owner

1. **Which financial year do reports use, and can it change once the books start?**
   - **Recommend:** the organization's existing *Financial year starts* (Settings), one for the whole group, fixed once any company's books have started ("Your companies' books have started in Vento Real Estate, so the financial year can't move. Ask Vento Real Estate support.").
   - **Why:** the trial balance and every later statement roll income into retained earnings at that date. Moving it would silently reshape past years.
2. **Export in slice 4?**
   - **Recommend:** yes, CSV only, for the trial balance and the account ledger (up to 50,000 lines), with Accounting export, audited. Excel and PDF on the letterhead come with statements (slice 15).
   - **Why:** the outside accountant's first need is the trial balance in a file. The audit log's export pattern makes it small.
3. **Are Journals, Account ledger and Trial balance per company only?**
   - **Recommend:** yes. Under *All companies* you pick a company first; a member with one company goes straight in.
   - **Why:** JE numbers restart per company (0065) and a summed trial balance isn't a set of books. The unconsolidated sum belongs to slice 15's statements.
4. **Who sees bank balances and the Cash figure?**
   - **Recommend:** anyone with Finance view (MD and Viewer included), for their companies, never members limited to projects. The lines behind a balance need Accounting (0073).
   - **Why:** the MD reads cash daily without being an accountant. A company's cash isn't project data.
5. **What does Cash show for companies whose books haven't started, or are still catching up?**
   - **Recommend:** leave not-started companies out of the total and name them ("Parkview Homes Ltd's books haven't started"). Show the total for catching-up companies with "Still posting". Leave the tile out when no company has started.
   - **Why:** ₦0 would look like an empty bank. A partial figure must say it is partial.
6. **Should Home's Finance tile *Cash, all companies* go live in this slice?** It isn't in row 4.
   - **Recommend:** yes, from the same read.
   - **Why:** it is the placeholder the finance role's Home has shown since slice 1. It costs one tile mapping.
7. **Build a shared Combobox now?**
   - **Recommend:** yes, in `@vento/ui`, from the audit log's person picker. It is used for the account ledger's account picker and replaces the native account select on the opening-balance line. Bills, journals and filters reuse it later.
   - **Why:** picking from 60–300 accounts by code or name in a native select is slow, especially on phones. No new dependency (cmdk and radix are already in).
8. **Trial balance periods.**
   - **Recommend:** as at any date, with **Year to date** (default) or **This month**. No free "from" date.
   - **Why:** those are the two an accountant hands over. A free start date breaks the year roll's meaning.
