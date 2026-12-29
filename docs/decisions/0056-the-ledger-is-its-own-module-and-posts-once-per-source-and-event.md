# 0056 · The ledger is its own module and posts once per source and event

- **Date:** 2026-12-23
- **Status:** accepted (owner, 23 Dec 2026: approved the [Finance spec](../specs/finance.md) with all twenty questions as recommended). Builds on 0004, 0011, 0012 and 0043. Refined by [0078](0078-revaluation-is-worked-out-from-the-ledger-per-foreign-balance-and-corrected-by-running-again.md) (revaluation units, settled balances, the start).

## Context
Decision 0004 promised a double-entry ledger per company that is append-only and always balances. Decision 0043 added a no-op `ledgerPost(tx, { source, id })` in `modules/payments/ledger-seam.ts`, which runs in every receipt and reversal transaction. Projects' goods received, Sales' endings, bills, Paystack and manual journals all need to post as well. If each module wrote journal rows itself, the guards would be duplicated and would drift, and Projects would end up importing from Payments.

## Decision
- **Its own module.** The ledger lives in `apps/api/src/modules/ledger`, and other modules reach it only through `modules/ledger/seam.ts`, which exposes `post(tx, { source, id, event })` and `assertOpen(tx, entityId, date)` (0063). Payments' `ledger-seam.ts` hands its calls to the seam. Sales' `applyEnding` and the Projects GRN service call the seam directly. `module-boundaries.test.ts` refuses any other import.
- **The posting key is (source type, source id, event).** `LedgerPosting` gains `event`, and the spec's list (receipt `recorded` / `reversed` / `reversed_covered`, refund `due`, refund payment `paid`, GRN `received` / `reversed` / `reversed_covered`, and so on) becomes the `ledger_source` and `ledger_event` enums. Values can be added but never removed. The seam's current `receipt_reversal`, `refund_due` and `refund_payment` names map to (`receipt`, `reversed`), (`refund`, `due`) and (`refund_payment`, `paid`).
- **Posting reads the source row only.** Rows are self-sufficient (0043, 0051). `post` builds the lines from posting roles (0059) and inserts them in the caller's transaction, so a failed posting rolls the source back. `post` does nothing for a company whose books haven't started (0057).
- **Tables.** Both tables are entity-owned. `journal_entries` holds the company, `number` (0065), `entry_date date`, `posted_at timestamptz`, source type, id and event, description, `reverses_entry_id` (unique), reason, posted by and the approval request. `journal_lines` holds the account, `debit` / `credit` in NGN `numeric(14,2)` with exactly one above zero, `currency`, a signed `currency_amount`, `fx_rate numeric(18,6)`, `fx_rate_source` (the existing enum), `fx_rate_date`, and dimensions (project, phase, subscription, contact, counterparty company, bank account) and a memo. Lines reference their header by (organization, entity, entry id), so a line can't sit in another company.
- **Database guards, in one guards migration:**
  - A deferred constraint trigger checks at commit that debits equal credits and that the entry has at least two lines.
  - Triggers refuse UPDATE, DELETE and TRUNCATE on entries and lines.
  - A reversal must mirror its original line for line.
  - `unique (organization_id, source_type, source_id, event)`.
  - Lock and start-date triggers sit on the source tables (0063).
- **Entry date versus posted at.** The entry date is the economic date and decides the month. Reports run on it. `posted_at` is when Vento wrote the entry.
- **Foreign lines.** NGN is the currency amount × rate, rounded half up to the kobo. If an entry's rounded lines don't balance, an explicit line goes to the `rounding` role. Revaluation adjusts to the closing rate: one entry per run, inputs stored, lines with currency amount 0, and only accounts flagged *revalues*. 2200 *Buyer money held* is never revalued.
- **NGN is functional.** `entities_base_currency_ngn` (organization.ts) already pins every company to NGN. The ledger relies on that check, and dropping it needs a new record.
- **A system entry is reversed only through its source.** **Reverse journal** exists for manual journals only. Control accounts take manual lines only from a maker with Accounting approve who gives a reason (0060).
- **Reports are worked out from lines.** No total is ever stored. Sums use unbounded `numeric`. Lines are indexed on (org, entity, account, entry date) and (org, entity, subscription).

## Consequences
- Each later source (bills, Paystack, R3 revenue, R4 payroll) is an enum value plus a line builder. No module writes journal rows itself.
- Every built source call site must pass an event. The catch-up (0057) replays the same key, so it can never post twice.
- A bug in a line builder can't be patched in place. It is corrected with a reversal through the source, or with a manual journal.
- JE numbers follow the order entries were posted, not entry-date order. The list says so.

## Alternatives considered
- Each module writes its own journal rows: the guards and role lookups get copied, and Projects imports Payments.
- Key on (source, id) as 0043 had it: a receipt's later fee or reversal would collide with its first entry.
- Stored running balances per account: a second source of truth that can drift from the lines.
- Reverse-and-repost revaluation: twice the entries for the same result, and harder to audit.
- Post to account codes in code: renumbering the chart would need a deploy.
