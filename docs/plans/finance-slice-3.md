# Plan: Finance, slice 3 (start the books)

- **Status:** approved by the owner, 24 Dec 2026: the six [questions](#13-questions-for-the-owner) answered as recommended; [0068](../decisions/0068-opening-balances-are-counted-once-when-sent.md) accepted. PR 1 (foundations) built 24 Dec 2026 on `feat/books-start-foundations`, raised as #114. PR 2 (catch-up) built 24 Dec 2026 on `feat/books-catch-up` (stacked on PR 1): runner, candidates, stop and Try again service, the reversal rule in `post.ts`, `startCatchUp` seam, `finance catch-up` cron, RUNBOOK, catch-up, cron and race tests; through one review and test fix pass (temporary errors retried, candidates read outside the lock, 500 ms budget: at 5,000 records under live traffic a batch is 521 ms p95, a live receipt 448 ms p95), not yet raised. PR 3 building in parallel; PR 4 not started.
- **Spec:** [finance.md](../specs/finance.md) (approved 23 Dec 2026): *Slices* (row 3), *Books settings, ledger start and opening balances (slice 3, Q1)*, *Opening positions after the books start (M4)*, *Permissions*, *Approvals* (`finance.opening_balances.post`), *Jobs*, *Acceptance criteria → Ledger and books*, *Behind the scenes*, *UI copy* (Books settings, Opening balances, start refusal), *Seed data*.
- **Decisions relied on:** 0011, 0012, 0014, 0024/0026 (approvals, `sole_owner`), 0030, 0033 (imports), 0043, 0048, 0051, 0054, 0056, **0057** (start date, four worked-out lines, freeze, covered sources, catch-up, adjusting), **0059**, **0060**, **0063** (refused at source, GRNs never refused), **0064** (catch-up from `afterCommit`, `finance catch-up` cron, progress on `books_settings`), 0065, 0066. **New:** [0068](../decisions/0068-opening-balances-are-counted-once-when-sent.md) (accepted 24 Dec 2026): what the worked-out lines count, frozen at send; adjustments are typed lines only.
- **Built on (slice 2, on main):** `modules/ledger/books.ts` (`readBooks`, `closedFor`, `holdBooks`, `assertOpen`, `companyLockKey`, `firstOpenDay`), `post.ts`, `post-openings.ts`, `write.ts` (`writeEntries`), `links.ts`, `split.ts` (`receiptSplits`, `countedSplits`), `roles.ts` (`resolveAccounts`), `lines.ts` (`{ accountId }` targets), `sources/*` (the `reversed_covered` builders for receipts and GRNs exist), `chart-setup.ts` (`ensureLedgerReady`), migrations 0088–0091, the `startBooks` test factory. Web: the Accounting layout and nav registry from #111 (open).
- **Journeys:** J-FIN-10 → built; J-FIN-01 and J-FIN-05 change (§11).
- **Flags:** everything on `forFeature('finance.ledger')` (stage `internal`). The catch-up ignores the flag once a company's books have started (slice 2 Q3: posting carries on).
- **Branches:** four PRs (§10). Migrations start at `0092` (latest on main: `0091_ledger_source_guards`).
- **Written:** 24 Dec 2026 by the architect.

## 1. Summary

**The jobs.**
- **Tunde (accountant) starts Victoria Gardens Dev. Ltd's books in four clicks plus the file.** Accounting → **Books settings** (1): "Books in Vento Real Estate start after **30 Nov 2026**" (pre-filled from the first receipt), *VAT on costs: Add to the cost* (pre-filled). **Opening balances** (2): **Import trial balance** (the old books' CSV or Excel: code, project, debit, credit) fills 18 lines; the four worked-out lines are already there ("Buyer money held · worked out from 214 sales ₦1,240,000,000.00"); the file's own 2200 row is skipped with "Worked out by Vento Real Estate from your receipts". "Debits and credits differ by ₦3,500,000.00." → **Put the difference on opening balance equity** → "Balanced". **Send for approval** (3).
- **From that moment** nothing dated on or before 30 Nov can be recorded for the company: "Books for Victoria Gardens Dev. Ltd in Vento Real Estate start on 1 Dec 2026. Date it later, or ask your accountant to adjust the opening balances."
- **Olumide (MD) approves** from the inbox (4): "Approve opening balances of ₦1,903,000,000.00? The books start and this can't be undone." Toast "Books started for Victoria Gardens Dev. Ltd · posting 214 records since 1 Dec 2026". The page shows "Posting records since 1 Dec 2026 · 120 of 214" until the catch-up finishes. Aisha's receipts keep working throughout; each waits at most about a second for a batch.
- **A month later Tunde finds a missing ₦2,000,000 prepayment.** **Adjust opening balances** → one typed line pair → **Send for approval** → posted on 30 Nov as JE-0241. Allowed while no month is locked.

**Ships:** books settings (start date, VAT on costs); opening balances (typed, imported, worked out, balanced, sent, approved, adjusted); the freeze's last gaps (register imports and their Undo); the catch-up (in-process after approval, resumable by cron, stops visibly on a record it can't post); covered links; a reversal that reaches a not-yet-caught-up original posts the original first; the setup checklist item; the seed's books started through the real path.

