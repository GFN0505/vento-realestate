# Plan: Finance, slice 6 (month locking)

- **Status:** accepted, 27 Dec 2026. The owner accepted every recommendation in [§13](#13-questions-for-the-owner-all-answered-27-dec-2026-every-recommendation-accepted) and decisions 0075 and 0076.
- **Spec:** [finance.md](../specs/finance.md), approved 23 Dec 2026. The parts this plan uses:
  - *Slices*, row 6 (`finance.close`, SCREENS "Period close and lock")
  - *Month locking (slice 6, Q4)*
  - *The ledger (slice 2)*: the lock and start triggers on source tables
  - *Opening positions after the books start (M4)*: the import and Undo refused once a month is locked
  - *Permissions* ("lock months": `accounting.edit`) and *Approvals* (`finance.period.reopen`)
  - *Acceptance criteria → Locking (slice 6)*
  - *Behind the scenes* (`period_reopens`, audit `finance.period.*`)
  - *UI copy* (Month locking; Locked / start refusals)
  - Owner questions 4 and 18
- **Decisions relied on:** 0024/0026 (approvals; refuse with no rule), 0031 (offline GRNs), 0056, 0057 (start freeze), 0060 (Accounting is company-level), **0063** (locked through a date per company, refused at the source, GRN exception), 0064 (catch-up), 0072 (reports from lines), 0074.
- **New decisions (accepted 27 Dec 2026):**
  - [0075](../decisions/0075-month-locks-move-only-through-recorded-locks-and-approved-reopens.md) Month locks move only through recorded locks and approved reopens. Amends 0063's `period_reopens` into one `period_locks` history, adds the database guard on `locked_through`, and the rules for which months can be locked and how a reopen lands.
  - [0076](../decisions/0076-the-close-checklist-is-computed-from-registered-checks.md) The close checklist is computed on read from registered checks; a lock stores what it saw.
- **Built on (main at 419a4ec3):**
  - `modules/ledger/books.ts`: `readBooks` (FOR SHARE), `closedFor`, `booksClosedError`, `assertOpen`, `holdBooks`, `sourceClosedError`, `readHint`, `firstOpenDay`, `movedWords`.
  - `books_settings.locked_through` (0089) with check `books_settings_locked` (month-end, on or after the start, books started); `books_settings_flow` (0090).
  - Triggers: `journal_entries_open` (0090, every entry, reads books FOR SHARE); `ledger_source_open` + `ledger_source_open_check` (0091, replaced in 0093 and 0100) on `receipts`, `receipt_reversals`, `refunds`, `refund_payments`, `journal_drafts`.
  - `payments/ledger-seam.ts`: `booksOpenOrStale`, `closedOr`. `sources/grn.ts`: GRNs already post on the first open day with the moved memo. `catch-up/candidates.ts` already reads `locked_through` (and its comment asks this slice to refuse locking during a catch-up).
  - `openings/worked-out.ts` (the four worked-out lines as at a day), `views/status.ts` `booksStatuses`, `views/between.ts` `betweenCompanies`, `views/balances.ts` `ledgerBalanceOn`.
  - Approvals: `approvals/engine.ts` (`requestOrRun`, `StaleError`, one pending request per action and subject), `openings/approvals.ts` (the `sole_owner` precedent).
  - Web: `features/approvals/send/*` (`SendForApprovalSheet`, `approvalPreviewQuery`, `WaitingForApproval`), `accounting/company-pick.tsx`, `books-notice.tsx`, `books/books-companies.tsx`, `accounting-nav.ts`, `features/shell/finance-commands.tsx`.
- **Journeys:** J-FIN-08 steps 1 and 3 become built (step 2, revaluation, waits for slice 7; statements for slice 15). J-FIN-01, J-SAL-07 (endings) and J-ALL-00 get small notes (§11).
- **Flag:** every new procedure rides `forFeature('finance.close')` (already in the catalog, "Period close", requires `finance.ledger`, stage `internal`, so the golden-thread organization has it). The lock *refusals* are not behind the flag: they exist today and keep working whatever the flag says.
- **Branches:** four PRs (§10). Migrations `0102` (generated) and `0103` (custom).
- **Written:** 27 Dec 2026 by the architect.

## 1. Summary

**The jobs.**
- **Aisha (finance manager) locks November for Victoria Gardens in 2 clicks on 2 December.**
  - Accounting → **Month locking**. The page opens on the company picked in the switcher, with November already chosen because it is the first ended month that isn't locked.
  - It reads "Locked through 31 Oct 2026" and "November 2026 · 6 of 8 done". Each item is worked out, never ticked, and links to where it is fixed: "2 receipts held for AML review · ₦14,000,000.00 → Open held receipts".
  - **Lock November** (1) opens the sheet: "Lock November 2026 for Victoria Gardens Dev. Ltd?" / "Nothing dated 1–30 Nov can be recorded after this. Reports still work." With open items the reason field is there and focused ("Reason to lock with 2 open items"). **Lock November** (2).
  - Toast "November 2026 locked for Victoria Gardens Dev. Ltd". The page now reads "Locked through 30 Nov 2026 · locked 2 Dec by Aisha Bello", and December's checklist starts.
- **From All companies, one sheet locks the group.** **Lock November** lists each company with its open count, skips the ones that can't lock (with why), asks one reason if any has open items, and locks each company on its own.
- **Tunde (accountant) needs October back.** **Reopen** → "Reopen from" October 2026 (later months reopen with it) → reason → **Send for approval** → Olumide approves in the inbox. "October and November 2026 reopened for Victoria Gardens Dev. Ltd". A sole owner confirms their own, marked in the audit trail.
- **Anyone recording into a locked month** is refused under the date with what they typed kept: "October 2026 is locked for Victoria Gardens Dev. Ltd. Date it in December or ask for October to be reopened."

**Ships:**
- Lock through a month-end per company (Accounting edit, no approval), single and bulk.
- *Reopen a month* through the approval engine, with the default Owner rule written for every organization.
- `period_locks`: one append-only history of locks and reopens, with what the checklist showed at each lock.
- A database guard: `locked_through` moves only with a matching `period_locks` row written in the same transaction.
- The computed close checklist with the eight items that have a built source, plus two notes (late deliveries, journals waiting).
- The spec's lock words on every refusal path, service and trigger.
- One refusal gap closed: asking to end a subscription with an effective date in a locked month.
- The Month locking page (per company and All companies), Lock and Reopen sheets, nav, ⌘K, help article.

**Not in this slice:**
- Checklist items with no built source (§5, Checklist): unmatched money queue, Paystack clearing, bank statements, goods received over 60 days with no bill, WHT to remit, revaluation, 2100 against open bills. Each lands with its slice as one registered check.
- Profit and loss and balance sheet (slice 15). The trial balance's "isn't locked yet" line already reads `locked_through` and goes quiet once locked.
- Stored month-end totals for locked months (0072's remedy for very large ledgers). Not needed at pilot size.
- A Finance home queue item "November isn't locked for 2 companies" (Q10).
- Warnings for waiting *endings* dated in the month being locked (only journals are listed; §5).

**Codebase facts that shaped this:**
- Enforcement already exists on every built posting path. What is missing is anything that *sets* the date, the history, the guard on who may move it, the checklist and the UI. Tests set `locked_through` with raw SQL today (about 18 files).
- Built paths and how each refuses a locked date (service / database):
  | Path | Service | Database |
  |---|---|---|
  | Record receipt | `assertOpen` (`receipts.service.ts`) | `receipts_ledger_open` + `journal_entries_open` |
  | Receipt reversal (approval execute) | `booksOpenOrStale` on the Lagos today | `receipt_reversals_ledger_open` + entry |
  | Ending with money (`applyEnding` → `recordRefundDue`) | `booksOpenOrStale` on `effectiveOn`, StaleError in an approval | `refunds_ledger_open` + entry |
  | **Ending request** (`sales/ending/end.ts`) | **none: a backdated ending waits a week, then expires** | none needed (no row yet) |
  | Refund payment | `assertOpen` | `refund_payments_ledger_open` + entry |
  | Manual journal save, send, execute, reverse | `closedFor` (`manual/draft.ts`, `execute.ts`, `reverse-checks.ts`) | `journal_drafts_ledger_open` + entry |
  | Opening balances (draft, send, start) | refused once anything is locked (`OPENINGS_LOCKED_MESSAGE`) | entry (`journal_entries_open` checks the lock before the start rule) |
  | Register import and its Undo (opening positions) | `postOpenings` → `startLocked` words | entry |
  | Goods received and their reversal | none, by design: `firstOpenDay` dates the entry, `movedWords` writes the memo | entry (dated open) |
  | Catch-up | candidates floor at `locked_through + 1` | entry |
  | Bills, payments, remittances, bank items, Paystack | not built; each slice adds service + trigger (0063 consequence) | – |
- The current words ("The books are locked through 31 Oct 2026. Pick a later day, or ask Finance to reopen the month.") are not the spec's. `sourceClosedError` rebuilds them from the trigger's hint, which carries the lock day and company but not the date typed.
- `books_settings_locked` allows `locked_through = ledger_start_on`. With a month-end start (30 Nov), "locked through 30 Nov" locks nothing new but blocks adjusting openings (`closedFor(…, opening = true)` refuses). It must be strictly after the start.
- The seed's books start on 30 Nov 2026, so on the seed nothing can be locked until December ends (1 Jan 2027). The e2e needs its own world (Q9).

## 2. Domain model

| Entity | Owned by | Notes |
|---|---|---|
| **Lock date** (`books_settings.locked_through`, exists) | company | Null, or a month-end after the start. Entries and sources dated on or before it are refused. |
| **Lock event** (`period_locks`, new) | company | One row per lock or reopen: kind, the span it covered, the lock date before and after, reason, the checklist it saw (locks), the approval (reopens), who and when. Append-only. |
| **Reopen request** | approval request (exists) | `finance.period.reopen`, subject `{ type: 'books', id: entityId }`, so one pending reopen per company. Nothing else is stored while it waits. |
| **Close checklist** | read model | Worked out for a company and a span from registered checks. Never stored, except the snapshot inside a lock event. |
| **Late delivery** | read model | A GRN whose entry is dated after its received day because of the lock (`grn · received` entry with `entry_date > received_on` and `received_on` in a locked span). |

### Lifecycle of a company's lock
```
not locked ──Lock through M──▶ locked through M ──Lock through M' (> M)──▶ locked through M'
     ▲                              │
     │                              └─Reopen from F (approved)──▶ locked through (month-end before F)
     └──────────── Reopen from the first lockable month (approved) ─────────────┘  (null)

Reopen request:  [none] ─ask─▶ pending ─last approval─▶ ran (lock moves back, event written)
                                  └─rejected / cancelled / expired / stale─▶ [none]
```

### Rules
1. **What can be locked.** A month-end M with: books started (`started_at`), the catch-up finished (not running, not stopped), M after `ledger_start_on`, M after the current lock, and M's month ended in Lagos (M < the first day of the current Lagos month). Locking M also locks any unlocked month before it (one span, Q2).
2. **What a lock does.** Nothing dated on or before M can be recorded (every path in §1's table). Reports, exports and drill-downs still work. GRNs dated on or before M post on M + 1 with the memo.
3. **No lock while a reopen waits** for that company (Q3). The service refuses; the reopen's execute re-checks the lock anyway.
4. **Reopen from F** (the first day of a locked month): the new lock is the month-end before F, or null when that is on or before the start. Every later month reopens with it.
5. **A reopen lands only on the lock it was asked about.** The payload carries the lock date seen; execute expires the request if it changed ("The lock for Victoria Gardens Dev. Ltd changed after this was asked. Ask again.").
6. **Locks are optimistic.** The lock input carries the lock date and open count the person saw. A changed lock is refused; more open items than seen are refused so the person sees the new list.
7. **Lock events are append-only** and every move of `locked_through` has one, written in the same transaction (database guard, 0075).
8. **Waiting approvals are not cancelled by a lock.** A journal, reversal or ending dated in the locked span expires with the lock words if approved while the month is locked, and posts if the month was reopened before the decision (Q4).

## 3. Database

**`0102_month_locking`** (generated):
- **`period_lock_kind` enum:** `locked`, `reopened`.
- **`period_locks`:**
  - **Columns:**
    - `id`, `organization_id`, `entity_id`;
    - `kind period_lock_kind not null`;
    - `span_from date not null`, `span_to date not null`: the days locked or reopened;
    - `previous_through date`, `through date`: the lock date before and after (null = nothing locked);
    - `reason text`;
    - `open_count smallint not null default 0`;
    - `checklist jsonb not null default '[]'`: locks only, `[{ key, state, count, amount }]` (no names, no SUB numbers, no memos);
    - `approval_request_id uuid`, `no_approver boolean not null default false`: reopens;
    - `by_user_id` (the maker; FK users, restrict);
    - timestamps.
  - **Keys:** `unique (org, id)`; FK `(org, entity)` → `books_settings (organization_id, entity_id)`; FK `(org, approval_request_id)` → `approval_requests (org, id)`.
  - **Checks:**
    - `period_locks_span`: `span_from <= span_to`, `span_to` is a month-end;
    - `period_locks_locked`: `kind <> 'locked' or (through is not null and through = span_to and (previous_through is null or through > previous_through) and (open_count = 0 or reason is not null) and approval_request_id is null)`;
    - `period_locks_reopened`: `kind <> 'reopened' or (previous_through is not null and previous_through = span_to and (through is null or through < previous_through) and reason is not null and open_count = 0 and (approval_request_id is not null or no_approver))`;
    - reason null or 3–500 characters; `open_count between 0 and 100`.
  - **Indexes:** `(org, entity, created_at desc)` (history); partial `(org, approval_request_id) where approval_request_id is not null`; `(by_user_id)`.
- **`books_settings_locked` rewritten:** `locked_through > ledger_start_on` (was `>=`), still a month-end and only once started. Pre-deploy query (devops, in the PR description): `select count(*) from books_settings where locked_through is not null` must be 0 (nothing sets it yet). The table has one row per company, so the re-validation scan is instant.

**`0103_month_locking_guards`** (custom SQL, as 0093 and 0100):
1. **`period_locks_append_only`** (before update, delete; plus a truncate trigger): lock events never change.
2. **`books_settings_lock_moves`** (before update of `locked_through` on `books_settings`), when the value changes:
   - forward (null → M, or M → M' > M): a `period_locks` row of kind `locked` for this company with `previous_through` = OLD, `through` = NEW and `created_at = now()` (this transaction) must exist;
   - back (to null or an earlier month-end): the same with kind `reopened`;
   - otherwise raise `check_violation`, constraint `books_settings_lock_moves`.
   So a raw `update books_settings set locked_through = null` can't reopen the books without a recorded, reasoned reopen.
3. **`ledger_source_open`**, `CREATE OR REPLACE`: the hint gains the date typed, `{"on": lock or start day, "company": name, "date": p_on}`, so the trigger's refusal carries the spec words exactly. `readHint` keeps reading 0091's and 0093's shapes.
4. **Default rule `finance.period.reopen`:** any amount (the action has none), one step, role Owner, all companies, for every organization with an active owner and no rule yet. Idempotent and audited (System, `approval_rule.created`, metadata migration `0103`), one statement as 0093's.

**Code beside it:**
- `apps/api/src/test/lock-books.ts` (new): `lockBooksForTest(tx, org, entity, through)` and `reopenBooksForTest(…)`, writing the event and the date together. The ~18 test files that set `locked_through` by SQL switch to it in PR 1. The two that lock the start month (`post.openings.test.ts`, `post.openings.adversarial.test.ts`) lock the month after instead, which is what the spec means by "a month after the start".
- Verify in PR 1 that `receipts_flow` and the refund payments guard keep `received_on` / `paid_on` frozen after insert; if either can change, add `UPDATE OF` that column to its open trigger in 0103.

**Migration safety:**
- 0102 adds an empty table and an enum; the rewritten check scans `books_settings` (a row per company).
- 0103 adds triggers to an empty table and to `books_settings`, whose `locked_through` nothing in production sets yet. No long locks; postings keep working (no trigger touches `journal_lines`).
- `CREATE OR REPLACE` of `ledger_source_open` is atomic; existing triggers keep calling it.

## 4. Contract (`packages/shared/src/ledger/month-lock.ts`, zod)

Pure helpers in the same file (used by the API and the web): `lockableThrough(today, ledgerStartOn, lockedThrough)` (ended month-ends after the lock and the start, oldest first, at most 24), `spanOf(previousThrough, startOn, through)`, `reopenTarget(from, startOn)`, `spanLabel(span)` ("November 2026", "October–November 2026", "December 2026–January 2027").

```ts
monthSpan = z.object({ from: isoDate, through: isoDate, label: z.string() })
closeCheckKey = z.enum(['aml_holds','suspense','buyer_money','refunds_payable',
  'goods_not_billed','construction_cost','opening_equity','between_companies'])
checkLink = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('held_receipts'), entityId: id }),
  z.object({ kind: z.literal('account_ledger'), entityId: id, accountId: id, from: isoDate, to: isoDate }),
  z.object({ kind: z.literal('between_companies'), entityId: id, asAt: isoDate }),
  z.object({ kind: z.literal('opening_balances'), entityId: id }) ])
closeCheck = z.object({ key: closeCheckKey, state: z.enum(['done','open','unchecked']),
  title: z.string(), detail: z.string(), count: z.number().int().nullable(), amount: signedTotal.nullable(),
  rows: z.array(z.object({ label: z.string(), amount: signedTotal })).max(5), more: z.number().int(),
  link: checkLink.nullable() })
lateDelivery = z.object({ reference: z.string(), receivedOn: isoDate, postedOn: isoDate, entryId: id, amount: money })
waitingJournal = z.object({ kind: z.enum(['post','reverse']), on: isoDate, description: z.string(),
  requestId: id, draftId: id.nullable(), entryId: id.nullable() })
checklist = z.object({ entityId: id, companyName: z.string(), span: monthSpan,
  items: z.array(closeCheck), done: count, total: count, open: count,
  late: z.object({ count, amount: money, rows: z.array(lateDelivery).max(20) }),
  waiting: z.array(waitingJournal).max(20), waitingMore: count })
lockEvent = z.object({ id, kind: z.enum(['locked','reopened']), span: monthSpan, through: isoDate.nullable(),
  by: z.string(), at, reason: z.string().nullable(), openCount: count,
  seen: z.array(z.object({ key: closeCheckKey, state: z.enum(['done','open','unchecked']), count: z.number().int().nullable(), amount: signedTotal.nullable() })),
  approvedBy: z.string().nullable(), noApprover: z.boolean() })
lockBlock = z.enum(['not_started','sent','posting','stopped','nothing_ended','reopen_waiting','archived'])
companyLock = z.object({ entityId: id, companyName: z.string(), state: booksViewState,
  ledgerStartOn: isoDate.nullable(), lockedThrough: isoDate.nullable(),
  lockable: z.array(isoDate),            // month-ends; [0] is the default
  blocked: lockBlock.nullable(), firstLockableOn: isoDate.nullable(),   // "You can lock it from 1 Jan 2027"
  reopenable: z.array(z.object({ from: isoDate, label: z.string() })),  // latest first
  reopenWaiting: z.object({ requestId: id, from: isoDate, by: z.string() }).nullable(),
  history: z.array(lockEvent).max(24), canLock: z.boolean(), canReopen: z.boolean() })
overviewRow = companyLock.pick({ entityId, companyName, state, lockedThrough, blocked, reopenWaiting })
  .extend({ next: monthSpan.nullable() })
overview = z.object({ through: isoDate.nullable(), label: z.string().nullable(), rows: z.array(overviewRow) })
seenOpenItems = z.array(z.strictObject({ key: closeCheckKey, amount: signedTotal.nullable() }))
  .max(8).default([])   // PR 2 review: the open (or unchecked) items the person saw
lockInput = z.strictObject({ entityId: id, through: isoDate, seenLockedThrough: isoDate.nullable(),
  seenOpen: z.number().int().min(0).max(100), seenItems: seenOpenItems,
  reason: z.string().trim().min(3).max(500).optional() })
lockManyInput = z.strictObject({ through: isoDate, reason: z.string().trim().min(3).max(500).optional(),
  companies: z.array(z.strictObject({ entityId: id, seenLockedThrough: isoDate.nullable(),
    seenOpen: z.number().int().min(0).max(100), seenItems: seenOpenItems })).min(1).max(50) })
lockManyResult = z.object({ results: z.array(z.object({ entityId: id, companyName: z.string(),
  outcome: z.enum(['locked','already','skipped']), message: z.string().nullable() })), notice: z.string() })
reopenInput = z.strictObject({ entityId: id, from: isoDate, seenLockedThrough: isoDate,
  reason: z.string().trim().min(3).max(500), note: approvalNote.optional() })
```

**Procedures:** `accountingContract.close` on `forFeature('finance.close')`.

| Procedure | In → out | Errors |
|---|---|---|
| `close.overview` | `{}` → `overview` (companies in scope; `through` = the latest ended month-end) | FORBIDDEN `company_level_required`. Flag off: NOT_FOUND. |
| `close.company` | `{ entityId }` → `companyLock` | NOT_FOUND: another organization's or out-of-scope company |
| `close.checklist` | `{ entityId, through }` → `checklist` | NOT_FOUND as above. BAD_REQUEST `not_month_end`. CONFLICT `books_not_started`. |
| `close.lock` | `lockInput` → `{ company: companyLock, notice }` | NOT_FOUND. BAD_REQUEST: `not_month_end`; `reason_required` ("Say why you're locking with 2 open items."). CONFLICT: `books_not_started`; `catching_up` ("Vento Real Estate is still posting records since 1 Dec 2026 for Victoria Gardens Dev. Ltd. Lock once it's done."); `catch_up_stopped`; `month_not_ended` ("December 2026 hasn't ended yet. You can lock it from 1 Jan 2027."); `before_books` ("Victoria Gardens Dev. Ltd's books start on 1 Dec 2026, so December 2026 is the first month to lock."); `already_locked`; `reopen_waiting` ("Reopening October 2026 is waiting for approval. Cancel the request to lock instead."); `lock_changed`; `checklist_changed` ("3 items are open now, not 2. Check the list and lock again."); `entity_archived` (the existing code, used in place of a new `company_archived`: "Victoria Gardens Dev. Ltd is archived, so its months can't be locked or reopened."). |
| `close.lockMany` | `lockManyInput` → `lockManyResult` | Per company in `results` (the same refusals as `message`). Whole call: FORBIDDEN `company_level_required`; BAD_REQUEST `not_month_end`. An id outside scope is a `skipped` row "You can't lock this company." (no name leaked: the name shown is "A company"). |
| `close.reopen` | `reopenInput` → `{ company: companyLock, notice }` | NOT_FOUND. BAD_REQUEST `not_month_start`, `reason_required`. CONFLICT: `not_locked` ("October 2026 isn't locked."); `lock_changed`; `books_not_started`; the engine's `no_rule` ("Reopening a month needs an approval rule. Ask your organization owner to add one in Approval rules."), `pending` (one per company). |

**Changes to existing schemas and words:**
- `ledger/words.ts`: `monthLockedMessage(company, on, lockedThrough)` → "October 2026 is locked for Victoria Gardens Dev. Ltd. Date it in December or ask for October to be reopened." (the month typed, then the month after the lock). `booksClosedError` takes the date and uses it; with no date known, "That month is locked for Victoria Gardens Dev. Ltd. Date it in December or ask for it to be reopened."
- `openingPositionsLockedMessage(company, lockedThrough)` → the spec's "Victoria Gardens Dev. Ltd's books are locked through 31 Dec 2026. Record this money as receipts, or ask for December to be reopened." (replaces the two `startLocked` strings).
- `common/errors.ts` conflict reasons: `catching_up`, `catch_up_stopped`, `month_not_ended`, `before_books`, `already_locked`, `reopen_waiting`, `lock_changed`, `checklist_changed`, `not_locked`; bad requests `not_month_end`, `not_month_start`.
- `approvals/catalog.ts`: `finance.period.reopen` (§6). `audit/labels.ts`: `finance.period.locked`, `.reopen_requested`, `.reopened`.

## 5. Services (`apps/api/src/modules/ledger/close/`)

**Shared steps.** Writes use `companyInScope` (refuses archived companies), reads `companyInScopeForRead`; every query filters `organization_id` from context, then `entity_id`. Lock order, the same as everywhere: company lock (shared, `holdBooks`) → `books_settings` FOR UPDATE. Lock and reopen never take the company lock exclusively: the `FOR UPDATE` on the books row already waits for every posting that has read it FOR SHARE, and every posting after sees the new date.

**Status (`close/status.ts`).** `companyLock` from `booksStatuses` (exists) + `lockableThrough` (Lagos today) + the pending reopen (`approval_requests` pending, action `finance.period.reopen`, subject `books`/entity) + the last 24 `period_locks` rows (by name through `users`). `canLock` / `canReopen` from the member's Accounting edit in the company. `close.overview` is the same for every company in scope in one pass (no checklist: the web loads each row's count in parallel).

**Lock (`close/lock.ts`)**, `lockCompany(ctx, input)`:
1. `companyInScope`. Validate `through` is a month-end.
2. Work out the checklist for `spanOf(locked_through, start, through)` in its own read (`consistentRead`), **before** the write transaction, so postings are never held back while it runs (see Checklist below).
3. Already locked through `through` (as the read saw it): CONFLICT `already_locked`, before anything about the list (lock many reports it as *already*). `open > 0` and no reason: BAD_REQUEST `reason_required`. `open > seenOpen`: CONFLICT `checklist_changed`. **Tightened in PR 2 (review):** also `checklist_changed` ("The open items changed since you looked. Check the list and lock again.") when an item open now (or unchecked) isn't in `seenItems`, or its amount differs from the one seen; the lock sheet sends every open item's key and amount as shown. A count alone let a different item, or a bigger amount, through.
4. Open the write transaction: `holdBooks`, then `select … from books_settings … for update`.
5. Re-check under the lock, in this order: started; catch-up finished and not stopped; `locked_through` equals `seenLockedThrough` (else `lock_changed`, or `already_locked` when it already covers `through`); `through > ledger_start_on`; `through < monthStartOf(lagosToday)`; no pending reopen (`reopen_waiting`).
6. Insert the `period_locks` row (`kind locked`, span, previous, through, reason, `open_count`, the snapshot), then update `locked_through` (the 0103 guard checks the pair). `books_settings.version` is not bumped (it guards the Books settings form, which never writes `locked_through`; PR 1 asserts that).
7. Audit `finance.period.locked`: before/after lock date, span, open count, reason, `period_lock_id`.
8. Notice "November 2026 locked for Victoria Gardens Dev. Ltd" ("October–November 2026 locked …" for a span).

**Lock many (`close/lock-many.ts`).** For each company in the input, in input order, in **its own transaction** (`ctx.db.transaction` per company, so one company's refusal or a lock wait doesn't hold the others): the same `lockCompany` core with that company's seen values and the shared reason (used only where that company has open items). Results `locked` / `already` (its lock already covers `through`) / `skipped` with the refusal's words. Notice "November 2026 locked for 2 companies" or "November 2026 locked for Victoria Gardens Dev. Ltd. 1 company skipped". Capped at 50 companies; rate-limited (below).

**Reopen request (`close/reopen.ts`).**
1. `companyInScope`; `from` is a month's first day; `from <= locked_through` (else `not_locked`); `locked_through = seenLockedThrough` (else `lock_changed`).
2. Audit `finance.period.reopen_requested` (company, from, lock date, reason).
3. `requestOrRun(tx, ctx, reopenPlugin, { payload: { entityId, from, lockedThrough, reason }, reason: note })`. No rule: refused before anything is saved. A sole owner (`sole_owner`) runs at once with `noApprover`.

**The plug-in (`close/approvals.ts`)**, key `finance.period.reopen`:
- `payload`: `{ entityId, from, lockedThrough, reason }`. `subject`: `{ type: 'books', id: entityId }`.
- `permission`: `accounting.edit` (the maker's, checked again on the last approval).
- `describe`: title "Reopen October–November 2026 · Victoria Gardens Dev. Ltd"; `recordLabel` the company; `recordLink` `/finance/accounting/month-locking?entity=…`; `entityId` the company; no amount. Changes: *Locked through* 30 Nov 2026 → 30 Sep 2026 (or "Nothing locked"); *Months reopened* October, November 2026; each month's lock ("Locked 4 Nov by Aisha Bello · 2 open items"); *Since then* "2 deliveries received in October posted on 1 Nov; they stay where they posted" (added in PR 2 with `late.ts`; PR 1's plug-in shows the other rows); *Reason*. `actionLabel` "Reopen from October 2026".
- `excluded`: none beyond the engine's maker exclusion (the sole owner case is the engine's).
- `ownStaleNote: true`.
- `appliesTo`: the company in scope, else NOT_FOUND.
- **`execute`**, as the maker: company still in scope and not archived (else StaleError "Something about this company changed after this was asked. Ask again."); `holdBooks`; books FOR UPDATE; `locked_through = payload.lockedThrough` (else StaleError, rule 5); new lock `reopenTarget(from, start)`; insert `period_locks` (`kind reopened`, span `from … lockedThrough`, `approval_request_id`, `no_approver`), update `locked_through`; audit `finance.period.reopened` with `approvalMetadata(meta)`; notice "October and November 2026 reopened for Victoria Gardens Dev. Ltd".
- Registered in `approvals/registry.ts`.

**Checklist (`close/checklist/`)** (decision 0076).
- `registry.ts`: `CLOSE_CHECKS: CloseCheck[]`, each `{ key, feature, run(tx, scope) → CheckResult }` with `scope = { organizationId, entityId, companyName, span, startOn }`. A check whose feature the organization doesn't have is left out. Order is the spec's.
- `run.ts`: `closeChecklist(tx, scope)` runs the registered checks in sequence in one read transaction, counts `done`, `open`, `total`; `unchecked` (a check that can't be answered, e.g. a pair with a hidden company) counts as open for the reason rule but is worded differently.
- **In this slice** (spec number in brackets):
  | Key | Spec | Source | Open when | Link |
  |---|---|---|---|---|
  | `aml_holds` | (1) | `receipts` status `held`, `received_on` in the span | any; "2 receipts held for AML review · ₦14,000,000.00" | `/finance/receipts?status=held&entity=` |
  | `suspense` | (2), suspense part | role `suspense` (2290) balance as at `span.through` | non-zero | 2290's account ledger |
  | `buyer_money` | (8) 2200 and 2210 | ledger per subscription as at `through` vs payments' record as at `through` | any subscription differs; total difference and up to 5 "SUB-0142 · ₦250,000.00" | 2200's ledger |
  | `refunds_payable` | (8) 2220 | ledger per refund vs refunds due less paid as at `through` | any difference | 2220's ledger |
  | `goods_not_billed` | (8) 2120 | ledger per vendor and project vs deliveries posted and not reversed (bills subtract from slice 8) | any difference | 2120's ledger |
  | `construction_cost` | (8) 1420 | 1420's goods-received movements per project since the start vs Projects' actual cost from deliveries posted since the start | any difference | 1420's ledger |
  | `opening_equity` | (9) | role `opening_balance_equity` (3200) as at `through` | non-zero ("₦12,000,000.00 still on opening balance equity") | 3200's ledger |
  | `between_companies` | (10), `finance.intercompany` | `betweenCompanies` as at `through`, pairs touching the company | a pair differs, or untagged lines (open); a pair with a hidden company (unchecked) | Between companies |
- **Left out until their slice:** (2) unmatched money queue (13/14), (3) Paystack clearing (13), (4) bank vs statement (14), (5) goods over 60 days with no bill (8: without bills every old delivery would show), (6) WHT (10), (7) revaluation (7), (8) 2100 vs open bills (8).
- **Sub-ledger side (`close/checklist/held.ts`).** Generalise `openings/worked-out.ts` so its kind queries take `asAt` and a delivery set: openings call it with `(S, countedGrnIds)` exactly as today (the fingerprint tests must not move); the checklist calls it with `(through, every delivery)`. Deliveries count on their **entry date** (late ones on the day they posted; covered ones on their received day), so a moved delivery never shows as a difference. The ledger side sums lines with the existing covering index, per dimension. Both sides use the builders' own rounding, so a difference is real drift (a control-account manual line with its reason, or a data fix).
- **Notes, not items:**
  - `late.ts`: deliveries received in the span whose `grn · received` entry is dated after the span ("2 deliveries received in November posted on 1 Dec · ₦11,760,000.00"), each opening its entry. Shown on the span's checklist and in each lock event of the history (worked out on read).
  - `waiting.ts`: journal drafts `sent` with `entry_on` in the span, and pending `finance.journal.post` reversals with `on` in the span ("1 journal dated in November is waiting for approval. If it's approved after the lock, it expires."). Endings are not listed (Q4; follow-up).
- **Budget:** `close.checklist` p95 ≤ 400 ms for one company at 1M lines (a departure from the 200 ms list budget: it is a monthly page, read once; recorded in §12). `close.company` and `close.overview` ≤ 200 ms. Perf test in PR 2 with `EXPLAIN` on the per-subscription sums.

**Refusal words and the gap (PR 1).**
- `booksClosedError(books, reason, on)`; every caller passes the date it checked (`assertOpen`, `post`, `postPrepared`, `manual/*`, `booksOpenOrStale`). `sourceClosedError` reads `date` from the hint.
- **Ending request:** `sales/ending/end.ts` calls the payments seam's `booksOpenOrStale(…, false)` on `effectiveOn` when money has been received, before `requestOrRun`, so the person sees the lock words under *Takes effect on* at once. (Its execute already expires.)
- `opening-positions.ts` `startLocked` uses `openingPositionsLockedMessage`.

**Router (`accounting.router.ts`, `close` branch):**
- view: `requirePermission('accounting', 'view', 'see month locking')`;
- edit: `requirePermission('accounting', 'edit', 'lock months')` on `lock`, `lockMany`, `reopen`;
- `companyLevel` on every procedure; two-step (Accounting above view, built);
- rate limits: reads 120 a minute; `lock` and `reopen` 30; `lockMany` 10.

**Audit actions** (labels in `audit/labels.ts`): `finance.period.locked`, `finance.period.reopen_requested`, `finance.period.reopened`. Values never include names of buyers or memos.

## 6. Permissions

| Procedure | Module × action | Default roles | Limits |
|---|---|---|---|
| `close.overview`, `.company`, `.checklist` | `accounting.view` | Owner, Admin, Finance | Company-level (0060). Company in scope, else NOT_FOUND. Overview lists only companies in scope. |
| `close.lock`, `.lockMany` | `accounting.edit` ("lock months") | Owner, Admin, Finance | Two-step. Each company must be in the member's edit scope; archived companies refused. |
| `close.reopen` (ask) | `accounting.edit` | Owner, Admin, Finance | As lock |
| Approving `finance.period.reopen` | `accounting.approve` (engine), in the rule, not the maker | Owner (default rule) | Must cover the company (`describe.entityId`); a project-limited member never sees it (`companyLevel`) |

**Catalog entry `finance.period.reopen`:** module `accounting`, `companyLevel: true`, feature `finance.close`, label "Reopen a month", doing "Reopening a month", chip "Books", `hasAmount: false`, `irreversible: false`, `whenNoApprover: 'sole_owner'`, `whenNoRule: 'refuse'`, `extraCondition: 'Not whoever asked for it'`, `rulesFrom: null`, `approveLabel: s => s.actionLabel ? \`Approve: ${s.actionLabel}\` : 'Approve reopening'`, `defaults: [{ minAmount: null, steps: [['owner']] }]`.

- Missing Accounting answers FORBIDDEN in the standard helper's words (`requirePermission`): "Only owners, admins and finance staff can lock months…" (and "…see month locking" for view).
- The procedure-guard, isolation and permissions-matrix walks gain the six procedures.

## 7. UI

| Screen | SCREENS | Board | Route |
|---|---|---|---|
| **Month locking** (one company) | row 188 "Period close and lock" | [PeriodClose](claude-design/PeriodClose.dc.html) + Dark, Mobile, MobileDark | `/finance/accounting/month-locking?entity=&through=` |
| **Month locking** (All companies) | row 188 | PeriodClose ("All 5 entities" header) | same route, no `entity` |
| Lock sheet, Lock many sheet | row 188 | PeriodClose "Lock November 2026?" dialog | sheets over the page |
| Reopen sheet | row 188 | none (the board only says "Unlocking a period needs MD approval and is logged") | sheet; then the shared Send for approval sheet |

**Reuse.** `company-pick.tsx` (Pick a company), `books-notice.tsx` (not started, waiting, posting, stopped), `books/books-companies.tsx` (the per-company card list as the All companies pattern), `SendForApprovalSheet` + `approvalPreviewQuery` + `WaitingForApproval` + `use-cancel-request.ts`, `SheetFrame`, `PageHeader`, `LoadError`, `EmptyState`, `@vento/ui` Badge and status tokens, `period-picker.tsx`'s month-label helpers where they fit.

**One company.**
- `PageHeader` "Month locking" · company · status line: "Locked through 31 Oct 2026 · locked 4 Nov by Aisha Bello", or "Nothing locked yet. The books start on 1 Dec 2026."
- **Month card:** "November 2026 · 6 of 8 done" (progress in the success token), a **Lock through** select only when more than one ended month is unlocked (defaults to the oldest; picking a later one shows "Locks October–November 2026"), primary **Lock November** (Accounting edit). When blocked, the button is off with the reason linked by `aria-describedby`: "December 2026 hasn't ended yet. You can lock it from 1 Jan 2027." / the catch-up words with **Open Books settings** / "Reopening October 2026 is waiting for approval."
- **Checklist:** one row per item: state icon (check in success, dot in warning, question mark in muted for unchecked), title, the detail, up to 5 rows ("SUB-0142 · differs by ₦250,000.00"), and the link ("Open held receipts", "Open 2200 ledger", "Open Between companies"). Open items first, then done. Notes below: late deliveries; waiting journals with links to each.
- **Locked months:** history newest first: "November 2026 · locked 2 Dec by Aisha Bello · 2 open items: 'Held cash is with compliance; due 5 Dec'", "October 2026 reopened 3 Dec, approved by Olumide Bankole: 'Missed bank charges'". A lock row expands to what it saw. **Reopen** (Accounting edit) at the section head.
- **Reopen waiting:** `WaitingForApproval` "Reopening from October 2026 is waiting for Olumide Bankole" with **Cancel request**.

**Lock sheet.** "Lock November 2026 for Victoria Gardens Dev. Ltd?" / "Nothing dated 1–30 Nov can be recorded after this. Reports still work." / "Deliveries saved for November post on 1 Dec, with a note." With open items: "2 items are still open." and **Reason to lock with 2 open items** (required, focused). Waiting journals listed. **Lock November** / Cancel. Refusals sit in the sheet; `checklist_changed` refreshes the list in place and keeps the reason.

**Reopen sheet.** "Reopen months for Victoria Gardens Dev. Ltd" · **Reopen from** (locked months, latest first; picking October shows "October and November 2026 reopen. Anything dated in them can be recorded again until they're locked again. Reports already sent may change.") · **Reason** (required: "Why they need to reopen") · **Send for approval** → the shared sheet ("Needs approval by Owner"; a sole owner sees the engine's own confirm). No rule: "Reopening a month needs an approval rule. Ask your organization owner to add one in Approval rules."

**All companies.**
- Header "Month locking · All companies" and primary **Lock November** (the latest ended month; Accounting edit in at least one company).
- A row (card on phones) per company: name · "Locked through 31 Oct 2026" · "November 2026 · 6 of 8 done" (each row's checklist loads on its own, skeleton in place) · why it can't lock, if so · opens the company.
- **Lock many sheet:** "Lock November 2026?" / "Nothing dated in November can be recorded in these companies after this. Reports still work." One line per company: "Victoria Gardens Dev. Ltd · 2 open items", "Parkview Residences SPV Ltd · all done", "Lekki Pearl Estates Ltd · books haven't started (skipped)", "Lekki Pearl… · October and November" where a span. Reason field when any has open items. **Lock November for 2 companies**. Results stay in the sheet: locked rows ticked, skipped rows with the words; toast with the notice.

**States.** Skeleton in the final layout; **Try again**; books not started: `BooksNotice` and no checklist; no company in scope: `no-company-card.tsx`; flag off: the route isn't offered (nav hides it; a typed URL gives the module's not-found page).

**Phones (375 px).** Month card first with the button stuck to the foot; checklist rows full width, details folded; history as cards; sheets full screen; 44 px targets.

**Elsewhere.**
- `accounting-nav.ts` gains `month-locking` ("Month locking", "Lock finished months; reopen by approval", feature `finance.close`) after Trial balance.
- ⌘K: "Go to Month locking"; "Lock November" (Accounting edit, the picked company or Pick a company).
- The trial balance's "December 2026 isn't locked yet" line gains **Open month locking** for `finance.close` (one link).

**Departures from the board (CHANGES):** per company with an All companies roll-up, not one group checklist; items worked out, never ticked, with no assignee, target date or "MD review" step; items without a built source left out (8 items, not 10); payroll, depreciation and WIP-to-cost-of-sales items absent (R3/R4); unlocking is *Reopen* through Approval rules (Owner by default), not "MD approval".

**Budgets.** Route chunk ≤ 25 KB gzip; sheets lazy. No new dependency. The ui-designer reviews the page, both lock sheets and the reopen sheet against the four boards before PRs 3 and 4 open.

## 8. Files

**packages/shared**
- `src/ledger/month-lock.ts` (+test): §4 schemas and the pure span helpers.
- `src/ledger/words.ts` (+test): `monthLockedMessage`, `openingPositionsLockedMessage`, lock, reopen, checklist and refusal words.
- `src/ledger/contract.ts`: `closeContract` on `forFeature('finance.close')`, added to `accountingContract`.
- `src/ledger/index.ts`: exports.
- `src/common/errors.ts`: the new reasons.
- `src/approvals/catalog.ts` (+test): `finance.period.reopen`.
- `src/audit/labels.ts`: three actions.

**apps/api**
- `drizzle/0102_month_locking.sql` (generated), `drizzle/0103_month_locking_guards.sql` (custom), meta.
- `src/db/schema/ledger.ts`: `periodLockKind`, `periodLocks`, the rewritten `books_settings_locked`.
- `src/modules/ledger/books.ts`: `booksClosedError(books, reason, on)`, `sourceClosedError` with the hint's date, `readHint` reads `date`.
- `src/modules/ledger/post.ts`, `manual/draft.ts`, `manual/execute.ts`, `manual/reverse-checks.ts`, `manual/read.ts`: pass the date.
- `src/modules/payments/ledger-seam.ts`, `payments/opening-positions.ts`: the date; the spec's import words.
- `src/modules/sales/ending/end.ts`: the request-time check.
- `src/modules/ledger/close/status.ts`, `lock.ts`, `lock-many.ts`, `reopen.ts`, `approvals.ts`, `history.ts`, `late.ts`, `waiting.ts` (new).
- `src/modules/ledger/close/checklist/registry.ts`, `run.ts`, `held.ts`, `checks/aml-holds.ts`, `suspense.ts`, `buyer-money.ts`, `refunds-payable.ts`, `goods-not-billed.ts`, `construction-cost.ts`, `opening-equity.ts`, `between-companies.ts` (new).
- `src/modules/ledger/openings/worked-out.ts`: `asAt` and delivery set as parameters (no behaviour change for openings).
- `src/modules/ledger/accounting.router.ts`; `src/approvals/registry.ts`.
- `src/ai/ask/help/catalog.ts`: `finance/month-locking.md` under `finance.close`.
- `src/test/lock-books.ts` (new); the ~18 test files that set `locked_through` by SQL; `isolation.test.ts`, `permissions-matrix.test.ts`; `e2e-period-lock.ts` (new fixture world, §9).

**apps/web**
- `src/features/finance/accounting/close/close-page.tsx`, `close-company.tsx`, `month-card.tsx`, `close-checklist.tsx`, `check-row.tsx`, `close-notes.tsx`, `close-history.tsx`, `lock-sheet.tsx`, `reopen-sheet.tsx`, `close-overview.tsx`, `overview-row.tsx`, `lock-many-sheet.tsx`, `close-queries.ts`, `close-search.ts` (+test), `close-words.ts` (+test), `close-skeleton.tsx` (new).
- `src/routes/_app/_shell/finance/accounting/month-locking.tsx` (new).
- `src/features/finance/accounting/accounting-nav.ts` (+test); `src/features/shell/finance-commands.tsx`; `…/trial-balance/*` (the one link).
- `scripts/bundle-check.mjs`: the route's budget.
- `e2e/finance/period-lock.spec.ts`, `period-lock-click.spec.ts` (new).

## 9. Tests

**Service (`close/*.test.ts`, real Postgres, `withRollback`):**
- Lock: happy path writes the event, the date and the audit; a span (Oct–Nov) in one event; every refusal in §4 (`not_month_end`, `month_not_ended` on the Lagos clock with a 23:30 UTC 31 Dec case, `before_books` for the start's month-end, `already_locked`, `lock_changed`, `catching_up`, `catch_up_stopped`, `books_not_started`, `sent`, `reopen_waiting`, `reason_required`, `checklist_changed`, archived company).
- After a lock, each built path refuses a date in it with the spec words and the database refuses the raw insert: receipt, reversal (via the execute), ending (at request and at execute), refund payment, manual journal (save, send, execute, reverse), opening balances adjust, register import and Undo. A receipt dated the day after posts.
- GRN dated in the locked month posts on the first open day with "Received 30 Nov 2026 · posted 1 Dec 2026 because November 2026 is locked" and shows in `late`.
- Lock many: three companies (one ready, one with open items, one not started) → locked, locked with the reason, skipped; one company's failure leaves the others locked; an out-of-scope id is skipped without its name.
- Reopen: from the latest month; from an earlier month (later months reopen with it); from the first month (lock becomes null, openings can be adjusted again); `not_locked`; no rule refused with nothing saved; a second request is the engine's `pending`.

**Approvals (`close/close.approvals.test.ts`)**, the recipe's six cases plus:
- The maker can't approve; a sole owner approves their own and the event has `no_approver` and the audit mark.
- Execute expires with the stale note when the lock changed since (another reopen by SQL helper, or a lock while the request waited using the helper, since the service refuses it).
- A journal sent before the lock, approved after: expires with the lock words; the same journal approved after a reopen: posts.
- `registry.test.ts` covers the key.

**Database (`close/close.guards.test.ts`, raw SQL):**
- `update books_settings set locked_through = …` with no event: refused (`books_settings_lock_moves`), both directions; with an event from an earlier transaction: refused.
- `period_locks` update, delete, truncate refused; each check refuses its bad shape.
- `books_settings_locked`: equal to the start refused; a mid-month day refused.
- `ledger_source_open` hint carries the date; `sourceClosedError` gives the spec words from it; 0091- and 0093-shaped hints still read.
- 0103's default rule: written once per organization, idempotent, audited.

**Races (`close/close.races.test.ts`, committed world as `catch-up.committed.test-world.ts`):**
- A receipt dated 28 Nov in flight (holding the books FOR SHARE) and a lock of November: the lock waits and the receipt posts in November; reversed order: the receipt is refused with the lock words and nothing is written.
- A GRN in flight during the lock: posted either in November (first) or on 1 Dec with the memo (second); never in a locked month.
- Two locks of the same company at once: one wins, the other `lock_changed`.
- Lock and reopen execute at once: serialised on the books row; the loser is `lock_changed` or expires stale.
- A reopen approval waiting while someone tries to lock: `reopen_waiting`.
- Lock during a catch-up batch: refused `catching_up`; after it finishes, allowed.

**Checklist (`close/checklist/*.test.ts`):**
- Each check done and open on its own fixture: a held receipt in the span (and one outside, not counted); a 2290 manual line; a control-account manual line on 2200 (`buyer_money` shows the SUB and the difference); a refund payment posted by SQL helper without its entry; a 2120 manual line; a 3200 balance; an intercompany pair that differs, untagged lines, a hidden pair (`unchecked`).
- A late delivery is not a 2120 or 1420 difference.
- Golden-thread world: every check done for each company as at 31 Dec 2026.
- `worked-out.ts` refactor: the openings fingerprint, property and adversarial tests pass unchanged.
- Feature off (`finance.intercompany`): the pair check is left out and `total` drops.
- Perf: 1M lines, one company: p95 ≤ 400 ms, `EXPLAIN` uses the covering index for each ledger sum.

**Isolation and permissions:**
- Another organization's company id, or one outside scope, on every procedure: NOT_FOUND (lockMany: skipped, unnamed).
- Viewer, Sales, Facility: FORBIDDEN with the Accounting words; Finance without edit can read, not lock.
- Project-limited member: `company_level_required`, and never sees the reopen request in the inbox.
- Entity-limited member: overview and lock many cover only their companies; approving a reopen needs covering the company.
- Two-step required for lock and reopen.
- `finance.close` off: NOT_FOUND on every `close.*`; the refusals on posting paths still apply.

**Web (Testing Library):** `close-words` and `month-lock` helpers (labels, spans, first lockable day); the month card's blocked states and why; checklist rows and links; lock sheet (reason appears with open items, `checklist_changed` refresh keeps the reason); reopen sheet (span words); lock many results; 375 px layout.

**Playwright `e2e/finance/period-lock.spec.ts` (J-FIN-08 steps 1 and 3)**, on the `e2e-period-lock` world (organization "Harbour Close Homes", two companies whose books started 30 Sep 2026, receipts in October and November, one held receipt in November, a GRN dated 29 Nov not yet recorded, a sent journal dated 20 Nov; Aisha, Tunde and Olumide equivalents):
1. Aisha opens Month locking for company A: October 2026 has every item done; **Lock October** asks no reason; locked.
2. November shows the held receipt as open; **Lock November** asks a reason; locked; the page reads "Locked through 30 Nov 2026".
3. Recording a receipt dated 15 Nov is refused under the date with the spec words; the input stays.
4. Kunle records the 29 Nov delivery; its entry is dated 1 Dec with the memo; November's history shows it under late deliveries.
5. Approving the waiting November journal expires it with the lock words; the draft comes back with the note.
6. Tunde reopens from November with a reason; Olumide approves; the lock reads 31 Oct; the receipt dated 15 Nov now records.
7. All companies → **Lock November** locks both companies; the result lists each.
8. 375 px, dark mode, axe.

`period-lock-click.spec.ts` clicks every button: each checklist link, **Lock through** select, Lock and Cancel, Reason, Reopen and Cancel request, Try again with the route failing once, history expand, both ⌘K items, the trial balance's new link.

**Seed.** No data change: the spec says nothing is locked in the golden thread, and with books starting 30 Nov 2026 nothing can be locked before 1 Jan 2027 (Q9). The default reopen rule comes from 0103 for existing organizations and from the catalog's defaults for the seed's fresh organization. `seed-books.test.ts` gains: "nothing locked, every checklist item done as at 31 Dec 2026 once December ends" (computed with an injected today).

## 10. PRs and build order

| PR | Branch | Builder | Contents | Size (non-test) |
|---|---|---|---|---|
| 1 | `feat/month-lock-api` | finance | All shared schemas, contract, words, catalog entry, labels (shared commit pushed first); 0102 and 0103; `lock-books.ts` and the test switch-over; the words change with the date passed through; the ending request check; `close/status`, `lock`, `reopen`, `approvals`, `history`; the checklist registry and runner with **no checks yet** (so a lock never needs a reason in this PR); router; guard, race, approvals, isolation and permissions tests | ~1,100 |
| 2 | `feat/close-checklist-api` (on 1) | finance | `worked-out.ts` parameters; the eight checks; `late`, `waiting` (with the reopen plug-in's *Since then* row); `lock-many`; `close.checklist` and `close.overview`; checklist, lock-many and perf tests | ~800 |
| 3 | `feat/month-lock-web` (on PR 1's shared commit) | frontend | Route, one-company page, month card, checklist rows, notes, history, Lock and Reopen sheets, waiting state, nav, ⌘K, trial balance link, budgets, web tests | ~1,200 |
| 4 | `feat/month-lock-web-all` (on 3, after 2) | frontend | All companies overview, Lock many sheet, the e2e fixture world, both e2e specs, docs (§11) | ~700 |

**Parallel:**
- PR 1 pushes `packages/shared` first; PR 3 builds against a stubbed client while PR 1 is reviewed.
- PR 2 starts in its own worktree and test database once PR 1's schema commit lands.
- PR 4's e2e waits for PR 2. One fix pass per PR by the same builder. The ui-designer reviews before PRs 3 and 4 open.

## 11. Docs at ship (PR 4)

- **SCREENS** row 188: "Period close and lock" built, PeriodClose (desktop, dark, mobile), with the route, the one-company and All companies views, the sheets and states, as other built rows are written.
- **CHANGES:** the board departures in §7.
- **DOMAIN.md:**
  - *Locked through*: "a month-end after the books' start, for months that have ended (Lagos time); locking a later month locks the months before it; Accounting edit, no approval; Reopen from a month needs approval (Owner by default; a sole owner confirms their own) and reopens every later month; a lock waits for postings in flight and is refused while a catch-up runs or a reopen waits."
  - *Close checklist*: the eight R1 items and the two notes; "items whose source isn't built yet are left out"; "a lock records what it saw".
  - New: **Lock event** (a lock or reopen in the company's history, never changed); **Late delivery** (a goods received note posted on the first open day because its month was locked).
  - *Approvable action*: *Reopen a month* built.
- **Journeys:**
  - J-FIN-08: steps 1 and 3 built; step 1's list says which items are in R1; status "built (checklist and lock; revaluation with slice 7; statements with slice 15)"; test `e2e/finance/period-lock.spec.ts`.
  - J-FIN-01 and J-SAL-07 *Watch for*: the spec's lock words; an ending dated in a locked month is refused when asked.
  - J-ALL-00 step 17: "Month end (from 1 Jan 2027 on the seed): Aisha locks December …" (Q9).
- **Help notes from PR 2:** a member limited to some companies can see a different checklist from a group-wide one: a pair with a company they can't see is *unchecked*, and *unchecked* counts as open (a lock needs a reason). *Construction cost* compares 1420's goods-received postings since the start with the deliveries behind them, not with a figure Projects holds on its own; other costs on 1420 (opening balance, bills in later slices) aren't in it.
- **Help:** `docs/help/finance/month-locking.md`: what a lock does, the checklist and what each item means and where to fix it, locking with open items, All companies, reopening and who approves, late deliveries, what happens to waiting approvals. Added to `docs/help/README.md` and the Ask help catalog.
- **CHANGELOG:** "Accounting (early access): lock a finished month per company or for all companies at once, with a worked-out close checklist; reopen a month with approval."
- **Decisions:** 0075 and 0076 accepted, README rows; 0063 gains "Amended by 0075 (`period_reopens` became `period_locks`)".

## 12. Risks

- **Checklist cost.** It reads every subscription, refund and delivery of the company as at the month-end. Budget 400 ms at 1M lines (a departure from the 200 ms list budget, as slice 5 recorded for Cash), measured in PR 2. If it misses, the remedy is 0072's month-end totals for locked months, under a new record, not a cache.
  - **Measured in PR 2**, local Docker Postgres, committed and vacuumed, p95 of 20 runs, default planner settings (`close/checklist/checklist.perf.test.ts`, `PERF=1`):
    - *First fill (lines only):* 1,000,000 lines in one company, half on 2200 naming 5,000 sales, no records behind them, the company's lines in one run of pages: **196–324 ms**.
    - *Realistic fill (the review's ask):* 5,000 sales with ten receipts each (50,000 receipts), 250 ended with a refund, 3,000 deliveries, each receipt and delivery with its own entry on 2200 or 1420/2120, the rest on the company's other accounts to 1,000,000 lines; another company in the organization and a company in another organization post about as many again, interleaved row by row. First run **445–502 ms** (over budget). The ledger side was never the cost: the per-sale sum on 2200 took 15–45 ms through `journal_lines_account_date_idx` (a bitmap scan), so adding the dimensions to 0098's INCLUDE (a 0104 migration) would not have helped, and none was added. The time was the records side in Node: the worked-out rules split each of the 47,500 receipts one by one (about 150 ms) and the openings' goods-not-billed query was asked again with 3,000 delivery ids (about 135 ms). Two changes, same rules: as at a month-end the worked-out rules sum naira receipts per sale and buyer in SQL (one line per sale and buyer in naira anyway; foreign receipts stay one row each, at their own rate; `worked-out.as-at.test.ts` proves the lines equal the openings' per-receipt path), and 2120's records come from the deliveries already read (the same phases rule). After: **188–193 ms** over two runs; the openings path is unchanged (fingerprint, property and adversarial tests pass as they were).
    - The receipts in the fill carry no allocations, so no sale has charges; allocations add one index probe per receipt to the receipts query (about 60 ms in total at this size).
- **The worked-out refactor touches openings.** The fingerprint and property tests guard it; PR 2 changes only parameters, never the rules.
- **The test switch-over** (~18 files) is mechanical but wide. It lands in PR 1 with the guard so main never has a guard the tests bypass.
- **Waiting approvals expire after a lock** rather than being cancelled at the lock (Q4). The lock sheet lists waiting journals; endings and receipt reversals (dated today, so never in an ended month) aren't listed.
- **Postings wait on a lock.** The lock holds the books row only for its own few statements (the checklist is worked out before), so a live posting waits milliseconds. Lock many uses one transaction per company for the same reason.
- **Lagos month boundary.** "Ended" uses the Lagos day; a test covers 23:30 UTC on the last day.
- **PR 2 departures.**
  - `close.overview` lists live companies only (archived ones are left out); it reads each company's status in turn rather than one grouped pass (a group has few companies).
  - Lock events in the history don't yet carry their late deliveries (`lockEvent` has no field for them); the checklist's `late` and the reopen's *Since then* row do. A later PR adds the field if the page needs it.
  - The control checks' amount is the total of the differences counted however each leans (so two never cancel), and each row's amount is the ledger less the records (credit positive on 2200, 2210, 2220 and 2120; debit positive on 1420).
  - The golden thread isn't all done as at 31 Dec 2026: Lekki Pearl Estates Ltd has Kelechi's ₦6,000,000.00 cash held for AML review (seed-receipts.ts), so its *Money held for AML review* item is open. `seed-books.test.ts` asserts exactly that and every other item done.
  - `close.checklist` for a month-end on or before the books' start is refused CONFLICT `before_books` (the lock's own words); nothing before the start can be checked, the opening balances hold it.
  - A pair with a company whose books haven't started (`cant_compare`) makes *Between companies* `unchecked`, named ("Parkview Homes Ltd hasn't started its books, so that pair can't be compared yet"), so locking needs a reason; it never reads "Every pair agrees".
  - A delivery reversed on or before the start (its reversal link `covered`) counts as reversed on its Lagos day, as the openings count it.
  - The reopen's *Since then* counts deliveries received in any month of the reopened range that posted after **their own** month (October's delivery posted 1 November, with October–November reopened), and names the months they were received in.
  - The overview's `next` is worked out from the latest ended month-end on its own, not from `lockable` (capped at 24 months), and reads no history.
  - Lock many turns an unexpected (non-oRPC) error for one company into that company's *skipped* row ("Something went wrong locking this company. Try locking it on its own."), logged, so the companies already locked still report. Up to 50 companies a call.
  - Merged 2200/2210 differences for one sale total |held| + |charges|, so money on the wrong one of the two accounts never nets to nothing.
  - Check feature keys: buyer money and refunds ride `sales`; goods received not billed and construction cost ride `projects.procurement`; Between companies rides `finance.intercompany`; the rest need none beyond the ledger.
- **PR 4: All companies reads one checklist per company**, in parallel, against the 120-a-minute close read limit (with the overview itself and each card's prefetch on hover). Fine for a group of 3–10 companies; a group near 50 would meet the limit on a few reloads, and the remedy then is an overview that carries each company's open count, not a higher limit. Lock many sends up to 50 companies a call and sends more in turn, one call after another.
- **Golden thread can't show a lock until January.** The e2e uses its own world; demos before 1 Jan 2027 use it too.

### For the accountant to confirm
- The eight R1 items are the right minimum before handing over a trial balance, and the control checks per subscription, refund, vendor and project (not only in total) are what they reconcile.
- A month with open items can be locked with a reason (the spec's rule), and the reason plus what the checklist saw is enough for their file.

## 13. Questions for the owner (all answered 27 Dec 2026: every recommendation accepted)

1. **Only finished months can be locked.**
   - **Recommend:** a month can be locked only once it has ended in Lagos time (November from 1 December). Locking is by month, never a mid-month day.
   - **Why:** reversals and goods received are dated today; locking the current month would push them past the month or refuse them, and nobody closes a month that is still running.
2. **Locking a later month locks the gap.**
   - **Recommend:** locking November while only September is locked also locks October, in one step whose checklist and sheet cover both ("Locks October–November 2026").
   - **Why:** one date per company (0063) can't leave a hole; showing the span keeps it deliberate.
3. **No lock while a reopen waits.**
   - **Recommend:** refuse locking a company while its reopen request waits ("Cancel the request to lock instead."), and expire a reopen whose lock changed before approval.
   - **Why:** a lock would be undone by the approval moments later, or the approver would approve something different from what was asked.
4. **What happens to approvals waiting on a month being locked.**
   - **Recommend:** don't cancel them at the lock. The lock sheet lists waiting journals; any request (journal, reversal, ending) approved while its month is locked expires with the lock words, and posts normally if the month was reopened first. Endings are added to the sheet's list later.
   - **Why:** cancelling other people's requests from the lock button reaches into Sales and Payments; expiry on decision already exists and explains itself.
5. **Which checklist items ship now.**
   - **Recommend:** the eight with a built source (held cash, suspense, buyer money held, refunds payable, goods received not billed, construction cost, opening balance equity, between companies), plus the late deliveries and waiting journals notes. The queue, Paystack, bank statements, 60-day goods, WHT, revaluation and trade payables items arrive with their slices.
   - **Why:** the spec says to leave out items without a source; "goods over 60 days with no bill" before bills exist would flag every old delivery.
6. **Who reopens.**
   - **Recommend:** anyone with Accounting edit asks, with a reason; Owner approves by default (owners can change the rule); a sole owner confirms their own, marked in the audit trail; with no rule it's refused.
   - **Why:** the spec's Q18 and approvals table; reopening changes figures the outside accountant already has.
7. **Lock all companies at once.**
   - **Recommend:** from All companies, **Lock November** locks each company the member can, each on its own, with one reason used where a company has open items; companies that can't lock are skipped with why.
   - **Why:** the spec asks for it; one company's problem must not stop the others.
8. **One history table instead of `period_reopens`.**
   - **Recommend:** `period_locks` keeps every lock and reopen (who, when, the span, the reason, and what the checklist showed at a lock), and the database refuses moving the lock date without one.
   - **Why:** the auditor asks who locked a month and with which open items, not only who reopened it; one table answers both and lets the database guard every move.
9. **The golden thread and the first lock.**
   - **Recommend:** keep the seed as the spec says (books start 30 Nov 2026, nothing locked). The first month the seed can lock is December, from 1 Jan 2027; J-ALL-00 step 17 says so. The e2e uses its own organization whose books start 30 Sep 2026.
   - **Why:** moving the seed's start would change every opening figure and many tests; a separate e2e world keeps other specs unaffected by locks.
10. **A Home reminder to lock.**
    - **Recommend:** not in this slice. A follow-up adds "November isn't locked for 2 companies" to the finance manager's Home queue from the 5th of the month, linking to Month locking.
    - **Why:** keeps this slice small; the page and ⌘K are enough for the pilot's monthly rhythm.

## Appendix: decisions 0075 and 0076

Full text in [0075](../decisions/0075-month-locks-move-only-through-recorded-locks-and-approved-reopens.md) and [0076](../decisions/0076-the-close-checklist-is-computed-from-registered-checks.md).
