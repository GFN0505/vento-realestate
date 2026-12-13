# Plan: Payments & collections, slices 1–2 (plans and schedules, manual receipts)

- **Status:** approved (owner, 8 Dec 2026: the questions in [Sales slice 3's plan](sales-and-crm-slice-3.md#questions-needing-the-owners-decision), which cover both plans, answered as recommended)
- **Spec:** [docs/specs/payments-and-collections.md](../specs/payments-and-collections.md) (approved 8 Dec 2026). This plan uses slices 1–2, *How it works* (template, schedule, instalment status, read model, collection accounts, receipt, reversal), *The seam with Sales*, *Permissions*, *Approvals* (`finance.receipt.reverse`), the slice 1–2 acceptance criteria, *Role homes* (slice 1–2 rows), *UI copy*, *Seed data* and *Departures*.
- **Ships with:** [Sales & CRM slice 3](sales-and-crm-slice-3.md), in one release (payments question 1). The PR split, release hold, web routes, Home budget and security review are in that plan's §15; this file holds the payments half.
- **Journeys:** J-FIN-09 (plans and accounts), J-FIN-01, J-FIN-04 (plan's own currency), J-FIN-05, J-SAL-03 step 4 (plan step), golden thread steps 9, 12 and 14.
- **PRs built by payments:** PR 1 *Payments plans API*, the payments files in PR 3 *Sales subscribe API* (schedules, money read, the payments side of the seam), PR 4 *Receipts API*. Frontend builds PR 7 *Receipts web* and the Payment plans settings page in PR 5.
- **Migrations:** `0052_payment_plans` + `0053_payment_plans_guards` (PR 1), `schedule_rows` inside Sales' `0056_subscriptions` + `0057_subscriptions_guards` (PR 3), `0061_receipts` + `0062_receipts_guards` (PR 4, built; renumbered after `0060_land_lagos_today`), and `0063_receipts_holds` (hold reason, the record sheet's `requestKey`; owner, 13 Dec 2026: same-day cash adding up to the limit and foreign cash at the higher rate are held too).
- **Decision records:** **0042** *The Sales–payments seam* (shared with Sales), **0043** *Receipts carry what the ledger needs; the ledger posts earlier receipts once when it ships*. Paystack per company (spec record 3) waits for slice 7.
- **Written:** 8 Dec 2026 by the architect.

## 1. Summary

**The jobs:**
- **Olumide (MD)** opens Settings → **Payment plans**. Four starter plans are there; he opens **24 months**, sets *Price change* +12%, **Save plan** (2 clicks). "24 months saved. New subscriptions use it; existing ones don't change."
- **Grace (sales)**, in the plan step of a new subscription, picks a plan; deposit, months and first instalment are pre-filled; the schedule appears under it as she types, worked out in the browser by the same shared function the server uses (no network round trip).
- **Aisha (finance manager)** adds the Wema Bank account buyers pay into: Finance → **Bank accounts** → **Add account** → **Save account** (2 clicks).
- **Tunde Ola (finance officer)** gets a bank alert "ADAEZE OKONK A14 ₦29,750,000". Subscription → **Record receipt** (1) → amount typed, date today, method and account pre-filled, reference typed; the allocation preview reads "₦25,500,000 to the deposit (paid), ₦4,250,000 to the legal fee (paid). Deposit fully paid. SUB-0142 becomes active." → **Record ₦29,750,000.00 receipt** (2). Under 20 seconds. The receipt PDF is emailed after commit; the sale is `active` in the same transaction.
- **A wrong receipt** is reversed: **Reverse receipt** → reason, why → **Send for approval**; Aisha approves; nothing is deleted.
- **Kelechi's ₦6,000,000 cash** is recorded and **held for AML review**: it counts on his balance at once, but no receipt goes out until Ngozi (Compliance edit, not the recorder) clears it with a note.

**What ships:**
- **Slice 1 (`sales` flag):** `payment_plan_templates` (+ projects), starter templates for every organization, the shared schedule, status and allocation maths, `schedule_rows`, `subscriptionMoney`, the seam functions Sales calls in its transactions (create, extend offer, lapse), and the Payment plan card's data on the subscription.
- **Slice 2 (`finance` flag):** `collection_accounts`, `receipts`, `receipt_allocations`, `receipt_reversals`; record, list, detail, PDF, email, Share; reversal through the engine (`finance.receipt.reverse`); the AML cash hold on two new statutory rules; `paymentInstructions`; `sales.onMoneyChanged` called in every money transaction; the ledger seam (a no-op until the ledger ships, decision 0043); Finance home tiles and queue; MD *Collected this month*; ⌘K; the setup checklist item.

**Not in these slices:** opening positions (slice 3, with Sales' import), reminders and ageing jobs (4), refunds (5), reschedules (6), Paystack (7), statement import (8), cross-currency receipts (R2), the ledger itself, an FX rates table (Finance's spec; see Sales question 4).

**Codebase facts that shaped the design:**
- **There is no FX rates table.** Every foreign rate in this release is typed with source and date; the "Edited" tag and "differs from CBN by 2.1%" need Finance's rates and are left out (Sales question 4).
- **Jobs are CLI commands run by cron** (`platform/cli/main.ts`, RUNBOOK: `approvals expire`, `files sweep`), each `VENTO_CRON=1`, batched, safe to rerun, and backed by a check on read. Payments slices 1–2 need **no job**: statuses and ageing are worked out on read (spec).
- **Numbers** come from `record_counters` (`lib/counters.ts`); `CounterKind` gains `receipt`.
- **PDFs** follow decision 0037 (`po-pdf.service.ts`: snapshot, render under a row lock, `storeGenerated`, 5-minute link, `pdf_failed`). Branding arrives with Sales slice 3 PR 2 (`brandFor`).
- **The approvals engine** (`approvals/plugin.ts`) gives `requestOrRun`, `excluded`, `execute` with `StaleError`, and `whenNoRule: 'refuse'` (0026).
- **`otherVerifierExists`** (`modules/sales/kyc-verifiers.ts`) already answers "who else with Compliance edit covers these companies", which clearing held cash reuses.
- **Statutory rules** are read with `findRuleOn(db, code, day)` (`platform/statutory.ts`); `value` is `numeric(18,4)` since 0049, so naira limits fit.
- **The Land & legal role has no Finance access** (`default-roles.ts`), so Ngozi clears held cash through a Compliance-gated procedure, not the Receipts list (§5).

---

## 2. Data model

### Payment plan template (`payment_plan_templates`, `payment_plan_template_projects`)
- Organization-wide (no `entity_id`): name (2–40, unique among live ignoring case), `deposit_min_percent numeric(5,2)` (1–100), `max_months smallint` (0–120; 0 only with 100%), `price_change_percent numeric(5,2)` (−20 to +30, default 0), `all_projects boolean` (default true) or chosen projects, `is_default`, `retired_at`/`retired_by_user_id`, `version`, `created_by_user_id`.
- **One live default** (partial unique). Retiring the default is refused: "Pick another default first." Up to 20 live, counted under an advisory lock `plan-templates:<org>`.
- **Delete** only when no subscription used it (FK restrict from `subscriptions.plan_template_id`, then CONFLICT `template_in_use`: "24 months is used by 33 subscriptions. Retire it instead."). Retire and restore have Undo.
- **Starter templates** for every organization: inserted by `0053` for existing organizations and by organization creation (beside `seedDefaultRules`): Outright (100%, 0), 6 months (40%), 12 months (30%, default), 24 months (30%), all 0%. Seeding at creation is the same in effect as "when `sales` first becomes available" (they're invisible until it is) and needs no availability hook.
- **Edits never reach a subscription:** Sales copies name, minimum, months cap and price change when it creates one (decision 0042).
- **Offered on a project** = live and (`all_projects` or a row in `payment_plan_template_projects`). The plan step selects the default if offered, else the first offered by name.

### Schedule (`schedule_rows`)
- Rows of one subscription: `entity_id` (the subscription's), `subscription_id`, `version smallint` (1 now; reschedules add 2…), `position smallint`, `kind` (`deposit`, `charge`, `instalment`), `instalment_number`, `subscription_charge_id` (charges), `label`, `due_on date`, `amount numeric(14,2)`, `currency`, `voided_at`, `void_reason` (`lapsed`, `ended`, `rescheduled`).
- **Never edited** except two things: `due_on` of the version-1 deposit row and charges due with it while the subscription is `offered` (Extend offer, question 13); `voided_at` once.
- **Instalment status is never stored** (§4 maths): `upcoming`, `due`, `partially_paid`, `paid`, `overdue`, `void`, from the row, its counted allocations and Lagos today. One SQL fragment (`instalmentStatusSql`) and its TS twin (`instalmentStatus`), kept equal by a parity test (the `price-sql` precedent).
- **Total invariant:** for each subscription and version, the live rows sum to the contract price plus its charges in the plan's currency (a deferred constraint trigger, §3).

### Money read model (`subscriptionMoney`)
`subscriptionMoney(tx, organizationId, subscriptionIds, today)`: one batched query, the only way anyone reads money (decision 0042). Per subscription, in the plan's currency: `currency`, `contractTotal`, `received`, `balance`, `credit`, `percentPaid` (rounded down; 100 only when fully paid), `depositAmount`, `depositReceived`, `depositPaid`, `nextDue { dueOn, amount } | null`, `overdue { amount, oldestDueOn, days, bucket } | null`, `fullyPaid`. `depositAmount` and `depositReceived` are additive to the spec's list (Home's "₦10,000,000 of ₦25,500,000 deposit received").
- **Received** = allocations of receipts whose status isn't `reversed` (held cash counts) + credit. **Credit** = counted receipts' amounts not allocated to any row.

### Collection account (`collection_accounts`)
- Owned by a company (`entity_id`): `bank_code` (from the shared list of Nigerian banks; null for a bank abroad), `bank_name`, `account_name`, `account_number`, `currency` (NGN, USD, GBP, EUR), `show_on_letters` (default true), `archived_at`/`by`, `version`, `created_by_user_id`.
- A Nigerian bank's number is 10 digits (NUBAN); a bank abroad takes 6–34 letters and digits (IBAN-sized). Unique per company on (bank name, number) among live accounts. Archived, never deleted.
- **`paymentInstructions(tx, ctx, subscription)`** returns the company's live, shown accounts in the plan's currency (oldest first: the first leads the letter) and the narration "Use SUB-0142 as the narration." With none: `{ accounts: [], missing: true }`, and the letter keeps "Payment details will follow from our finance team."

### Receipt (`receipts`) and allocation (`receipt_allocations`)
- **One subscription per receipt**, numbered `RCT-0001` per organization. Owned by the subscription's company (`entity_id`, composite FK through the subscription so it can't differ).
- **Fields:** `subscription_id`, `contact_id` (the buyer, copied), `number`, `reference` (RCT-0031), `kind` (`receipt`; `opening` is added now for slice 3, unused), `received_on date`, `amount`, `currency` (= the plan's), `fx_rate numeric(18,6)`, `fx_rate_source` (`cbn_official`, `bank`, `manual`), `fx_rate_date`, `amount_ngn` (= amount for NGN; amount × rate rounded half up to the kobo otherwise), `method` (`bank_transfer`, `foreign_transfer`, `pos`, `cash`, `cheque`, `card`; card only from Paystack later), `collection_account_id`, `bank_reference` (≤ 80), `note` (≤ 300), `status` (`recorded`, `held`, `reversed`), `held_rule_id` (the statutory rule that held it), `cleared_at`/`by`/`note`/`no_other_clearer`, `duplicate_of_receipt_id` (when **Record anyway** was used), `recorded_by_user_id`, `snapshot jsonb` (the PDF's, frozen at record), `pdf_file_id`, `emailed_at`, `reversed_at`.
- **Allocations** are append-only rows `(receipt_id, schedule_row_id, amount, currency)`, written once at record time, oldest due first (deposit, then charges, then instalments by number on the same date). They stop counting when their receipt is reversed; they're never deleted or moved.
- **Status machine:**
```
record ─▶ recorded                          (method ≠ cash, or cash below the limit)
record ─▶ held ──Clear (Compliance edit, not the recorder or the sale's agent, note)──▶ recorded
recorded ──Reverse (approval)──▶ reversed     held ──Reverse (approval)──▶ reversed
```
- **Which subscriptions take receipts:** `offered`, `active`, `completed`. Others: CONFLICT `subscription_closed` ("SUB-0142 lapsed on 15 Dec 2026. Ask sales to start a new subscription, then record the money there.").
- **Duplicate reference:** the same `bank_reference` (case and spaces ignored) and amount in the company within 90 days returns CONFLICT `possible_duplicate_receipt` naming the receipt; **Record anyway** sends `duplicateOf` and is audited `finance.receipt.duplicate_overridden`.
- **Large cash (AML hold):** method `cash` and `amount_ngn` ≥ the rule for the buyer contact's kind on `received_on` (`aml.cash_limit_individual` or `aml.cash_limit_company`). **No rule for the date holds every cash receipt** (question 6 in Sales' plan). Held receipts are allocated and counted, but get no PDF or email until cleared.
- **Clearing** (`compliance.edit`): not the recorder, not the sale's agent; when nobody else could (`otherVerifierExists` with those excluded, covering the receipt's company), it's allowed and recorded `no_other_clearer` with "No one else could clear" (Sales question 6).

### Reversal (`receipt_reversals`)
- One per receipt: `reason` (`recorded_twice`, `wrong_subscription`, `wrong_amount`, `recalled_by_bank`, `aml_review`, `other`), `note` (Why?, 3–500), `requested_by_user_id`, `approval_request_id`, `approval_basis`, `created_at` (= reversed at). Written by the plug-in's `execute`, in the approving transaction, with the receipt's status move; a trigger refuses a `reversed` status without its reversal row.
- The buyer isn't emailed. The PDF re-renders with "Reversed on 9 Jan 2027 · approved by Aisha Bello" (a new generated file; the original stays).

### Ledger seam (decision 0043)
`ledgerPost(tx, { source: 'receipt' | 'receipt_reversal', id })` in `modules/payments/ledger-seam.ts`, called in the record and reversal transactions. It does nothing until the ledger ships. Each receipt already carries company, collection account, received on, amount, currency, rate, source, rate date and NGN equivalent, so the ledger never asks again. The ledger brick posts every receipt and reversal that has no journal entry once, idempotently, keyed by `(source, id)` on its own table.

---

## 3. Tables and migrations

All organization-scoped: `id()` (uuidv7), `organization_id` NOT NULL FK restrict, `unique (organization_id, id)`, composite same-organization FKs (0012), `...timestamps`. Entity-owned tables add `entity_id` with `(organization_id, entity_id) → entities`. Schema file `apps/api/src/db/schema/payments.ts`.

### `payment_plan_templates` (0052)
- Columns as §2. Checks: name 2–40; deposit 1–100; months 0–120; `max_months = 0 ⇒ deposit_min_percent = 100`; price change −20..30; retired-by only when retired; version ≥ 1; `not (is_default and retired_at is not null)`.
- Indexes: partial unique `(organization_id) where is_default and retired_at is null`; partial unique `(organization_id, lower(name)) where retired_at is null`; `(organization_id, retired_at, name)` (list); user ids.

### `payment_plan_template_projects` (0052)
- `template_id`, `project_id`; FKs `(org, template_id)`, `(org, project_id) → projects`; unique `(template_id, project_id)`; index `(organization_id, project_id)` (offered on a project).

### `schedule_rows` (in Sales' 0056, built by payments)
- FK `(organization_id, subscription_id, entity_id) → subscriptions (organization_id, id, entity_id)` so the company can't differ; `(organization_id, subscription_charge_id) → subscription_charges`.
- Checks: `amount > 0`; currency in (NGN, USD, GBP, EUR); `kind = 'instalment' ⇔ instalment_number is not null`; `kind = 'charge' ⇔ subscription_charge_id is not null`; void pair; label 1–60.
- Indexes: unique `(subscription_id, version, position)`; `(organization_id, subscription_id) where voided_at is null` (money read); `(organization_id, entity_id, due_on) where voided_at is null` (overdue and Home); unique `(subscription_id, version) where kind = 'deposit'`.

### `collection_accounts` (0061)
- Checks: `bank_code is null or account_number ~ '^[0-9]{10}$'`; `bank_code is not null or account_number ~ '^[A-Z0-9]{6,34}$'`; names 2–80; archived pair.
- Indexes: partial unique `(organization_id, entity_id, lower(bank_name), account_number) where archived_at is null`; `(organization_id, entity_id, currency) where archived_at is null and show_on_letters`.

### `receipts` (0061)
- FKs: `(org, subscription_id, entity_id) → subscriptions`; `(org, contact_id) → buyer_profiles (organization_id, contact_id)`; `(org, entity_id, collection_account_id) → collection_accounts (organization_id, entity_id, id)` (needs that unique on accounts) so **an account of another company can't be used**; `(org, pdf_file_id) → files`; `held_rule_id → statutory_rules`; `(org, duplicate_of_receipt_id) → receipts`.
- Checks: `amount > 0`; `(currency = 'NGN') = (fx_rate is null)`; fx triple all set or all null; `fx_rate > 0`; `amount_ngn = case when currency = 'NGN' then amount else round(amount * fx_rate, 2) end`; `status = 'held' ⇒ method = 'cash'`; cleared fields set together, and only on a cash receipt (`held_rule_id` is null when no rule covered the date); `reversed_at` iff status `reversed`; `bank_reference` ≤ 80; note ≤ 300; `kind = 'receipt' ⇒ number is not null`.
- Indexes: unique `(organization_id, number) where number is not null`; `(organization_id, subscription_id, received_on)`; `(organization_id, entity_id, received_on desc)` (list and Home); `(organization_id, status) where status = 'held'`; `(organization_id, entity_id, lower(regexp_replace(bank_reference, '\s', '', 'g')), amount, received_on)` (duplicate check); user ids.

### `receipt_allocations` (0061)
- FKs `(org, receipt_id)`, `(org, schedule_row_id) → schedule_rows`. Check `amount > 0`. Unique `(receipt_id, schedule_row_id)`. Indexes `(organization_id, schedule_row_id)`, `(organization_id, receipt_id)`.

### `receipt_reversals` (0061)
- FKs `(org, receipt_id)` unique, `(org, approval_request_id) → approval_requests`. Checks as `price_lists` (`approval_basis = 'rule' ⇒ request`); note 3–500.

### Enums
From shared constants: `schedule_row_kind`, `schedule_void_reason`, `receipt_kind`, `receipt_method`, `receipt_status`, `fx_rate_source` (shared with Sales' subscriptions; created in 0056 by Sales, reused), `reversal_reason`. `file_purpose` gains `receipt_pdf` (generated only).

### Guards
- **`0053_payment_plans_guards`:** templates never deleted once used (FK) and never moved between organizations; the **starter-template data insert** for every existing organization (idempotent); TRUNCATE refused.
- **In `0057_subscriptions_guards` (schedule rows):** no delete; only `due_on` (version-1 deposit and with-deposit charge rows, while the subscription is `offered`) and `voided_at`/`void_reason` (once) may change; the **deferred constraint trigger `schedule_rows_balance`**: at commit, for every subscription touched, live rows of the newest version sum to `subscriptions.contract_price + sum(subscription_charges.amount)`.
- **`0062_receipts_guards`:**
  - receipts: no delete; only `status` (`recorded → reversed`, `held → recorded | reversed`), the cleared fields (once), `pdf_file_id` (set or replaced only by a reversal's re-render), `emailed_at` and `reversed_at` (once) change; `reversed` needs a `receipt_reversals` row in the same transaction (deferred);
  - allocations and reversals: append-only;
  - **deferred `receipt_allocations_fit`:** a receipt's allocations sum ≤ its amount; a row's counted allocations (receipts not reversed) sum ≤ the row's amount;
  - collection accounts: no delete; `account_number`, `bank_code` and `currency` frozen once a receipt names the account;
  - TRUNCATE refused;
  - **data:** default rule *Reverse a receipt* (Any: Finance) for every organization; the two statutory rows (§6).
- Every guard raises `check_violation` naming itself (`GuardName`).

### Migration safety
Additive only: new tables and enums, one enum value (`receipt_pdf`), data inserts. Nothing to backfill. Test `pnpm db:migrate` from `0051` with the golden-thread seed.

---

## 4. Money maths (shared, `packages/shared/src/payments/`, decimal.js via `@vento/shared` `Decimal`, ties half away from zero: `ROUND_HALF_UP` in decimal.js and Postgres `round(numeric, n)` both do this, so a negative plan change of −₦500.50 is −₦501)

- **`schedule.ts` · `buildSchedule(input)`** → `{ rows, totals, errors }`, used by the plan step in the browser and by `createSchedule` on the server (which never trusts the browser's rows):
  - deposit = given amount, or `round(contract × pct ÷ 100, 2)`; at least `round(contract × min ÷ 100, 2)`, at most contract. "Deposit must be at least 30% (₦25,500,000.00)."
  - remainder R = contract − deposit; regular = R ÷ N **rounded up to 0 dp**; last = R − regular × (N − 1); refuse when last ≤ 0 ("24 instalments are too small to round. Use fewer months.").
  - due dates: `addMonthsKeepDay(first, k)` on ISO date strings (the day of the first date, clamped to the month's end; never drifts); no weekend or holiday moves. First instalment after the deposit date and within 12 months of it.
  - charges: Sales passes each charge's amount in the plan's currency (§ Sales question 5); with the deposit (same date) or with the last instalment (deposit's date for an outright plan).
  - order: deposit (**Full payment** at 100%), with-deposit charges, instalments 1…N, last-instalment charges.
  - `scheduleDigest(rows)`: `kind|due|amount` joined; Sales sends the preview's digest and the server refuses a mismatch ("The plan changed. Check the schedule and create again.").
- **`status.ts` · `instalmentStatus(row, paid, today)`** with the SQL twin; due window 7 days; overdue from the day after due; bucket 1–30, 31–60, 61–90, 90+.
- **`allocate.ts` · `allocate(rows with paid, amount)`** → `{ lines, credit }`, oldest due first by `(due_on, kind rank deposit < charge < instalment, position)`. The Record receipt sheet's preview runs this same shared `allocate` in the browser and sends it as `expectedAllocation`; the server allocates again and refuses with `allocation_changed` when the digest differs, so the browser never decides what is paid. The preview copy ("₦3,000,000 received: ₦2,479,167 to instalment 3 (paid), ₦520,833 to instalment 4 (₦1,958,334 left).") comes from `allocationWords`.
- **`money.ts` · `percentPaid(received, total)`** = floor(received ÷ total × 100), 100 only when received ≥ total; `amountNgn(amount, rate)` = round(amount × rate, 2).
- **Property tests** (`schedule.property.test.ts`, 10,000 cases, seeded fast-check if present, else a seeded generator): prices to ₦10bn, deposits min..100%, 1–120 months, NGN and GBP: total exact; regular instalments equal; 0 < last ≤ regular; refusal exactly when last ≤ 0; allocation of random receipts never over-allocates and sums exactly.
- **No `number` touches money:** a Biome restricted-syntax rule (or test grep, as `review-checklist`) flags `parseFloat`/`Number(` on amount fields under `payments/`.

---

## 5. Contract (`packages/shared/src/payments/`: `plans-schema.ts`, `schedule-schema.ts`, `receipts-schema.ts`, `accounts-schema.ts`, `contract.ts`)

Plans ride `forFeature('sales')` under `sales.planTemplates.*`; money rides `forFeature('finance')` under a new `finance` namespace registered in `packages/shared/src/contract.ts`. Inputs are `strictObject`; money is the shared `money` string; lists use `paginated`.

| Procedure | Input (sketch) | Output | Errors |
|---|---|---|---|
| `sales.planTemplates.list` | `{ status: 'live'\|'retired' }` | `{ items: templateRow[] }` (≤ 20 live; `inUse` count, projects, default) | – |
| `sales.planTemplates.forProject` | `{ projectId }` | `{ templates: offeredTemplate[], defaultId }` | NOT_FOUND |
| `sales.planTemplates.create` / `update` | `{ name, depositMinPercent, maxMonths, priceChangePercent, projectIds: 'all'\|id[], isDefault }` (+ `id, expectedVersion`) | `templateRow` | CONFLICT `name_taken`, `too_many_templates`, `stale`; BAD_REQUEST `outright_months` |
| `sales.planTemplates.retire` / `restore` / `remove` / `setDefault` | `{ id }` | `templateRow` / void | CONFLICT `default_retire` ("Pick another default first."), `template_in_use` |
| `sales.schedules.preview` | the `buildSchedule` input | `{ rows, totals, errors }` | – (server twin for tests and for clients without the shared function) |
| `finance.collectionAccounts.list` | `paginationInput.extend({ entityId?, currency?, archived? })` | `paginated(accountRow)` | – |
| `finance.collectionAccounts.create` / `update` / `archive` / `restore` | `{ entityId, bankCode?, bankName, accountName, accountNumber, currency, showOnLetters }` | `accountRow` | CONFLICT `account_taken`, `account_in_use` (number change after use), `stale`; BAD_REQUEST `account_number_invalid` |
| `finance.receipts.subscriptions` | `{ q (≥ 2), pageSize ≤ 8 }` | subscription picks: ref, buyer, unit, project, company, currency, balance | rate-limited 60/min per member |
| `finance.receipts.draft` | `{ subscriptionId }` | `{ subscription summary, currency, accounts[], lastAccountHint, defaultMethod, buyerEmail(masked), rows with paid, lastRate?, cashRule { limitNgn, verified } \| null }` | NOT_FOUND, CONFLICT `subscription_closed` |
| `finance.receipts.record` | `{ subscriptionId, amount, receivedOn, method, collectionAccountId, bankReference?, note?, fx?: { rate, source, date }, expectedAllocation: digest, duplicateOf?: id, emailReceipt }` | `{ receipt, allocation, held, subscriptionStatus, emailed: 'pending'\|'skipped' }` | CONFLICT `subscription_closed`, `allocation_changed` ("SUB-0142 changed while you were recording…"), `possible_duplicate_receipt` (with the match), `wrong_currency` (R1 message), `account_not_company`; BAD_REQUEST `date_in_future`, `date_before_subscription`, `fx_needed`, `method_not_allowed` (card) |
| `finance.receipts.list` | `paginationInput.extend({ q?, status?: 'held'\|'reversed', entityId?, from?, to?, sort })` | `paginated(receiptRow).extend({ monthTotalNgn, monthCount })` | – |
| `finance.receipts.get` | `{ id }` | `receiptDetail` (what it paid, recorder, reversal, `can { reverse, clear, email }`, `refusals`) | NOT_FOUND |
| `finance.receipts.pdfLink` / `email` | `{ id }` | `{ url, expiresAt, fileName }` / `{ emailed }` | CONFLICT `receipt_held` ("Held for AML review. The receipt goes out once it's cleared."), `pdf_failed`, `no_email` |
| `finance.receipts.reverse` | `{ id, reason, note }` | `{ status: 'pending', approvers } \| { status: 'done' }` | CONFLICT `already_reversed`, `reversal_pending`, `approval_rule_missing` ("Reversing a receipt needs an approval rule for Victoria Gardens Dev. Ltd. …") |
| `finance.heldCash.list` / `get` / `clear` | `{}` / `{ id }` / `{ id, note }` | held receipts (for Compliance) / `heldDetail` / `receiptDetail` | FORBIDDEN `clearer_is_recorder` ("You recorded this receipt, so someone else clears it."), `clearer_is_agent`; CONFLICT `not_held` |
| `sales.subscriptions.receipts` | `{ subscriptionId }` | receipts on the subscription (number, date, amount, method, status) and `pdfLink` per receipt | NOT_FOUND |

- **`common/errors.ts`** gains the codes above. `STATUTORY_CODES` gains `aml.cash_limit_individual`, `aml.cash_limit_company` with `MISSING` texts ("…no cash limit for 12 Jan 2027 yet, so every cash receipt is held for review.").
- **Shared:** `NIGERIAN_BANKS` (code, name; the CBN list, a constant because it's reference data, not a statutory rule), `RECEIPT_METHOD_LABELS`, `INSTALMENT_STATUS_LABELS`.

---

## 6. Permissions, approvals, audit, statutory rules

| Procedure | Module × action ("Only … can ___") | Default roles | Scope |
|---|---|---|---|
| `planTemplates.list`, `forProject`, `schedules.preview` | sales.view | all with Sales view | organization-wide; `forProject` checks the project in `projectScope` |
| `planTemplates` writes | settings.edit + every company ("change payment plans": "Only owners and admins change payment plans.") | Owner, Admin | organization-wide (`orgWideAccess`) |
| `collectionAccounts.list` | finance.view | Owner, Admin, Finance | `entityScope` |
| `collectionAccounts` writes | finance.edit ("manage bank accounts") | Owner, Admin, Finance | company of the account |
| `receipts.subscriptions`, `draft`, `record` | finance.create ("record receipts": "Only finance can record receipts.") | Owner, Admin, Finance | subscription's company and project (`entityScope` + `projectScope`) |
| `receipts.list`, `get`, `pdfLink`, `email` | finance.view | Owner, Admin, Finance | as above |
| `receipts.reverse` | finance.edit ("reverse receipts") | Owner, Admin, Finance | as above |
| `heldCash.*` | compliance.edit ("clear held cash"), not the recorder or the sale's agent | Owner, Admin, Land & legal, Sales | receipt's company |
| `subscriptions.receipts` | sales.view | as Sales | subscription scope |

- **Approval `finance.receipt.reverse`** (catalog entry; plug-in `modules/payments/receipt-reverse.approvals.ts`): module `finance`, feature `finance`, label "Reverse a receipt", chip "Receipts", `hasAmount` (NGN equivalent), `irreversible: false`, `whenNoApprover: 'refuse'`, `whenNoRule: 'refuse'` (0026), `extraCondition` "Not whoever recorded it", `approveLabel` "Approve reversal of ₦3,000,000.00", defaults Any: Finance. `subject` = the receipt; `describe`: number, buyer, unit, amount in both currencies, what it paid, reason; `excluded`: the recorder; `execute` re-checks the receipt isn't reversed (else `StaleError`), writes `receipt_reversals`, moves the status, calls `ledgerPost` and `sales.onMoneyChanged`, audits `finance.receipt.reversed` with `approvalMetadata`. `released`: nothing held.
- **Not approvals** (question 9): recording and clearing.
- **Audit** (`audit/actions.ts`, labels in a new `audit/payments-labels.ts`): `sales.plan_template.created`, `.updated` (before → after), `.retired`, `.restored`, `.deleted`, `.default_set`; `sales.schedule.created` (metadata: version, rows, total), `.voided`, `.deposit_moved` (before → after date); `finance.collection_account.created`, `.updated`, `.archived`, `.restored` (account number shown as "··6789"); `finance.receipt.recorded`, `.held`, `.cleared` (`noOtherClearer`), `.duplicate_overridden` (receipt ids only), `.reversal_requested`, `.reversed`, `.emailed`; `finance.file.link_issued`. **Never** a buyer's email or phone, never a bank narration that could hold a name (stored on the receipt, not in audit).
- **Statutory rules** (in `0062` data; decision 0005; idempotent insert):
  - `aml.cash_limit_individual`, NG, `5000000.0000`, `naira`, from `2022-05-12`, unverified;
  - `aml.cash_limit_company`, NG, `10000000.0000`, `naira`, from `2022-05-12`, unverified;
  - source: "Money Laundering (Prevention and Prohibition) Act 2022, s.2(1): no individual or body corporate shall make or accept a cash payment in excess of ₦5,000,000 (individual) or ₦10,000,000 (body corporate) except through a financial institution. Starting point; compliance to confirm against the gazetted text and current SCUML guidance."
  - **While unverified the seeded value applies** (holding is the cautious act); with no row for the date, every cash receipt is held. `finance` and `sales` don't leave `internal` until compliance verifies both rules and the source-of-funds threshold (release checklist).
  - The Act says "in excess of"; the spec holds "at or above". The plan keeps the spec (stricter by one kobo) and lists it for compliance (Sales question 6). Section 11's reporting of single transactions above these amounts to SCUML within seven days is the Compliance spec's (not built).

---

## 7. Services (`apps/api/src/modules/payments/`)

- **`plans.service.ts`** (+ test): CRUD, retire, restore, delete, default, `ensureStarterTemplates(tx, organizationId)` (used by organization creation and the seed).
- **`plans-read.ts`:** list with `inUse` (one grouped count), `offeredOnProject(tx, ctx, projectId)`.
- **`plan-for-sale.ts`** (built in PR 1, code review): `templateForSale(tx, ctx, projectId, templateId)` reads the template `FOR SHARE`, live and offered on the project (NOT_FOUND, or CONFLICT `template_retired`); `saleScheduleInput(template, choices)` builds the schedule input with the **stored** template's deposit minimum and months cap and returns its price change %. **Sales' create (PR 3) must use both** (through `seam.ts`) and never take `depositMinPercent`, `maxMonths` or the price change from the client; only `schedules.preview` accepts client values.
- **`schedules.ts`** (the seam's payments side, decision 0042): `createSchedule(tx, ctx, sub, { digest, today })`, `moveDepositDate(tx, ctx, sub, newDate)` (refuses on or after the first instalment: CONFLICT `extend_past_first_instalment`), `voidSchedule(tx, ctx, sub, reason)`. Each takes the subscription row already locked by Sales, never locks it again, and audits its own event.
- **`money-read.ts`:** `subscriptionMoney` (one query: rows CTE ⨝ counted allocations CTE ⨝ credit CTE, `today` as a parameter, `instalmentStatusSql`); `scheduleOf(tx, ctx, subscriptionId, today)` for the Payment plan card.
- **`payment-instructions.ts`:** `paymentInstructions(tx, ctx, sub)`.
- **`accounts.service.ts`** (+ test).
- **`receipts.service.ts`** (+ test): `recordReceipt`. In one transaction: lock the subscription (`FOR UPDATE`, the lock order of decision 0042), refuse closed; check the account is the company's and in the currency; read rows with counted paid; `allocate`; compare with `expectedAllocation` (else `allocation_changed`); duplicate check; AML rule; number; insert receipt and allocations; snapshot (company letterhead via `brandFor`, buyer name, unit, what it paid, balance after); audit; `ledgerPost`; `sales.onMoneyChanged(tx, ctx, [subscriptionId], today)`. After commit (router): render and store the PDF (`receipt-pdf.service.ts`, 0037 pattern, purpose `receipt_pdf`) and email it when not held.
- **`receipts-read.ts`**, **`receipt-pdf.service.ts`**, **`receipt-emails.ts`** (from the company's name; "Thank you, Adaeze. We received ₦29,750,000.00 on 12 Dec 2026 for Unit A-14, Victoria Gardens Phase 2."; balance and next instalment; PDF attached; to the buyer only).
- **`held-cash.service.ts`:** list, get, clear (`otherVerifierExists` with the recorder and agent excluded); clearing renders and emails after commit.
- **`receipt-reverse.approvals.ts`** (+ `.approvals.test.ts`), **`ledger-seam.ts`**, **`finance-home.service.ts`** (tiles and queue; MD *Collected this month*).
- **`payments.router.ts`** (plans under `sales`, money under `finance`), registered in `apps/api/src/router.ts`; plug-in in `approvals/registry.ts`.
- **Boundary rule (0042):** `modules/payments` imports from `modules/sales` only `sales/seam.ts`; `modules/sales` imports from `modules/payments` only `payments/seam.ts` (which re-exports `schedules.ts`, `money-read.ts`, `plans-read.ts#offeredOnProject`, `payment-instructions.ts`). `src/test/module-boundaries.test.ts` greps imports and fails otherwise.

---

## 8. Web (built by frontend; routes and budget in Sales' plan §8)

| Screen | Board (approved?) | Build from |
|---|---|---|
| Payment plans `/settings/payment-plans` | PlanTemplates, approved; departures in spec | `PageHeader` "Payment plans" + subtitle; chips Live · Retired; `DataTable` Plan · Deposit · Months · Price change · Projects · In use, "Default" badge; cards on phones; read-only note for non-editors (`read-only-note.tsx`); **New plan** |
| Template sheet | PlanTemplates (sheet) | `SheetFrame`; Name, Deposit at least (%), Months up to, Price change (% with "5% off" / "+12%" words), Projects (All or `pick-chips`), Use as default; helper "0 months and a 100% deposit makes an outright plan."; ⋯ Retire / Delete with Undo toasts |
| Payment plan card (on subscription detail) | SubscriptionDetail, approved | "Received ₦29,750,000.00 of ₦89,250,000.00 · 33%", balance, next due, rows as a table (cards at 375 px) with derived badges; foreign rows "≈ ₦4,802,000 at ₦1,960/£ (CBN)" muted; **Record receipt** (finance.create); ⋯ later slices |
| Bank accounts `/finance/bank-accounts` | Finance (accounts part) | company groups; row "Wema Bank · 0123456789 · NGN · Shown on letters"; **Add account**; archived toggle; empty state copy |
| Collection account sheet | – (`pattern`) | company (`NativeSelect`, only companies the member edits), bank (searchable list or "Bank abroad"), account name, number (`inputMode="numeric"` for NUBAN), currency (segmented), Show on letters (switch) |
| Record receipt sheet | RecordReceipt, approved; departures in spec | full screen on phones; subscription picker (filled from the subscription); Amount (decimal keypad, currency prefix), Received on (today), Method (segmented, defaulted from currency), Into account (remembered per device in `localStorage` by account id only), Reference, More options (Note), FX block for foreign plans (rate, source, date; pre-filled from the last used); live allocation preview (shared `allocate`); AML notice; Email the receipt to "a••••@gmail.com"; sticky **Record ₦29,750,000.00 receipt** / **Record and hold for review**; duplicate panel → **Record anyway** / **Open RCT-0031**; `allocation_changed` keeps input |
| Receipts list `/finance/receipts` | Receipts, approved | month total line; chips All · Held for AML review · Reversed; `DataTable` Date · Receipt · Buyer · Unit · Amount · Method · Status; search; 50 a page |
| Receipt detail `/finance/receipts/<id>` | ReceiptDetail, approved | header "RCT-0031 · ₦29,750,000.00", facts, "Applied to", recorder, reversal line; **Download PDF** / **Share** (`lib/pdf-share.ts`, moved from `features/procurement/pdf-share.ts`) / **Email receipt**; ⋯ **Reverse receipt** (opens the shared *Send for approval* sheet); `WaitingForApproval` with **Cancel request** |
| Reverse receipt | ReceiptReverse, approved | reason select, Why?, "The ₦29,750,000.00 comes off Adaeze's balance. Nothing is deleted." |
| Clear held cash | – (`pattern`) | `ConfirmDialog` "Clear RCT-0040?", note, **Clear and send receipt**; refusal in place for the recorder |
| Finance home tiles and queue; MD tile | Finance, ExecutiveHome, approved | `features/finance/home/finance-home.tsx` behind a new `finance` door in `home-doors.tsx` (one `LOADERS` line) |

- Feature folders: `apps/web/src/features/payments/` (plans settings, plan card, schedule table, shared words) and `apps/web/src/features/finance/` (accounts, receipts, held cash, home).
- ⌘K (`features/finance/finance-commands.tsx`, lazy like `sales-commands.tsx`): "Record receipt", "Go to Receipts", "Go to Bank accounts", "Go to Payment plans", RCT search (5).
- Setup checklist (`apps/api/src/modules/checklist/items.ts`): "Add the accounts buyers pay into" (owners and admins, `finance` available; done once a live account exists).

---

## 9. Seed (`apps/api/src/db/seed-payments.ts` + `seed-payments-data.ts`, after `seed-sales-subscriptions.ts`)

Through the real services, with `today` passed explicitly so back-dated rows are exact:
- Starter templates (from organization creation); no price changes, so the golden thread's prices hold.
- Collection accounts (fictional): Victoria Gardens Dev. Ltd · Wema Bank · 0123456789 · NGN; Parkview Residences SPV Ltd · Access Bank NGN and Access Bank GBP domiciliary 1234567890; Lekki Pearl Estates Ltd · Zenith Bank NGN.
- Adaeze, SUB A-14: RCT by Aisha Bello (Finance; Tunde Ola stays a viewer in the seed, owner's decision 12, so the owner is there to approve a reversal and Ngozi to clear cash), ₦29,750,000.00 bank transfer into Wema → deposit and legal fee paid → `active`.
- Chidi, Parkview B-02, GBP: £12,600.00 foreign transfer at ₦1,960/£ (`cbn_official`, the subscription date) = ₦24,696,000.00 → `active`.
- Tunde Bakare, Lekki Pearl C-09: deposit ₦21,600,000 and five instalments of ₦4,200,000 paid; the last three unpaid → about 61–90 days, ₦12,600,000.00 overdue.
- Kelechi Nwosu, Lekki Pearl C-04: deposit by transfer → `active`; ₦6,000,000.00 **cash** by Aisha Bello **held for AML review**.
- `seed-payments.test.ts`: totals, statuses, the held receipt, Tunde's bucket, no reversal.

---

## 10. Tests

- **Shared:** worked examples (₦85m/30%/24 → 23 × ₦2,479,167.00 and ₦2,479,159.00; £42,000 × 12 → £2,450.00); month-end dates (31 Jan → 28 Feb → 31 Mar → 30 Apr 2027); first instalment rules; 100% deposit; property tests (§4); allocation order on the same date; `percentPaid` at 49.6% → 49; status at Lagos 23:30 UTC.
- **Parity:** `instalmentStatusSql` vs `instalmentStatus` over generated rows and dates; `amount_ngn` check vs `amountNgn`.
- **Services (real Postgres, `withRollback`):** template CRUD, limits, default rules, delete-in-use; starter templates on organization creation; `createSchedule` digest mismatch; deposit move refused at the first instalment; lapse voids every row; `subscriptionMoney` for none, part deposit, deposit paid, credit, overdue buckets, reversed receipts not counted, held counted; accounts NUBAN rules and company scope; record: allocation, part deposit stays `offered`, deposit + verified KYC → `active` and unit `subscribed` in the same transaction, deposit without KYC stays `offered`, fully paid → `completed`, credit, closed subscription refused, wrong currency refused, account of another company refused (service and FK), future and early dates, duplicate warning and override; AML: cash at the individual and company limits by contact kind, foreign cash via `amount_ngn`, no rule → held, held gets no PDF or email, clear by the recorder refused, clear with nobody else → `no_other_clearer`; reversal: no rule → refused before saving, waits, the recorder can't approve, last approval reverses, allocations stop counting, other receipts untouched, subscription never moves back (Sales shows the warning), stale when already reversed; failed email keeps the receipt.
- **`receipt-reverse.approvals.test.ts`:** the six engine cases from `add-module` §5b.
- **Concurrency:** two receipts on one subscription at once (both land, allocated in commit order, sums exact); receipt vs KYC verify on the same offered subscription (exactly one activates it, never neither); receipt vs the lapse sweep (a receipt landing first prevents the lapse; a lapse first refuses the receipt with `subscription_closed`). TODO for PR 4 (decision 0042 amended 9 Dec 2026), test name: *"a receipt and the sweep on an ended offer: lockForMoney first, so the offer either lapses before the receipt (refused) or takes the money and never lapses"*. Receipts call `lockForMoney` before writing rows and replace the two zero placeholders in `money-read.ts` (`rowsWithPaidSql`'s `paid`, `receivedOnSql`).
- **Guards:** every trigger and check in §3 (no delete, append-only allocations, the deferred balance and fit triggers, account freeze, status moves).
- **Isolation:** every id-taking procedure (template ids, account ids, receipt ids, subscription ids in `draft`/`record`/`subscriptions.receipts`, a foreign `collectionAccountId`, held cash) gives NOT_FOUND with no writes. **Permissions matrix:** every procedure × nine roles; Ngozi clears without Finance view. **Feature off:** `finance` off hides Receipts, Bank accounts and Record receipt, and the plan card still shows the schedule.
- **Perf:** `EXPLAIN ANALYZE` of `subscriptionMoney` for 200 ids and the Receipts list on 20,000 receipts; p95 ≤ 200 ms.
- **e2e:** `e2e/finance/plans-and-accounts.spec.ts` (J-FIN-09), `e2e/finance/record-receipt.spec.ts` (J-FIN-01: Adaeze-like offered → record → active; a GBP receipt with typed rate; the duplicate panel; held cash and Ngozi clearing in a second context), `e2e/finance/reverse-receipt.spec.ts` (J-FIN-05: request, recorder can't approve, Aisha approves). Desktop and 375 px, axe light and dark. The tester and ui-designer click every button on every new screen.

---

## 11. Docs (same PRs)

- **Decision 0043** (PR 4 marks it built); 0042 with Sales.
- **DOMAIN.md:** Receipt gains "held cash counts on the balance" (already) and *Collection account* fields; *Schedule* row's versioning; `subscriptionMoney`'s `depositReceived`; statutory rules `aml.cash_limit_*` with "unverified, every cash receipt held when no rule".
- **SCREENS.md:** rows 129, 130, 156, 157, 163, 164, 171, 284 → `built (payments slice 1/2)`; CHANGES.md: no FX "Edited" tag or CBN difference (no rates table yet), Record receipt remembers the account on the device, receipt detail reachable by Compliance only for held cash.
- **Journeys:** J-FIN-09, J-FIN-01, J-FIN-04, J-FIN-05 status `built`; tests named.
- **Help:** `docs/help/finance/set-up-payment-plans.md`, `record-a-receipt.md`, `reverse-a-receipt.md`, `clear-held-cash.md`. **CHANGELOG:** "Payments (early access): payment plans, schedules on every sale, receipts with PDF and email, reversals with approval, large cash held for review."
- **ARCHITECTURE.md:** `modules/payments`, the seam files and boundary test, the deferred balance triggers. **RUNBOOK:** none for slices 1–2 (no job).