**Not in this slice:** journals list, entry detail, trial balance (4: the "Done when" check of J-FIN-10 waits for it; until then the opening entry shows on the page's posted state); manual journals (5); lock and reopen UI (6: adjustments check `locked_through` already); FX rates (7); bills and old unpaid invoices as bills (8); the close checklist (6).

**Codebase facts that shaped this:**
- `closedFor` already refuses a date on or before the start once `opening_sent_at` is set, and 0091's trigger does the same on receipts, reversals, refunds and refund payments. Endings assert `ended_on` (`apply-ending.ts:77`). So the freeze is mostly built; the gaps are register imports with paid to date and their Undo (they pass the start check as opening sources) and the copy (built: "The books in Vento Real Estate start after 30 Nov 2026…"; spec: names the company and the first day).
- `post-openings.ts` refuses Undo of an opening that is inside the opening balances (`inOpeningBalances`, "Slice 3 hook"). Q2 replaces that with a fresh entry.
- The receipt and GRN reversal builders treat *no link* as "predates the books" and post `reversed_covered`. During a catch-up, *no link* can also mean "dated after the start, not reached yet". §5 fixes that.
- `journal_entries_open` refuses any entry until `started_at` is set, so the approval sets `started_at` before it writes the opening entry, in the same transaction.
- The approval engine turns a `StaleError` from `execute` into `ExecuteRefused`, expires the request and calls the plug-in's `released` (`approvals/engine.ts:486`, `releaseHold`). `released` is where the freeze lifts.
- `import_jobs` has no company column and its staging is built for target tables. The opening draft is itself a staging area that nothing reads until approval (§4, *Import*).
- `goods_receipts` rows never carry a "seen by the openings" mark, and GRNs are never refused (slice 2 Q4), so "dated on or before the start" can't decide which deliveries the openings counted. 0068's counted set does.

## 2. Domain model

### Entities and ownership
| Entity | Owned by | Notes |
|---|---|---|
| **Books settings** (`books_settings`, exists) | company | Gains `vat_on_costs`, `version`, and the catch-up's progress (0064). |
| **Opening balances** (`opening_balances`) | company | One row per round: round 1 starts the books, rounds 2+ adjust them. Status, the sender, the approval request, the fingerprint of the worked-out lines, the deliveries counted, the posted entry. |
| **Opening line** (`opening_balance_lines`) | company (through its round) | Typed or imported lines only: account, debit or credit, currency, FX for foreign bank accounts, project, other company, memo, file row. Worked-out lines are never stored as draft rows: they are worked out on read and written straight into the journal entry on approval. |
| **Posting link** (exists) | company | Gains the `covered` rows written on approval. |

### Lifecycles
```
Books:      not set up ─ledger ready─▶ not started ─send─▶ sent ─approve─▶ started
                                          ▲                 │
                                          └──rejected, expired, cancelled (released)
Opening round:  draft ─send─▶ sent ─last approval─▶ posted (frozen for ever)
                  ▲             │
                  └─released────┘     (round 2+ only once started and nothing locked)
Catch-up (on books):  started_at set ─batches─▶ finished
                      a batch fails ─▶ stopped (reason shown) ─next run─▶ carries on
```
"Sent" is not a stored status of the books: it is `opening_sent_at is not null and started_at is null` (both columns exist).

### Invariants (database first, service as well)
1. One open round per company: partial unique `(org, entity)` where status in (`draft`, `sent`). Round 1 is the only round before the books start; rounds 2+ exist only after.
2. Lines change only while their round is `draft` (guard). A posted round and its lines never change or go.
3. Typed lines never use a control account (`is_control`: the four worked-out accounts, 2100, 1180 and its children; Q5) and only use accounts that are on in the company; foreign bank children carry currency amount, rate, source and date, and `debit + credit = round(|amount| × rate, 2)`; required dimensions present.
4. The start date is fixed while sent (`books_settings_flow`, extended) and for ever once started (built). It is a month-end before the Lagos today (Q3), checked by the service on save and send (not by a database check: slice 2's tests start books on other days through the factory, and "before today" can't be a check).
5. Round 1 posts exactly once: the entry key `(opening_balance, round id, posted)` is unique (built); `started_at` is set in the same transaction and never clears (built).
6. After approval every source of the company has a link or is a catch-up candidate; nothing dated on or before the start ever posts (covered), nothing after posts twice (the key).
7. Catch-up progress only moves forward: `catch_up_done` never drops, `catch_up_finished_at` never clears (guard).

### What the worked-out lines count (0068)
As at the start date `S`, from Vento's own rows, with the same rules the slice 2 builders post with (`split.ts`), so 2200, 2210, 2220 and 2120 later clear to exactly zero:

| Line | Per | Counts | Amount |
|---|---|---|---|
| Buyer money held (2200) | sale; foreign sales one line per receipt at its own rate | receipts dated ≤ S and **every imported opening, whatever its as-at day** (all are covered on approval, so all are counted), not reversed on or before S, of sales with no refund whose ending is dated ≤ S | Σ `held_ngn` (credit) |
| Buyer charges held (2210) | same | same | Σ `charges_ngn` (credit) |
| Refunds payable (2220) | refund | refunds whose ending is dated ≤ S, less payments paid ≤ S, above zero | NGN: remaining; foreign: `round(remaining × refund rate, 2)` (credit), plus, when the builders' figure (the due and each payment converted and rounded on their own) differs from that by a kobo, a second 2220 line with the same dims, currency amount 0 and the kobo as its naira, the state part payments leave 2220 in |
| Goods received not billed (2120) | vendor × project | the **counted set**: deliveries received ≤ S, not reversed on or before S, recorded before the send (frozen as ids on the round at send) | Σ accepted `value` (credit) |

A **fingerprint** (SHA-256 of the canonical, sorted worked-out lines) is stored at send. `execute` works the lines out again (with the stored counted set) and compares.

### Covered or posted, on approval
| Key | Covered when | Otherwise |
|---|---|---|
| `receipt · recorded` | `received_on ≤ S` | catch-up |
| `opening_position · imported` | every opening that exists at approval (imports are refused while sent, Q1) | – |
| `receipt · reversed` | Lagos day of the reversal ≤ S | catch-up (mirror, or `reversed_covered` when the receipt is covered: built) |
| `refund · due` | ending dated ≤ S | catch-up |
| `refund_payment · paid` | `paid_on ≤ S` | catch-up |
| `grn · received` | in the counted set, or reversed on or before S | catch-up, dated `firstOpenDay` (S + 1 with "because the books start on 1 Dec 2026" for a late sync) |
| `grn · reversed` | reversed on or before S | catch-up |

## 3. Database

**`0092_books_start`** (generated), `apps/api/src/db/schema/ledger.ts`:
```
enum vat_on_costs           add_to_cost, claim_back
enum opening_status         draft, sent, posted
ALTER TYPE ledger_event ADD VALUE 'undone_covered'          -- Q2; its pair is allowed in 0093

books_settings  + vat_on_costs vat_on_costs NOT NULL default 'add_to_cost'
                + version int NOT NULL default 1
                + catch_up_started_at timestamptz?, catch_up_total int?, catch_up_done int NOT NULL default 0,
                  catch_up_through date?, catch_up_finished_at timestamptz?,
                  catch_up_stopped_at timestamptz?, catch_up_stop jsonb?   -- { source, sourceId, label, code, message }
  check: catch_up_started_at → started_at; total ≥ 0; 0 ≤ done; finished → started; (stopped_at is null) = (stop is null)

opening_balances  id, organization_id, entity_id, round smallint, status opening_status default 'draft',
                  version int default 1, start_on date?, fingerprint char(64)?, counted_grn_ids uuid[] default '{}',
                  total_debits numeric(14,2)?, sent_at?, sent_by_user_id?, approval_request_id?,
                  last_approval_request_id?, entry_id?, posted_at?, created_by_user_id, timestamps
  unique (org, id); unique (org, entity_id, id); unique (org, entity_id, round)
  unique (org, entity_id) where status in ('draft', 'sent')
  fk entity; fk (org, approval_request_id), (org, last_approval_request_id) → approval_requests
  fk (org, entity_id, entry_id) → journal_entries (org, entity_id, id); users fks
  checks: round ≥ 1; version ≥ 1;
    draft  → sent_at, sent_by, approval_request_id, start_on, fingerprint, total_debits, entry_id null
    sent   → sent_at, sent_by, approval_request_id, start_on, total_debits not null; entry_id null
    posted → entry_id, posted_at, start_on not null
    round = 1 → fingerprint not null unless draft; round > 1 → fingerprint null and counted_grn_ids = '{}'
  index (org, entity_id, round desc); (org, approval_request_id) where not null

opening_balance_lines  id, organization_id, entity_id, opening_id, position int, account_id,
                  debit numeric(14,2) default 0, credit numeric(14,2) default 0, currency char(3) default 'NGN',
                  currency_amount numeric(14,2), fx_rate numeric(18,6)?, fx_rate_source fx_rate_source?, fx_rate_date date?,
                  project_id?, counterparty_entity_id?, memo text?, file_row int?, timestamps
  unique (org, id); unique (opening_id, position)
  fk (org, entity_id, opening_id) → opening_balances (org, entity_id, id)
  fk (org, entity_id, account_id) → ledger_account_companies
  fk (org, project_id, entity_id) → projects (org, id, entity_id); fk (org, counterparty_entity_id) → entities
  checks: journal_lines' invariant 6 (one side above zero; NGN no rate and currency_amount = debit − credit;
          foreign triple and round(|amount| × rate, 2)); counterparty ≠ entity; memo ≤ 200; file_row ≥ 1
  index (org, opening_id, position)
```
No column on any source table. `counted_grn_ids` holds the counted set (tens to a few hundred ids); it is never joined for lists, only read by `execute` and the cover step.

**`0093_books_start_guards`** (custom SQL; each function `SET search_path`, raising `check_violation` with its `CONSTRAINT`, added to `GuardName`):
- `opening_balances_flow`: BEFORE UPDATE: `organization_id`, `entity_id`, `round` never change; status moves only draft → sent, sent → draft, sent → posted; a posted row never changes. BEFORE DELETE and TRUNCATE: refused.
- `opening_balance_lines_draft`: BEFORE INSERT, UPDATE, DELETE: the round (read `FOR SHARE`) is `draft`; INSERT and UPDATE: the account is not a control account and not archived, and is on in the company; every `required_dimensions` value of the account present (project; counterparty for accounts that require it).
- `books_settings_flow` (replaced): as built, plus `ledger_start_on` can't change while `opening_sent_at` is set; `catch_up_done` and `catch_up_total` never drop; `catch_up_finished_at` and `catch_up_started_at` never clear.
- `ledger_source_open` (replaced): `HINT` becomes JSON `{"on": "…", "company": "…"}` so a refusal mapped from the trigger names the company like the service's (§7 copy).
- `journal_entries_source_event`: drop and re-add with `('opening_position', 'undone_covered')` (`NOT VALID`, then `VALIDATE`); the `reverses` check leaves it out (a fresh entry). Partial unique `(org, source_type, source_id)` where `event in ('undone', 'undone_covered')` on `journal_entries` and `posting_links`.
- **Approval rule backfill** (0087's pattern): `finance.opening_balances.post`, any amount, one Owner step, all companies, audited `approval_rule.created` with `migration: '0093_books_start_guards'`, for every organization without one.

**Migration safety.** `books_settings` and the ledger tables are empty in production (nothing has started books). Adding columns with constant defaults is metadata-only. Replacing `ledger_source_open` is `CREATE OR REPLACE FUNCTION` (no trigger rebuild, no lock on receipts beyond the catalog). The enum value is added in 0092 so 0093 can use it. No index on a hot table.

## 4. Contract (`packages/shared/src/ledger/books.ts`, `openings.ts`, zod)

```ts
vatOnCosts = z.enum(['add_to_cost', 'claim_back'])
booksState = z.enum(['not_started', 'sent', 'started'])
catchUp = z.object({ total: int, done: int, through: isoDate.nullable(), finished: z.boolean(),
  stopped: z.object({ at: isoDateTime, label: z.string(), message: z.string() }).nullable() })
booksRow = z.object({ entityId, companyName, state: booksState, ledgerStartOn: isoDate.nullable(),
  suggestedStartOn: isoDate, firstReceiptOn: isoDate.nullable(), vatOnCosts, startedAt: isoDateTime.nullable(),
  lockedThrough: isoDate.nullable(), catchUp: catchUp.nullable(), version: int })
updateBooksInput = z.strictObject({ entityId, version, ledgerStartOn: monthEnd.optional(), vatOnCosts: vatOnCosts.optional() })

openingLineInput = z.strictObject({ id: id.optional(), accountId: id, side: z.enum(['debit', 'credit']),
  amount: money,                                   // NGN, or the bank account's currency
  fx: z.object({ rate, source: fxRateSource, date: isoDate }).optional(),
  projectId: id.optional(), counterpartyEntityId: id.optional(), memo: z.string().trim().max(200).optional() })
openingLine = openingLineInput.extend({ id, position: int, code, accountName, currency, ngn: money, fileRow: int.nullable() })
workedOutKind = z.enum(['buyer_money_held', 'buyer_charges_held', 'refunds_payable', 'goods_not_billed'])
workedOut = z.object({ kind: workedOutKind, code, accountName, count: int, ngn: money,
  foreign: z.array(z.object({ currency, amount: money })) })
openingRound = z.object({ id, entityId, round: int, status: openingStatus, version: int, startOn: isoDate,
  typed: z.array(openingLine), workedOut: z.array(workedOut),            // round 1 only
  totals: z.object({ debits: money, credits: money, difference: money }), balanced: z.boolean(),
  sent: z.object({ at: isoDateTime, by: z.string(), requestId: id }).nullable(),
  cameBack: z.object({ requestId: id, note: z.string() }).nullable(),   // the last request that ended
  posted: z.object({ entryId: id, number: z.string(), at: isoDateTime }).nullable(),
  canAdjust: z.boolean() })
trialBalanceRow = z.strictObject({ row: int, code: z.string().max(20), project: z.string().max(120).optional(),
  debit: z.string().max(30).optional(), credit: z.string().max(30).optional(), currencyAmount: z.string().max(30).optional(),
  rate: z.string().max(30).optional(), rateDate: z.string().max(30).optional(), rateSource: z.string().max(30).optional(),
  memo: z.string().max(200).optional() })                                  // cells as text (0033)
```

`accountingContract.books` and `.openings` (all `forFeature('finance.ledger')`):

| Procedure | In → out | Errors |
|---|---|---|
| `books.list` | `paginationInput` (≤ 50) → `paginated(booksRow)` | FORBIDDEN without Accounting view or limited to projects; companies outside scope left out |
| `books.get` | `{ entityId }` → `booksRow` | NOT_FOUND company outside scope or organization |
| `books.update` | `updateBooksInput` → `booksRow` | CONFLICT `stale`; `start_frozen` "The start date is fixed once the opening balances are sent."; `books_started`; BAD_REQUEST `start_not_month_end`, `start_not_past` "Pick a month-end before today." |
| `books.resumeCatchUp` | `{ entityId }` → `booksRow` | CONFLICT `not_started`; a finished or running catch-up is a no-op |
| `openings.get` | `{ entityId }` → `openingRound` | Creates round 1 as an empty draft on first open (books not started). NOT_FOUND as above |
| `openings.workedOutLines` | `paginationInput.extend({ entityId, kind })` → `paginated({ label, projectName, currency, amount, ngn })` | "SUB-0142 · Adaeze Okonkwo", "BUA Distributors Ltd · Victoria Gardens Phase 2" |
| `openings.setLine` / `.removeLine` | `{ entityId, version, line }` / `{ entityId, version, lineId }` → `openingRound` | CONFLICT `stale`; `opening_sent` "These opening balances are waiting for approval. Cancel the request to change them."; `control_account` "Buyer money held is worked out by Vento Real Estate from your receipts." / "Trade payables is posted by Vento Real Estate. Use accrued expenses for invoices still unpaid at the start." (Q5); `account_off`; BAD_REQUEST `project_needed` "Pick the project for this line.", `fx_needed` |
| `openings.importLines` | `{ entityId, version, rows: trialBalanceRow[] ≤ 2,000 }` → `{ ok: true, round, added: int, skipped: [{ code, ngn, why }] } \| { ok: false, problems: [{ row, field, message }] }` | Replaces every typed line, or changes nothing when any row has a problem. Rows on the four worked-out accounts are skipped and returned with their amounts (so the old books' figure shows beside Vento's). `opening_sent`, `stale` |
| `openings.balanceWithEquity` | `{ entityId, version }` → `openingRound` | Adds or updates one typed 3200 line for the difference. Already balanced: no-op |
| `openings.send` | `{ entityId, version, note?: string ≤ 500 }` → `{ round, notice }` | CONFLICT `not_balanced` "Debits and credits differ by ₦50,000.00."; `start_not_set`; `start_not_past`; `opening_sent`; `books_locked` (adjustment with a locked month); `too_many_lines` (above 30,000 lines; §12); the engine's no-rule refusal |
| `openings.adjust` | `{ entityId }` → `openingRound` | CONFLICT `not_started`; `books_locked` "Opening balances can't change once a month is locked."; an open adjustment is returned as is |

Approval cancel, approve and reject are the approvals module's. **Import** follows 0033 in the browser (the parser worker, upload, sheet and heading pick, column mapping) and on the server (every cell parsed by the shared `parseTrialBalanceRow` in `packages/shared/src/ledger/trial-balance-import.ts`, never trusted), but stages nowhere else: the draft is the staging, nothing reads it until approval, and **Undo** is re-import or remove lines. One call, because a trial balance is at most 2,000 rows (≈ 250 KB, under the 1 MiB body limit).

**Seam additions** (`ledger/seam.ts`): `openingsWaiting(tx, { organizationId, entityId })` (true while sent; used by the register import) and `startCatchUp(db, organizationId, entityId)` (in-process, for `afterCommit`).

## 5. Services and behaviour

**Files:** `ledger/books-settings.ts` (get, list, update, suggested start), `ledger/openings/worked-out.ts` (the four queries, the canonical lines, the fingerprint), `ledger/openings/draft.ts` (get, lines, import, balance), `ledger/openings/send.ts`, `ledger/openings/approvals.ts` (plug-in), `ledger/openings/start.ts` (execute: post, cover, start), `ledger/openings/cover.ts` (the covered links, set-based), `ledger/catch-up/candidates.ts`, `ledger/catch-up/run.ts`.

**Suggested start.** `max month-end < first receipt (kind 'receipt')`; no receipts: the last month-end before the Lagos today. Shown as "Pre-filled: the month before the first receipt (RCT-0001 on 3 Dec 2026)".

**Worked out, on read.** One aggregate query per kind for the summary (count, NGN, foreign per currency) and a paged query for the detail. Receipts use `receiptSplits` semantics in SQL; a property test proves the SQL equals the sum of the slice 2 builders' four-role lines over the covered keys for random worlds (NGN and foreign, part reversals, refunds part paid, moved allocations, held cash, openings).

**Send** (`openings.send`, Accounting edit):
1. `pg_advisory_xact_lock(companyLockKey)` **exclusive**: waits for postings in flight and holds new ones (a receipt recorded at the same moment either commits first and is counted, or waits and is refused by the freeze).
2. `books_settings FOR UPDATE`; round `FOR UPDATE`; version, balanced, start month-end before today, nothing locked (round 2+), started (round 2+) or not (round 1).
3. Round 1: work out the lines; freeze the counted GRN ids, fingerprint, start and total debits on the round; `opening_sent_at = now()`.
4. `requestOrRun` with `{ openingId, version }`. A sole owner's request runs at once (`sole_owner`), so `execute` may follow in this transaction.
5. Audit `finance.opening_balances.requested` (lines count, totals). Return the round and the engine's notice.

**The plug-in** (`finance.opening_balances.post`): `permission` accounting · edit; `subject` the round; `describe`: "Post opening balances for Victoria Gardens Dev. Ltd" (or "Adjust opening balances · round 2"), amount = total debits, rows: *Start* "after 30 Nov 2026", *Typed lines* 18, each worked-out summary with its count, *Balanced*; record link to the opening page. `excluded`: the sender ("You sent these opening balances, so someone else approves them."), the engine's `sole_owner` path aside. `released`: company lock exclusive → books `FOR UPDATE` → round back to `draft`, `last_approval_request_id` set, `opening_sent_at` cleared (round 1). `ownStaleNote: true`.

**Execute** (`openings/start.ts`, as the maker, in the approving transaction):
1. Company lock **exclusive** → `books_settings FOR UPDATE` → round `FOR UPDATE`. Re-check: round `sent` at the payload's version; round 1 not started, rounds 2+ started; `locked_through` null; base currency NGN (the built check makes this structural; asserted for the words).
2. Round 1: work the lines out again with the stored counted set; fingerprint differs → `StaleError("The opening balances changed since they were sent. Check them and send again.")`.
3. Every typed account still active and on, every role mapped and on (`resolveAccounts`); otherwise `StaleError("{code} {name} was archived or switched off for Victoria Gardens Dev. Ltd after these were sent. Check them and send again.")`. `ensureLedgerReady` for any bank account added since.
4. Round 1: `started_at = now()` (the entry guard needs it first).
5. `writeEntries` one entry: source `opening_balance`, id the round, event `posted`, dated the start, `approval_request_id`, description "Opening balances at 30 Nov 2026" (or "Opening balances adjustment 2 at 30 Nov 2026"); typed lines first (memos kept), then the worked-out lines.
6. Round 1: `cover.ts` writes the covered links (§2 table) as one `INSERT … SELECT … WHERE NOT EXISTS` per source kind; counts the catch-up candidates into `catch_up_total`, sets `catch_up_started_at`.
7. Round → `posted`; audit `finance.opening_balances.posted` and (round 1) `finance.books.started`, both with `approvalMetadata(meta)`.
8. Notice "Books started for Victoria Gardens Dev. Ltd · posting 214 records since 1 Dec 2026" (or "Opening balances adjusted for …"); `afterCommit: () => startCatchUp(…)` for round 1.

**The freeze's last gaps** (`payments/opening-positions.ts`, through the seam):
- A register import with paid to date, or the Undo of one, for a company whose openings are sent: CONFLICT `openings_waiting` "Opening balances for Victoria Gardens Dev. Ltd are waiting for approval. Import paid to date after they're approved, or cancel the request." (Undo: "… Undo this import after they're approved, or cancel the request."). Checked after `holdBooks`, before any write (Q1).
- Undo after the start of an import whose openings are covered: `postOpenings('undone')` posts a fresh `undone_covered` entry built from the opening's split (Dr 2200/2210 [sale] / Cr 3200 [project], dated the start, no `reverses`) instead of refusing; refused like the import once the start month is locked (built words). `inOpeningBalances` goes (Q2).
- Copy: `booksClosedError` for `books_before_start` reads the company name with the books row (`readBooks` joins `entities.name`), and `sourceClosedError` reads it from the trigger's JSON hint.

**Reversals during a catch-up** (`post.ts`): for `receipt · reversed` and `grn · reversed`, when the books have started and the original has no link, `post` first posts the original key in the same transaction (it is a catch-up candidate dated after the start; every source on or before it has a link from step 6), then mirrors it. *No link* no longer means "predates the books"; covered originals keep posting `reversed_covered` from their `covered` link (built).

## 6. Locking, races and the catch-up

**Lock order (slice 2 §10, extended):** approval request (engine) → **company posting lock** (shared for live postings; **exclusive** for send, execute, released and each catch-up batch) → project → buyer → sale or refund → `books_settings` → `opening_balances` → `ledger_charts`.
- Line edits take only the round `FOR UPDATE` (never the books row), so they can't cross send.
- Execute takes the company lock exclusively *before* the books row because its opening entry's lines take `KEY SHARE` on every sale and buyer they name (0066's guard) and on projects (foreign keys). A live receipt holding its sale and waiting for the books row would otherwise deadlock with it. With the exclusive lock first, the execute waits for receipts in flight to finish, and new ones wait before they lock anything.
- Every approval execute already locks its request before the company lock (receipt reversal, ending), so the engine's order holds.
- The expiry sweep may release several rounds in one transaction: it releases in request order, and each release takes one company lock; no live path takes two companies' locks, so no cycle.

**Catch-up** (`catch-up/run.ts`, 0064):
- **Runner.** `runCatchUp(db, org, entity, { batch = 100, budgetMs = 1,000 })`, a loop of short transactions. Each batch: `pg_try_advisory_xact_lock(<catch-up runner key>)` (another runner busy: return), then the company lock **exclusive**, then `books_settings FOR UPDATE`; select the next keys; `post` each (re-taking the shared lock in the same transaction is a no-op); stop the batch at 100 keys or 1 s; add to `catch_up_done`, set `catch_up_through`, clear any stop; commit; yield (`setImmediate`). No candidates: `catch_up_finished_at = now()`, audit `finance.books.caught_up` (system).
- **Candidates** (`candidates.ts`): one `UNION ALL` over the company's receipts (`kind = 'receipt'`), receipt reversals, refunds, refund payments, GRNs and GRN reversals with no link for their key (`posting_links` unique index), each with its entry date and a rank (recorded and received 1, due 2, paid 3, reversed 4), ordered by (entry date, rank, created at, id), with `entry date ≥ catch_up_through` as a seek bound on the existing date indexes. Anything on or before the start has a covered link, so the anti-join alone is correct; the bound only makes it fast. It also heals a missed key.
- **Live postings during it** wait for at most one batch on the shared lock, then post at once with the next number ("Numbered in the order posted"). A reversal of an unreached original posts the original first (§5).
- **A record that can't post** (an account switched off, a role unmapped): the batch rolls back; a separate transaction sets `catch_up_stopped_at` and `catch_up_stop` (`ORPCError` words, or "Something went wrong posting RCT-0057. Vento Real Estate support has been told." with the error logged without personal data). The in-process loop stops (Q4).
- **Resuming.** `finance catch-up` (cron every 15 minutes, `VENTO_CRON=1`; by hand `--by <super-admin email>`) runs every company with `started_at` set and `catch_up_finished_at` null, one at a time, logging counts only. **Try again** on the page (`books.resumeCatchUp`) starts it in-process now. A deploy or crash mid-batch loses nothing: the batch rolled back, the keys are still candidates.
- **Idempotent** by the posting key; two runners serialise on the runner key and the company lock; a rerun after finishing posts nothing.

## 7. Permissions

| Procedure | Module × action | Default roles | Limits |
|---|---|---|---|
| `books.list`, `books.get`, `openings.get`, `openings.workedOutLines` | `accounting.view` | Owner, Admin, Finance | Company in scope (else NOT_FOUND; list leaves it out); project-limited members FORBIDDEN (`requireCompanyLevel`, built) |
| `books.update`, `openings.setLine`, `.removeLine`, `.importLines`, `.balanceWithEquity`, `.send`, `.adjust`, `books.resumeCatchUp` | `accounting.edit` | Owner, Admin, Finance | Company in scope; two-step (built for Accounting above view) |
| Approve *Post opening balances* | `accounting.approve`, in the rule | Owner (default rule) | The request's company in the approver's scope; not the sender unless sole owner |
| Register import and Undo (changed) | `sales` as today | Owner, Admin | Unchanged; the new refusals only |

**Catalog** (`packages/shared/src/approvals/catalog.ts`): `finance.opening_balances.post`: module `accounting`, feature `finance.ledger`, label "Post opening balances", doing "Posting opening balances", chip "Books", `hasAmount: true`, `irreversible: true` (approving asks once with the amount: the books start for good), `whenNoApprover: 'sole_owner'`, `whenNoRule: 'refuse'`, `extraCondition: null`, `approveLabel: () => 'Approve opening balances'`, defaults `[{ minAmount: null, steps: [['owner']] }]`.

## 8. UI

| Screen | SCREENS | Board | Route |
|---|---|---|---|
| Books settings and opening balances | row 175 (update) | none: `pattern`, needs-design | `/finance/accounting/books?entity=` and `/finance/accounting/books/opening?entity=&sheet=line|import&line=` |
| Accounting sub-menu | row 167 (update) | none | gains **Books settings** in `accounting-nav.ts` |
| Setup checklist | existing | – | "Start your books" per company |

**Books settings** (`/finance/accounting/books`). With *All companies*: one card per company in scope, state badge (*Not started*, *Waiting for approval*, *Started 30 Nov 2026*, *Posting · 120 of 214*, *Posting stopped*), opening the company. With a company: `PageHeader` "Books settings" · company name.
- *Books in Vento Real Estate start after* (month picker of month-ends before today, pre-filled with its reason line) · "Receipts on or before this date are already in your old books." · *VAT on costs* (two radio cards with the spec's words) · **Save** (only when changed). Sent or started: the date is read-only with "Fixed once the opening balances are sent."
- Card **Opening balances**: state line and the primary action: **Start opening balances** / **Continue** (draft, "18 lines · Debits and credits differ by ₦3,500,000.00") / **View** (sent, `WaitingForApproval` with **Cancel request** for the sender) / **Adjust opening balances** (started, nothing locked).
- Started: the catch-up banner (`Alert`, polite live region): "Posting records since 1 Dec 2026 · 120 of 214" with a progress bar; stopped: "Posting stopped at receipt RCT-0057: Bank: Wema ··6789 is switched off for Victoria Gardens Dev. Ltd. Fix it and Vento Real Estate carries on." with **Try again**; finished: gone (one toast "All 214 records since 1 Dec 2026 are posted" if the page is open). Polls `books.get` every 3 s only while posting.

**Opening balances** (`/finance/accounting/books/opening`). Header "Opening balances at 30 Nov 2026" with the balance chip ("Balanced" success / "Debits and credits differ by ₦50,000.00." warning) and a sticky footer: **Send for approval** (off until balanced, with the reason), **Put the difference on opening balance equity** when unbalanced.
- **Worked out by Vento Real Estate** (locked rows, lock icon, no menu): "Buyer money held · worked out from 214 sales" with NGN and foreign per currency; each opens a sheet with its paged detail (sale, buyer, project, amount). The file's skipped figure shows beside it after an import: "Your old books: ₦1,236,500,000.00 · difference stays on opening balance equity".
- **From your old books**: table Code · Account · Project · Debit · Credit · Memo; row ⋯ **Edit**, **Remove**; **Add line** opens the line sheet (account combobox by code or name, control accounts left out; project field when required; for a foreign bank account the amount in its currency with rate, source and date, NGN shown; Enter saves and opens the next line).
- **Import trial balance** opens the shared import steps in a full-screen sheet (`features/import/upload-step.tsx`, `heading-picker.tsx`, `map-step.tsx`, `parse-file.ts` worker, `template-csv.ts` for "Download template"): map Code, Project, Debit, Credit (or one signed Amount), optional currency amount, rate, rate date, rate source, memo. Problems list per row with the field ("Row 14: 6150 isn't on for Victoria Gardens Dev. Ltd"), nothing saved until clean; replacing existing lines asks once ("Replace 18 typed lines with 42 from the file?").
- Sent: everything read-only, `WaitingForApproval` with **Cancel request**. Came back: an `Alert` with the request's note and "Change what's needed and send again." Posted: read-only with "Posted as JE-0001 on 24 Dec 2026, approved by Olumide Bankole".
- Phones (375 px): lines become cards; sheets full screen with a sticky primary; worked-out rows stack their figures.
- States: skeleton in the final layout; `LoadError` with **Try again**; empty "Start this company's books. Add its balances from your old books, and Vento Real Estate posts everything after." with **Import trial balance** and **Add line**.

**Elsewhere:** Record receipt, refund payment and end-sale sheets put `books_before_start` under their date field with the input kept (check each; map where it isn't). ⌘K "Start the books" / "Go to Books settings". Checklist item "Start your books for Victoria Gardens Dev. Ltd" (Accounting edit, `finance.ledger`), done once every company in scope has started.

**Reuse:** `PageHeader`, `StatusBadge`, `Alert`, `ConfirmDialog`, `components/ui/sheet`, `field`, `components/money-input.tsx`, `features/finance/record/fx-fields.tsx`, `features/approvals/send/send-for-approval-sheet.tsx` and `waiting-for-approval.tsx`, `features/finance/accounts/account-groups.tsx` (company cards), the `features/import/*` steps. Tokens only; no new dependency.

**Budgets.** Books route ≤ 20 KB gzip, opening editor ≤ 40 KB (import steps lazy, the existing worker chunk). `books.get` ≤ 100 ms; `openings.get` ≤ 200 ms p95 and ≤ 50 KB at 3,000 sales and 300 typed lines. The ui-designer reviews both screens before PR 4 opens.

## 9. Tests

**Guards** (raw SQL in `withRollback`, each failing by name): a line insert, update or delete on a sent or posted round; a typed line on 2200, 2100 or a 1180 child; on an account switched off; a 1420 line without a project; a foreign line off by a kobo; two open rounds; a status skip (draft → posted) or a change to a posted round; deleting a round; start date change while sent; `catch_up_done` dropping; `catch_up_finished_at` clearing; an `undone_covered` and an `undone` for one opening; the backfill writes one Owner rule per organization and skips one that has it; `ledger_source_open`'s hint names the company.

**Worked out** (`worked-out.test.ts`, `worked-out.property.test.ts`): golden figures for Victoria Gardens at 30 Nov (214 sales, a GBP sale per receipt, a sale ended with 15% kept and ₦10,000,000 paid of ₦23,800,000, six deliveries one reversed on 28 Nov); property: SQL = Σ builders' four-role lines over covered keys, 200 random worlds; a delivery synced after the send isn't counted and posts on 1 Dec with the memo.

**Openings and approval** (through the real services and engine): draft created on first open; set, remove, import (clean replace; one bad row changes nothing and lists the row and field; worked-out rows skipped with their figures); balance with equity; send refused unbalanced, with no start, start not a past month-end, with no rule; the sender can't approve; a sole owner can, audited as such; reject, cancel and expiry release the freeze and keep the lines; **staleness**: a receipt reversed between send and approval with its reversal dated on or before the start is refused (freeze), and one forced in by raw SQL makes `execute` expire with the words; an account switched off meanwhile expires it; approval posts one entry dated the start with typed and worked-out lines, sets `started_at`, writes the covered links per §2's table, sets the total; **adjustment**: round 2 posts typed lines only, refused once a month is locked (set by raw SQL), its rows can't touch control accounts.

**Freeze and imports:** receipt, reversal, ending and refund payment dated on or before the start refused while sent with the spec's words (service and trigger paths); a GRN dated 28 Nov while sent records and is not counted; register import with paid to date and its Undo refused while sent; after the start, Undo of a covered import posts `undone_covered` (Dr 2200 / Cr 3200 dated the start) and the sale's 2200 nets to zero; refused once the start month is locked.

**Catch-up:** every source after the start posts once in (date, rank) order; re-running posts nothing; a killed runner (transaction aborted mid-batch) resumes with no gap or double; two runners at once → one posts, one returns; a live receipt during a batch waits and posts once; a live reversal of an unreached receipt posts `recorded` then `reversed` (a mirror, not `reversed_covered`); a refund due during the catch-up uses `received_ngn` and the ending succeeds; a switched-off bank child stops it with the record's words, **Try again** after switching it back finishes it; the cron command (`--by` refused for a non-super-admin, counts only in output); the flag switched off after the start doesn't stop it. **J-FIN-05:** a 28 Nov receipt reversed on 9 Jan 2027 posts `reversed_covered` dated 9 Jan and clears SUB-0142's opening 2200.

**Races** (`books.races.test.ts`, two connections): receipt dated 29 Nov vs send (either counted and sent, or refused; never posted later); receipt vs execute (no deadlock, 50 rounds); register Undo vs execute; catch-up batch vs live receipts on 20 sales (no 40P01); send vs line edit (one wins with `stale` or `opening_sent`).

**Isolation and permissions:** another organization's or out-of-scope company's `entityId` in every procedure → NOT_FOUND; line ids from another round → NOT_FOUND; the permission matrix (Viewer, Sales, Facility FORBIDDEN; project-limited FORBIDDEN; company-limited Finance only their companies); `finance.ledger` off → NOT_FOUND first.

**Performance:** worked out at 5,000 sales ≤ 300 ms; send ≤ 2 s; execute at 5,000 sales and 20,000 receipts ≤ 6 s (one 10,000-line entry, 20,000 covered links); a batch holds the exclusive lock ≤ 1 s p95; a live receipt waits ≤ 1.5 s p95 during a catch-up; 20,000 sources caught up ≤ 10 minutes.

**Web (Testing Library):** state words per books state; balance chip and the footer reasons; line sheet (combobox leaves out control accounts, project and FX fields appear by account); import mapping and problem list; read-only when sent; banner states and polling stop.

**Playwright** `e2e/finance/books-start.spec.ts` (J-FIN-10): Tunde opens Books settings, sees 30 Nov pre-filled with its reason, imports the fixture trial balance (one worked-out row skipped with its figure), balances with equity, sends; a receipt dated 29 Nov is refused with the words and its input kept; Olumide approves with the amount; toast; banner counts up and goes; the opening entry number shows; adjust with a ₦2,000,000 pair. 375 px, dark mode, axe. `books-start-click.spec.ts`: every button, sheet, menu item, Try again (route failing once), Cancel request, ⌘K.

## 10. PRs and build order

| PR | Branch | Builder | Contents | Size (non-test) |
|---|---|---|---|---|
| 1 | `feat/books-start-foundations` | finance | Shared `books.ts`, `openings.ts`, `trial-balance-import.ts`, catalog entry, audit labels; 0092, 0093; schema; `books-settings.ts`; `worked-out.ts` with its property test; `cover.ts`; copy alignment (`readBooks` name, trigger hint); `startBooks` factory writes covered links | ~1,100 |
| 2 | `feat/books-catch-up` (on 1) | finance | `catch-up/*`, the reversal rule in `post.ts`, `startCatchUp` seam, `finance catch-up` CLI, RUNBOOK, catch-up and race tests | ~700 |
| 3 | `feat/books-start-openings` (on 1, rebased on 2 to wire `afterCommit`) | backend (finance reviews `start.ts`) | Draft, import, send, plug-in, execute, released; books and openings routers; register import refusals and `undone_covered`; checklist item; seed (golden-thread books started through send and approve, then caught up); isolation and permission tests. See *PR 3 obligations* below | ~1,300 |
| 4 | `feat/books-start-web` (on 1's shared part and #111) | frontend | Books settings, opening balances, import, banner, nav item, ⌘K, date-field mapping, budgets, web tests, e2e, docs (§11) | ~1,500 |

**PR 3 obligations (left by PR 1).**
- **Send warns about late openings.** Every imported opening counts in the worked-out lines whatever its as-at day (§2). Send shows a warning, naming the import and its as-at day, when an opening is dated after the start, so the sender can Undo the import or move the start first.
- **Wiring the contracts.** Move `booksContract` and `openingsContract` into `accountingContract` and delete `accountingSlice3Contract`. Each procedure gets `requirePermission` (view for `list`, `get`, `workedOutLines`; edit for the rest). Writes get `requireCompanyLevel()`, so a member limited to projects gets FORBIDDEN `company_level_required` (decision 0060); `books-settings.ts` already returns an empty list and FORBIDDEN on `get`/`update`. Add every procedure to the procedure-guard walks (`src/test/procedure-guard.test.ts`, the permissions matrix) and the id-taking ones to `src/test/isolation.test.ts`.
- **Try again** (`books.resumeCatchUp`, `catch-up/resume.ts`): needs Accounting **edit** (a write, with `requireCompanyLevel()`), not view. It must start the run on the pool (`db` from the app context), never on the request's transaction, which ends with the response. Runners should be de-duplicated per company in the process (a map of company → running promise), so repeated Try again presses and the approval's `afterCommit` don't queue several runners that each wake only to find the runner lock busy.
- **Replace the holding plug-in.** `openings/approvals.ts`'s `execute` throws StaleError until PR 3 writes the real one (post, cover, start), with `released`. Send refuses an unbalanced round; `describe` works out "Balanced" from the round as it is.

**Parallel:** after PR 1, PR 2 (finance) and PR 3 (backend) build at once in their own worktrees and test databases; PR 3 tests the catch-up start against PR 2's branch once pushed. PR 4 starts on PR 1's shared contract against a stubbed client once #111 merges; its e2e waits for PR 3. One fix pass per PR by the same builder.

## 11. Docs at ship (PR 4)

- **SCREENS:** row 175 → `built (slice 3)`, `pattern, needs-design`; row 167 adds "Books settings".
- **CHANGES:** none (no board).
- **DOMAIN.md:** *Opening balances* gains "adjusted by another round on the start date while no month is locked; adjustments are typed lines only"; *Ledger start date*: "a month-end before today"; new **Counted deliveries** ("the deliveries the opening balances' goods received not billed counted, fixed when they were sent; a delivery recorded later posts on the day after the start"); new **Catch-up** ("posts every record dated after the start once, in date order, after the books start; it stops on a record it can't post and carries on once fixed").
- **Journeys:** J-FIN-10 status `built` (changed: the start is a month-end; the file's own worked-out rows are skipped with their figures; **Put the difference on opening balance equity**; adjust later). J-FIN-01 *Watch for*: "a date on or before the books' start once opening balances are sent (refused, naming the first open day)"; "closed periods arrive with month locking (Finance slice 6)". J-FIN-05 *Behind the scenes*: "the reversal posts a mirror on its own day at the original rate; a receipt from before the books' start posts a fresh entry instead".
- **Help:** `docs/help/finance/start-your-books.md` (start date, VAT on costs, importing the old trial balance, the four worked-out lines, sending and the freeze, approval, the catch-up and what to do when it stops, adjusting).
- **RUNBOOK:** `finance catch-up` (every 15 minutes; if it stops, unfinished catch-ups wait and live postings carry on; how to read a stopped company).
- **CHANGELOG:** "Accounting (early access): start each company's books in Vento Real Estate with its opening balances, approved by the owner; everything since then posts itself."
- **Decisions:** 0068 accepted, README row updated.

## 12. Risks

- **The opening entry can't be fixed in place.** Only adjustments (typed lines, approval) and source reversals move it. The property test ties the worked-out lines to the builders; the golden figures are checked by the owner's accountant on the pilot before approval.
- **Big companies.** `journal_entries.line_count` is `smallint`; a company above about 15,000 sales (foreign sales one line per receipt) passes 30,000 lines, so send refuses with `too_many_lines` and support splits it. No pilot is near it; widening the column is a later migration.
- **Execute holds every live posting in the company** for a few seconds at large sizes. One-time, measured, and the request is approved when the MD chooses.
- **A stopped catch-up leaves the books short** until someone fixes the cause. The banner, the checklist item and the cron retry make it visible; live postings carry on.
- **The trigger and service copies must agree**, now naming the company; one test asserts both paths' words.
- **Slice 8 must decide old unpaid invoices.** With Q5 they sit on 2110 Accrued expenses; bills for them later would need a "from the old books" kind that clears 2110 instead of 2120.
- **Reversals during the catch-up post their original early**, out of date order. Numbers already follow posting order; the entry dates stay right.
- **Slice 6: no check yet makes both sides of an intercompany opening agree.** Victoria Gardens' Dr 1710 due from Parkview and Parkview's Cr 2510 due to Victoria Gardens are typed and approved per company; nothing in slice 3 compares them. The close checklist's intercompany pairs check (slice 6) covers it; until then the seed keeps the pair on one start date and equal amounts.
- **New bank accounts and execute.** `ensureLedgerReady` runs when the draft is opened, when a line is set, balanced or imported, and on send, so a bank account added before the send has its ledger account. Execute needs none: it posts only to the accounts the sent lines already name (typed lines by id, worked-out lines by role), and a bank account added after the send can't be on any of them.
- **Slice 6 (month locking) must account for the catch-up.** A live reversal that posts its unreached original first (`post.ts`) dates that original on its own day: if that day is in a locked month the reversal is refused with the lock's words ("The books are locked through …"), which don't fit the person's action (they reversed today). The candidates' goods received are dated up to the first open day the same way. The lock UI must refuse to lock any month while the company's catch-up is unfinished (`catch_up_finished_at` null), so neither can happen.

### Accountant to confirm before the pilot approves (from slice 2, unchanged)
Refunds payable on a foreign sale at the sale's rate, and deductions kept at the sale's rate (`sources/refund-due.ts`). Slice 3 adds: the opening 2220 for a foreign refund is measured the same way.

### For the accountant to confirm (slice 3)
- **Foreign 2220 at the refund's rate.** The opening refunds payable on a foreign sale is carried at the refund's own rate, not revalued at the start. Slice 7 (revaluation) should revalue the opening 2220 at the start's closing rate.
- **The 2220 kobo leftover stays on 2220.** When a foreign refund is paid in parts, a kobo or two of naira can remain on 2220 after the currency amount reaches zero; it stays there until slice 7 revalues it.
- **Foreign bank lines at the closing rate on the start.** The policy for a foreign bank balance is the closing rate on the start date. A rate dated after the start is refused (when a line is set, imported and again at send); one dated before it is taken with a warning on the round.
- **Who clears 3200 after an `undone_covered`.** Undoing a register import inside the opening balances posts Dr 2200 / Cr 3200 at the start, so opening balance equity grows by the amount. The accountant decides who moves it (to retained earnings or wherever the old books had it) and when.
- **Share capital and the group's holdings.** The CAMA 2020 minimum issued share capital for the SPVs, and whether the group (the holding) holds the SPVs' shares: if so, the holding needs an investment in subsidiaries account (template v1 has none) and the seed's holding line follows.

### Open question for the owner and the accountant
- **Revenue the old books already recognised.** A sale part-built before the start may have revenue recognised in the old books over time (IFRS 15). Slice 3 opens all money held as buyer money held (2200), as if none were recognised. Before the revenue slice: should the opening balances bring recognised revenue and a contract asset or reduced 2200, and from what figure?

## 13. Questions for the owner

1. **While the opening balances wait for approval, can someone import a sales register with paid to date, or undo one?** Either would change buyer money held after it was sent. **Recommend:** no. Both are refused with "Opening balances for Victoria Gardens Dev. Ltd are waiting for approval. Import paid to date after they're approved, or cancel the request." *Why:* otherwise the MD's approval expires for something the accountant can't see coming; imports without paid to date still work.
2. **After the books start, can a register import made before the start still be undone (within its 7 days)?** Its paid to date is inside the opening balances, so there is no entry to reverse. **Recommend:** yes. Undo posts a fresh entry dated the start (buyer money held back to opening balance equity), refused once a month is locked, like an import after the start. *Why:* refusing leaves deleted sales in buyer money held for good, and the only other fix is ending each sale, which creates refunds that never happened.
3. **Must the start date be a month-end?** **Recommend:** yes, a month-end before today, pre-filled with the month before the first receipt. *Why:* old trial balances are month-end figures, months are locked by month-end, and a mid-month start makes the first month's reports half-months.
4. **If the catch-up meets a record it can't post** (say a bank account's ledger account was switched off), **should it skip it or stop?** **Recommend:** stop, show which record and why on Books settings, and carry on by itself within 15 minutes of the fix (or at once with **Try again**). Live receipts keep posting meanwhile. *Why:* skipping leaves a hole nobody notices; stopping is visible and the fix is one switch.
5. **Can the opening balances be typed onto control accounts other than the four worked out** (trade payables, Paystack clearing)? **Recommend:** no. Supplier invoices still unpaid at the start go on 2110 Accrued expenses per vendor (memo), cleared when paid; slice 8 decides how old invoices become bills. *Why:* control accounts must equal Vento's own records, and Vento has no bills from before the start.
6. **Can VAT on costs be changed after the books start?** **Recommend:** yes, by Accounting edit, audited; it applies to bills dated after the change, and each bill line keeps the treatment it was posted with (slice 8). *Why:* a company can start taxable sales (rent, service charge) later; past bills must not move.
