# Plan: Finance, slice 13 (Paystack fees, settlements and resolving Unmatched money in)

- **Status:** accepted 31 Dec 2026 (owner answered §13). Paystack's Settlements API was checked on 31 Dec 2026 (see Sources). Where the docs say nothing, the point is marked *unverified*. It stays that way until a builder confirms it against the test API on staging and records it in the skill.
- **Spec:** [finance.md](../specs/finance.md), approved 23 Dec 2026. The parts this plan uses:
  - *Slices*, row 13 (`finance.paystack`; SCREENS "Unmatched money in · Integrations (settlement flags)"): "Typed Paystack transactions; fee and settlement postings; daily settlement pull; **Unmatched money in** resolve."
  - *Paystack*, **Fees and settlements (slice 13)** (line 228): "the fee posts once per transaction. A daily pull (06:00 Lagos) posts each settlement; one whose transactions don't add up, or that names an unknown one, is flagged on the Paystack card and the checklist."
  - *Postings*: "Paystack fee" (Dr 6410 / Cr 1180-01, the verified `fees`, once per transaction, never from a fee table), "Paystack settlement" (Dr 1100-xx settlement bank, net / Cr 1180-01, one entry per settlement), "Unmatched Paystack money" ("Resolved receipt (with `receipts.unmatched_money_id`): Dr 2290 / Cr 2200. Nil at close.").
  - *Ledger sources*: `paystack_transaction` · `fee` (dated paid at, Lagos) and `paystack_settlement` · `settled` (dated the settlement date).
  - *Close checklist*: item (2) "unmatched money queue empty, suspense nil" and item (3) "Paystack clearing equals unsettled transactions".
  - *Bank statement import*, line 235: **Find buyer** → subscription → allocation preview → **Match and issue receipt**; **Not buyer money** → *Record bank item* or *Leave for later*. Resolving is `finance.create` with no approval (line 307).
  - *Acceptance*, lines 399–402: "the fee entry once"; "two receipts with one reference and one fee entry"; "resolving it posts Dr 2290 / Cr 2200"; "with `finance.paystack` off … a settlement ₦2,000 short of its transactions is flagged, never plugged."
  - *Jobs*: `finance paystack-settlements` at 06:00 Lagos.
- **Promised to this slice** ([slice 12 plan](finance-slice-12.md) §1 "Not in this slice", §2, §12, §13):
  - Post Paystack's fee, store and post settlements, and add the settlement pull.
  - Resolve the queue (Find buyer, Match and issue receipt, Leave for later), with `receipts.unmatched_money_id`.
  - Re-create the `unmatched_money_open` check for `open → resolved | dismissed`.
  - Re-create `paystack_transactions_kept` so the settlement columns can be filled.
  - Add the close checklist's queue and clearing items.
  - Q1: the company bears the fee; the extra a buyer was charged when charges are passed on posts with the fee.
  - Rows paid on or before the books' start: how resolving posts them goes to the accountant (§13 Q1).
  - Non-NGN rows: post the naira equivalent at Paystack's settlement rate (owner's choice, 30 Dec 2026; see §13 Q5, because the docs show no such rate).
  - Paystack refunds leave clearing overstated until the settlement check flags them.
  - Q5: `finance.paystack` moves `internal → pilot` when this slice ships, once its prerequisites are met (§13 Q6).
  - From [three ways to get paid](three-ways-to-get-paid.md) §2: post "the company's part of the fee" (Paystack's real fee less what the buyer paid towards it). For `own` connections this is the same as Q1.
- **Decisions relied on:**
  - 0012 (composite keys), 0024 (approvals), 0042/0043 (receipts and allocation), 0056 (posts once), 0057/0063 (books start, first open day), 0059 (posting roles, bank children), 0064 (the record is the queue), 0076 (close checks as code).
  - 0087 (lineage), **0089** (settled once per reference), **0091** (`own` and `vento`; fees stay out of the sale).
- **New decisions (proposed; full text in §11):**
  - **0092:** A Paystack settlement posts what Paystack paid and is checked against its own transactions, never plugged. The fee posts once per transaction as the company's part.
  - **0093:** Matching unmatched money issues a normal receipt that debits suspense (or opening balance equity when the money is inside the opening balances). Reversing that receipt puts the money back in the queue.
- **Built on (reuse):**
  - `modules/finance/paystack/money/` (`settle.ts` `settleReference`, `classify.ts` `credited`, `unmatched.ts`, `read-unmatched.ts`, `paystack-receipt.ts`, `lineage.ts`).
  - `modules/finance/paystack/virtual-accounts/runner.ts` (lease and backoff) and `read.ts` (`paymentsOf`).
  - `integrations/paystack/` (`gateway.ts`, `http.ts`, `fake.ts`, `scripted.ts`, `money.ts` `fromKobo`).
  - `modules/payments/receipt-parts.ts` (`factsOf`, `snapshotOf`, `allocatable`, `assertTakesMoney`), `receipt-delivery.ts` `deliverReceipt`, `receipt-reverse.approvals.ts`.
  - `modules/ledger/sources/receipt.ts`, `sources/unmatched-money.ts`, `books.ts` (`holdBooks`, `closedFor`, `firstOpenDay`, `movedWords`), `openings/cover.ts`, `catch-up/candidates.ts`.
  - `modules/ledger/close/checklist/registry.ts` and `checks.ts` (`nilBalance`, `heldOn`).
  - `sales/seam.ts` (`lockForMoney`, `onMoneyChanged`); `@vento/shared` `allocate`.
  - Web: `features/finance/unmatched/*`, `features/finance/record/subscription-picker.tsx` and `allocation-preview.tsx`, `features/integrations/paystack/accounts-panel.tsx` (the panel pattern) and `payments-fact.tsx`, `features/finance/accounting/close/check-row.tsx` and `check-words.ts`.
- **Design boards:**
  - [UnmatchedReceipts](../design/claude-design/UnmatchedReceipts.dc.html) and [UnmatchedMobile](../design/claude-design/UnmatchedMobile.dc.html) (+ Dark) show the match panel (SCREENS row 173). This slice builds it, without "N possible", **Not buyer money** or **Split across buyers**.
  - The Settlements panel and the card's settlement line have no board (`pattern`, as slice 11's accounts panel).
  - The two new checklist items follow [PeriodClose](../design/claude-design/PeriodClose.dc.html).
