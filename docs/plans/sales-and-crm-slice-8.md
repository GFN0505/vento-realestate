# Plan: Sales & CRM, slice 8 (reschedule a payment plan), with payments slice 6

- **Status:** **complete** (23 Dec 2026): PRs 1–7 built (#89–#94 and PR 7, `feat/reschedule-e2e-docs`); J-SAL-05 is `built`. Approved 20 Dec 2026: the owner answered all three [questions](#questions-for-the-owner) as recommended.
- **Spec:** [reschedule-a-payment-plan.md](../specs/reschedule-a-payment-plan.md) (approved 20 Dec 2026, all eight owner questions decided as recommended): *What can change*, *How it works* (paid and part-paid rows, blockers, the frozen request, expiry, the approval transaction), *Maker-checker*, *Buyer notice*, *Delinquency, reminders, promise to pay*, *Foreign-currency plans*, *How many reschedules*, *Acceptance criteria*, *Behind the scenes*, *UI copy*, *Screens*.
- **Payments:** [payments-and-collections.md](../specs/payments-and-collections.md) §Reschedule (slice 6, question 16), sharpened by the spec above. Rides `finance`, as payments slices 4 and 5 did. The PRs marked **payments** are the payments builder's (§9).
- **Journeys:** J-SAL-05 (`docs/journeys/04-sales.md`, `draft` → `built`); J-SAL-06 (a waiting reschedule blocks an ending); J-SAL-04 (a rescheduled sale leaves *Overdue buyers*); golden thread step 19. Tests: `apps/web/e2e/sales/reschedule-plan.spec.ts`, `apps/web/e2e/sales/reschedule-plan-click.spec.ts`.
- **Flags:** `finance` (the sheet, the procedures, the approval action) and `sales` (the sale's Activity card). Both `internal`. No catalog change.
- **Branches:** one per PR (§9), stacked, as slice 7.
- **Migrations:** `0086_schedule_reschedules.sql` (generated) + `0087_schedule_reschedules_guards.sql` (custom). Latest on main is `0085_subscription_endings_guards`.
- **Decision records relied on:** 0006 (maker-checker), 0012 (UUID v7, composite keys), 0014 (location filter), 0024 and 0026 (one approvals engine; `whenNoRule`), 0037 (receipt PDFs are snapshots), 0042 (the Sales–payments seam, lock order) as amended by **0053** (a reschedule is a record; rows stay in one version), **0054** (a part-paid row is split by moving its allocation), 0043 (nothing posts), 0045 (buyer-facing outputs carry only the developer's brand), 0051 (a request freezes what approvers see; money moving expires it), 0052 (reminders once per row and stage). **No new decision record** (§10 says why).
- **Design boards:** [ReschedulePlan](../design/claude-design/ReschedulePlan.dc.html), [ReschedulePlanDark](../design/claude-design/ReschedulePlanDark.dc.html), [RescheduleMobile](../design/claude-design/RescheduleMobile.dc.html) (+Dark) (SCREENS row 131, approved; departures in §6); [SubscriptionDetail](../design/claude-design/SubscriptionDetail.dc.html) (row 129: ⋯, waiting banner, the Activity column); [CancelSubscription](../design/claude-design/CancelSubscription.dc.html) (row 132, the new blocker); [Approvals](../design/claude-design/Approvals.dc.html) (+Mobile, the detail pane). No board for *Earlier schedules*, the approval's side-by-side schedules, the statement line or the new-schedule email: all `pattern`.
- **Written:** 20 Dec 2026 by the architect.

## 1. Summary

**The jobs.**
- **Grace (sales manager), after Tunde's call.** SUB-0098 ⋯ (1) → **Reschedule plan** (2). The sheet is filled: 7 months, next due 1 Jan 2027, *Buyer asked for more time*. She types 12 and 1 Feb 2027; the summary reads "Monthly ₦4,200,000.00 → ₦2,450,000.00 · Ends 1 Apr 2027 → 1 Jan 2028 · Balance stays ₦29,400,000.00", worked out in the browser as she types. She writes **Why?** and taps **Send for approval** (3). Toast "Sent to Aisha Bello for approval"; the sale shows "New schedule waiting for approval by Finance". Under a minute.
- **Aisha (finance), from Approvals.** The request (1): balance (stays), monthly and end date old → new, "Overdue now ₦12,600,000.00 · 80 days · cleared by this", "Rescheduled before: never", the reason and **Why?**, *Now* and *New* side by side → **Approve new schedule** (2). Toast "New schedule approved · emailed to Tunde". Tunde leaves *Overdue buyers*; his statement of account, with the new rows and "Schedule revised on 20 Dec 2026. Balance unchanged.", is in his inbox.
- **Olumide (MD), later.** The sale's card reads "Payment plan · 12 months · rescheduled 20 Dec 2026"; **Earlier schedules (1)** shows version 1, struck through with what was paid on each row, who asked, who approved and why.

**Ships:**
- *Shared:* `buildReschedule`, a pure function beside `buildSchedule` (split part rows, carried charges, the spread, rounding, the summary), with property tests.
- *Payments (`finance`):* `schedule_reschedules`; `schedule_rows.reschedule_id` and `.split_from_row_id`; `receipt_allocations.moved_from_allocation_id`; the guard changes (receipt fit skips moved allocations, a charge's live rows add up to its amount, a reschedule is tied to its approved request); the seam writer that voids, inserts and moves; every per-receipt allocation reader skipping moved allocations, enforced by a source test; the statement's current-version rows and revised line; a system send of the statement after approval.
- *Sales:* `sales.schedule.reschedule` (Any: Finance; refuses with no rule or nobody else to approve); the request, its blockers and the frozen payload; the approval's execute with expiry; the ending's new `reschedule_waiting` blocker; the sheet, waiting banner, ⋯ item, ⌘K, *Earlier schedules*, the approval detail's schedules side by side with **Ask again**, and the sale's Activity card (from the SubscriptionDetail board, not built yet).

**Not in this slice** (spec *Out of scope*): interest, fees, penalties, waivers; uneven rows, balloons, quarterly rows, one row moved; changing the deposit or currency; buyer e-sign and reissuing the letter of offer; portal requests and bulk reschedules; offered sales (Extend offer) and construction-linked plans; a rescheduled-arrears report (R2); a maker email on expiry (question 8).

**Codebase facts that shaped this:**
- `schedule_rows_balance` (0074) reads only live rows of the newest version and checks "each charge has exactly one live row for its amount". Rows stay version 1 (0053), so only the charge rule changes (0054).
- `schedule_rows_fixed` (0057) freezes every column but the void stamp (set once) and the version-1 deposit date while offered. Voiding is already allowed at any time; the new columns must be added to the frozen list. `schedule_rows_one_deposit` is unique per version: harmless, because the deposit is always fully paid before a reschedule (blocker 3), so it is never split.
- `receipt_allocations_fit` (0062) sums **every** allocation of a receipt against its amount: a moved allocation would double it. Its per-row sum counts allocations on that row only, so the old (void) row and the new part row each count their own and need no change.
- **Who reads allocations, and how** (grep on main): per row (`schedule_row_id`), so already correct after a move: `money-read.ts` `paidOnRowSql` (money read, ageing, overdue, reminders, the card, receipts' own allocation preview), `finance/home.service.ts` `fellDue`. Per receipt, so wrong after a move: `receipts-read.ts` `receiptDetail` (*Applied to* and the credit line), `receipt-reverse.approvals.ts` `facts().paid` (the reversal request's "Paid" line), `receipt-repeat.ts` `repeatOf().allocated`. Writers only: `receipts.service.ts`, `opening-positions.ts` (insert; delete on Undo). `register-import/statistics.ts` only names the table for ANALYZE. So the spec's list (Finance home, import statistics, opening positions) needs no change there; the three per-receipt readers and the fit trigger do.
- Each receipt's PDF and `receipts.snapshot` are frozen (0037), so they never change.
- The approvals engine: `decide` locks the organization (`FOR NO KEY UPDATE`), then the request, then runs `execute` as the maker. If `execute` throws `StaleError`, the transaction rolls back and a second short one expires the request with the note. The toast is the generic `staleMessage` ("SUB-0098 changed after this was asked, so this request has expired."); the note shows in the inbox as `endedNote`. `requestOrRun` refuses before saving on `whenNoRule: 'refuse'` (`noRuleMessage` uses the catalog's `doing`) and on `whenNoApprover: 'refuse'` (`noApproverMessage`, one sentence for every action).
- `decide`'s handler awaits `runAfterCommit` and returns the `notice` that `execute` produced **before** the email was sent, so "emailed to Tunde" can't reflect the send without a small engine change (§5).
- `ExecuteResult.afterCommit` gets `{ db, mailer, organizationId, requestId }`, with no member and no storage; `discount.approvals.ts` captures the maker's `ctx.storage` in the closure to send a letter. The statement service checks the caller's permission, reads in the member's scope (`subscriptionInScope`) and counts the day's emails from `finance.statement.issued` audit events with `delivery = 'email'`.
- The ending (`modules/sales/ending/`) is the model: `blockers.ts` (pure `blockersFrom` + `endFacts`), `end.ts` (request under locks, `expectedReceived`), `apply-ending.ts` (lock, `recheck` with `StaleError` notes, write, audit with `approvalMetadata`), `end.approvals.ts`, `ending-read.ts` (`pendingApprovals` for the banner). `subscriptions.version` is also bumped by Allocate and Reissue, so it can't be the "schedule version" a waiting request compares; the reschedule count is.
- `register-import/undo.ts` refuses "rescheduled" with `r.version > 1`, which can never be true now (0053).
- The subscription page has no Activity card; the SubscriptionDetail board has one. `features/sales/activity-card.tsx` and `unit-activity.service.ts` are the pattern.
- **Home's first load is 199.8 of 200 KB** (`pnpm --filter @vento/web bundle:check`, run in CI, `apps/web/scripts/bundle-check.mjs`). `features/subscriptions/`, `features/sales/`, `features/finance/` and `packages/shared/src/payments/` are on its FORBIDDEN list, so nothing this slice adds there can reach Home's first load without failing CI.
- Each e2e file builds its own organization (`fixtureOption`, `apps/api/src/test/e2e-fixtures.ts` `createAllocationsFixture`), so rescheduling Tunde in one e2e file doesn't affect the J-SAL-04 and J-SAL-06 files.

## 2. Domain model

**Reschedule** (`schedule_reschedules`, new, owned by Payments, written in Sales' approval). One row per approved reschedule. Never changed or deleted. It belongs to the subscription's company (`entity_id`).
- `from_version` and `to_version` = `from_version + 1`. The schedule as sold is version 1; the first reschedule makes version 2. The version is shown on screen only; stored rows stay version 1 (0053).
- Inputs: `months` (1–60), `next_due_on`, `reason` (`more_time`, `catching_up`, `other`), `note` (the **Why?**, 3–500 characters).
- Money as it stood when asked (frozen): `currency`, `received`, `balance`, `amount_ngn` (the approval amount) and `fx_rate` for a foreign plan.
- What it replaced: `replaced_months` and `replaced_first_due_on`, for "Version 1 · 24 monthly instalments from 14 Jan 2027".
- Who: `requested_by_user_id`, `approval_request_id` (NOT NULL: the action refuses with no rule or no approver), `approved_by` (jsonb, step order).
- `rows_before` (every live row at approval: label, due date, amount, paid, status, part) and `rows_after` (the new rows exactly as approved), both jsonb.

**Request lifecycle** (the engine's states; nothing on the sale changes until the last approval):
```
(active sale, no blocker) ──Send for approval──▶ pending ──last approval, re-check passes──▶ approved → reschedule record, rows void + inserted
                                                    ├─ Reject (comment) ─────────▶ rejected  (sale unchanged)
                                                    ├─ Cancel request (maker) ───▶ cancelled (sale unchanged)
                                                    ├─ Approve, re-check fails ──▶ expired   (StaleError note; sale unchanged)
                                                    └─ 7 days ───────────────────▶ expired   (engine timeout)
expired ──Ask again──▶ the sheet, filled with the expired request's inputs (a new request)
```

**Schedule rows after approval** (one stored version, 0053):
```
live, paid in full          → unchanged (any date, paid ahead included)
live, unpaid                → void (`rescheduled`)
live, part paid             → void (`rescheduled`) + a new paid "part" row (same kind, number, charge, label, due date; amount = what was paid; split_from_row_id → the old row)
                               + its counted allocations moved to the part row (one moved allocation per receipt)
unpaid charge (or its rest) → a new charge row: with the deposit → next due date; with the last instalment → the new last date
the instalment spread       → N new instalments from next due date, numbered on from the highest live instalment number
```

**Money maths** (decimal.js; the plan's currency; rounding at named places only):
- `lines` = the sale's live rows with `paid` (counted allocations: receipts not reversed, held cash counts).
- `balance` = Σ (amount − paid) over live rows = `subscriptionMoney.balance` when `credit = 0`. The server refuses if credit > 0, or if Σ ≠ the money read's balance.
- `carried` = the unpaid charges, each carried whole as its own row.
- `spread` = balance − Σ carried (> 0; question 1 covers 0).
- `regular` = spread ÷ months, rounded **up** to the whole unit (`ROUND_CEIL`, 0 dp); `last` = spread − regular × (months − 1); refused when `last ≤ 0` ("40 instalments are too small to round. Use fewer months."); one month: the whole spread.
- Due dates: `addMonthsKeepDay(nextDueOn, k)`, so 31 Jan → 28 Feb → 31 Mar, never drifting. Weekends and holidays never move a date.
- Totals: Σ new instalments = spread; Σ new rows (no part rows) = balance; Σ live rows after = contract total (price + charges), unchanged to the kobo or cent; each charge's live rows = its amount.
- Approval amount (₦): NGN plans = balance; foreign plans = balance × `subscriptions.fx_rate`, rounded half up to the kobo (`displayAmountNgn`; decimal.js `ROUND_HALF_UP`). Chidi: £19,600.00 × 1,960 = ₦38,416,000.00. Display only; no rate is typed or fetched.

**Defaults** (pure, from the lines and Lagos today):
- `months` = the count of unpaid and part-paid instalment rows (Tunde: 7).
- `nextDueOn` = the plan's day (the first instalment row's day, counted from that date so month-ends hold), at the first such date after today (Tunde: 1 Jan 2027).
- `reason` = `more_time`.
- `startNumber` = highest instalment number among rows that stay (paid and part rows) + 1 (Tunde 6, Adaeze 4, Chidi 5).
- Bounds: `today ≤ nextDueOn ≤ addMonthsKeepDay(today, 12)`.
- `oldMonthly` = the full amount of the earliest unpaid or part-paid instalment; `oldEndsOn` = the last live instalment's date.

**Invariants** (database and service):
- One pending request per sale (engine, per action) and never beside a waiting ending (service, both ways, under the subscription lock).
- A reschedule is written only on an active sale, by its own request's last approval: the action, subject, maker, inputs and digest match; the received figure equals counted receipts; no held cash; `from_version` = existing reschedules + 1; frozen afterwards.
- A row with `reschedule_id` is written only in its reschedule's transaction, on an active sale. A part row matches its source row (kind, number, charge, label, due date) with a smaller amount, and its source is void `rescheduled`.
- A row is voided `rescheduled` only in a transaction that writes a reschedule for its sale.
- A moved allocation names an allocation of the same receipt, subscription, currency and amount; that receipt isn't reversed; the source row is void `rescheduled`; the target row is the source's part row. Each allocation moves at most once (unique). It is insert-only, like every allocation.
- A receipt's allocations, minus those moved away, fit its amount.
- Each charge's live rows add up to its amount; the live rows add up to the contract total (unchanged rule).
- Rows voided `rescheduled` are never shown as the current schedule (card, statement) and never reminded (they aren't live).

**Lock order** (0042 as amended; how deadlock is avoided):
- *Send (request):* the subscription `FOR UPDATE` (through `subscriptionScope`), then reads, then the `approval_requests` insert. No project, unit or buyer lock, because a request writes none of them.
- *Approve (execute inside `decide`):* organization (`NO KEY UPDATE`) → request (`FOR UPDATE`) → subscription (`FOR UPDATE`) → the sale's live schedule rows (`FOR NO KEY UPDATE`, by position) → receipts (`KEY SHARE`, taken implicitly by the moved allocations' foreign key) → inserts.
- *Why it can't deadlock:*
  - Receipts, held-cash clearing and reversals all take the subscription before they touch receipts or allocations (`lockForMoney`; the reversal's execute locks the subscription, then the receipt `FOR UPDATE`).
  - Endings take project → contact (KEY SHARE) → subscription.
  - KYC verify takes buyer → subscription; the reschedule never locks a buyer or a unit.
  - Every path meets at the subscription before anything the reschedule locks after it. Decides in one organization queue on the organization row. Receipts take only `KEY SHARE` on it, which `NO KEY UPDATE` allows.
  - Rows are locked `FOR NO KEY UPDATE`, not `FOR UPDATE`, so the reminder job's `KEY SHARE` (its row foreign key) isn't blocked. The job holds the subscription's `KEY SHARE` before the rows, and the reschedule waits on the subscription first.
- *A receipt racing an approval:* whichever locks the subscription first wins. Receipt first: execute reads a new received figure, raises `StaleError`, and the request expires. Execute first: the receipt waits, then reads the new rows and allocates against them. If its sheet was open on the old rows, its existing `allocation_changed` digest refuses it and the sheet refreshes.

## 3. Database

### `0086_schedule_reschedules.sql` (generated, PR 2)
- Enum `reschedule_reason` (`more_time`, `catching_up`, `other`).
- **`schedule_reschedules`** (`apps/api/src/db/schema/schedule-reschedules.ts`):
  - Columns: `id uuid default uuidv7()`, `organization_id`, `entity_id`, `subscription_id`, `from_version smallint`, `to_version smallint`, `months smallint`, `next_due_on date`, `reason reschedule_reason`, `note text`, `currency char(3)`, `received numeric(14,2)`, `balance numeric(14,2)`, `amount_ngn numeric(14,2)`, `fx_rate numeric(18,6) null`, `replaced_months smallint`, `replaced_first_due_on date null`, `rows_before jsonb`, `rows_after jsonb`, `requested_by_user_id uuid`, `approval_request_id uuid not null`, `approved_by jsonb not null`, timestamps.
  - Keys: `unique (organization_id, id)`; `unique (organization_id, id, subscription_id)` (rows point here with their sale); FK `(organization_id, subscription_id, entity_id) → subscriptions`; FK `(organization_id, approval_request_id) → approval_requests (organization_id, id)`; FK `requested_by_user_id → users`.
  - Indexes: unique `(subscription_id, to_version)`; unique `(approval_request_id)`; `(organization_id, subscription_id, created_at desc)` (history, header); `(requested_by_user_id)`.
  - Checks: `months between 1 and 60`; `from_version >= 1 and to_version = from_version + 1`; `char_length(note) between 3 and 500`; `balance > 0`, `received >= 0`, `amount_ngn > 0`; `currency in ('NGN','USD','GBP','EUR')`; `(currency = 'NGN') = (fx_rate is null)`; `currency <> 'NGN' or amount_ngn = balance`; `jsonb_typeof(rows_before) = 'array' and jsonb_typeof(rows_after) = 'array'`; `jsonb_typeof(approved_by) = 'array'`.
- **`schedule_rows`** gains `reschedule_id uuid null` and `split_from_row_id uuid null`:
  - FK `(organization_id, reschedule_id, subscription_id) → schedule_reschedules (organization_id, id, subscription_id)`.
  - FK `(organization_id, split_from_row_id, subscription_id) → schedule_rows (organization_id, id, subscription_id)` (the existing `schedule_rows_org_id_subscription_unique`).
  - Check `split_from_row_id is null or reschedule_id is not null`.
  - Partial indexes `(reschedule_id) where reschedule_id is not null`, `(split_from_row_id) where split_from_row_id is not null`.
  - The doc comment on `version` changes to "always 1: a reschedule is a record (0053)".
- **`receipt_allocations`** gains `moved_from_allocation_id uuid null`: FK `(organization_id, moved_from_allocation_id) → receipt_allocations (organization_id, id)`; unique index `receipt_allocations_moved_from_unique (moved_from_allocation_id) where moved_from_allocation_id is not null`. In Drizzle these self-references are `foreignKey` with `(): AnyPgColumn`.
- *Safety:* new table; nullable columns with no default (metadata only); the FKs validate over all-null columns (quick, a brief `SHARE ROW EXCLUSIVE` lock). The new indexes are built plainly, not `CONCURRENTLY`: the tables are pilot-sized and every flag is `internal`. Read the generated SQL for accidental drops (the self-references).

### `0087_schedule_reschedules_guards.sql` (custom, PR 2; every function pins `search_path`, raises `check_violation` with its CONSTRAINT name; enums compared as text, as 0062)
1. **`receipt_allocations_fit()` replaced.** The receipt check sums only allocations not moved away: `where a.receipt_id = NEW.receipt_id and not exists (select 1 from receipt_allocations m where m.organization_id = a.organization_id and m.moved_from_allocation_id = a.id)`. The row check (counted allocations on the row ≤ its amount) and "a void row takes no money" are unchanged.
2. **`receipt_allocations_moved()`**, BEFORE INSERT `for each row when (NEW.moved_from_allocation_id is not null)`: refuses unless the source has the same `receipt_id`, `subscription_id`, `currency` and `amount`; its receipt's status isn't `reversed`; its row is voided with `void_reason = 'rescheduled'`; and `NEW.schedule_row_id` is a row whose `split_from_row_id` = the source's `schedule_row_id`. CONSTRAINT `receipt_allocations_moved`. Updates and deletes are already refused (`payments_append_only`, `payments_history_kept`).
3. **`schedule_rows_balance()` replaced** (0074's body, newest-version logic kept). The charge rule becomes: for each charge of the sale, `count(live rows of the newest version for the charge) >= 1 and sum(amount) = c.amount`, else "a charge's live rows must add up to its amount". The total rule and the foreign-charge rule are unchanged.
4. **`schedule_rows_fixed()` replaced.** Adds `reschedule_id` and `split_from_row_id` to the frozen list. Setting the void stamp with `void_reason = 'rescheduled'` needs `exists (select 1 from schedule_reschedules r where r.subscription_id = NEW.subscription_id and r.created_at = now())`: the reschedule written in this transaction (`now()` is the transaction's start time), and the sale `active`.
5. **`schedule_rows_rescheduled()`**, BEFORE INSERT when `NEW.reschedule_id is not null`: the reschedule was written in this transaction (`created_at = now()`), the sale is `active`, and `NEW.version` is the sale's newest version. With `split_from_row_id`, the source has the same kind, `instalment_number`, `subscription_charge_id`, `label` and `due_on`, `NEW.amount < source.amount`, and the source is void `rescheduled`. CONSTRAINT `schedule_rows_rescheduled`.
6. **`schedule_reschedules_flow()`**, BEFORE INSERT OR UPDATE OR DELETE (the 0085 pattern):
   - The sale is `active`. `from_version` = existing reschedules of the sale + 1. `received` = counted receipts (`status <> 'reversed'`). No `held` receipt on the sale. `next_due_on` ≥ Lagos today.
   - `approval_request_id` names a request with `action_key = 'sales.schedule.reschedule'`, `subject_type = 'subscription'`, `subject_id = NEW.subscription_id`, `status = 'pending'`, `current_step = step_count`, an `approve` decision at `step_count`, and `maker_user_id = NEW.requested_by_user_id`.
   - Its `payload->>'fromVersion'`, `->'inputs'->>'months'`, `->'inputs'->>'nextDueOn'` and `->'money'->>'received'` equal the record's.
   - UPDATE: only `updated_at` may move. DELETE refused. TRUNCATE refused (`sales_no_truncate`).
7. **`schedule_reschedules_rows`**, a deferred constraint trigger AFTER INSERT on `schedule_reschedules`. At commit, the rows carrying its id number `jsonb_array_length(rows_after)`, and those without `split_from_row_id` sum to `balance`.
8. **Default rule for existing organizations** (0085's single statement): *Reschedule a payment plan*, any amount, one step, Finance (system role `finance`), all companies, created by the first active owner member, with its `approval_rule.created` audit event (`'migration', '0087_schedule_reschedules_guards'`). Idempotent (`where not exists` a rule for the key). Like 0085, every organization with an active owner gets it: availability is resolved at run time from plans and stages, and an organization that gains `finance` later then has its rule. New organizations get it from `seedDefaultRules` (the catalog). Until PR 3 adds the catalog key, `loadRules` and the rules page skip it (`isApprovalActionKey`).
- **Not changed:** `receipts_reversal_recorded`, `payments_history_kept` (Undo deletes opening allocations, but Undo is refused once rescheduled), `subscription_endings_flow` (a waiting reschedule blocks an ending in the service and the ending's re-check; no money changes hands).
- **Tests** (`modules/payments/reschedule/reschedule.guards.test.ts`): every guard refuses with its name (a second moved allocation from the same source; moving a reversed receipt's allocation; a moved allocation onto a row that isn't the part row; voiding `rescheduled` without a reschedule; a part row with a changed label or larger amount; a reschedule without its approved request, with held cash, on a non-active sale, with a wrong `from_version`; updating or deleting a reschedule; a reschedule whose rows don't match `rows_after` fails at commit; a charge whose live rows fall short fails at commit). The old fit rule still refuses an over-allocated receipt.

## 4. Contract

**Shared (`packages/shared`):**
- `payments/reschedule-schema.ts`:
  - `rescheduleLine`: a live row as the function needs it. `{ id, position, kind, instalmentNumber, chargeId, chargeDue: 'with_deposit' | 'with_last_instalment' | null, label, dueOn, amount, paid }`.
  - `rescheduleInputs`: `{ months: int 1–60 ("Pick 1 to 60 months."), nextDueOn: isoDate }`.
  - `rescheduleRow`: `{ kind, instalmentNumber, chargeId, splitFromRowId, label, dueOn, amount, currency, amountNgn | null, part: boolean }`.
  - `rescheduleTotals`: `{ balance, spread, carried, paidKept, months, startNumber, regular, last, firstDueOn, lastDueOn, oldMonthly, oldEndsOn, overdueMoving: { amount, since } | null, partRows: { label, paid, rest }[], movedCharges: { label, amount, dueOn, with }[] }`.
  - `rescheduleResult`: `{ rows, totals | null, errors: { field: 'months' | 'nextDueOn', message }[], digest }`.
- `payments/reschedule.ts` (pure, decimal.js; beside `schedule.ts`):
  - `buildReschedule({ lines, currency, ngnRate, months, nextDueOn, today }): RescheduleResult`. Field errors: "Pick 1 to 60 months.", "Pick today or a later date.", "Pick a date by {today + 12 months}.", "{n} instalments are too small to round. Use fewer months.".
  - `rescheduleDefaults(lines, today)`.
  - `rescheduleDigest(rows)`: JSON per row of `[kind, instalmentNumber, chargeId, splitFromRowId, label, dueOn, amount, currency]`, as `scheduleDigest`.
  - Rows come out in order: part rows (by source position), with-deposit charges, instalments, with-last charges. The server adds the position offset.
- `payments/money-schema.ts`: `scheduleLine` gains `part: boolean` and `voidReason: 'lapsed' | 'ended' | 'rescheduled' | null` (additive). `currentScheduleLines(lines)` drops `voidReason === 'rescheduled'`.
- `payments/statement-schema.ts`: `revisedOn: isoDate | null`; schedule line `part: boolean` (the PDF prints "Instalment 3 (part)").
- `sales/reschedule-schema.ts`:
  - `RESCHEDULE_REASONS` with labels (*Buyer asked for more time*, *Catching up on overdue payments*, *Other*).
  - `RESCHEDULE_BLOCKERS` = `not_active`, `nothing_left`, `only_charges_left` (question 1), `deposit_unpaid`, `cash_held`, `reversal_waiting`, `end_waiting`, `reschedule_waiting`; `rescheduleBlocker` `{ reason, message, receiptId | null, requestId | null }`.
  - `startRescheduleInput { subscriptionId, again?: requestId }` → `rescheduleStart`: `{ subscription { id, number, buyerName, unitNumber, projectName, planMonths, contractTotal, version }, currency, rate { rate, source, date } | null, today, received, balance, credit, lines: rescheduleLine[], defaults { months, nextDueOn, reason }, again { months, nextDueOn, reason, note } | null, before { count, lastOn } , blockers }`.
  - `requestRescheduleInput { subscriptionId, expectedVersion, expectedReceived, months, nextDueOn, reason, note (3–500, "Say why, for the approvers."), digest }` → `{ requestId, notice, subscription: subscriptionDetail }`.
  - `rescheduleHistory { items: { version, months, firstDueOn | null, replacedOn, askedBy, approvedBy[], reason, note, rows: { label, dueOn, amount, paid, part }[] }[] }`.
  - `rescheduleRequestView { status, subscriptionId, inputs, reason, note, now: rows[], new: rescheduleRow[], totals, currency, rate }`.
  - `pendingReschedule { requestId, waitingFor, requestedAt, isOwn }`.
  - `RESCHEDULE_WORDS` (every sentence in the spec's *UI copy*: blockers, refusals, routing, expiry notes, statement line, toasts).
- `sales/ending-schema.ts`: `END_BLOCKERS` gains `reschedule_waiting`.
- `sales/subscriptions-schema.ts` (additive): `subscriptionDetail.pendingReschedule | null`; `.rescheduled { count, lastOn } | null`; `can.reschedule`; `schedule` holds `currentScheduleLines` only.
- `sales/activity-schema.ts` (or the units' activity shape, reused): `subscriptionActivityInput { id, page, pageSize }` → `paginated(activityItem)`.
- `approvals/catalog.ts`: `'sales.schedule.reschedule'`: `module: 'sales'`, `feature: 'finance'`, `label: 'Reschedule a payment plan'`, `doing: 'Rescheduling a payment plan'`, `chip: 'Reschedules'`, `hasAmount: true`, `irreversible: false`, `whenNoApprover: 'refuse'`, `whenNoRule: 'refuse'`, `extraCondition: 'Not whoever asked for it'`, `rulesFrom: null`, `approveLabel: () => 'Approve new schedule'`, `defaults: [{ minAmount: null, steps: [['finance']] }]`.
- `approvals/schema.ts`: `approvalSubjectRef` gains `{ kind: 'reschedule', subscriptionId }` (the detail mounts the side-by-side schedules).
- `audit/actions.ts`, `labels.ts`: `sales.schedule.reschedule_requested`, `sales.schedule.rescheduled` (with `paymentsWhat` describers); `sales.schedule.voided`'s describer reads reason `rescheduled`; `finance.statement.issued` metadata gains `reason: 'rescheduled'` and `delivery: 'email'`.

**Procedures** (all on `forFeature(...)`; every id through `subscriptionScope`, so outside the member's company or project limits, or in another organization, it is NOT_FOUND):

| Procedure | Feature | Input → output | Errors |
|---|---|---|---|
| `sales.reschedules.start` | finance | `startRescheduleInput` → `rescheduleStart` | NOT_FOUND (sale, or `again` request not of this sale) |
| `sales.reschedules.request` | finance | `requestRescheduleInput` → result | NOT_FOUND; CONFLICT each blocker reason with its sentence; `stale` (version); `schedule_changed` ("A payment landed on SUB-0098 while you were here. Check the new schedule and send for approval."); `money_mismatch` ("This sale's money doesn't add up. Ask Finance to check its receipts."); `approval_pending` (engine: a reschedule already waiting); `no_rule`, `no_approver` (engine); BAD_REQUEST `months`, `next_due_on`, `too_small` (the function's words), `reason_required` |
| `sales.reschedules.history` | finance | `{ subscriptionId }` → `rescheduleHistory` | NOT_FOUND |
| `sales.reschedules.requestView` | finance | `{ requestId }` → `rescheduleRequestView` | NOT_FOUND (another organization's request, another action, or a sale outside scope) |
| `sales.subscriptions.activity` | sales | `subscriptionActivityInput` → paginated | NOT_FOUND |
| `approvals.cancel` (existing) | – | Cancel request | engine's |
| `sales.subscriptions.endQuote` / `.end` (existing) | sales | blockers gain `reschedule_waiting` ("A new schedule is waiting for approval on SUB-0098. Decide it first.") | CONFLICT `reschedule_waiting` |

Rate limits as the ending: `start` 60 a minute and `request` 20 a minute per person.

**Seams** (decision 0042; the boundary test holds):
- *Payments gives* (`modules/payments/seam.ts`, built by **payments**):
  - `rescheduleFacts(tx, ctx, sub, today)`: lines with `paid` and `chargeDue`, the counted allocations of each part-paid row (`{ allocationId, receiptId, amount }`), `receiptSet` (sorted ids and statuses of counted receipts, hashed), `revisions { count, lastOn }`.
  - `applyRescheduleRows(tx, seam, sub, { rescheduleId, rows, voidIds, moves })`: voids, inserts with positions from `max(position) + 1`, moves allocations; audits `sales.schedule.voided` (reason `rescheduled`, rows); returns counts.
  - `emailStatementAsSystem(deps, sale, today, reason)` (§5).
  - The existing `subscriptionMoney`, `heldCashOn`, `reversalWaitingOn`.
- *Sales gives:* nothing new. Payments' reversal flow needs no reschedule check: an approved reversal expires a waiting reschedule when someone next approves it.

## 5. Services

**Payments (built by `payments`):**
- `modules/payments/reschedule/facts.ts` `rescheduleFacts`. One query for the live rows with `paidOnRowSql`, left-joined to `subscription_charges.due`. One for the part-paid rows' counted allocations, `not moved away`, by `receipt_id`. One for the counted receipt set. One for the revisions (`schedule_reschedules` count and newest `created_at`, Lagos day). All under the caller's lock.
- `modules/payments/reschedule/apply-rows.ts` `applyRescheduleRows`:
  - Locks the sale's live rows `FOR NO KEY UPDATE` (position order).
  - Updates `void_reason = 'rescheduled'` for exactly `voidIds` (refuses if any isn't live, which can't happen under the lock).
  - Inserts `rows` in chunks (`eachChunk`) at `version` = the newest, positions `max + 1…`, with `reschedule_id`, `split_from_row_id`, `subscription_charge_id`.
  - Inserts one `receipt_allocations` row per move (`moved_from_allocation_id`, the part row's new id, the same receipt, amount and currency).
  - Audits `sales.schedule.voided`. Does not call `onMoneyChanged` (Sales does).
- `modules/payments/allocations-sql.ts` (new, the single place):
  - `notMovedSql(alias: SQL): SQL<boolean>` = `not exists (select 1 from receipt_allocations m where m.organization_id = ${alias}.organization_id and m.moved_from_allocation_id = ${alias}.id)`.
  - `allocationNotMoved()`, the same for the query builder on `receiptAllocations`.
  - Comment: "Per-receipt reads use this; per-row reads don't need it (a moved allocation sits on the part row, its source on the void row)."
- Readers changed (PR 2): `receipts-read.ts` `receiptDetail` (`applied` adds `allocationNotMoved()`, so *Applied to* lists "Instalment 3" once and the credit line holds), `receipt-reverse.approvals.ts` `facts().paid` (`and ${notMovedSql(sql\`a\`)}`), `receipt-repeat.ts` `repeatOf().allocated` (same).
- `modules/payments/money-read.ts`: `rowsWithPaidSql` selects `r.split_from_row_id is not null as part` and `r.void_reason::text`. `lineOf` maps `part` and `voidReason`. No new join; the plan is unchanged.
- `modules/payments/statement/statement-snapshot.ts`:
  - Lines through `currentScheduleLines`; `part` on each line.
  - `revisedOn` = the newest reschedule's Lagos day, from `rescheduleFacts().revisions`, or null.
  - A `loadStatementForSystem(db, org: { id, name }, subscriptionId, today)` sibling of `loadStatement` that skips `subscriptionInScope` (the id comes from the approved reschedule, never from input) and keeps `consistentRead`.
- `documents/pdf/statement.tsx`: one line under the summary, "Schedule revised on 20 Dec 2026. Balance unchanged.", when `revisedOn`; "(part)" after a part row's label. `page-numbers.test.ts` unchanged (same document).
- `modules/payments/statement/system-send.ts` `emailStatementAsSystem({ db, mailer, storage, org, requestId }, sale, today)`:
  - No caller permission check; no request context.
  - Draws as at today with the new-schedule email (below).
  - Sends to the buyer only.
  - Audits `finance.statement.issued` with actor System and metadata `{ asAt, delivery: 'email', reason: 'rescheduled', approvalRequestId, entityId, projectId }`.
  - Returns `'sent' | 'failed' | 'no_email'`. Never throws.
- `statement.service.ts` `emailedToday`: adds `and coalesce(metadata->>'reason', '') <> 'rescheduled'`, so the system send never uses the buyer's 3-a-day limit.
- `email/templates/new-schedule.ts`:
  - Subject "{brand short name}: your new payment schedule for Unit C-09".
  - Lines from the spec (NGN and diaspora variants from the snapshot's currency and payment instructions); the statement PDF attached.
  - From the company's name, reply-to the brand's email; footer "We will never ask you to pay into a new account by email." Tag `reschedule` (added to the mailer's tags).
  - Test: no AML words, no Vento mark.
- `email/templates/reschedule-not-emailed.ts`: to the maker, "The new schedule wasn't emailed to Adaeze. Email the statement from the sale." / "Adaeze has no email. Share the statement from the sale.".

**Sales (built by backend):**
- `modules/sales/reschedule/blockers.ts`:
  - `rescheduleBlockersFrom(facts)`, pure, in the spec's order: `not_active`, `nothing_left`, `only_charges_left` (question 1), `deposit_unpaid`, `cash_held` (held amount and first RCT, **Open receipt**), `reversal_waiting` (RCT, **Open Approvals**), `end_waiting` ("A default is waiting…" / "A cancellation…"), `reschedule_waiting`.
  - `rescheduleFactsFor(db, ctx, sub, money, ownRequestId)` reuses `endFacts`' queries (`heldCashOn`, the reversal query, `pendingRequestId` for both actions).
- `modules/sales/reschedule/start.ts` `startReschedule(ctx, input, today)`:
  - Scope check, then a lock-free read of the money, facts and blockers, and the defaults.
  - With `again`, the expired request's inputs: the request must be this sale's `sales.schedule.reschedule` and must not be pending.
  - `before` = the revision count and last date.
- `modules/sales/reschedule/request.ts` `requestReschedule(ctx, input, today)`, one transaction:
  1. `lockSubscription` (scope; NOT_FOUND).
  2. `expectedVersion` (`stale`).
  3. Money read, `rescheduleFacts`, blockers; the first blocker becomes CONFLICT.
  4. `credit > 0`, or Σ(amount − paid) ≠ `money.balance`: CONFLICT `money_mismatch`, and `logger.error('Reschedule money mismatch', { organizationId, subscriptionId })`. That is the spec's "audited as an error"; the audit trail records changes, not refusals.
  5. `buildReschedule` on the stored lines with the input; field errors become BAD_REQUEST. If `digest` or `expectedReceived` differ: CONFLICT `schedule_changed`.
  6. Payload (frozen; `reschedulePayload`, zod): `{ subscriptionId, fromVersion, requestedOn: today, inputs { months, nextDueOn, reason }, note, money { received, receiptSet, balance, credit }, before: lines (with paid and status), after: rows, moves: { allocationId, receiptId, amount, sourceRowId }[], voidIds, digest, facts { oldMonthly, newMonthly, oldEndsOn, newEndsOn, overdue { amount, days } | null, revisions { count, lastOn }, replaced { months, firstDueOn } }, amount { value: balance, currency, ngnValue } }`.
  7. `requestOrRun(tx, ctx, reschedulePlugin, { payload, reason: note })`. Both `when*` settings refuse, so it never runs at once (asserted).
  8. Audit `sales.schedule.reschedule_requested` (subscription; from version, balance, currency, amount in ₦ and the rate, months, next due date, reason, the request id; the **Why?** stays on the request, never the buyer's details).
  9. Return the notice and the approvers' emails (router sends them after commit).
  - The payload is up to ~130 rows (~20 KB jsonb). The approvals list reads the summary, not the payload.
- `modules/sales/reschedule/apply-reschedule.ts` `applyReschedule(tx, ctx, p, meta, today = lagosTodayIso())`, the plug-in's `execute`, as the maker:
  1. `lockSubscription`.
  2. **Re-check** (each failure is `StaleError` with a note the inbox and Activity show):
     - Status `active`: else "SUB-0098 isn't active any more."; fully paid by a receipt reads as the money note below.
     - Revisions count = `p.fromVersion − 1`: else "The schedule changed after this was asked. Ask again.".
     - `received` and `receiptSet` equal the frozen ones: else "A payment landed after this was asked. Ask again." This covers any receipt (held cash and Paystack included) and an approved reversal.
     - Blockers again, own request excluded: their sentences.
     - `p.inputs.nextDueOn ≥ today`: else "The new schedule starts on 1 Feb 2027, which has passed. Ask again with a later date.".
     - `buildReschedule(current lines, p.inputs, p.requestedOn).digest === p.digest`: else the money note.
  3. Insert `schedule_reschedules` from the payload (rows before and after, approvers from `meta`).
  4. `applyRescheduleRows` (seam), with `p.voidIds`, `p.after` and `p.moves`.
  5. `subscriptions.version + 1` (open sheets on the old schedule go stale).
  6. `onMoneyChanged(tx, seam, [sub.id], today)` (nothing moves; the seam rule).
  7. Audit `sales.schedule.rescheduled`: `before { version, regular, endsOn }`, `after { version, months, regular, last, firstDueOn, lastDueOn }`, metadata `{ rescheduleId, rowsVoided, rowsAdded, partRows, carriedCharges, balanceBefore, balanceAfter (equal), currency, entityId, projectId, ...approvalMetadata(meta) }`.
  8. Return:
     - `notice`: "New schedule approved · emailed to Tunde" (the after-commit step replaces it on a failure); "New schedule approved · Adaeze has no email. Share the statement from the sale." when the buyer has no email.
     - `emails`: the maker's no-email notice, if any.
     - `afterCommit`: `emailStatementAsSystem` with `ctx.storage` and the organization captured. On `failed`, the maker's not-emailed notice and the replacement notice "New schedule approved · not emailed to Tunde. Email the statement from the sale.".
- `modules/sales/reschedule/reschedule.approvals.ts` `reschedulePlugin`:
  - `key: 'sales.schedule.reschedule'`; `permission: { module: 'sales', action: 'edit' }`; `payload: reschedulePayload`; `subject` = the subscription.
  - `describe`:
    - Title "Reschedule SUB-0098"; record link `/sales/subscriptions/{id}`; `recordLabel` "SUB-0098".
    - `amount { value: balance, currency, ngnValue }`; `actionLabel: 'Approve new schedule'`; `subjectRef { kind: 'reschedule', subscriptionId }`.
    - Changes: Buyer · Unit (with project and SUB) · Company · Balance "₦29,400,000.00 · stays the same" · Monthly (before → after) · Ends (before → after) · Overdue now "₦12,600,000.00 · 80 days · cleared by this" (or "None") · Rescheduled before ("never" / "once, on 22 Mar 2027" / "2 times, last on …") · Reason · Part rows (when any: "Instalment 3: ₦1,000,000.00 paid stays") · Charges moved (when any) · Interest and charges "None added".
  - `excluded`: `[]` (the engine keeps the maker out).
  - `execute` → `applyReschedule`. `appliesTo` → the sale's company and project.
  - Registered in `approvals/registry.ts`.
- `modules/sales/reschedule/reschedule-read.ts`:
  - `pendingRescheduleOf` (`pendingApprovals`, as `ending-read.ts`).
  - `rescheduleHistory` (records newest first, users' names, rows from `rows_before`).
  - `rescheduleRequestView` (the payload of a request of this action, its sale in scope; `sales.view` or `finance.view`, checked in the service as statements do).
- `modules/sales/ending/blockers.ts`: `endFacts` adds `pendingRequestId(…, 'sales.schedule.reschedule', subject)`; `blockersFrom` pushes `reschedule_waiting` last. `apply-ending.ts`'s re-check picks it up unchanged.
- `modules/sales/subscriptions-read.ts`:
  - `schedule: currentScheduleLines(...)`, `pendingReschedule`, `rescheduled`.
  - `can.reschedule = sales.edit && features.has('finance') && status === 'active' && !pendingReschedule && !pendingEnd && money.balance > 0`. Blockers 3–6 show in the sheet, not as a hidden item, as the spec asks.
- `modules/sales/subscription-activity.service.ts` (new, as `unit-activity.service.ts`): audit events targeting the subscription, newest first, paged, on `audit_events_org_target_idx`. It hides `approval.requested` and `approval.approved` for `sales.schedule.reschedule` and `sales.subscription.end`, whose own events say it better. It keeps `approval.cancelled`, `.rejected` and `.expired`, with the expiry note and `actionKey` so the web can offer **Ask again**.
- `modules/sales/register-import/undo.ts`: `rescheduled` = `exists (select 1 from schedule_reschedules …)` (0053).
- **Engine (small, PR 4):** `afterCommit` may return `{ notice: string }`; `runAfterCommit` returns it and `approvals.router.ts` `decide` answers with it in place of `result.notice`. Tested in `engine.test.ts`. Every other plug-in returns nothing and is unaffected.

**Router:** `sales.router.ts` mounts `reschedules.start`, `.request` (emails after commit with `sendAll`), `.history`, `.requestView` and `subscriptions.activity`. New ids go into `src/test/isolation.test.ts` and `permissions-matrix.test.ts`.

**Performance:** the start read and the request touch one sale (a handful of queries, about 10 ms locally). The money read keeps its plan (two more columns from the same row). Per-receipt reads add one `not exists` on the unique moved-from index. The fit trigger adds the same per allocation: PR 2 reruns the 2,000-sale register import perf test and must stay within its budget. Approve now includes the statement render and send after commit (under 1.5 s for a 60-row statement, the slice 7 budget), as the discount's letter already does.

## 6. Permissions, UI and copy

| Procedure / action | Needs | Default roles |
|---|---|---|
| `reschedules.start`, `.request` | `sales.edit` with access to the sale's company and project; `finance` available | Owner, Admin, Sales |
| Approve `sales.schedule.reschedule` | `sales.approve`, named in the rule's step, covering the company and project, never the maker | Finance (default rule Any: Finance); Owner and Admin if a rule names them |
| Cancel request | the maker (engine) | – |
| `reschedules.history`, `.requestView` | `sales.view` or `finance.view`, with access | Owner, Admin, Sales, Finance, Land & legal, PM, Facility, Viewer |
| `subscriptions.activity` | `sales.view` with access | as view (question 2) |
| **Ask again** | as `.start` | Owner, Admin, Sales (question 3) |
| Statement system send | none (system, after an approved request) | – |

Server-side in middleware (`requirePermission`); the "or" pairs in the services. `finance` off: procedures, ⋯ item, ⌘K entry and the approval action are absent (NOT_FOUND; the engine's `actionAvailable`). Refusal words: "Only people who edit sales can ask to reschedule a plan.".

**Screens** (SCREENS rows; design status in brackets):
- **Reschedule plan sheet** (row 131 [ReschedulePlan, RescheduleMobile, approved]): `?sheet=reschedule` (and `&again=<requestId>`) on the subscription page. A lazy side sheet; full screen at 375 px with **Send for approval** stuck to the bottom.
  - Header "Reschedule plan", "Tunde Bakare · Lekki Pearl C-09 · 12 months · ₦72,000,000.00", "Rescheduled once before, on 20 Dec 2026." when it was.
  - Blocker (when any) at the top in the end sheet's alert, form read-only, only **Keep schedule**; **Open receipt** / **Open Approvals** links.
  - Fields: **New months** (`inputMode="numeric"`, helper "1 to 60", focused on desktop) · **Next due** (date, helper "Then the same day each month") · **Reason** (three radios, as the end sheet) · **Why?** (helper "Approvers read this. The buyer doesn't.").
  - *Old → new* (first on phones): Monthly, Ends, Balance stays, "No interest or charges are added.".
  - *What stays and moves*: each spec line only when it applies.
  - *Now* / *New* side by side on desktop (each "Show all N rows"). On phones the new rows are cards behind **Show all 30 rows** and the current schedule is behind **Show the current schedule**. Foreign rows carry "≈ ₦4,268,880 at ₦1,960/£, CBN".
  - Routing from `approvals.preview`: "Needs approval by Finance. The current schedule stays until then.", or the no-rule / no-approver sentence with the button off.
  - **Send for approval** · **Keep schedule**.
  - States: skeleton, error with **Try again**, offline (button off), `schedule_changed` (the sheet refetches `start`, keeps what was typed, says the refusal), field errors under each field.
  - The preview is `buildReschedule` in the browser, memoized on inputs: no request per keystroke, under 50 ms for 60 rows (component test times it).
  - Departures for CHANGES: no fee, late-fee or waiver lines; no "Buyer signs addendum"; **Cancel request** (banner) instead of "Withdraw request"; **Why?** on the sheet; reason radios.
- **Subscription detail** (row 129, changed):
  - ⋯ gains **Reschedule plan** first, above Mark as defaulted (`can.reschedule`); the menu preloads the sheet's chunk on hover or focus, as it does the end sheet.
  - Waiting banner (`WaitingForApproval`, as the ending's): "New schedule waiting for approval by Finance", "Asked by Grace Umeh on 20 Dec 2026. The current schedule stays until it's approved.", **See the request** (maker or a likely approver), **Cancel request** (maker).
  - Payment plan card:
    - Header line "{plan line} · rescheduled 20 Dec 2026". The plan's own line (months as sold) stays; the new count shows in the rows and Activity.
    - Part rows read "Instalment 3 · part · ₦1,000,000.00 · Paid 10 Mar"; rows voided `rescheduled` don't show (rows voided by an ending or lapse still do).
    - Under the rows, **Earlier schedules (1)**: a disclosure; its rows load on first open (`history`).
    - Each version: "Version 1 · 24 monthly instalments from 14 Jan 2027 · replaced 22 Mar 2027", "Asked by Grace Umeh · approved by Aisha Bello", the reason and **Why?**, and its rows struck through with "₦2,479,167.00 paid" on each.
  - **Activity** card (from the SubscriptionDetail board, first build; `activity-card.tsx` reused): beside the plan on desktop, below on phones, 10 then **Show more**.
    - Lines: "Payment plan rescheduled · 12 months from 1 Feb 2027 · approved by Aisha Bello"; "Reschedule asked by Grace Umeh"; "Reschedule request expired: a payment landed" with **Ask again** (Sales edit); cancelled, rejected; the sale's other events in their existing words.
- **Cancel / default sheet** (row 132): the new blocker sentence from the server, only **Keep sale**, **Open Approvals**. No layout change.
- **Approval detail: reschedule** (Approvals, row 29 [Approvals, approved]):
  - The generic facts table (from `describe`); under it, mounted lazily when `subjectRef.kind === 'reschedule'`, *Now* and *New* side by side (`requestView`), stacked on phones behind **Show the current schedule**.
  - **Approve new schedule** · **Reject** (comment); the maker sees "You asked for this new schedule, so someone else approves it." via the existing own-request note.
  - An expired request shows its note and, for Sales edit, **Ask again** → `/sales/subscriptions/{id}?sheet=reschedule&again={requestId}`.
- **Statement of account PDF** (row 287 [`pattern`]): current rows only, "(part)", the revised line.
- **New-schedule email** (row 295 [EmailReminder pattern]): new message.
- **⌘K** (row for ⌘K): "Reschedule plan". On a subscription page, opens the sheet there. Elsewhere, a small picker over Subscriptions (`/sales/subscriptions?sheet=reschedule-pick`, active sales only, the receipts' `subscription-picker.tsx` reused), which opens the sale on the sheet. Sales edit with `finance` only.

**Copy:** the spec's *UI copy* table, verbatim, in `RESCHEDULE_WORDS`. Lines this plan adds (checked with `ux-writing`):
- "Only fees are left to pay on SUB-0098. There's nothing to spread over months." (question 1).
- "SUB-0098 isn't active any more."
- "The schedule changed after this was asked. Ask again."
- "New schedule approved · not emailed to Tunde. Email the statement from the sale."
- The no-approver refusal uses the engine's one sentence for every action ("Nobody else can approve this in Lekki Pearl Estates Ltd. Ask an owner to add an approver to the rule."), as endings and reversals do; logged in CHANGES.

**Routes:** no new route. The subscription route's search gains `sheet: 'reschedule'` and `again` (uuid, only with it); the list's gains `'reschedule-pick'`. A `?sheet=reschedule` that can't open (not active, no right, waiting) is dropped from the address (`useStaleEndSheet`'s pattern).

**States everywhere:** skeleton, error with **Try again**, offline, 375 px with no sideways scroll, dark mode, axe light and dark, focus return to ⋯ on close, Escape closes. Every button on every new sheet, card, disclosure and detail is clicked in e2e (owner's rule).

**Reused:** `end-sheet.tsx` structure and `end-blocker.tsx` (generalised to take any blocker), `end-footer.tsx` pattern, `waiting-for-approval.tsx`, `approval-preview.ts`, `use-sheet-guard`, `use-opener-focus.ts`, `schedule-table.tsx` (struck rows and the part marker), `activity-card.tsx`, `subscription-picker.tsx`, `statement-menu.tsx` (**Share** when no email), `use-cancel-request.ts`.

**Bundle budget (Home 199.8 of 200 KB).** Nothing joins Home's first load:
- The sheet, banner, Earlier schedules, Activity card and ⌘K item live under `features/subscriptions/` and `features/sales/`, which are FORBIDDEN in `bundle-check.mjs` and reached only through the subscription route's lazy chunk and the lazy ⌘K results.
- The shared function is in `packages/shared/src/payments/` (FORBIDDEN).
- The approval detail's schedules are `React.lazy` inside the approvals route's chunk.
- The catalog entry and audit labels are imported only by Approvals, Approval rules and Audit screens (none in Home's first load).
- PR 5 and PR 6 add `features/approvals/reschedule-` to FORBIDDEN, and `CHUNK_BUDGETS` entries "Reschedule sheet" (`features/subscriptions/detail/reschedule/reschedule-sheet.tsx`, ≤ 20 KB) and "Approval schedules" (`features/approvals/reschedule-compare.tsx`, ≤ 8 KB).
- Each web PR reports `pnpm --filter @vento/web bundle:check` before and after (expected 199.8 → 199.8). The budget isn't raised; if Home moves, the static import that caused it is found and made lazy before merge.

## 7. Files

**PR 1 · `feat/reschedule-shared` (payments): the pure function**
- `packages/shared/src/payments/reschedule-schema.ts` (new), `reschedule.ts` (new), `index.ts` (exports).
- `packages/shared/src/payments/reschedule.test.ts` (Tunde, Adaeze, Chidi exact rows; month-end 31 Jan; refusals; defaults; digest stability).
- `packages/shared/src/payments/reschedule.property.test.ts` (§8).
- `packages/shared/src/sales/reschedule-schema.ts` (reasons, blockers, inputs, words), `index.ts`.

**PR 2 · `feat/reschedule-money-integrity` (payments): migrations, guards, writer, every reader**
- `apps/api/src/db/schema/schedule-reschedules.ts` (new), `schedules.ts` (two columns, FKs, indexes), `receipts.ts` (`movedFromAllocationId`), `index.ts`.
- `apps/api/drizzle/0086_schedule_reschedules.sql`, `0087_schedule_reschedules_guards.sql`, `meta/`.
- `apps/api/src/lib/errors.ts` (guard names `receipt_allocations_moved`, `schedule_rows_rescheduled`, `schedule_reschedules_flow`, `schedule_reschedules_rows`).
- `apps/api/src/modules/payments/allocations-sql.ts` (new); `receipts-read.ts`, `receipt-reverse.approvals.ts`, `receipt-repeat.ts` (skip moved).
- `apps/api/src/modules/payments/reschedule/facts.ts`, `apply-rows.ts` (new); `seam.ts` (exports).
- `apps/api/src/modules/payments/money-read.ts` (`part`, `voidReason`); `packages/shared/src/payments/money-schema.ts` (`part`, `voidReason`, `currentScheduleLines`).
- `apps/api/src/modules/sales/register-import/undo.ts` ("has a reschedule").
- Tests: `modules/payments/reschedule/reschedule.guards.test.ts`, `apply-rows.test.ts`, `moved-allocations.test.ts`, `reschedule.property.db.test.ts`, `reschedule.test-world.ts`; `apps/api/src/test/allocation-readers.test.ts` (new); `register-import` undo test (refusal by name).
- `.claude/skills/review-checklist/SKILL.md` (money section line and grep).

**PR 3 · `feat/reschedule-api` (backend): request, approval, expiry, reads**
- `packages/shared/src/approvals/catalog.ts` (the key), `approvals/schema.ts` (`subjectRef` kind), `audit/actions.ts`, `audit/labels.ts`, `sales/ending-schema.ts` (`reschedule_waiting`), `sales/subscriptions-schema.ts`, `sales/contract.ts` (`reschedules.*`, `subscriptions.activity`), `sales/activity-schema.ts`.
- `apps/api/src/modules/sales/reschedule/{blockers,start,request,apply-reschedule,reschedule.approvals,reschedule-read}.ts` (new).
- `apps/api/src/modules/sales/subscription-activity.service.ts` (new).
- `apps/api/src/modules/sales/ending/blockers.ts`, `subscriptions-read.ts`, `sales.router.ts`; `apps/api/src/approvals/registry.ts`.
- Tests: `modules/sales/reschedule/reschedule.service.test.ts`, `reschedule.approvals.test.ts`, `reschedule.concurrency.test.ts`, `blockers.test.ts`, `reschedule-read.test.ts`; `ending/blockers.test.ts`, `ending.service.test.ts` (new blocker); `subscription-activity.test.ts`; `src/test/isolation.test.ts`, `permissions-matrix.test.ts`; `approvals/registry.test.ts` passes with the plug-in.

**PR 4 · `feat/reschedule-statement-email` (payments): the buyer's notice**
- `packages/shared/src/payments/statement-schema.ts` (`revisedOn`, `part`).
- `apps/api/src/modules/payments/statement/statement-snapshot.ts` (current lines, `revisedOn`, `loadStatementForSystem`), `statement.service.ts` (`emailedToday` excludes the system send), `system-send.ts` (new).
- `apps/api/src/documents/pdf/statement.tsx` (revised line, "(part)").
- `apps/api/src/email/templates/new-schedule.ts`, `reschedule-not-emailed.ts` (new); `email/mailer.ts` (tag `reschedule`).
- `apps/api/src/approvals/plugin.ts`, `after-commit.ts`, `modules/approvals/approvals.router.ts` (the after-commit notice).
- `apps/api/src/modules/sales/reschedule/apply-reschedule.ts` (wire `afterCommit`, notices, maker emails).
- Tests: `statement.service.test.ts` (system send, limit, current rows, revised line, part label, no AML words), `new-schedule.test.ts`, `engine.test.ts` (notice override), `reschedule.approvals.test.ts` (email outcomes).

**PR 5 · `feat/reschedule-web-sheet` (frontend): ask, wait, ending blocker**
- `apps/web/src/features/subscriptions/detail/reschedule/` (new): `reschedule-lazy.tsx`, `reschedule-sheet.tsx`, `reschedule-form.tsx`, `reschedule-summary.tsx`, `reschedule-columns.tsx`, `reschedule-footer.tsx`, `use-reschedule.ts`, `reschedule-values.ts`, `reschedule-words.ts`, with `reschedule-values.test.ts`, `reschedule-sheet.test.tsx`.
- `apps/web/src/features/subscriptions/detail/reschedule-banner.tsx` (new); `end-menu.tsx` (the item, preload), `end-blocker.tsx` (generic blocker), `subscription-header.tsx`, `subscription-page.tsx`, `ending-words.ts` (the new blocker's link).
- `apps/web/src/features/payments/plan-card/plan-card.tsx`, `plan-card-words.ts`, `features/payments/schedule-table.tsx` (header, part marker).
- `apps/web/src/features/subscriptions/subscriptions-search.ts` (`reschedule`, `again`, `reschedule-pick`).
- `apps/web/scripts/bundle-check.mjs` (FORBIDDEN entry, the sheet's chunk budget).

**PR 6 · `feat/reschedule-web-history` (frontend): history, approval, Activity, ⌘K**
- `apps/web/src/features/subscriptions/detail/earlier-schedules.tsx` (+ test), `subscription-activity.tsx` (+ test), `subscription-page.tsx`.
- `apps/web/src/features/approvals/reschedule-compare.tsx` (+ lazy, + test), `approval-detail.tsx` (mount, **Ask again**), `approval-detail.test.tsx`.
- `apps/web/src/features/sales/activity-changes.ts` (reschedule and approval lines, **Ask again**).
- `apps/web/src/features/sales/subscription-commands.tsx`, `sales-commands.test.ts`; `apps/web/src/features/subscriptions/list/reschedule-pick-sheet.tsx` (+ lazy).
- `apps/web/scripts/bundle-check.mjs` (the approval schedules' chunk budget).

**PR 7 · `feat/reschedule-e2e-docs` (tester, frontend): e2e and docs**
- `apps/api/src/test/e2e-fixtures.ts` (allocations option `reschedules` = `endings` plus Adaeze's ₦1,000,000.00 part payment on her next instalment, recorded through `recordReceipt`).
- `apps/web/e2e/sales/reschedule-plan.spec.ts`, `reschedule-plan-click.spec.ts`; `apps/web/e2e/support/reschedule.ts` (helpers).
- Docs (§10).

**Seed:** no change to `pnpm db:seed`. The spec keeps Tunde overdue for J-SAL-04 and J-SAL-06, and the reschedule is a live step that the e2e performs. Adding a different already-rescheduled sale would change the buyers count, the Home figures and the e2e counts that slice 7 just settled, for a demo the e2e fixture gives anyway. Earlier schedules and the part row are demonstrated by the e2e world (`reschedules` option). Follow-up if the owner wants a local demo: `seed-reschedules.ts` with a new fictional buyer.

## 8. Tests

**Shared (Vitest):**
- **Worked numbers** (exact rows and summary strings):
  - Tunde: spread ₦29,400,000.00, instalments 6–17 of ₦2,450,000.00 from 1 Feb 2027 to 1 Jan 2028, "Monthly ₦4,200,000.00 → ₦2,450,000.00 · Ends 1 Apr 2027 → 1 Jan 2028".
  - Adaeze: part row ₦1,000,000.00 on 14 Mar 2027 labelled "Instalment 3"; instalments 4–32 of ₦1,784,723.00 from 14 Apr 2027; 33 of ₦1,784,699.00 on 14 Sep 2029; new rows ₦53,541,666.00; whole ₦89,250,000.00.
  - Chidi: instalments 5–12 £2,178.00, 13 £2,176.00 on 14 Feb 2028, "≈ ₦4,268,880" and "≈ ₦4,264,960".
  - Defaults (Tunde: 7 months, 1 Jan 2027).
- **Rules:** months 0 and 61; date yesterday, today, today + 12 months (allowed), + 12 months + 1 day ("Pick a date by 20 Dec 2027."); 31 Jan → 28 Feb, 31 Mar, 30 Apr; "40 instalments are too small to round" on a tiny spread; one month takes the whole spread; an unpaid with-deposit charge moves to the next due date; a with-last charge moves to the new last date; a part-paid charge splits; only charges left refuses (question 1).
- **Property** (`reschedule.property.test.ts`; 10,000 seeded cases, mulberry32 as `schedule.property.test.ts`):
  - Sales from `buildSchedule` (NGN and GBP, prices log-spread, 0–2 charges with either due, 1–60 original months).
  - Random receipts allocated oldest first with the shared `allocate`, some reversed (their allocations stop counting, leaving holes and part-paid rows); cases with the deposit unpaid are skipped (that is a server blocker, not the function's rule).
  - Then 1–60 new months and a next due date within 12 months.
  - Assert, in integer kobo/pence with BigInt independently of decimal.js:
    - new non-part rows sum to the balance;
    - part rows sum to the part-paid rows' paid;
    - kept + part + new = contract total;
    - each charge's live rows = its amount;
    - instalments are whole units but the last;
    - 0 < last ≤ regular;
    - dates monthly from the next due date with the month-end rule;
    - numbers contiguous from `startNumber`;
    - the digest is stable for equal inputs and differs when any row differs;
    - 60 rows build in under 50 ms (median).

**API (Vitest, real Postgres, `withRollback`; worlds through the real services with a fixed clock):**
- **Worked numbers end to end:** Tunde, Adaeze and Chidi through `request` then `decide`:
  - Rows, positions, `reschedule_id`, `split_from_row_id`; `subscriptionMoney` before = after except overdue.
  - Tunde leaves `overdue.list` and Lekki Pearl's overdue drops ₦12,600,000.00; `endQuote` still quotes "15% kept ₦6,390,000.00 · refund due ₦36,210,000.00".
  - Request amount ₦29,400,000.00 / ₦38,416,000.00.
- **Blockers**, each at `start` and refused at `request` with its words: not active (offered, completed, lapsed, cancelled, defaulted), nothing left, only charges left, deposit unpaid after a reversal, held cash (Kelechi), a reversal waiting, an ending waiting (default and cancellation words), a reschedule waiting (`approval_pending`).
- **Refusals:** `stale` version; a receipt recorded between `start` and `request` → `schedule_changed`; credit > 0 → `money_mismatch` (and an error log, no audit row); no rule → "Rescheduling a payment plan needs an approval rule for Lekki Pearl Estates Ltd. …"; nobody else can approve (the only Finance member is the maker) → the engine's sentence; nothing saved in each case.
- **Approval** (`reschedule.approvals.test.ts`):
  - Nothing changes until the last approval; the maker can't approve ("You asked for this…" via `own_request`).
  - The last approval runs everything in one transaction with audit `sales.schedule.rescheduled` (approvers), `sales.schedule.voided` (reason `rescheduled`); `onMoneyChanged` spy called.
  - Rejected and cancelled leave the sale unchanged.
- **Expiry:** a receipt recorded (transfer, cash, held cash); an approved reversal; next due date passed (clock moved); the sale completed; a second reschedule approved meanwhile (forced through SQL) → version changed. Each expires with its note, leaves the sale unchanged, and the request reads `expired` with the note; the 7-day timeout through `expireDue`.
- **Concurrency** (two connections):
  - Approve vs record receipt, both orders: exactly one of approved-then-receipt-on-new-rows or expired.
  - Two approvers at once: one approves, the other gets `approval_decided`.
  - Approve vs a reversal approval: serialised on the organization lock.
  - Approve vs an ending request: the ending refused `reschedule_waiting` or the reschedule expired `end_waiting`.
  - Approve vs the reminder job: no deadlock, the job reminds committed rows only.
  - Request vs request (two Sales people): one `approval_pending`.
- **Moved allocations** (`moved-allocations.test.ts`, on Adaeze after approval):
  - Every receipt's *Applied to* reads the same as before (labels and amounts); `receiptDetail` credit unchanged.
  - The reversal request's "Paid" line lists "Instalment 3" once; `repeatOf` sees the same allocated figure.
  - Finance home's "% of what fell due" drops the voided rows and keeps the part row.
  - Reversing the receipt that part-paid instalment 3: the part row is unpaid and overdue from 14 Mar 2027, balance + ₦1,000,000.00, the schedule still adds up, and the receipt fit holds.
  - A second reschedule after that reversal moves only counted allocations.
- **Allocation readers** (`src/test/allocation-readers.test.ts`, the review checklist's check):
  - Walks every non-test `.ts` under `apps/api/src` and finds `receipt_allocations` / `receiptAllocations`.
  - Each file must be listed in a table as `per-row`, `per-receipt` or `writer`; a `per-receipt` file must use `notMovedSql` or `allocationNotMoved`.
  - A new file fails until classified.
- **Guards:** §3's list.
- **Statement:**
  - After a reschedule: current rows only (no `rescheduled` void rows; `ended` rows still shown on an ended sale), "Instalment 3 (part)", the revised line, never AML words.
  - The system send: buyer only; audited with reason `rescheduled` and actor System; doesn't count towards 3 a day (three manual emails still allowed that day).
  - No email → `no_email` and the maker's notice; a failed send → the maker's notice and the replacement toast notice.
- **Ending:** with a reschedule waiting, `endQuote` lists `reschedule_waiting` last, `end` refuses, and an ending approval waiting from before expires on its re-check.
- **Import Undo:** refused "SUB-0214 has changed" once rescheduled (the new check), and still allowed for an unrescheduled import.
- **Isolation:** another organization's subscription id on `start`, `request`, `history`, `activity`, and its request id on `requestView` and `start({ again })` → NOT_FOUND; a member limited to another company or project → NOT_FOUND; `finance` off → NOT_FOUND on every reschedule procedure and the action hidden from Approvals.
- **Permissions matrix:** §6 per built-in role (Finance can't ask, approves; Sales asks, can't approve its own; Viewer and Facility read history and Activity only).
- **Property (DB):** 200 seeded cases from the shared generator run through `requestReschedule` and `decide` on real Postgres; every guard passes at commit and `subscriptionMoney` matches the shared totals.

**Web (Vitest + Testing Library):**
- `reschedule-values`: defaults, form → function input, field errors mapped to fields, the 375 card list.
- `reschedule-sheet`:
  - Each blocker state (read-only, only **Keep schedule**, links); routing line from preview (rule, no rule, no approver).
  - `schedule_changed` keeps typed values and shows the refusal; offline.
  - The preview updates on typing without a request (fetch spy); timing under 50 ms.
- `reschedule-banner`: maker sees **Cancel request**, others don't.
- `earlier-schedules`: count, version lines, struck rows with paid.
- `reschedule-compare`: both columns, phones' **Show the current schedule**.
- `approval-detail`: **Ask again** only on expired, for Sales edit.
- `subscription-activity`: lines and **Ask again**.
- `end-menu`: **Reschedule plan** only with `can.reschedule`.
- `plan-card`: header and part marker.
- `sales-commands`: the ⌘K item for Sales edit with `finance`.

**E2E** (desktop and 375 px; axe light and dark; fixture `reschedules`):
- `reschedule-plan.spec.ts` (J-SAL-05):
  - Grace on Tunde: ⋯ → **Reschedule plan** → defaults (7 months) → 12 months, next due the plan's day next month → summary "Monthly ₦4,200,000.00 → ₦2,450,000.00", "Balance stays ₦29,400,000.00", 12 new rows of ₦2,450,000.00 → **Why?** → **Send for approval** → toast → waiting banner.
  - Aisha → Approvals → the request's facts and both schedules → **Approve new schedule** → toast "New schedule approved · emailed to Tunde" → the sale reads "rescheduled {today}", **Earlier schedules (1)**, Activity line; *Overdue buyers* no longer lists Tunde.
  - Adaeze: the part row and "Instalment 3: … paid stays" line.
  - Chidi: "≈ ₦" rows (not sent).
  - Expiry: Grace sends on Adaeze, Aisha records a receipt on her, Aisha approves → expired with "A payment landed after this was asked. Ask again." → **Ask again** opens the sheet filled.
  - Ending blocked while waiting: Grace sends on Tunde, opens **Mark as defaulted** → "A new schedule is waiting for approval on SUB-…. Decide it first." and only **Keep sale**.
- `reschedule-plan-click.spec.ts` (every button):
  - The ⋯ item, **Keep schedule**, **Send for approval**, the three reason radios.
  - **Show all N rows**, **Show the current schedule** (375); **See the request**, **Cancel request**.
  - **Approve new schedule**, **Reject** with a comment, **Earlier schedules**, Activity's **Show more** and **Ask again**.
  - ⌘K "Reschedule plan" on and off a sale (the picker).
  - Blockers' **Open receipt** (Kelechi) and **Open Approvals** (a reversal Aisha asks for on Chidi in the test).
  - **Share** on the statement menu at 375 px for a buyer without email.

## 9. Build order

| # | PR (branch) | Built by | Depends on | Size (rough) | Reviews |
|---|---|---|---|---|---|
| 1 | Reschedule function (`feat/reschedule-shared`) | **payments** | main | ~900 lines, 8 files | reviewer |
| 2 | Money integrity (`feat/reschedule-money-integrity`), 0086–0087 | **payments** | PR 1 | ~1,700 lines, 26 files | reviewer, **security** (money guards, append-only, readers) |
| 3 | Request, approval, expiry, reads (`feat/reschedule-api`) | backend | PR 2 | ~2,200 lines, 30 files | reviewer, **security** (approvals, scope, isolation) |
| 4 | Statement and email (`feat/reschedule-statement-email`) | **payments** | PR 3 | ~800 lines, 14 files | reviewer, **security** (system send, tipping-off) |
| 5 | Web: sheet, banner, ending blocker (`feat/reschedule-web-sheet`) | frontend | PR 3 | ~1,900 lines, 24 files | reviewer, **ui-designer**, tester click-through; bundle check |
| 6 | Web: history, approval detail, Activity, ⌘K (`feat/reschedule-web-history`) | frontend | PR 5 | ~1,400 lines, 20 files | reviewer, **ui-designer**, tester click-through; bundle check |
| 7 | E2E and docs (`feat/reschedule-e2e-docs`) | tester, frontend | PR 4, PR 6 | ~1,100 lines, 18 files | reviewer, **ui-designer** |

- **Order:** one session at a time (owner), stacked: 1 → 2 → 3 → 4 → 5 → 6 → 7. With overlap (approved): PR 5 builds in its own worktree once PR 3's contract is merged, beside PR 4's review. PR 2 is the only one that changes money guards; it carries the trigger and every reader together, so main is never half-migrated.
- **PR 2 gate:** the register-import perf test (2,000 sales) and the allocation-readers test pass; `EXPLAIN` of the receipt detail and fit trigger with the `not exists` pasted in the PR.
- **PR N as built:** (to be filled in as each PR lands, as slice 7 did.)
  - **PR 1 as built** (`feat/reschedule-shared`). Departures from §4:
    - `rescheduleResult.refusal` (`nothing_left` | `only_charges_left` | `deposit_unpaid` | null) and an exported `rescheduleRefusal(lines)`: a sale with nothing to spread is reported, not a field error, and PR 3's blockers call the same rule (question 1).
    - The function also refuses `deposit_unpaid`. Without that it would split the deposit into a part row, which `schedule_rows_one_deposit` refuses. The server blocker stays as well.
    - `rescheduleTotals.balanceNgn`: ≈ NGN of the balance, half up to the kobo, for display only. The stored approval amount (PR 3) must use `amountNgn`, which refuses an overflow.
    - `rescheduleDefaults` returns `{ months, nextDueOn }` only. The default reason is `RESCHEDULE_DEFAULT_REASON` in `sales/reschedule-schema.ts`.
    - `RESCHEDULE_WORDS` lives in `sales/reschedule-words.ts`, not in `reschedule-schema.ts`.
    - `firstOnPlanDayAfter` was added to `payments/dates.ts` for the default next due date.
    - Default day: it is anchored on the lowest-position instalment, so after an earlier reschedule that moved the day, the default lands on the original plan's day. It's only a starting value and the person can edit it.
    - Deferred to PR 3: `rescheduleHistory`, `rescheduleRequestView`, `pendingReschedule` and the `request` output (it needs the extended `subscriptionDetail`).
  - **PR 2 as built** (`feat/reschedule-money-integrity`). Departures from §3, §5 and §8:
    - **Fit trigger sum.** `receipt_allocations_fit` sums allocations with `moved_from_allocation_id is null` (the originals), not `not exists (… moved_from_allocation_id = a.id)`. With `not exists`, the 2,000-sold-row import went from 16.5 s to 106 s: the trigger's cached plan uses statistics that go stale inside the import's own transaction. The two sums are equal for three reasons. `receipt_allocations_moved` forces a moved allocation to have the same receipt and amount as its source. Each allocation moves at most once (unique index). Allocations are append-only. The readers still use `notMovedSql` / `allocationNotMoved` as planned.
    - **The flow guard ties more of the record.** `schedule_reschedules_flow` also refuses a record unless all of these hold:
      - its `currency` and `fx_rate` are the sale's;
      - `amount_ngn = round(balance × coalesce(rate, 1), 2)`;
      - the payload's `money.balance` equals `balance` (shape-checked, so a malformed value is refused by name).

      PR 3's payload must carry `money.balance` as a `\d+\.\d{2}` string. `nextDueOn` is compared via `to_char(…, 'YYYY-MM-DD')`, so it does not depend on DateStyle.
    - **Charge rule.** In `schedule_rows_balance`, a charge's live rows must add up to its amount, and at most one of them may have no `reschedule_id`. Ordinary writers therefore keep 0074's "exactly one row for exactly the amount".
    - **Extra tightenings:**
      - `schedule_rows_split_from_unique` is a unique partial index: a row is split once.
      - A moved allocation's part row, and a part row's voided source, must have been written in this transaction (`created_at = now()` / `voided_at = now()`, which fails closed; the header comment explains why that is enough).
      - The deferred `schedule_reschedules_rows` check also requires each part row to equal the allocations moved onto it, and refuses any counted, unmoved allocation left on a row voided `rescheduled`.
    - **`rescheduleFacts` returns more for PR 3:** `voidIds`, `moves`, `received`, `receiptSet` (sha256 over counted receipts' id and status), and a status per line. `paidOnRowSql` is exported. `applyRescheduleRows` also refuses a duplicate row id and throws if fewer rows were voided than asked.
    - **Allocation-readers test.** It has a fourth category, `names`, for files that only name the table (schema, helpers). It scans `.tsx` as well as `.ts`. A per-receipt file must contain at least as many helper calls as allocation reads (text-based, so it catches a second unfiltered read).
    - **Tests drive the writer directly.** PR 3's request and decide don't exist yet, so `reschedule.test-world.ts` builds an approved request in SQL that satisfies the flow guard, then calls `applyRescheduleRows`. Its `pay()` and `reverse()` run the deferred checks immediately, as each receipt's own commit would. The property DB test runs 40 cases by default; `RESCHEDULE_CASES=200` runs the plan's 200 (all passed once, 42.6 s).
    - **Default rule** inserted as 0085 did: every organization with an active owner, one Finance step (every organization has the system `finance` role via `syncSystemRoles`).
    - **Tests outside the plan's list:**
      - `subscriptions.guards.test.ts`: the 0057 test now voids as `lapsed`, because 0087 refuses a `rescheduled` void without a reschedule.
      - `staff-accounts.test.ts`: lists the new user FK.
      - `record-values.test.ts`: web fixture gains `part` and `voidReason`.
    - **Not changed:** 0086's new FKs, CHECK and indexes are added plainly (validated, not `CONCURRENTLY`), as §3 accepts for pilot-sized tables.
    - **Perf** (2,000-sale import perf test):
      - budgeted test: import 9.9 s of 15 s, undo 2.9 s of 4 s;
      - 2,000-sold-row test (unbudgeted): import 18.0 s, up from 16.5 s.
  - **PR 3 as built** (`feat/reschedule-api`, built by **payments**, not backend). No migration. Departures from §4–§6 and §8:
    - **Contract extras.** `pendingReschedule` also carries `askedBy`, so the detail names the maker without another read. History items carry `currency`, so struck rows show it. The subscription detail gains `rescheduled {count, lastOn}` and `can.reschedule`. The sale's Activity is a new `sales.subscriptions.activity` read (`subscription-activity.service.ts`): it hides the engine's generic asked and approved lines for this action and adds `approval {requestId, actionKey, note}` so the web can offer **Ask again**.
    - **No cancel procedure.** Cancel is the engine's `approvals.cancel` (maker only), as for endings.
    - **Check order at request:** a changed `expectedReceived` answers `schedule_changed` before the money-adds-up check. A payment landing is the common case and should get the "a payment landed" sentence.
    - **A second request while one waits** gets the engine's CONFLICT `approval_pending` with the blocker sentence. The sheet's own blocker reads "A new schedule for SUB-… is already waiting for approval."
    - **Wording.** The permission refusal is the shared middleware's "Only … can ask to reschedule a plan.", not the spec's custom sentence. `execute` returns "New schedule approved"; the engine adds its own approve notice.
    - **History and requestView** have no permission middleware, because the rule is "Sales view or Finance view". The service checks it before the scope lookup, so ids can't be probed.
    - **Expiry before the daily sweep.** `pendingRequestId` ignores `expires_at`, so a request past its 7 days still blocked the sale until the cron ran. `expireOnRead` now runs first in `request` (inside the transaction, before the subscription lock; order organization → request → subscription, as `decide`), `start` (in its own short transaction before the read-only snapshot, since the sweep writes), `ending/end.ts` and `ending/quote.ts`. This also closes the same gap endings already had.
    - **`rows_before`** is the approval re-check's lines (today's statuses), not the request's. The money is proven identical by the re-check.
    - **Audit** `sales.schedule.rescheduled` uses `regular` in before/after, as §5.
    - **`RescheduleError` gains a required `code`** (`months` | `too_small` | `next_due_on`, `RESCHEDULE_ERROR_CODES`) in `packages/shared/src/payments/reschedule-schema.ts`, so `request` maps field errors by code rather than by message text.
    - **`saleForApproval`** is exported from `ending/end.approvals.ts` (renamed from a private helper) and reused by the reschedule plugin.
    - **Overflow not reachable through data.** `subscriptions_contract_price_matches` keeps price × rate within `numeric(14,2)` and the balance never exceeds the contract, so `amountNgn`'s refusal can't fire from a stored sale; it stays as the guard.
    - **Tests:** the property DB test now drives `request` → `decide` (`reschedule.property.db.test.ts`, 40 cases, `RESCHEDULE_CASES` for more). Concurrency covers approval vs receipt, vs a second approver, vs a second request, vs an ending, vs a reversal approval, and vs the reminder job. The approvals test spies on `onMoneyChanged`.
    - **Owner's decisions, 22 Dec 2026 (as recommended):** held cash for AML review blocks both asking for and approving a reschedule (as built); an approved reschedule makes no ledger entry, and the audit trail covers it. Recorded in the spec's *Build questions (decided)*.
    - **Security review (22 Dec), fixed:** an expiry caused by held cash or a waiting reversal stores the neutral note "Something changed on this sale after it was asked. Ask again." (`RESCHEDULE_WORDS.expired.somethingChanged`), so receipt-level Finance wording never reaches the sale's Activity for Sales view; the asker still sees the detailed words at request. With Finance off, the detail's `pendingReschedule` and `rescheduled` are null and Activity drops approval links for unavailable actions. `history`, `requestView` and `activity` are rate-limited (120 a minute). Approval also checks the frozen rows equal the rebuilt ones before inserting.
    - **Security review, not done here (follow-ups):** (I2) the 0087 guard could also require an approve decision for the current step from someone other than the maker, so the database enforces maker-checker as well as the engine; needs a new migration. (L4) **Why?** is free text visible to every Sales-view role through history and requestView, as planned; consider a helper hint on the sheet (PR 5) or limiting it to Sales edit and Finance view. (I1) after **Ask again**, the original asker is not the new request's maker and could approve the same figures; it still takes two people.
    - **Owner's decisions on the security follow-ups, 22–23 Dec 2026:**
      - **L4.** The **Why?** note stays visible to everyone who can view the sale. The PR 5 sheet gets a hint not to put in personal details the whole team shouldn't see.
      - **I1.** **Ask again** stays as built. The original asker may approve a request that someone else re-sent, and it still takes two people.

      Recorded in the spec's *Build questions (decided)*. I2 (the database also enforcing maker-checker) stays a follow-up.
    - **Left for later:** PR 2's `facts.ts` and `subscriptionMoney` run `Promise.all` on one transaction client, which prints pg's "client.query() when already executing" deprecation warning. Results are right; serialise with `runQueries` in a follow-up.
  - **PR 4 as built** (`feat/reschedule-statement-email`, built by **payments**). No migration, no web change. Departures from §5 and §7:
    - **The maker's email is sent from the after-commit step**, not returned in `execute`'s `emails`. The step checks the buyer's email as it is at send time, so the toast and the maker's email come from one outcome (`sent` | `failed` | `no_email`). The engine's own "Approved" email to the maker is unchanged.
    - **A `skipped` send** (the staging allow-list) counts as `failed`: the buyer didn't get it, so the toast says "not emailed" and the maker is told.
    - **An audit write that fails after the email went** is logged and the outcome stays `sent`. Failed, skipped and no-email outcomes write no `finance.statement.issued`.
    - **If the after-commit step throws**, `runAfterCommit` returns null and the engine's own approve notice stands, so the toast never claims "emailed".
    - **The email's figures** come from the approved payload's totals; the account and narration from the statement snapshot. With no account on file the pay line falls back to the letter's missing-payments sentence.
    - **"Payments you've already made are unchanged."** goes to every buyer, pound plans included (the spec's diaspora row leaves it out). *Owner's decision, 23 Dec 2026 (as recommended):* keep it for every buyer.
    - **The maker's email** has subject and heading "SUB-0098: new schedule not emailed to Adaeze" / "SUB-0098: Adaeze has no email", tag `sales_alert`. The spec gives only the body sentence.
    - **Seam.** `emailStatementAsSystem` is reached through `payments/seam.ts`, because the module-boundaries test lets Sales import only the seam. `draw` is exported as `drawStatement`; `revisionsOf` is exported from `reschedule/facts.ts`.
    - **Shared helpers** from the review: one `buyerEmail` reader for the member and system sends, and `greetingName` shared with the reminder words.
    - **The system send loads the sale before the buyer's email**, so a sale id from another organization answers `failed` (NOT_FOUND, nothing sent, no audit) rather than `no_email`. The greeting lookup falls back to the sale's ref and never throws inside the approving transaction. The log carries `approvalRequestId` beside the HTTP `requestId`.
    - **The revised line shows only until the next payment lands** after the reschedule (*owner's decision, 23 Dec 2026, as recommended*); a later reschedule brings it back. Without this, months later "Balance unchanged." would sit beside a smaller balance. "Lands after" compares the receipt's id with the latest reschedule's id: both are uuidv7 from Postgres, so they order by insert. A same-day payment after approval removes the line; a payment dated earlier but recorded after also does. A day comparison can't order the two, and `created_at` is the transaction's start, so a receipt that waited on the sale's lock could look earlier. Any receipt the statement counts (not reversed, held cash included) removes it; an opening position doesn't.
    - **Security review (23 Dec), no critical, high or medium findings.** Fixed: the 3-a-day exclusion now needs reason `rescheduled` *and* the System actor (L1); a failed, skipped or no-email system send is audited as System under `finance.statement.not_issued` with its outcome, outside the daily count (L3). If the sale itself can't be read (another organization's id, or a read error), nothing is audited and the failure is only logged: there is no company or project to file it under, and a foreign id stays out of the trail. Accepted, no change (L2): there is no per-sale cap on new-schedule emails, since each one needs a fresh request, a second approver and a real schedule change, and only one request can wait per sale. Note for the Postmark transport: give it a send timeout, because `decide` waits for the send after commit.
  - **PR 5 as built** (`feat/reschedule-web-sheet`, built by **frontend**). No API or migration change. Departures from §6 and §7:
    - **Why? hint (L4):** "Anyone who can see this sale can read this. The buyer can't. Leave out personal details.", in the shared `RESCHEDULE_WORDS.fields.whyHelp`.
    - **Home first load 199.8 → 199.9 KB** (199,814 → 199,871 B, budget 200 KB), not the expected no change. No static import caused it: `payments/dates.ts` became its own shared chunk (+26 B, one more name in the entry's preload list) because the sheet needs it without `schedule-schema`, and one new class `lg:w-[min(100vw,960px)]` for the sheet's width (+13 B). Pinning the chunk would cost the sheet ~1 KB and add bundler config, so it stays. Home now has 0.1 KB left: the next PR that touches global CSS will cross it.
    - **Chunks:** Reschedule sheet 10.6 KB (budget 20), Subscriptions list and detail 24.3 → 25.3 KB, Cancel or default sheet 6.5 → 5.7 KB.
    - **`page-words.ts`** copies the few `RESCHEDULE_WORDS` sentences the page chunk needs (the ⋯ item, the banner), so the shared words and their zod imports stay in the lazy sheet; `page-words.test.ts` keeps them equal to the shared words.
    - **Extra files:** `reschedule-fields.tsx`, `reschedule-blocked.tsx`, `page-words.ts`, `reschedule.fixture.ts`; `subscription-header.tsx` needed no change.
    - **Blocked sheet** shows only the blocker, the current schedule and **Keep schedule**, not a read-only form. A viewer with no link gets `BLOCKER_NEXT_STEP` ("Ask Finance to clear or reverse it.", "Ask Finance to decide it."), shared with the ending sheet. Sales has no **Open receipt** on held cash (no receipt access), so PR 7's click spec clicks it as the owner.
    - **The sheet's own `reschedule_waiting` blocker** is reachable only through a race or a stale link: ⋯ hides the item and `?sheet=reschedule` is dropped while a request waits.
    - **Header** uses the contract total (`money.contractTotal`), which the rows add up to; **Now** uses the sale's own current rows (`schedule`), so it matches the plan card; the preview runs on `start.lines`. The "Rescheduled once before" line reads the detail's `rescheduled`, so it shows before `start` loads.
    - **Routing line** is the engine's chain plus "The current schedule stays until then." (`approvals.preview` has no single approver name for `needsApproval(who)`); on phones only the chain.
    - **Bad `again`:** a 4xx from `start` with `again` set says "That request can't be used. Starting afresh.", drops `again` and opens on the defaults. `start` never retries a 4xx.
    - **Field errors** show on leaving a field and on send; while a field is half-typed the last good preview stays.
    - **Display:** New rows sorted by due date (the request keeps the function's order); part rows "· part · paid"; no Due column in the sheet's tables; "≈ ₦" on each foreign row and under *Old → new*, the rate once as "≈ ₦ at ₦1,960/£, CBN"; an equal monthly reads "· unchanged"; **Show all N rows** toggles to **Show fewer** everywhere `ScheduleTable` is used.
    - **Focus:** after **Cancel request** to ⋯ (or the h1); `WaitingForApproval` gained optional `note` and `onCancelled` props, the ending banner unchanged.
    - **`reschedule-pick`** is in the search enum already; the picker is PR 6.
    - **Left for later:** `summaryRows` splits the shared summary sentences rather than taking `[label, value]` pairs; `schedule-table.tsx` (218 lines) and `subscription-page.tsx` (274) are over the ~200-line guide.
    - **Tests:** `reschedule-values`, `reschedule-sheet`, `reschedule-sheet-states` (every blocker, refusals, fields, Ask again, foreign rows), `reschedule-sheet-load`, `reschedule-banner`, `page-words`, `subscription-header-reschedule`, `plan-card`, `end-sheet` (`reschedule_waiting`). Click-through by the tester and ui-designer at 1280, 768 and 375 px, light and dark, axe clean.
    - **Owner's decisions, 23 Dec 2026:** #93 (PR 5) merges as built. For held cash, Sales keeps the next step "Ask Finance to clear or reverse it." Home's first load is trimmed by devops in its own PR; the 200 KB budget isn't raised, and PR 6 must not grow Home.
  - **PR 6 as built** (`feat/reschedule-web-history`, built by **frontend**, stacked on PR 5). No API or migration change. Departures from §6 and §7:
    - **Files beyond §7:** `earlier-schedule-rows.tsx`, `subscription-activity-words.ts` (the Activity lines, not `activity-changes.ts`), `use-ask-again.ts`, `approvals/reschedule-compare-{rows,skeleton,lazy}.tsx|ts`, `approvals/reschedule-parts.tsx` (the lazy mount and **Ask again**), `sales/reschedule-command.tsx`, `subscriptions/list/reschedule-pick-lazy.tsx`. `PlanCard` gained an optional `footer`; `ActivityCard` is generic over the event with `lineOf`, `pages`/`more` and `currency`; `TimelineItem` gained an `action` slot outside its `aria-hidden` part, so **Ask again** is reachable by keyboard; `SubscriptionPicker` takes `useFound`, `noMatch` and `min`; `ChangesTable` stacks below md.
    - **Activity:** placed last in the right column (and last on phones). It hides the `sales.schedule.voided` line a reschedule also writes, names the approver on the rescheduled line (read from the server's " · approved by …" text; follow-up: record the approver as the event's actor), and titles every expiry "Reschedule request expired" with the server's note, so no title claims a payment landed when it didn't. **Ask again** shows on the newest reschedule event only, while `can.reschedule`. Pages are de-duplicated by id. `tidyChanges` now formats dates and money (money only for labels that name money and carry no %) and drops an empty "Other details changed"; this also tidies the unit and contact Activity.
    - **Approval detail:** the compare shows only the two schedules and "No interest or charges are added."; the facts table above already carries balance, monthly, end date, overdue cleared and reschedules before. FORBIDDEN renders nothing, as NOT_FOUND. *Now* reads *When asked* once decided. Side by side from the pane's `@md` container width. **Ask again** shows on any expired reschedule request for Sales edit with `finance`; the sheet and server check the rest (an old one opens on stale values or is dropped).
    - **Approve toast:** `use-decide.ts` now shows the server's `notice` for `sales.schedule.reschedule` (the `RESCHEDULE_WORDS.toasts` lines PR 4 returns); other actions are unchanged.
    - **⌘K:** the label is spelt out in `reschedule-command.tsx` (a test keeps it equal to `RESCHEDULE_WORDS.command`), so decimal maths stays out of the palette chunk. On a sale that can't be rescheduled, or with no cached detail, it offers the picker. The picker lists the newest active sales up front, shows "Paid N%" (the list has no balance), and can't mark a sale with a request waiting (no per-row field; follow-up if wanted).
    - **Bundle:** Home 199.9 KB (199,929 → 199,913 B, budget 200 KB), no growth. Approval schedules 1.5 KB (budget 8), Subscriptions list and detail 25.3 → 27.7 KB (budget 30), Reschedule sheet 6.9 KB.
    - **Found, not fixed here (API, for PR 7):** an expired reschedule's approval detail reads the engine's generic "SUB-0002 changed after this was asked, so this request has expired." because `endedNote` in `modules/approvals/approvals.service.ts` ignores the plugin's note; PR 7's e2e expects "A payment landed after this was asked. Ask again.". Lazy expiry (a stale request stays *Waiting* until approved or timed out) is as decided (spec owner answer 8).
  - **PR 7 as built** (`feat/reschedule-e2e-docs`; e2e by **tester**, API fix and fixture by **payments**, the compare fix by **frontend**, docs by **product-manager**). No migration. Departures from §7, §8 and §10:
    - **API fix.** An expired reschedule's approval detail now reads the note the plug-in stored on the request's `approval.expired` audit event ("A payment landed after this was asked. Ask again.", or the neutral "Something changed on this sale after it was asked. Ask again." for held cash or a waiting reversal). It is opt-in per plug-in (`ownStaleNote` on `ApprovalPlugin`, set only by the reschedule); endings store notes too but keep the generic "SUB-… changed after this was asked, so this request has expired.". The lookup uses `audit_events_org_target_idx` and runs only for expired-stale requests of opted-in actions. The approve **toast** on a stale request is still the engine's generic sentence (as CHANGES records). 4 tests in `reschedule.expiry.test.ts` ("what the approval detail says of a stale expiry": a receipt, a waiting reversal, an approved reversal, an ending unchanged).
    - **Fixture `allocations reschedules`** = `endings` plus Aisha's ₦1,000,000.00 from Adaeze today (`FT-ADZ-PART-03`, through `recordReceipt`, oldest due first). In the e2e world it finishes instalment 7 (₦654,169.00) and part-pays **instalment 8** with ₦345,831.00, not instalment 3 as §7 guessed. The e2e asserts the real figures: "Instalment 8: ₦345,831.00 paid stays; ₦2,133,336.00 joins the balance.", 17 months of ₦2,458,824.00 from 30 Dec 2026. Chidi's real default is 12 months, six open rows of £2,450.00 "≈ ₦4,802,000". §8's worked numbers stay the Vitest world's.
    - **E2E:** `reschedule-plan.spec.ts` (7 tests) and `reschedule-plan-click.spec.ts` (7 tests), each on desktop and 375 px: 28 in all. Helpers in `e2e/support/reschedule.ts`; `Mail` gains `attachments`. Not done as §8 said: "Schedule revised on … Balance unchanged." is printed only in the statement PDF (the dev mailbox keeps attachment names and the repo has no PDF-text reader), so the e2e checks the email's figures, its PDF attachment and the statement download, and the line stays covered by the API statement tests. **Open Approvals** on a reversal blocker isn't reachable: `BlockerNote` (`end-blocker.tsx`) shows **Open receipt** whenever there's a receipt and the viewer has Finance view, so the click spec clicks that. The no-rule refusal and the no-email buyer are set up by SQL in the test, and Activity's **Show more** is made certain by copying 12 older audit events.
    - **Review fix pass (ui-designer A1, A2, B12):** the approval compare goes side by side only from a ~896 px pane (`@4xl`); below that it stacks, so *Now*'s Status column no longer clips at 1440. A pound plan shows "≈ ₦…" per row and the rate once under the tables, so "£2,450.00" no longer truncates. **See the request** on every waiting banner is 44 px tall on phones. Home's first load unchanged at 199.9 KB; Approval schedules 1.6 KB.
    - **Left for later** (from the PR 7 UI review, `pr7-ui-review.md` in the session notes): a stale request still reads *Waiting* until someone approves it (lazy expiry, spec owner answer 8; owner question in the PR); the maker isn't shown the reject comment on the sale; the picker lists blocked sales; the default next due can pull a far-ahead plan earlier; **Ask again** has no header hint or "Filled in from your earlier request."; the part row sits in date order, so instalment numbers read out of order.
- **Release:** `finance` and `sales` stay `internal`. Before `finance` leaves `internal`: the security review of the money guards and the system send, and an approval rule check per organization (the migration's default rule).

## 10. Docs (implementer commits, in the PR named)

- **J-SAL-05** (`04-sales.md`, PR 7): steps as built (⋯ or ⌘K, the sheet's defaults and summary, **Send for approval**; the approver's 2 clicks); behind the scenes (frozen request, split part rows with moved allocations, charges re-dated, rows stay one version, statement emailed as a system send outside the 3-a-day limit, no ledger posting, no letter reissued); watch for (each blocker, `schedule_changed`, expiry on a receipt, an approved reversal or a passed date, the ending blocked while waiting, no email, a pound plan, only fees left). Test files. **Status: built (slice 8).**
- **J-SAL-06:** *Watch for* gains "a reschedule waiting blocks ending". Also remove the duplicated refund-terms paragraph (lines 86 and 88 say the same).
- **J-SAL-04:** "a rescheduled sale leaves *Overdue buyers* at once; its new rows get their own reminders".
- **Golden thread** step 19: J-SAL-05 built; "the seed leaves Tunde overdue; the reschedule is done live (e2e)".
- **SCREENS:**
  - Row 131: built, with the departures.
  - Row 129: ⋯ **Reschedule plan**, waiting banner, "rescheduled" header, part rows, **Earlier schedules**, the Activity card.
  - Row 132: the new blocker.
  - Row 29 (Approvals): the reschedule detail with both schedules and **Ask again**.
  - Row 287: revised line, current rows.
  - Row 295: the new-schedule email.
  - The ⌘K row.
- **CHANGES:** ReschedulePlan departures (§6); the engine's no-approver sentence instead of the spec's; the expiry toast is the engine's generic sentence with the spec's words as the request's note; the Activity card's first build (no filters).
- **DOMAIN.md** (spec's list):
  - *Reschedule* replaced.
  - *Instalment* `void` "(sale ended, or replaced by a reschedule)".
  - *Ending* "or a reschedule waits".
  - *Statement of account* "After a reschedule it shows the current schedule and the date it was revised."
  - *Approvable action* confirms *Reschedule a payment plan*.
  - New: *Part row* ("the paid part of a part-paid row kept after a reschedule, same label, marked part") and *Moved allocation* ("an insert-only allocation that carries a part payment to its part row; per-receipt reads skip the one it replaced").
- **Decision records:**
  - 0042's status line repeats the 0053 amendment sentence twice; keep one.
  - 0053 and 0054 status: "Built in Sales slice 8 PR 2–3: `schedule_reschedules` (0086, guards 0087), `schedule_rows.split_from_row_id` marks the part row, `notMovedSql` and `allocation-readers.test.ts`."
  - 0054's reader list is corrected in its status note: only per-receipt reads needed it (receipt detail, reversal request, repeat check, the fit trigger); per-row reads (money, Finance home) were already right.
- **Help:**
  - `docs/help/sales/reschedule-a-payment-plan.md` (new).
  - Updated: `sales/cancel-or-default-a-sale.md` (blocked while a reschedule waits), `sales/chase-overdue-buyers.md` (rescheduled buyers leave the list), `finance/statement-of-account.md` (revised line, current rows), `finance/reverse-a-receipt.md` (a reversal approved while a reschedule waits expires it; reversing a part payment reopens its part row).
  - Linked from `docs/help/README.md`.
- **CHANGELOG:** "Reschedule a buyer's payment plan: spread what's left over new months, see the new schedule as you type, and send it to Finance for approval. The buyer is emailed their statement with the new schedule once it's approved; earlier schedules stay on the sale."
- **RUNBOOK:**
  - "A new-schedule email failed": find `finance.statement.issued` with reason `rescheduled` missing for a `sales.schedule.rescheduled`, and Sales emails the statement from the sale.
  - A read-only query listing moved allocations for a receipt.
- **Review checklist** (`.claude/skills/review-checklist/SKILL.md`, money section): "Per-receipt reads of `receipt_allocations` skip moved ones (`notMovedSql` / `allocationNotMoved`); `allocation-readers.test.ts` must list every file", with the grep `rg -n "receipt_allocations|receiptAllocations" apps/api/src --glob '!*.test.ts'`.
- **Why no new decision record:**
  - The hard-to-reverse choices (reschedule as a record, rows in one version, the moved allocation and the guard changes) are 0053 and 0054, already accepted.
  - What this plan adds is reversible and local: `split_from_row_id`, the system statement send, and the engine's optional after-commit notice.

## 11. Risks

- **A per-receipt reader that forgets moved allocations** double-counts a part payment on a receipt's screen. Mitigation: one helper, the source-scan test that fails on any unclassified file, the review checklist grep, and the moved-allocations behaviour test. The ledger (when built, 0043) must treat a moved allocation as no money movement; this is noted in 0054's status.
- **Guard rewrite on a money trigger** (`receipt_allocations_fit`, `schedule_rows_balance`). A slip would refuse receipts or imports. Mitigation: replace whole functions from 0062/0074 with the smallest diff; every existing guard test reruns; the 2,000-sale import perf test gates PR 2; the security review.
- **Approving on stale money.** Covered by the frozen received figure and receipt set, the digest recomputation and the concurrency tests. A held cash receipt landing while waiting expires it (receipt set changed).
- **Deadlock.** The lock order (§2) keeps every path subscription-first; the concurrency tests include the reminder job and an ending.
- **Toast honesty.** Without the engine's after-commit notice the approver would read "emailed" on a failed send; PR 4 makes the toast follow the send and emails the maker.
- **Approve latency.** The statement render now runs before the approve response (as the discount's letter). If it exceeds 2 s p95 in practice, move the send to a fire-and-forget after the response (follow-up).
- **Reminder race.** A reminder job batch that read rows just before an approval committed may send one reminder for an old row that day. Accepted (0052: money read at run time; at most one a day).
- **Activity card exposure.** It shows the sale's audit events to Sales view (Facility, Viewer). Nothing AML targets a subscription (held cash and reversals target receipts), but security reviews the action list (question 2).
- **Payload size.** ~20 KB jsonb per request at 60 months; the approvals list never selects it.
- **Home budget (199.8 of 200 KB).** Nothing is added to the first load and the FORBIDDEN list enforces it in CI; any growth is fixed by making the import lazy, never by raising the budget.

## Questions for the owner
All three decided by the owner on 20 Dec 2026, as recommended. The plan above reads as decided.

1. **Only fees left to pay.** A sale can have every instalment paid and only a fee unpaid (a survey fee due with the last instalment, or its rest). There are no months to spread over, and the spec keeps fees as their own rows and doesn't move a single row. *Recommended:* refuse with "Only fees are left to pay on SUB-0098. There's nothing to spread over months." (a blocker after *Nothing is left to pay*). Finance records the fee, or Sales logs a promise to pay. *Why:* re-dating one fee is the "move one row" the spec leaves out, and it keeps the function's rule simple: the spread is always above zero. *Owner's decision, 20 Dec 2026 (as recommended):* refuse, with the blocker above.
2. **Who sees the sale's Activity.** The SubscriptionDetail board has an Activity column, not built yet; the spec puts reschedule history there. *Recommended:* everyone with Sales view on the sale (as a unit's Activity), with approval requests' requested and approved events folded into the module's own lines. *Why:* the same people already see the sale, its schedule and its letters; nothing AML-sensitive targets a subscription. *Owner's decision, 20 Dec 2026 (as recommended):* everyone with Sales view on the sale.
3. **Who can Ask again.** *Recommended:* anyone who could ask (Sales edit with access to the sale), not only whoever asked first; the new request names the person who sends it. *Why:* the expired request's maker may be away, and the approver who triggered the expiry usually tells whichever salesperson is on the account. *Owner's decision, 20 Dec 2026 (as recommended):* anyone with Sales edit and access to the sale.