- **Journeys:** J-FIN-02 steps 2–4 become built (step 4's **Find buyer → Match and issue receipt** included), with *Behind the scenes* as built.
- **Flag:** procedures and screens ride `finance.paystack`. **The settlement pull, fee posting and settlement posting are never gated** (0064; spec line 402): money that moved is recorded whatever the flag. `vento` connections are left out: V6 of *three ways to get paid* proves their settlements.
- **Branches:** four PRs (§10). Migrations `0128`–`0131`, two per API PR. Decisions 0092–0093. *Three ways to get paid* B1 may take numbers first; each PR takes the next free number when it rebases on `main` and regenerates, and never renumbers one already merged.
- **Written:** 31 Dec 2026 by the architect.

## 1. Summary

**The jobs.**
- **Aisha never types a Paystack fee or settlement.**
  - Adaeze's ₦2,479,167 transfer becomes RCT-0207, as in slice 12. In the same transaction, Paystack's verified fee of ₦2,000.00 posts once: Dr 6410 Payment processing fees / Cr 1180-01 Paystack clearing.
  - Emeka's ₦4,500,000 makes two receipts but only one fee entry.
- **Each morning at 06:00 Lagos Vento reads yesterday's settlements from Paystack.** Settlement 3090024, dated 2 Jan 2027, paid ₦6,968,167.00 into Wema ··6789. Vento:
  - links the settlement's payments to their transactions;
  - checks that they add up to what Paystack paid;
  - posts Dr 1100-01 Wema ··6789 / Cr 1180-01.

  The Paystack card reads "Last settlement 2 Jan · ₦6,968,167.00 · adds up".
- **A settlement that doesn't add up is flagged, never plugged.**
  - The card reads "Settlement on 14 Jan 2027 is ₦2,000.00 short of its payments. Check it in Paystack." The month-locking checklist shows *Paystack clearing* open with the difference.
  - Vento posts exactly what reached the bank, so the ₦2,000.00 stays visible on 1180-01 until the accountant explains it.
  - A payment Vento hadn't heard of is checked with Paystack first and becomes a receipt or a queue row. Only one Paystack can't confirm leaves the settlement flagged.
- **Aisha clears Unmatched money in in under 20 seconds a row.** "₦2,479,167.00 · Unknown virtual account · payer ADAEZE OKONKWO":
  1. **Find buyer**: the search is pre-filled with the payer's name, and Adaeze is the first match.
  2. Pick SUB-0142. The allocation preview reads "₦2,479,167.00 to instalment 4, due 1 Jan 2027".
  3. Press **Match and issue receipt ₦2,479,167.00**.

  RCT-0212 posts Dr 2290 Suspense / Cr 2200 and is emailed to Adaeze. The row moves to *Matched*.
  - **Leave for later** keeps a row open with a note ("Asked the bank for the sender's account").
  - Money in another currency can be closed as **Refunded in Paystack**, with a note.
- **Month end:** the checklist's *Unmatched money in* item (rows open, oldest first) and *Paystack clearing* item (1180-01 against unsettled payments, with flagged settlements) sit beside the existing *Suspense* item.

**Ships:**
- `listSettlements` and `listSettlementTransactions` on the gateway (http, fake, scripted).
- `paystack_settlements`, `paystack_settlement_pulls`, and `paystack_transactions.settlement_id`.
- The ledger sources `paystack_transaction · fee` and `paystack_settlement · settled`.
- `finance paystack-settlements` (cron, 06:00 Lagos) and **Read settlements now** on the card.
- The Settlements panel on Integrations, with **Mark explained**.
- Resolve: `matchPreview`, `resolveUnmatched`, `leaveUnmatched`, `closeUnmatched`, and `receipts.unmatched_money_id`. Reversing a matched receipt reopens its row.
- Close checklist items `unmatched_open` and `paystack_clearing`.

**Not in this slice:**
- **Slice 14:**
  - **Not buyer money → Record bank item** (§13 Q4);
  - bank-match rule (2), "a Paystack settlement for the same amount within 2 days → linked", because it needs statement lines. This slice stores settlements with their bank account, date and amount, indexed for it;
  - statement lines in the queue.
- **Split across buyers** (R2, spec Q13), and suggested matches ("N possible").
- **Settlements of `vento` connections** (*three ways* V6) and Paystack refunds, disputes and chargebacks. They stay `ignored` events; the settlement check flags their effect.
- **Per-settlement drill-down** to its payments (follow-up; the panel shows counts and unknown references).
- **VAT inside Paystack's fee** for companies on *Claim back* (§13 Q2, follow-up).
- **AML third-party-payer flags** on matched money (follow-up for compliance, as in slice 12).

**Codebase facts that shaped this:**
- `paystack_transactions` already holds `amount` (credited), `charged_amount`, `asked_amount` and `fees`. The fee rule needs nothing new on the row: company's part = `fees − (charged_amount − amount)`.
- `receipt.ts` `recordedLines` always debits `{ bank: collectionAccountId }`. A matched receipt needs a different debit (suspense, or opening equity), chosen from the unmatched row's own posting link. Its reversal then mirrors with no change.
- The receipt guards from 0091, 0093 and 0103 refuse a receipt dated in a locked month or on or before the start. A matched receipt is therefore dated the first day the books take (rule 9), never refused.
- 0125's `receipts_into_gateway` lets a receipt into a gateway only with a `receipted` transaction. A matched receipt names a `queued` one, so the trigger is re-created.
- The checklist already has `suspense` (a nil balance). The queue and clearing items are new keys, appended so lock snapshots keep their meaning (as slices 7–10 did).
- Typed openings refuse control accounts (`openings/typed.ts` `accountRefusal`). Whether the gateway's child of 1180 takes an opening line decides how the clearing check treats money from before the start. PR 1 confirms it (§12).

## 2. Domain model

| Entity | Owned by | Notes |
|---|---|---|
| **Paystack settlement** (`paystack_settlements`, new) | company | One per Paystack settlement id per lineage and mode, `success` only. It holds what Paystack says it paid (`total_processed`, `total_fees`, `total_amount`, `deductions`, `effective_amount`), the settlement date, the bank account it reached (the connection's *Settles to* when read), what Vento expected from its own transactions, and the check. Append-only; only **Mark explained** may be added once. |
| **Settlement pull** (`paystack_settlement_pulls`, new) | company | One per lineage and mode: last tried, last read, failures, last error words, lease. Bookkeeping only. |
| **Paystack transaction** (changed) | company | Gains `settlement_id`, set once. `fees` may be filled once from the settlement when verify gave none. |
| **Unmatched money** (changed) | company | `open → resolved | dismissed`, and `resolved → open` when its receipt is reversed. Gains who matched it, the receipt, the left-for-later note, and the closing note. |
| **Receipt** (changed) | company | `unmatched_money_id` when it came from matching. It keeps `paystack_transaction_id` and the gateway; the recorder is the person who matched it. |

### Lifecycle
```
Settlement (per Paystack id):  not stored ──read, every reference placed──▶ stored (check: agrees | differs | deducted | not_naira)
                                    └──a reference Paystack can't verify yet──▶ not stored, read again next run
                                         (3 days after its settlement date ──▶ stored, check: unknown)
                               stored ──Mark explained (not 'agrees')──▶ stored + explained (final)
Settlement pull:  idle ──claimed (lease)──▶ reading ──ok──▶ idle (last_ok_at) | ──failed──▶ idle (failures+1, backoff)

Unmatched money:  open ──Match and issue receipt──▶ resolved ──its receipt reversed──▶ open
                  open ──Leave for later──▶ open (note, by, at)
                  open ──Close · refunded in Paystack (non-NGN only)──▶ dismissed (final)
Paystack transaction:  settlement_id null ──settlement stored──▶ set (final); fees null ──settlement──▶ set (final)
```

### Rules
1. **The fee posts once per transaction** (0092). Source `paystack_transaction`, event `fee`, key the transaction.
   - **Amount:** the company's part = `fees − (charged_amount − amount)`. When positive: Dr `payment_processing_fees` (6410) / Cr the gateway's 1180 child. When negative (the buyer paid more towards the fee than it cost): the other way round. Zero, or `fees` unknown: nothing yet.
   - **Dated** the Lagos day of `paid_at`, moved to `firstOpenDay`. `covered` when paid on or before the start. NGN only; non-NGN posts `empty`.
   - **When:** inside `settleReference`'s transaction when verify returned `fees`. Otherwise at the settlement that fills `fees`. Either way, once (`posting_links`).
   - **Outcome:** receipted and queued transactions both post it; the fee is Paystack's whatever Vento did with the money.
2. **Reading settlements** (`finance paystack-settlements`, 06:00 Lagos; **Read settlements now**):
   - **Which accounts:** every `own` lineage with a live connection, or one ended within 60 days, in each mode Paystack can pay (test mode outside production only, as slice 12 rule 4).
   - **Claim:** the pull row, `FOR UPDATE SKIP LOCKED`, with a 10-minute lease (runner.ts's pattern).
   - **Window:** from the last stored settlement date less 7 days (first run: the lineage's first transaction's day) to Lagos today. `GET /settlement?from&to&status=success&subaccount=none&perPage=100&page=`, every page (*unverified*: `subaccount=none` meaning "the main account only"; the largest `perPage`).
   - **For each settlement not yet stored:** read every page of `GET /settlement/:id/transactions`, keeping only `reference`, `amount`, `requested_amount`, `fees` and `currency`. No customer, email or card data is kept (NDPA).
   - **Network calls happen outside any transaction.** Pacing is 5 calls a second; a 429 or 5xx backs the pull off (1, 2, 4 … 60 minutes); a 401 flags the connection `key_rejected` as slice 11 does.
3. **Unknown references are placed before checking.** A reference with no `paystack_transactions` row on this lineage and mode goes through `settleReference` (0089), which verifies it and writes receipts or a queue row (`not_from_vento` and the rest). If any stays unplaced (verify failing or not yet `success`), the settlement is **not stored this run**. Three days after its settlement date it is stored with check `unknown` and those references (up to 20 kept). This keeps the settlement append-only and never guessed.
4. **The check** (0092), in one transaction with the settlement:
   - `expected = Σ (charged_amount − fees)` over its transactions, with `fees` taken from the settlement's line when the row has none.
   - **The check is the first that applies:**
     - `not_naira`: the currency isn't NGN; stored, not posted;
     - `unknown`: rule 3;
     - `differs`: `expected ≠ total_amount`, with `difference = total_amount − expected`;
     - `deducted`: `deductions` above zero, a refund or chargeback taken (*unverified* meaning);
     - `agrees`: none of these.
   - A reference already linked to another settlement is `differs` and is never relinked.
   - **Every check but `not_naira` posts what Paystack paid:** source `paystack_settlement`, event `settled`, Dr the settlement's bank account / Cr the gateway's 1180 child, `effective_amount`. It is dated the settlement date, moved to `firstOpenDay`, and `covered` when on or before the start. Nothing posts the difference (never plugged): it stays on 1180, where check (3) and the card show it.
   - Audit `finance.paystack.settlement_recorded` (and `.settlement_flagged` when not `agrees`), by `SYSTEM_ACTOR`, with ids and amounts only.
5. **Mark explained** (Finance create): a note (5–500 characters) on a flagged settlement, once. It clears the card's flag only. The checklist compares balances, so it stays open until the accountant's journal or a reversal fixes 1180.
6. **Matching (resolve)** (0093), `finance.create`, no approval (owner, spec line 307):
   - **Allowed when:** the row is `open` and NGN; the sale is in the row's company, NGN, and takes money (`assertTakesMoney`); the books have started or not (both work).
   - **Pre-fill:** the row's buyer when the queue named one (`sale_closed`, `amount_differs`, `no_open_sale`), else the payer's name in **Find buyer**. The row's own sale is left out when it was `sale_closed`.
   - **Allocation:** `allocate` on that one sale, oldest due first, with anything beyond the balance as credit on the sale. The preview returns a digest; a different digest at submit is CONFLICT `allocation_changed`, answered with the fresh preview.
   - **The receipt:**
     - `kind = 'receipt'`, method `card` or `bank_transfer` from the channel;
     - the gateway and `paystack_transaction_id` from the row, `unmatched_money_id` the row, `recorded_by_user_id` the matcher;
     - snapshot "From Paystack · ref …, matched by Aisha Bello";
     - audit `finance.receipt.recorded` and `finance.unmatched.resolved`;
     - `onMoneyChanged`, then `deliverReceipt` after commit.
   - **The row:** `resolved`, with `resolved_receipt_id`, by and at.
   - **Lock order:** company posting lock (shared), project, buyer KEY SHARE, sale FOR UPDATE, the unmatched row FOR UPDATE, books settings, chart.
7. **Leave for later** writes a note (5–500 characters), by and at, on an `open` row. Its status doesn't change, and the checklist still counts it.
8. **Close · refunded in Paystack** is for non-NGN rows only: `dismissed`, with a note. It posts nothing because the row posted nothing. Other rows answer CONFLICT `close_naira`.
9. **How a matched receipt posts** (the `receipt` source's `recorded`, 0093):
   - **Dated** `received_on = firstOpenDay(books, the transaction's received_on)` at match time (the paid day when it's open). The receipt and PDF also show "Paid 28 Oct 2026 through Paystack" from `paid_at`.
   - **The debit side** comes from the unmatched row's `received` link:
     - `posted`: Dr `suspense` (2290);
     - `covered` (paid on or before the start): Dr `opening_equity` (3200), §13 Q1;
     - no link yet (books not started): the catch-up posts the row before the receipt (same day: unmatched first), and the receipt then reads the link.
   - **The credit side** is 2200 and 2210 by the split, as any receipt.
   - **Its reversal** mirrors it (Dr 2200 / Cr 2290), so the money is back in suspense.
10. **Reversal reopens.** `receipt-reverse.approvals.ts` `execute`: when the receipt has `unmatched_money_id`, the row goes `resolved → open` (resolved columns cleared) in the same transaction, with audit `finance.unmatched.reopened`. The reversal approval is unchanged; the matcher is excluded as recorder.
11. **Checklist** (0076, appended keys):
    - **`unmatched_open`** (spec item 2, after `suspense`): open rows of the company received on or before the span's end. Shows the count, the total, up to 5 rows (date, amount, reason), and links to the queue for the company.
    - **`paystack_clearing`** (item 3, after it): per gateway child, the ledger balance as at the span's end against `Σ (charged_amount − fees)` (or `amount` while `fees` is unknown) over NGN transactions paid by then and not settled by then. Shows differences per gateway and flagged settlements in the span, and links to the Settlements panel.
    - Feature `finance.paystack` for both.

## 3. Database

**`0128_paystack_settlements`** (PR 1, generated):
- **Enum values:**
  - `ledger_source` gains `paystack_transaction` and `paystack_settlement`;
  - `ledger_event` gains `fee` and `settled`.
- **New enum:** `paystack_settlement_check` (`agrees`, `differs`, `deducted`, `unknown`, `not_naira`).
- **`paystack_settlements`:**
  - **Columns:**
    - `id`, `organization_id`, `entity_id`, `connection_id`, `account_ref`, `mode`;
    - `paystack_id text not null`, `currency char(3) not null`;
    - `total_processed`, `total_fees`, `total_amount`, `effective_amount numeric(14,2) not null`, `deductions numeric(14,2)`;
    - `settled_on date not null` (Lagos day of `settlement_date`);
    - `bank_account_id uuid not null`, `bank_kind collection_account_kind not null default 'bank'`, `gateway_account_id uuid not null`, `gateway_kind … default 'gateway'`;
    - `payments integer not null`, `expected numeric(14,2) not null`, `difference numeric(14,2) not null default 0`;
    - `check paystack_settlement_check not null`, `unknown_references text[] not null default '{}'`;
    - `explained_note text`, `explained_by_user_id uuid`, `explained_at timestamptz`, timestamps.
  - **Keys:**
    - `unique (org, id)`, `unique (org, entity, id)`;
    - **`unique (org, entity, account_ref, mode, paystack_id)`** (idempotency);
    - FK `(org, entity, connection_id, account_ref, mode)` → `paystack_connections`;
    - FKs `(org, entity, bank_account_id, bank_kind)` and `(org, entity, gateway_account_id, gateway_kind)` → `collection_accounts (…, kind)`;
    - FK `(org, explained_by_user_id)` → members' users, as receipts do.
  - **Checks:**
    - amounts `>= 0`; `payments >= 0`; `bank_kind = 'bank'`, `gateway_kind = 'gateway'`;
    - `currency ~ '^[A-Z]{3}$'`;
    - `check = 'agrees'` ⇒ `difference = 0` and no unknown references; `cardinality(unknown_references) <= 20`;
    - explained columns all null or all set, and never on `agrees`.
  - **Indexes:**
    - `(org, entity, settled_on desc)` (the panel, the card);
    - partial `(org, entity, settled_on) where check <> 'agrees'` (flags);
    - `(org, bank_account_id, settled_on)` (slice 14's match rule).
- **`paystack_settlement_pulls`:**
  - **Columns:** `org`, `entity`, `account_ref`, `mode`, `last_tried_at`, `last_ok_at`, `failures smallint default 0`, `last_error text` (≤ 200), `lease_until timestamptz`, timestamps.
  - **Keys:** `unique (org, entity, account_ref, mode)`.
- **`paystack_transactions.settlement_id uuid`** (nullable): FK `(org, entity, settlement_id)` → `paystack_settlements`; partial index `(org, settlement_id) where settlement_id is not null`; partial index `(org, entity, gateway_account_id, paid_at) where settlement_id is null` (check 3).

**`0129_paystack_settlements_guards`** (PR 1, custom):
1. **`paystack_transactions_kept` re-created:** only `settlement_id` (null → value) and `fees` (null → value, only together with a `settlement_id`) change. Delete is refused.
2. **`paystack_settlements_kept`:** only the explained columns change, null → set, once. Delete and truncate are refused.
3. **`journal_entries_source_event` re-created** with `('paystack_transaction','fee')` and `('paystack_settlement','settled')`, NOT VALID then VALIDATE (0115's pattern).
4. **`paystack_settlement_link`** (before update of `paystack_transactions.settlement_id`): the settlement is in the same company, lineage and mode.

**`0130_unmatched_resolve`** (PR 2, generated):
- **`unmatched_money` gains:**
  - `resolved_receipt_id uuid`, `resolved_by_user_id uuid`, `resolved_at timestamptz`;
  - `left_note text`, `left_by_user_id uuid`, `left_at timestamptz`;
  - `closed_note text`, `closed_by_user_id uuid`, `closed_at timestamptz`;
  - `unique (org, entity, id, paystack_transaction_id)`.
- **`receipts` gains:**
  - `unmatched_money_id uuid` (nullable);
  - FK `(org, entity, unmatched_money_id, paystack_transaction_id)` → `unmatched_money (org, entity, id, paystack_transaction_id)` (NOT VALID, then validated), so a matched receipt names its own row's transaction;
  - `unique (org, entity, id, unmatched_money_id)`;
  - check `receipts_matched_paystack`: `unmatched_money_id is null or paystack_transaction_id is not null`;
  - partial index `(org, unmatched_money_id) where unmatched_money_id is not null`.
- **`unmatched_money`:**
  - FK `(org, entity, resolved_receipt_id, id)` → `receipts (org, entity, id, unmatched_money_id)`, so the resolved receipt points back at this row;
  - `unmatched_money_open` dropped. New `unmatched_money_status`:
    - `open`: no resolved or closed columns;
    - `resolved`: all three resolved columns set;
    - `dismissed`: all closed columns set and `currency <> 'NGN'`;
  - the left columns all null or all set; notes 5–500 characters.

**`0131_unmatched_resolve_guards`** (PR 2, custom):
1. **`receipts_into_gateway` re-created:** a gateway receipt needs `paystack_transaction_id`, and either that transaction is `receipted` or the receipt has `unmatched_money_id` (DETAIL `account_unavailable`).
2. **`receipts_one_match`** (before insert): refused while another receipt on the same `unmatched_money_id` has no `receipt_reversals` row.
3. **`unmatched_money_kept` re-created:**
   - the scrub, as before;
   - `open → resolved` (with its columns);
   - `resolved → open` only when `resolved_receipt_id` has a reversal, clearing the resolved columns;
   - `open → dismissed`;
   - the left columns on `open` rows only;
   - every other column never changes, and delete is refused.

**Migration safety:**
- 0130 touches `receipts`: one nullable column (no rewrite), a check and an FK added NOT VALID then validated (every row passes: the column is null everywhere), and a partial index on an all-null column.
- 0128 and 0131: new tables, a nullable column, two partial indexes on `paystack_transactions` (small while `internal`), trigger replacements, and one check re-validated on `journal_entries` (one scan).
- **Pre-deploy queries for the PR descriptions:** `select count(*) from paystack_transactions`; `select count(*), status from unmatched_money group by 2`.
- **The first pull reads back to each lineage's first transaction.** Every slice 12 transaction gets its settlement and its fee then (bounded by the internal organizations' test money).
- **Rollback:** additive. Revert only while `internal`. Posted fee and settlement entries stay valid, because the sources are registered in shared code the old API doesn't need to post again.

## 4. Contract (`packages/shared/src/paystack/`, zod; all in PR 1's first commit)

```ts
settlementCheck = z.enum(['agrees','differs','deducted','unknown','not_naira'])

paystack.settlements       input  paginationInput.extend({ entityId: id, flagged: z.boolean().default(true) })
                           output paginated({ id, settledOn, paid, currency, payments, expected, difference,
                             check, checkWords, unknownReferences: string[], bankAccount: { id, label },
                             entry: { id, number } | null, explained: { note, by, at } | null })   // newest first
paystack.explainSettlement input  { id, note }              output settlement row
paystack.readSettlements   input  { entityId }              output { status: 'asked' }   // runs after the response
paystack.matchPreview      input  { id, subscriptionId }    output { receivedOn, paidOn, lines: AllocationLine[],
                             credit, postsFrom: 'suspense' | 'opening_equity' | 'later', digest }
paystack.resolveUnmatched  input  { id, subscriptionId, expectedAllocation: digest }
                           output { receipt: { id, number }, emailTo: masked | null }
paystack.leaveUnmatched    input  { id, note }              output unmatched row
paystack.closeUnmatched    input  { id, note }              output unmatched row
```
- **`paystack.unmatched`** gains `status: 'open' | 'resolved' | 'dismissed'` (default `open`). Its row and `unmatchedItem` gain `left`, `resolved: { receipt: { id, number }, by, at } | null` and `closed`.
- **`companyCard.connection.payments`** gains `settlements: { lastSettledOn, lastPaid, lastCheck, readAt, failing: boolean, flagged: number }`.
- **Close checklist:** `CLOSE_CHECK_KEYS` appends `unmatched_open` and `paystack_clearing`; `checkLink` gains `{ kind: 'unmatched', entityId }` and `{ kind: 'paystack_settlements', entityId }`.
- **Ledger:** `LEDGER_SOURCES` and `LEDGER_SOURCE_EVENTS` gain `paystack_transaction: ['fee']` and `paystack_settlement: ['settled']`.
- **Audit:** `finance.paystack.settlement_recorded`, `.settlement_flagged`, `.settlement_explained`, `.settlements_read`; `finance.unmatched.resolved`, `.left`, `.dismissed`, `.reopened`.
- **Errors** (words in `money-words.ts`):
  - **NOT_FOUND:** another organization, or a company, sale or row outside the member's scope.
  - **CONFLICT:**
    - `unmatched_not_open` ("Aisha Bello matched this to SUB-0142 at 14:02.");
    - `currency_not_ngn` ("Vento Real Estate takes naira only through Paystack. Refund it in Paystack, then close it here.");
    - `sale_not_taking_money` (the sale's words);
    - `allocation_changed` (with the fresh preview);
    - `close_naira`;
    - `nothing_to_explain` (an `agrees` settlement) and `already_explained`;
    - `not_connected`.
  - **TOO_MANY_REQUESTS:** `readSettlements` once every 10 minutes per company ("Paystack was asked at 06:02. Try again at 06:12."), using a conditional update on `last_tried_at`.

## 5. Services and code

**Gateway (PR 1):**
- `listSettlements({ from, to, page, perPage })` → `{ items: { id, status, currency, totalProcessedKobo, totalFeesKobo, totalAmountKobo, effectiveAmountKobo, deductionsKobo?, settlementDate, domain }[], pageCount }`.
- `listSettlementTransactions(id, { page, perPage })` → `{ items: { reference, amountKobo, requestedAmountKobo?, feesKobo?, currency }[], pageCount }`.
- `http.ts`: zod per endpoint, keeping only those fields. Ids are kept as text (Paystack: "unsigned 64-bit integer").
- `fake.ts`: settlements made from the fake's own settled references, with words in the key to script `short-2000`, `unknown-ref` and `deducted`. `scripted.ts` queues results.

**Fees (PR 1):**
- `ledger/sources/paystack-fee.ts`: rule 1 (pure `feeLines(t)` plus `build`), registered, and a catch-up candidate.
- `money/settle.ts`: `ledgerPost({ source: 'paystack_transaction', event: 'fee' })` after the receipts or the queue row, in the same transaction.

**Settlements (PR 1, `modules/finance/paystack/settlements/`):**
- `pull.ts` `readSettlements(deps, lineage)`: claim, list, read each new settlement's transactions, place unknowns through `settleReference`, then `store`. It never throws to the CLI and prints counts.
- `store.ts` `storeSettlement(tx, …)`:
  - lock order: company posting lock (shared), the pull row, the transactions FOR UPDATE sorted by id;
  - fill `fees`, set `settlement_id`, post missing fees, run the check (`check.ts`, pure, Decimal);
  - insert the settlement, post `settled`, audit.
- `ledger/sources/paystack-settlement.ts`: rule 4's posting.
- `read-settlements.ts`, `explain.ts`, `read-now.ts` (`readSettlements` procedure: conditional update, then `setImmediate`).
- `platform/cli/finance.ts`: `paystack-settlements` (every organization, never gated, 30 lineages a run within 5 minutes). The cron line is `0 5 * * *` UTC.
- `paystack/read.ts`: the card's `settlements` (one grouped read).
- `ledger/close/checklist/paystack.ts`: `PAYSTACK_CLEARING_CHECK`.

**Resolve (PR 2, `money/`):**
- `match-preview.ts`: the sale's rows (`allocatable`), `allocate`, the digest, and `postsFrom` from the row's link.
- `resolve.ts`: rule 6, writing the receipt through `paystack-receipt.ts`'s writer with a person as recorder and `unmatchedMoneyId`. It returns the receipt for `deliverReceipt`.
- `leave.ts`, `close.ts`.
- `ledger/sources/receipt.ts`: `recordedLines` takes `debit: { bank } | { role: 'suspense' } | { role: 'opening_equity' }` from a new `matchedFrom(tx, org, receiptId)` (reads the row's link). `catch-up/candidates.ts` orders `unmatched_money` before `receipt` on the same day.
- `payments/receipt-reverse.approvals.ts` `execute`: rule 10.
- `ledger/close/checklist/unmatched.ts`: `UNMATCHED_OPEN_CHECK`. `registry.ts` lists both new checks after `suspense`.

**Performance (measured in each PR):**

| Read or write | Budget | World |
|---|---|---|
| `storeSettlement`, 1,000 payments | 2 s DB time, one update via `unnest` | 500,000 transactions |
| Pull, one lineage, 30 settlements | under 60 s against the fake | |
| `paystack_clearing` check p95 | 150 ms | 500,000 transactions, 20,000 unsettled |
| `paystack.settlements` p95 | 100 ms | 5,000 settlements |
| `resolveUnmatched` DB time | 150 ms | 60,000 sales |
| `settleReference` with the fee | +10 ms on slice 12's 150 ms | |

## 6. Permissions

| Procedure | Module × action | Default roles | Limits |
|---|---|---|---|
| `paystack.settlements` | `finance.view` | Owner, Admin, Finance, Viewer | The member's companies; project-limited members see none |
| `paystack.matchPreview`, `.resolveUnmatched`, `.leaveUnmatched`, `.closeUnmatched` | `finance.create` (spec: "resolve unmatched money") | Owner, Admin, Finance | The row's company and the sale both in scope; two-step as Finance needs |
| `paystack.explainSettlement`, `.readSettlements` | `finance.create` | Owner, Admin, Finance | The company in scope |
| Checklist items | as the checklist (`finance.close`, Accounting view) + `finance.paystack` | | per company |
| Settlement pull (CLI) | none (system) | | every organization, never gated |

- **No maker-checker on resolve** (owner, spec): Paystack already confirmed the money, the receipt only places it, and a wrong match is undone by the normal *Reverse receipt* approval, which reopens the row. Every step is audited.
- **Mark explained** changes no figure, so it needs no approval.
- The procedure-guard, isolation and permissions-matrix walks gain the seven procedures.

## 7. UI

| Screen | SCREENS | Board | Route |
|---|---|---|---|
| **Unmatched money in**: match panel, Leave for later, Close (foreign), *Matched* and *Closed* chips | row 173 (changed) | UnmatchedReceipts, UnmatchedMobile (+ Dark) | `/finance/unmatched?entity=&reason=&status=&item=&sale=` |
| Integrations card: *Settlements* line, rose flag, **Read settlements now** | row 284 | SetIntegrations (no settlement row) | existing |
| **Paystack settlements panel** | **new row** under row 285 | none (`pattern`, needs-design) | `/settings/integrations?panel=settlements&company=&flagged=` |
| Month locking: *Unmatched money in*, *Paystack clearing* items | row 197 | PeriodClose | existing |
| Receipt page: "Matched from Unmatched money in by Aisha Bello" | Receipt detail row | existing | existing |

**Match panel** (in `unmatched-item.tsx`'s sheet; full screen on phones, with the action stuck to the bottom):
- **Find buyer** reuses `record/subscription-picker.tsx`, scoped to the row's company. It is pre-filled with the named buyer, or with the payer's name typed in the search.
- Pick a sale, then the allocation preview (`record/allocation-preview.tsx`) with "₦… credit on SUB-0142" when beyond the balance. Under it: "Moves ₦2,479,167.00 from suspense to Adaeze Okonkwo's money held · dated 5 Dec 2026". For a covered row the line reads "… from opening balance equity …", with "Your accountant moves it from there."
- **Match and issue receipt ₦2,479,167.00**. Toast: "RCT-0212 issued to Adaeze Okonkwo · emailed to a•••@gmail.com", with **Open receipt**. The sheet then shows the next open row.
- `allocation_changed` refreshes the preview in place with "SUB-0142 changed since you looked. Check the allocation again."
- **Leave for later:** a small inline note, then **Save note**. The row shows "Left for later by Aisha Bello · 2 Jan: …".
- Foreign rows show **Close · refunded in Paystack** (note required) and no match panel.

**Card and Settlements panel:**
- The card line reads "Last settlement 2 Jan · ₦6,968,167.00 · adds up" or "Settlements read 06:02 today". In rose: "Settlement on 14 Jan 2027 is ₦2,000.00 short of its payments. Check it in Paystack." with **Show**. "Paystack's settlements couldn't be read since 2 Jan" comes with **Read settlements now**.
- The panel follows `accounts-panel.tsx`: chips *Flagged* · *All*, 25 a page, each row with date · paid · payments · check words · Wema ··6789 · **Open JE-…**, and **Mark explained** (note) for Finance create. Phones get stacked rows.

**States:** empty ("No settlements yet. Paystack usually pays out the next working day."), skeleton, **Try again**. 375 px, 44 px targets, dark mode.

**Departures (CHANGES):**
- No "N possible", no **Not buyer money** (slice 14), no **Split across buyers** (R2).
- *Close · refunded in Paystack* is not on the board.

**Budgets:**
- The Unmatched chunk stays ≤ 30 KB gzip: the picker and preview are lazy imports from `record/`.
- The settlements panel is lazy, ≤ 10 KB.
- No shell or Home additions. No new dependency.

## 8. Files

**packages/shared**
- `src/paystack/money-schema.ts`, `money-words.ts` (+tests), `settlement-schema.ts` and `settlement-words.ts` (+tests), `contract.ts`, `index.ts`.
- `src/ledger/enums.ts` (sources and events), `src/ledger/month-lock.ts` (keys, link kinds), `src/ledger/close-words.ts` (titles and texts), `src/audit/labels.ts`, `actions.ts`, `src/common/errors.ts`.

**apps/api**
- `drizzle/0128_paystack_settlements.sql`, `0129_paystack_settlements_guards.sql` (PR 1); `0130_unmatched_resolve.sql`, `0131_unmatched_resolve_guards.sql` (PR 2); meta.
- `src/db/schema/paystack.ts` (two tables, the columns, enums), `receipts.ts` (column, FK, check), `index.ts`.
- `src/integrations/paystack/gateway.ts`, `http.ts` (+test), `fake.ts` (+test), `scripted.ts`.
- `src/modules/finance/paystack/settlements/` (new): `pull.ts`, `store.ts`, `check.ts` (+test), `read-settlements.ts`, `explain.ts`, `read-now.ts`, `settlements.router.ts`, `settlements.test-world.ts`.
- `src/modules/finance/paystack/money/`: `settle.ts` (fee), `match-preview.ts`, `resolve.ts`, `leave.ts`, `close.ts`, `read-unmatched.ts` (status, left, resolved), `paystack-receipt.ts` (a person as recorder), `money.router.ts`.
- `src/modules/ledger/sources/paystack-fee.ts`, `paystack-settlement.ts`, `receipt.ts` (`matchedFrom`), `sources/index`, `catch-up/candidates.ts`, `openings/cover.ts` (fee and settlement covered kinds; the unmatched comment).
- `src/modules/ledger/close/checklist/paystack.ts`, `unmatched.ts`, `registry.ts`.
- `src/modules/payments/receipt-reverse.approvals.ts` (reopen), `receipt-snapshot.ts` (matched by), `receipts-read.ts` (`matched`).
- `src/modules/finance/paystack/read.ts` (card), `paystack.router.ts`.
- `src/platform/cli/finance.ts` (`paystack-settlements`).
- `src/test/factories.ts` (`paystackSettlement`), `e2e-paystack.ts` (states `settled`, `settlement-short`, `unmatched-two`), `isolation.test.ts`, `permissions-matrix.test.ts`, `procedure-guard.test.ts`.

**apps/web**
- `src/features/finance/unmatched/`: `match-panel.tsx` (+test), `leave-note.tsx`, `close-foreign.tsx`, `unmatched-item.tsx`, `unmatched-search.ts` (status, sale), `unmatched-words.ts`, `unmatched-queries.ts`, `unmatched.fixture.ts`.
- `src/features/integrations/paystack/`: `settlements-panel.tsx` (+test), `settlement-row.tsx`, `explain-sheet.tsx`, `payments-fact.tsx` (settlement line), `paystack-search.ts` (panel), `integrations-words.ts`, `paystack-queries.ts`.
- `src/features/finance/accounting/close/check-row.tsx` and `check-words.ts` (two link kinds).
- `src/features/finance/receipts/receipt-header.tsx` (matched by).
- `scripts/bundle-check.mjs`; `e2e/finance/paystack-settlements.spec.ts`, `unmatched-resolve.spec.ts` (new).

**docs:** §11.

## 9. Tests

**No test calls Paystack** (slice 11's network guard). e2e uses `PAYSTACK_TRANSPORT=fake`.

**Pure:**
- `check.ts`: agrees; short by ₦2,000.00; extra charged when charges are passed on (fee part = fees − extra, both signs); deductions; non-NGN; unknown; a reference already linked elsewhere; kobo-exact sums.
- `feeLines`: positive, negative and zero part.

**Fees (`fee.test.ts`):**
- One fee entry for two receipts.
- A queued transaction's fee.
- Fees unknown at verify are posted at the settlement, and only once.
- Paid on the start: covered. A locked month: first open day. Books not started: the catch-up posts it.
- USD: `empty`.

**Settlements (`settlements.test.ts`, scripted gateway):**
- A clean settlement is linked, posted Dr Wema / Cr 1180-01 and checked `agrees`.
- Two pages of transactions.
- An unknown reference is verified and becomes a queue row before the check.
- Verify failing: not stored, then stored `unknown` after 3 days.
- Short: posted at what was paid, flagged, nothing to 7900 or 6410.
- `deducted`. `not_naira`: stored, not posted.
- Already stored: a no-op. The 7-day window re-reads without doubles.
- A 429 backs off; a 401 flags the key.
- Covered on or before the start.
- **Mark explained** once; on `agrees` refused.
- **Read settlements now** too soon.
- No personal data stored (the transaction body's email is not in any column or log).

**Resolve (`resolve.test.ts`):**
- Unknown account matched to SUB-0142: receipt into the gateway, recorder the matcher, Dr 2290 / Cr 2200 and 2210 by split, email after commit, row `resolved`, suspense nil.
- Credit beyond the balance.
- `sale_closed` row matched to the buyer's other sale.
- A covered row posts Dr 3200, dated the first day after the start.
- A `books_locked` row is dated the first open day.
- Books not started: the catch-up posts the row, then the receipt.
- Digest changed: `allocation_changed`.
- Not open: CONFLICT with who matched it. Foreign: refused; close foreign works; close on naira refused.
- **Reversal:** approval reverses, mirror Dr 2200 / Cr 2290, row `open` again, match again works.
- Leave for later keeps it on the checklist.

**Races and lock order:**
- Two people matching one row: one receipt (row lock and `receipts_one_match`).
- Resolve against the scrub, a reversal, settleReference on the same buyer, and the catch-up's exclusive lock.
- The settlement store against settleReference inserting a reference in the same settlement.
- Two pulls: one claim.
- No deadlocks (modelled on `money.lock-order.test.ts`).

**Database guards (raw SQL):**
- `paystack_transactions`: only `settlement_id` and `fees` fill once; relinking is refused.
- `paystack_settlements`: append-only but explain.
- A matched receipt with another row's transaction is refused (FK).
- A second unreversed receipt per row is refused.
- `resolved → open` without a reversal is refused; `dismissed` on NGN is refused.
- A gateway receipt on a queued transaction without a row is refused.
- The journal pair check takes exactly the new pairs.

**Checklist:**
- `unmatched_open` open, then done after matching.
- `paystack_clearing` done when settled, open with the short settlement's ₦2,000.00, done once a journal clears it.
- Per company; under the location filter; snapshot keys stable.

**Isolation:**
- Every new procedure gives NOT_FOUND for another organization's row, company or sale.
- A row matched to another company's sale (same organization) gives NOT_FOUND.
- A member limited to company A sees A's settlements only.

**Web (Vitest and Testing Library):**
- Match panel: pre-fill, preview, changed, success toast, phone.
- Leave note; close foreign.
- Chips *Matched* and *Closed*.
- Settlements panel: chips, explain, empty, error.
- The card's settlement states.
- Both checklist links.

**e2e (fake):**
- **`paystack-settlements.spec.ts`:** a fake settlement for the world's payments, then **Read settlements now**, then the card says "adds up". A short one shows the rose line, then **Show**, then **Mark explained**. Month locking shows *Paystack clearing* open.
- **`unmatched-resolve.spec.ts`** (J-FIN-02 step 4):
  - the unknown-account row, then **Find buyer**, then SUB-0142, then **Match and issue receipt**, then the receipt "Matched by …", the row under *Matched*, and *Unmatched money in* done on the checklist;
  - Leave for later; the foreign close;
  - every control at 375 px and in dark mode.

## 10. PRs and build order

| PR | Branch | Builder | Contents | Size (non-test / with tests) |
|---|---|---|---|---|
| 1 | `feat/paystack-settlements-api` | payments (finance reviews both sources and the check) | **Shared contract for the whole slice, pushed first** (folded in, as slice 12 did, so PR 3 starts at once); 0128, 0129; gateway settlement methods; fee source and its call in settle; settlements pull, store, check, CLI; card; panel reads; explain; read now; clearing check; tests and perf | ~1,100 / ~2,900 |
| 2 | `feat/unmatched-resolve-api` (on 1) | payments (finance reviews `receipt.ts` and the reversal) | 0130, 0131; preview, resolve, leave, close; receipt source debit; catch-up order; reversal reopen; queue check; tests and perf | ~800 / ~2,200 |
| 3 | `feat/paystack-settlements-web` (on 1's shared commit, then 1 and 2) | frontend | Match panel, notes, close foreign, chips, settlements panel, card line, checklist links, receipt header; web tests; budget | ~850 / ~1,500 |
| 4 | `feat/paystack-settlements-e2e` (on 3) | frontend | e2e world states, both specs, docs (§11) | ~300 + docs |

- **Parallel:** PR 2 starts in its own worktree and test database once PR 1's schema commit lands. PR 3 builds against the shared commit while 1–2 are reviewed. One fix pass per PR by the same builder. The ui-designer reviews the match panel and the settlements panel before PR 3 opens.
- **Devops alongside PR 1:** the cron line `0 5 * * *` UTC `finance paystack-settlements` and its RUNBOOK row.
- **As built (PR 1 review and fix pass, 31 Dec 2026):**
  - Paystack's unsettled balance at the books' start is typed on the gateway's clearing child in the opening balances (owner's Q1). 0129 re-creates `opening_balance_lines_draft()` so a control account is refused unless it belongs to a `gateway` collection account of the same company; typed openings use their own `openingGateway` allowance. This supersedes slice 4's "Paystack clearing is never typed" for the gateway child only.
  - The pull runs hourly (`0 * * * *` UTC). The first run at or after 06:00 Lagos reads each account once that day; later runs pick only accounts whose backoff is due or that weren't read. It loops until its 5-minute budget runs out.
  - Every reference of a stored settlement is kept (`paystack_settlement_references`, with its line's fee), so a payment Vento confirms after its settlement was stored as `unknown` is linked and its fee posted when it settles. Verify's fee wins over the line's.
  - A test-mode connection is never read when live keys are on. One unreadable settlement is skipped and retried next run instead of blocking the account.
  - `difference` is what reached the bank less what was expected; a settlement is `differs` when its figures don't add up, even with no deduction.
  - The clearing check shows for any company with a Paystack gateway, whatever `finance.paystack` says (0064); its link stays behind the flag.
  - Owner, 31 Dec 2026: reversing a receipt that came through Paystack puts the money back in *Unmatched money in* (Dr 2200 / Cr 2290). Built in PR 2.
- **As built (PR 2 review and fix pass, 31 Dec 2026):**
  - **Which reversals go back in the queue** (owner, 31 Dec 2026): only *Wrong subscription*, *Wrong amount* and *Other* (shared `REQUEUE_REVERSAL_REASONS`). *Payment recalled by the bank* and *Recorded twice* reverse out of Paystack clearing as any receipt does, since the money left Paystack or was never there twice. *AML review* stays out of the queue too, so nobody can quietly match again what a checker reversed. 0131's triggers allow a reopened row or a new `receipt_reversed` row only for the three reasons.
  - **Two new ledger events**, both posted fresh (not mirrors, `reverses_entry_id` null), shown on the entry page with the receipt and its recorded entry:
    - `reversed_to_suspense`: a receipt Paystack made, reversed to go back in the queue. Its lines are the recorded entry's, turned round, with the gateway's credit moved to 2290. Paystack clearing is untouched.
    - `reversed_to_gateway`: a receipt matched from the queue, reversed for good. Its mirror with the 2290 (or 3200) credit moved to the gateway, so suspense stays nil and the row stays matched.
    - A matched receipt reversed to go back in the queue keeps the mirror (`reversed`, back into 2290, or 3200 for a covered row) and its row opens again.
    - The four reversal events are one list (`REVERSAL_EVENTS`); the one-reversal unique indexes use the immutable `ledger_event_is_reversal()` (0131), because an index predicate can't cast an enum or name a value added in the same migration transaction.
  - **`receipt_reversed` rows:** reversing a receipt Paystack made queues a new row, reason `receipt_reversed`, `transaction_outcome = 'receipted'`, `reversed_receipt_id` naming the receipt (one row per reversed receipt, so each receipt of a multi-sale payment comes back on its own). The one-row-per-transaction key now covers queued transactions only. The row's own `received` posting builds `empty`, and cover.ts never covers it: the reversal moved the money.
  - **Dating:** a match (or re-match) is dated the first open day on or after the latest of the day Paystack was paid, the sale's `subscribed_on`, and the latest reversal of a receipt on that row (`matchDayFor`, used by preview and resolve). The receipt keeps "Paid … through Paystack" from the paid day (`snapshot.paidThroughPaystackOn`; receipt detail `paystack.paidOn` and `paystack.matchedBy`). The `unmatched_open` item counts a row from the same queued day, so suspense agrees with the open rows every day.
  - **Idempotent retry:** the same submit again (the person who matched it, the same sale, the same allocation digest, the receipt not reversed) answers the receipt it made and sends nothing. Anything else on a resolved row is CONFLICT `unmatched_not_open` naming who matched it. The digest is kept on the row (`resolved_digest`).
  - **Locks:** a reversal locks the receipt's Paystack transaction (KEY SHARE) and its queue row (FOR UPDATE) right after the receipt, before posting, the same order as storeSettlement and resolve. The row lock is its own statement, and the names are read in the next one, so the person who loses a race is told who won.
  - The delivery sweep also retries receipts matched from the queue in the last 24 hours.
- **As built (PR 4, 31 Dec 2026):** e2e states `paystack-state <org> started` (Victoria's books started at last month's end through the real services, run before slice 12's `connected` so the gateway gets its 1180 child) and `foreign <cents>` (a dollar payment queued, its Verify answered in the fixture process because the fake speaks naira only) in `e2e-paystack-settlements.ts`; specs `paystack-settlements.spec.ts` and `unmatched-resolve.spec.ts` (desktop and 375 px, dark). A transfer into an unknown account has no payer in the fake, so the match spec types the buyer's name in **Find buyer**. The staging run below has **not** happened yet, so `finance.paystack` stays `internal` (owner, §13 Q6).
- **Staging (before `finance.paystack` leaves `internal`):** the PR 1 builder runs a test-mode transfer and card payment, waits for Paystack's test settlement (if test mode settles at all, *unverified*), reads it, and records each *unverified* point in the skill.

## 11. Docs at ship (PR 4)

- **SCREENS:**
  - Row 173 built for Paystack (match, leave, close; departures). Statements stay slice 14.
  - Row 284 gets the settlement line.
  - A new row "Paystack settlements panel", `pattern`, needs-design.
  - Row 197 says fifteen items with Paystack.
- **CHANGES:** §7's departures.
- **DOMAIN.md:**
  - *Paystack settlement* and its check words;
  - *Company's part of the fee*;
  - *Match and issue receipt* (resolving);
  - *Leave for later*;
  - *Unmatched money in* amended (matched, closed, reopened by reversal).
- **Spec:** line 228 gains "*as built*: the company's part of the fee (0092); the settlement posts what Paystack paid and the difference stays on clearing; unknown references are verified first (0092)". Line 147 gains "covered rows: Dr 3200 (0093, §13 Q1)".
- **Decisions:** 0092 and 0093 (text below), README rows. 0088's "stays below `pilot` until slice 13" and RUNBOOK §17 updated per Q6.
- **Skill** (`paystack/SKILL.md`): the settlement endpoints and fields kept, the window, the fee rule, unknowns verified first, `vento` left to V6, and the confirmed and still-unverified points.
- **Journeys:** J-FIN-02 steps 2–4 `built`:
  - step 4 "… finance **Find buyer** → sale → allocation preview → **Match and issue receipt**, or **Leave for later**";
  - *Behind the scenes* as built (the company's part of the fee; posts what was paid);
  - *Watch for* gains "a settlement with a payment Vento didn't know (verified first)" and "reversing a matched receipt (back in the queue)";
  - tests `paystack-settlements.spec.ts` and `unmatched-resolve.spec.ts`; the journeys README row.
- **Help:**
  - `finance/unmatched-money-in.md`: matching, leave, close foreign, reversal;
  - `finance/paystack-payments.md`: fees and settlements, flags, **Mark explained**, typing Paystack's unsettled balance at the start;
  - `month-locking.md`: the two items;
  - `HELP_CATALOG` entries.
- **RUNBOOK:** `finance paystack-settlements` (what happens if it stops: settlements are read next run back 7 days; nothing is lost), with check queries for flagged settlements and pulls failing.
- **CHANGELOG:** "Paystack (early access): Paystack's fees and payouts now post themselves, and a payout that doesn't add up is flagged. Money in Unmatched money in can be matched to a sale in a few clicks."

### Decisions

**`docs/decisions/0092-a-paystack-settlement-posts-what-paystack-paid-and-is-checked-never-plugged.md`**

```markdown
# 0092 · A Paystack settlement posts what Paystack paid and is checked against its transactions, never plugged

- **Date:** 2026-12-31
- **Status:** proposed ([Finance slice 13 plan](../plans/finance-slice-13.md)). Builds on 0056, 0057, 0063, 0064, 0087, 0089, 0091.

## Context
Paystack holds buyers' money and pays it out days later, less its fee, sometimes less refunds or
chargebacks. Each receipt debited Paystack clearing with what the buyer was credited, so clearing
only agrees with Paystack once fees and payouts post. A payout can include payments Vento hasn't
heard of, or not add up. The spec says flag it, never plug it, and post the fee once per
transaction, never from a fee table.

## Decision
- The fee posts once per Paystack transaction (receipted or queued), in the transaction that
  settles it or, when verify gave no fee, when its settlement fills it: the company's part, which
  is Paystack's fee less what the buyer paid towards it (charged − credited). Dr payment processing
  fees / Cr the gateway's clearing child; the other way round when negative.
- A daily pull (06:00 Lagos) reads each successful settlement of each `own` Paystack account and
  every page of its transactions, keeping references and amounts only. A reference Vento doesn't
  know goes through settleReference first. A settlement with a reference still unplaced is read
  again next run, and stored flagged after three days.
- A stored settlement is append-only, posted once at what Paystack paid (Dr the settlement bank /
  Cr clearing), and checked against its own transactions (agrees, differs, deducted, unknown, not
  naira). No entry ever posts the difference. It stays on clearing, shown on the Paystack card and
  the close checklist, until a person explains or journals it.
- The pull and the postings are never gated by a feature flag.

## Consequences
- Clearing equals unsettled payments whenever Paystack's records agree with Vento's, and shows the
  exact difference when they don't.
- A refund or chargeback Paystack deducts is visible on clearing, not hidden in fees.
- Paystack transactions gain one write after insert (the settlement link, and the fee when it was
  unknown), held by a trigger.
- `vento` connections need their own proof before a settlement is kept (three ways to get paid, V6).

## Alternatives considered
- Post the settlement as the sum of its transactions and the difference to an expense: plugs it, against the spec.
- Skip the settlement until it agrees: the bank has the money, and the ledger would say it doesn't.
- Fees from a rate table: the spec forbids it, and Paystack's fees change.
- Put unknown references straight into the settlement as unknown: money Paystack can confirm would sit unplaced.
```

**`docs/decisions/0093-matching-unmatched-money-issues-a-normal-receipt-from-suspense-and-a-reversal-reopens-it.md`**

```markdown
# 0093 · Matching unmatched money issues a normal receipt from suspense, and reversing it reopens the row

- **Date:** 2026-12-31
- **Status:** proposed ([Finance slice 13 plan](../plans/finance-slice-13.md)). Builds on 0042, 0043, 0057, 0063, 0089.

## Context
Unmatched money in holds Paystack money Vento couldn't place, posted Dr clearing / Cr suspense
(or covered when paid on or before the books' start). Finance must place it on a sale and the buyer
must get a receipt, with suspense nil at close. Matches can be wrong and must be undoable. Receipts
can't be dated in a locked month or on or before the start.

## Decision
- **Match and issue receipt** writes one ordinary receipt on one sale, allocated oldest due first,
  credit beyond the balance on that sale. It goes into the row's gateway, names the row's Paystack
  transaction and the row (`receipts.unmatched_money_id`, with a composite key to the same
  transaction), and its recorder is the person who matched it. `finance.create`, no approval.
- The receipt is dated the first day the books take on or after the payment's Lagos day. It debits
  suspense when the row posted, or opening balance equity when the row was covered by the opening
  balances, and credits buyer money held as any receipt. It is posted by the receipt source.
- The receipt is never dated before the sale began or before the latest reversal that put the
  money back in the queue; it still says when Paystack was paid.
- Reversing it is the normal approved receipt reversal. For the wrong sale, the wrong amount or
  another reason, its mirror puts the money back in suspense (or opening balance equity) and the
  row returns to open in the same transaction. Recalled by the bank, recorded twice or for AML
  review, it posts `reversed_to_gateway` (out of Paystack clearing) and the row stays matched.
- Reversing a receipt Paystack made, for the wrong sale, the wrong amount or another reason, posts
  `reversed_to_suspense` (Dr buyer money held / Cr suspense) and queues a new `receipt_reversed`
  row for it (owner, 31 Dec 2026). For the other reasons it reverses out of Paystack clearing as
  before.
- The same submit again from the person who matched it answers the receipt it made.
- A row is matched at most once at a time (row lock, a trigger on unreversed receipts). Leave for
  later only adds a note. Only foreign-currency rows, which posted nothing, can be closed without a
  receipt.

## Consequences
- Every downstream rule for receipts (allocation, statements, refunds, reversal, AML) applies unchanged.
- Covered rows leave a balance on opening balance equity, which the checklist shows until the accountant moves it.
- Receipt readers learn a third origin: by a person, by Paystack, matched from the queue.

## Alternatives considered
- A separate "resolution" posting keyed on the row: a second match after a reversal would need a second key, and reversal would need its own source.
- Date the receipt the match day: the buyer's money would look later than it was.
- Debit suspense for covered rows: suspense was never credited for them and would go negative.
- Approval for each match: the money is already confirmed and the reversal is the control (owner, spec).
```

## 12. Risks

- **Paystack behaviour that isn't documented** (each *unverified*; confirmed on staging before `finance.paystack` leaves `internal` and recorded in the skill):
  - whether settlement amounts are in kobo (the sample's `total_amount` 995 against a transaction `amount` of 10000 is ambiguous);
  - what `deductions` holds, and whether `effective_amount` is what reached the bank;
  - `subaccount=none` for an `own` account, and the largest `perPage`;
  - whether transfers to virtual accounts appear in settlement transactions with the reference verify knows;
  - whether test mode settles at all;
  - the `settlement_date` timezone;
  - the statuses beyond `success` and `pending`.

  Wrong guesses fail safe: a settlement that doesn't add up is flagged, never posted wrong by more than what Paystack itself reported paying.
- **The settlement's bank account** is the connection's *Settles to* at read time. Paystack offers no endpoint to read it (slice 11), so a change made only in Paystack's dashboard would post to the wrong bank child. Slice 14's statement match catches it. The help says to change both together.
- **Money from before the books' start.** The clearing check assumes the accountant typed Paystack's unsettled balance at the start on the gateway's child of 1180. If typed openings refuse that child as a control account, PR 1 makes the gateway child typeable (it is a bank child) or the check excludes transactions paid on or before the start. The builder confirms which against `typed.ts`, and the accountant answers §13 Q1.
- **The first pull** reads back to each lineage's first transaction. It is bounded while `internal`; with the 7-day window afterwards, a day's pull is a handful of calls per company.
- **Double counting:** a settlement is unique per Paystack id, a transaction links once (trigger), and a fee posts once (posting key). A person recording a settlement as a bank item later (slice 14) is stopped by rule (2), which links it to this slice's settlement.
- **A refund or chargeback** shows as `deducted`, or as a clearing difference. Posting what it was (a refund of buyer money) is the normal refund or reversal flow; the case handling is V6 or a follow-up.
- **Non-NGN money** stays unposted, contrary to the owner's 30 Dec choice, until Paystack shows a rate (§13 Q5).
- **Lock order:**
  - Settlement store: company posting lock (shared), the pull row, the transactions sorted.
  - Resolve: company, project, buyer, sale, the row, books, chart.
  - No network call inside a transaction. Tested against settleReference, the catch-up and reversal.
- **Wrong matches** are undone only by the approved reversal. The preview names the buyer and sale in full, and the toast offers **Open receipt**.
- **NDPA:** settlement transaction bodies carry customer emails and phones; none is stored or logged. Notes are free text and covered by the help's "don't type personal data" line.

## 13. Questions for the owner

Only real decisions are listed.

1. **Matching money paid on or before the books' start** (*for the accountant*). Such a row posted nothing, because its cash is inside the gateway's opening balance.
   - **Recommend:** the receipt credits buyer money held and debits **opening balance equity** (3200), dated the first day after the start. The checklist's *Opening balance equity* item shows it until the accountant moves it to wherever the old books held it (usually their suspense or customer deposits), with one manual journal. Paystack's unsettled balance at the start is typed on the gateway's clearing account in the opening balances.
   - **Why:** this is how Vento already treats a sales register imported after the start (spec M4). The old books held that money somewhere Vento can't see; 3200 makes it visible instead of guessing. Debiting suspense would drive it below nil.
   - **Owner:** accepted 31 Dec 2026 (pending the pilot accountant's confirmation, per Q6).
2. **Where Paystack's fee posts.**
   - **Recommend:** the company's part of the fee (Paystack's fee less anything the buyer paid towards it) to **6410 Payment processing fees**, VAT included, from the gateway's clearing account, once per transaction, dated the day paid. A company on *Claim back* VAT gets the VAT split later (follow-up).
   - **Why:** the spec names 6410. It matches "three ways to get paid" so `vento` needs no second rule. Most developers sell exempt property (*Add to the cost* is the default), so the VAT in a fee isn't recoverable for them.
   - **Owner:** accepted 31 Dec 2026.
3. **A settlement that doesn't add up.**
   - **Recommend:**
     - post exactly what Paystack paid (Dr bank / Cr clearing), flag the settlement on the Paystack card and the checklist, and never post the difference;
     - verify any payment Vento hadn't heard of first, so it becomes a receipt or a queue row;
     - **Mark explained** with a note clears only the card. The checklist clears when the clearing balance is right again (a journal or a reversal).
   - **Why:** the bank really got that money, the spec says "never plugged", and leaving the difference on clearing keeps it in front of the accountant at every close instead of hidden in an expense.
   - **Owner:** accepted 31 Dec 2026.
4. **"Not buyer money" in this slice.**
   - **Recommend:** ship **Match and issue receipt** and **Leave for later** only (plus closing foreign money as refunded). **Not buyer money → Record bank item** comes with slice 14, one design for Paystack and statement lines. Until then the accountant clears non-buyer Paystack money with a manual journal and leaves a note on the row.
   - **Why:** bank items are slice 14's source (statement lines). Building them twice costs more than the rare non-buyer Paystack payment, and the manual journal path already exists with approval.
   - **Owner:** accepted 31 Dec 2026.
5. **Foreign-currency Paystack money** (revisits the 30 Dec choice "post at Paystack's settlement rate").
   - **Recommend:** keep it unposted and unmatched. Flag a settlement that contains it, and let Finance close the row as **Refunded in Paystack** with a note. Revisit once staging shows how Paystack settles non-naira payments.
   - **Why:** Paystack's documented settlement fields carry the transaction's own currency and no rate, so there is no Paystack rate to post at. Every Vento checkout and virtual account is naira, so such money only comes from payments made outside Vento.
   - **Owner:** accepted 31 Dec 2026; this replaces the 30 Dec choice until staging shows how Paystack settles non-naira money.
6. **When `finance.paystack` moves to `pilot`.**
   - **Recommend:** move it when this slice ships, once three things are done: counsel confirms slice 11's Q1 (NDPA, buyers' details at Paystack); a staging test-mode run confirms slice 12's and this slice's *unverified* points; and the pilot company's accountant has answered Q1 and Q2.
   - **Why:** with fees, settlements and matching built, clearing and suspense can both reach nil, which a pilot accountant needs at the first month end. Before that they would see accounts they can't reconcile.
   - **Owner:** accepted 31 Dec 2026. Counsel and the staging run are not done yet, so `finance.paystack` stays `internal` when this slice ships.

## Sources and policies relied on

Checked 31 Dec 2026. paystack.com/docs answers automated reads with 403, so the same pages were read on docs-v2.paystack.com, which may lag the main site.

- **Settlements API:** https://docs-v2.paystack.com/docs/api/settlement/:
  - `GET /settlement` with `perPage` (default 50), `page`, `status` (`success`, `processing`, `pending`, `failed`), `subaccount` ("Set to `none` to export only transactions for the account"), `from`, `to`;
  - settlement fields `id`, `domain`, `status`, `currency`, `total_amount`, `effective_amount`, `total_fees`, `total_processed`, `deductions`, `settlement_date`; `meta.pageCount`;
  - `GET /settlement/:id/transactions` with `perPage`, `page`, `from`, `to`, each with `reference`, `amount`, `requested_amount`, `fees`, `currency`, `status`, `paid_at`, `customer` (not kept), and the id "as a unsigned 64-bit integer".
- **Transaction API and Verify** (`fees`, `requested_amount`): as in [slice 12's sources](finance-slice-12.md#sources-and-policies-relied-on).
- **IFRS 15 / IAS 32 (not statutory numbers):** buyer money stays a contract liability (2200) when matched; processing fees are an expense of the company, not a reduction of the buyer's credit.
- **VAT:** whether Paystack's fee includes VAT that a *Claim back* company can recover is for the accountant (Q2); no rate is coded.
- **NDPA 2023:** settlement transaction bodies' customer data is never stored. Counsel confirms slice 11's Q1 before `pilot`.
- **Product rules, not statutory:** 06:00 Lagos, the 7-day re-read window, 3 days before an unplaced settlement is stored, 20 unknown references kept, 10 minutes between **Read settlements now**, 5 calls a second, notes of 5–500 characters. Each is named once in code.

