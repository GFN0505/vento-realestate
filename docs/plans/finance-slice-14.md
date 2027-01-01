# Plan: Finance, slice 14 (bank statement import and matching, and Not buyer money)

- **Status:** built 1 Jan 2027 (PRs 1–4; `finance.bank_import` stays `internal`); accepted 31 Dec 2026, the owner accepted all five §13 recommendations. The column headings of Nigerian bank exports in §5 are typical headings, not checked against real files. They stay *unverified* until a builder checks them against real exports from the pilot company's banks and records the result in the help article. Open for the pilot company's accountant: VAT inside bank charges posts all to 6400 in Release 1 (reclass the recoverable part to 1320 with a manual journal), WHT the bank deducts posts to 1310 as recoverable, and day-first dates are checked against the pilot's files.
- **Spec:** [finance.md](../specs/finance.md), approved 23 Dec 2026. The parts this plan uses:
  - *Slices*, row 14 (`finance.bank_import`; SCREENS "Bank statement import · Unmatched money in"): "Upload per bank account (an `import_jobs` kind); exact-match rules; **Confirm all exact matches**; existing receipts linked; settlements matched (with 13); other credits to the queue; **balance check** (with 4)."
  - *Bank statement import and matching* (lines 233–239):
    - the column map is remembered per account;
    - lines already imported are skipped (same date, amount, narration and balance);
    - exact-match rules (1)–(3), credits only;
    - **Confirm all exact matches**, with each receipt in its own transaction;
    - everything else goes to **Unmatched money in**: **Find buyer**, or **Not buyer money** → *Record bank item* or *Leave for later*;
    - debits aren't matched in R1;
    - **Balance check**.
  - *Manual journals and bank items* (line 172): **Record bank item** (Accounting create), only from an imported statement line, with three templates (*Bank charges*, *Interest received*, *WHT deducted by the bank*). It posts at once with no approval (Q11) and the line becomes matched.
  - *Postings*: "Bank item · charges: Dr 6400 / Cr 1100-xx. Interest: Dr bank / Cr 4300. WHT the bank deducted: Dr 1310." *Ledger sources*: `bank_item` · `recorded` · `bank_statement_lines` · statement date.
  - *Close checklist* item (4): "each bank account agrees with its last statement".
  - *Month locking*: bank items are refused at the source in a locked month (service and trigger).
  - *Permissions* (line 309): "import a statement, resolve unmatched money" is `finance.create`.
  - *Acceptance* (line 378): "a bank charge line … the bank item posts at once and the line shows matched". *Statement import* (line 407): "12 lines already imported"; RCT-0031 two days later is *Already recorded*, linked, no second receipt; "TRF ADAEZE OKONK SUB-0142" ₦2,479,167 is *Exact* and in the bulk confirm, while a different amount isn't; closing ₦612,500,000 against ledger ₦612,455,000 reads "Differs by ₦45,000.00".
  - *Fixture* (line 459): a Wema ··6789 CSV with RCT-0031's line, "TRF ADAEZE OKONK SUB-0142" ₦2,479,167, "NIP/ADEBAYO T/PAYMENT" ₦1,500,000 and a ₦2,350 charge line.
- **Promised to this slice:**
  - From the [slice 13 plan](finance-slice-13.md) §1 "Not in this slice":
    - **Not buyer money → Record bank item** for Paystack rows and statement lines, with one design for both (§13 Q4, accepted);
    - bank-match rule (2), "a Paystack settlement for the same amount within 2 days → linked". Settlements are stored with their bank account, date and amount, indexed `(org, bank_account_id, settled_on)` for this rule;
    - statement lines in the queue.
  - From slice 13 §12: "The settlement's bank account … a change made only in Paystack's dashboard would post to the wrong bank child. Slice 14's statement match catches it." There is also "A person recording a settlement as a bank item later (slice 14) is stopped by rule (2)."
  - From the [slice 5 plan](finance-slice-5.md) Q1: Record bank item ships here (three templates, posting at once, the line matched); J-FIN-11 step 3.
  - From the [slice 4 plan](finance-slice-4.md): `ledgerBalanceOn` (`ledger/views/balances.ts`) is in place for this balance check, and the Bank accounts card gets its "Reconciled" line here (CHANGES).
  - From the [slice 12 plan](finance-slice-12.md): "no *Bank lines* tab until slice 14".
  - DOMAIN *Close checklist*: "Bank statements' item comes with slice 14".
- **Decisions relied on:**
  - 0012 (composite keys), 0014 (location filter), 0024 (approvals), 0033 (spreadsheet import), 0042/0043 (receipts and allocation), 0056 (posts once), 0057/0063 (books start, first open day), 0059 (posting roles, bank children), 0064 (the record is the queue), 0073 (bank balances), 0076 (close checks as code);
  - **0092** (settlements post what Paystack paid) and **0093** (matching issues a normal receipt; reversal reopens).
- **New decisions (proposed; full text in §11):**
  - **0094:** Bank statement lines are imported unposted, matched only by exact rules with a person confirming, and wait in Unmatched money in beside Paystack rows. A line becomes a receipt, a link, a bank item or a journal, never a second posting.
  - **0095:** Not buyer money is a bank item (three templates, no approval) for statement lines, and a manual journal with approval for everything else, including Paystack rows. Reversing what cleared a row or line opens it again.
- **Built on (reuse):**
  - **Import:** `modules/imports/import-jobs.ts` (staging, discard, sweep), `sales/register-import/` (the start → rows → check → commit → undo shape), `@vento/shared` `import/cells.ts` (`parseMoneyCell`, `parseDateCell`, day-first), and web `features/import/*` (worker parser, heading-row finder, map step, steps, leave guard).
  - **Receipts:** `payments/receipts.service.ts` `recordReceipt` (split so it can run inside the caller's transaction), `receipt-parts.ts` (`allocatable`, `assertTakesMoney`, `lockBuyerKey`), `receipt-delivery.ts` `deliverReceipt`, `receipt-reverse.approvals.ts` and `REQUEUE_REVERSAL_REASONS`.
  - **Paystack:** `finance/paystack/money/` (`match-preview.ts` `matchDayFor` pattern, `resolve.ts`, `unmatched-row.ts`, `leave.ts`, `read-unmatched.ts`) and `paystack_settlements`.
  - **Ledger:** `ledger/books.ts` (`holdBooks`, `closedFor`, `firstOpenDay`, `movedWords`, `assertOpen`), `ledger/views/balances.ts` `ledgerBalanceOn`, `ledger/sources/receipt-debit.ts` `queueMoneyIn`, `ledger/manual/` (draft, send, execute, reverse), `ledger/close/checklist/registry.ts`, posting roles `bank_charges`, `interest_income`, `wht_receivable`, `suspense`.
  - **Web:**
    - `features/finance/unmatched/*` (`match-panel.tsx`, `match-preview.tsx`, `note-form.tsx`, `unmatched-item.tsx`);
    - `features/finance/record/subscription-picker.tsx`, `allocation-preview.tsx`, `fx-fields.tsx`, `use-offered-fx.ts`;
    - `features/finance/accounts/account-menu.tsx`, `account-groups.tsx`;
    - `features/finance/accounting/journals/manual/*`, `accounting/close/check-row.tsx`.
- **Design boards:**
  - [PaymentMatching](../design/claude-design/PaymentMatching.dc.html) and [MatchingMobile](../design/claude-design/MatchingMobile.dc.html) (+ Dark) are SCREENS row 172. This slice builds the **manual** mode: the "Match to" column, tabs, and the bulk confirm button. It leaves out confidence, "AI" and "Undo until the day is closed" (CHANGES).
  - [ImportWizard](../design/claude-design/ImportWizard.dc.html) and [ImportMobile](../design/claude-design/ImportMobile.dc.html) are the shared steps, row 288.
  - [UnmatchedReceipts](../design/claude-design/UnmatchedReceipts.dc.html) and [UnmatchedMobile](../design/claude-design/UnmatchedMobile.dc.html) are row 173 (source tabs, **Not buyer money**).
  - The Record bank item / Not buyer money sheet (row 177), the Statements sheet on a bank account and the checklist item have no board (`pattern`).
- **Journeys:**
  - J-FIN-03 becomes built.
  - J-FIN-11 step 3 (bank item) becomes built.
  - J-FIN-02 step 4 gains **Not buyer money** for Paystack rows.
- **Flag:** procedures and screens ride `finance.bank_import`, stage `internal`. The import does not also need `platform.import` (§13 Q5). Bank items and journal clearing also need `finance.ledger`. Paystack rows' **Not buyer money** rides `finance.paystack`, which stays `internal`. The receipt-reversal reopening is never gated (0064): a reversal always reopens its line. The checklist item rides `finance.bank_import` (§2 rule 14) and is left out for a company with no statements.
- **Branches:** four PRs (§10). Migrations `0132`–`0135`, two per API PR. Decisions 0094–0095. Each PR takes the next free number when it rebases on `main`, and never renumbers one already merged.
- **Written:** 31 Dec 2026 by the architect.

## 1. Summary

**The jobs.**
- **Aisha imports Wema ··6789's December statement and clears it in under 3 minutes, in 3 clicks** (J-FIN-03):
  1. *Bank accounts* → Wema ··6789 ⋯ **Import statement**, then she picks the bank's CSV or Excel file. The columns are remembered from last time ("Columns as last time · Change"), so the preview opens at once: "42 lines · 12 already imported · statement 1–31 Dec 2026 · closing ₦612,500,000.00".
  2. She presses **Import 42 lines**. The matching page opens on *Exact · 31*:
     - "Already recorded · RCT-0031" (₦29,750,000.00, two days after the receipt);
     - "Paystack settlement · 2 Jan" (₦6,968,167.00);
     - "Exact · SUB-0142" for "TRF ADAEZE OKONK SUB-0142" ₦2,479,167.00, which is instalment 4's due.
  3. She presses **Confirm 31 exact matches · ₦96,400,000.00**. Links post nothing, each new receipt posts Dr 1100-01 / Cr 2200 in its own transaction and is emailed, and the progress reads "Confirming 25 of 31…".
- **What's left is in plain view:**
  - *Check · 4*: a SUB number with a different amount, or two receipts that could be the same line. Aisha confirms these one by one.
  - *Unmatched · 6*: "NIP/ADEBAYO T/PAYMENT" ₦1,500,000.00. It also shows in **Unmatched money in → Bank statements** with **Find buyer**.
  - *Debits · 1*: "SMS ALERT CHARGES" ₦2,350.00.
- **Tunde clears what isn't buyer money.**
  - On the charge line: **Not buyer money** → *Bank charges* → **Record ₦2,350.00 bank charges**. This posts Dr 6400 / Cr 1100-01 at once and the line is matched.
  - On a Paystack row of ₦150,000.00 that was a vendor's refund: **Not buyer money** → **Clear with a journal**. A journal opens with Dr 2290 Suspense ₦150,000.00 fixed; he picks Cr 2100 for the vendor, then the usual *Post a manual journal* approval. The row is *Cleared* when the journal posts.
- **The balance check is on the statement and the account card:** "Statement to 31 Dec · Differs by ₦45,000.00 · 6 lines to match". It changes to "Agrees with the bank" once the lines are cleared. The month-locking checklist has *Bank statements* (item 4), and it is open while an account differs or its last statement ends before the month does.

**Ships:**
- The import kind `bank_statement`: start, rows, preview, **Import**, **Undo import** (7 days, while nothing on it is matched), and the column map remembered per account.
- `bank_statements` and `bank_statement_lines`, with dedupe by line key and occurrence.
- Exact rules (1)–(3), plus rule (2b), which flags a settlement posted to another bank account. **Check again**.
- **Confirm all exact matches** (batches of 25), **Confirm** one by one (link or match), **Find buyer** on a line, and **Leave for later**.
- The balance check, the opening-continuity warning, the checklist item `bank_statements`, and the Bank accounts card line.
- **Not buyer money:** the ledger source `bank_item · recorded` for statement lines, and **Clear with a journal** for Paystack rows and any statement line, through manual journals' approval.
- Reopening: a receipt reversal reopens its line (as 0093 reopens rows); a clearing journal's reversal reopens its row or line.
- The Unmatched money in source tabs (*Paystack* · *Bank statements*). The Finance Home item counts both.

**Not in this slice:**
- OFX, MT940, PDF and old `.xls` (BIFF) statements. The help says "Save as .xlsx or CSV".
- Bank feeds or APIs (Mono, Okra and the like).
- Matching debits to bill payments, refunds or remittances (R2; the balance check still shows the difference).
- **Split across buyers** (R2), AI suggestions (`ai.payment_matching`, J-AI-02), and "N possible".
- Unlinking a confirmed link without a reversal (follow-up).
- **Reverse bank item** (use a manual journal; follow-up).
- VAT inside bank charges for companies on *Claim back* (follow-up, as slice 13 Q2).
- AML third-party-payer and structuring flags on statement money (compliance follow-up). Cash deposits are §13 Q4.
- Statements longer than 5,000 rows in one file (0033's limit; split by date).

**Codebase facts that shaped this:**
- 0033 keeps the file out of the server. The browser reads it and sends mapped cells as text in batches of 500, and the server checks every value. Statement import follows that exactly, so no new upload purpose is needed.
- `import_jobs` has `project_id` only. A statement job needs its company and bank account, so two nullable columns are added with a composite key and a kind check (`::text` cast, as 0071 did).
- `unmatched_money` is built around `paystack_transaction_id NOT NULL`, its FKs and the `unmatched_money` posting (Dr gateway / Cr suspense). A statement line's money is already on the bank statement and in no ledger account until matched, and the spec says the source `unmatched_money` is "Paystack only". Lines therefore get their own table, and the queue screen reads both sources (0094).
- `recordReceipt` opens its own transaction. Matching a line must write the receipt and the line in one, so the body becomes `recordReceiptIn(tx, …)` and `recordReceipt` wraps it unchanged.
- `duplicateOf` only warns (same reference and amount within 90 days). Rule (1) runs first, so a statement receipt never meets a duplicate it should have linked.
- `receipts_account_idx` is `(org, collection_account_id)`. Rule (1) needs a date range, so `(org, collection_account_id, received_on)` is added.
- Posting roles `bank_charges` (6400), `interest_income` (4300), `wht_receivable` (1310) and `suspense` (2290) already exist. No chart change is needed.
- `CLOSE_CHECK_KEYS` is append-only (lock snapshots), so `bank_statements` is appended.

## 2. Domain model

| Entity | Owned by | Notes |
|---|---|---|
| **Bank statement** (`bank_statements`, new) | company (the bank account's) | One per imported `bank_statement` job. Holds the account, the period (`period_from`, `period_to`, which the person confirms), the line count and totals, the opening balance (worked out when a balance column is mapped), the **closing balance** (confirmed) and who imported it. Never updated; deleted only by its job's Undo. |
| **Statement line** (`bank_statement_lines`, new) | company | One per credit or debit kept from the file. Its figures never change: date, narration, reference, direction, amount, balance, line key and occurrence. It carries a **proposal** (worked out, refreshed by **Check again**) and a **match** (set by a person, cleared only by a reversal). |
| **Statement mapping** (`collection_accounts.statement_mapping`, new column) | bank account | The headings last used for each field, and the amount style. Written at Import. |
| **Import job** (changed) | organization | Gains the kind `bank_statement`, `entity_id` and `collection_account_id`. |
| **Unmatched money** (changed, PR 2) | company | Gains `cleared` (by a posted manual journal) and the journal's id. |
| **Journal draft** (changed, PR 2) | company | Gains `clears_unmatched_money_id` or `clears_statement_line_id`, plus the fixed clearing line. |

### Lifecycle
```
Import job (bank_statement):  staged ──Import──▶ imported ──Undo (≤7 days, no line matched)──▶ undone
                              staged ──Cancel / replaced / 24 h unused──▶ discarded

Line proposal (worked out; any time the line is unmatched):
   already_recorded (receipt) | settlement | exact (sale) | check (why) | none | before_start
   (debits: none, or before_start)

Line match:   unmatched ──Confirm (already_recorded / pick a receipt)──▶ receipt_linked
              unmatched ──Confirm (settlement)─────────────────────────▶ settlement_linked
              unmatched ──Confirm exact / Find buyer → Match and issue──▶ receipt_recorded
              unmatched ──Record bank item──────────────────────────────▶ bank_item           (final)
              unmatched ──its clearing journal posts────────────────────▶ journal
              unmatched ──Leave for later──▶ unmatched (note, by, at)
              receipt_linked | receipt_recorded ──receipt reversed (wrong sale, wrong amount,
                   other, recorded twice)──▶ unmatched
              journal ──clearing journal reversed──▶ unmatched

Unmatched money (Paystack row), added:  open ──its clearing journal posts──▶ cleared
                                        cleared ──clearing journal reversed──▶ open
```

### Rules
1. **Import** (Finance create, `finance.bank_import`):
   - **Where:** on a live `bank` collection account (never a gateway or an archived account) in a company in the member's scope. Project-limited members get NOT_FOUND.
   - **Steps:** the browser parses the file, then `start` (mapping, file facts), then `addRows` (batches of 500), then `preview`, then `import`.
   - **Locks:** a per-account advisory lock (`bank-statement:<org>:<account>`) serialises imports, so overlapping files never double and the counts are right.
2. **Reading a row** (shared and pure, `statements/import.ts`; the server is the authority):
   - **Date:** `parseDateCell`, day first. A time part is dropped. Not after Lagos today.
   - **Amount:**
     - credit and debit columns: exactly one is filled; blank, `0.00` and `-` count as empty;
     - or a signed amount: a leading `-`, or a trailing `DR`/`CR`, gives the direction.
     - Two decimal places. Above zero.
   - **Balance:** optional. Negative allowed (overdraft).
   - **Narration:** required, 1–500 characters. **Reference:** optional, at most 100.
   - A row with no amount (the bank's "Opening balance", "Total" and footer rows) is left out and counted.
   - A row that can't be read is `needs_fix`. The person may only **Skip row**, because bank figures are evidence and are never edited.
   - **Running balance:** when balance is mapped, each line's balance must follow from the previous one in the file's order (either direction). Otherwise the row is a problem: "Line 14's balance doesn't follow from line 13. Check that Credit and Debit are the right way round." This catches a swapped mapping.
3. **Dedupe** (spec: same date, amount, narration and balance):
   - **Key:** `line_key = sha256(account id ‖ date ‖ direction ‖ amount ‖ narration in upper case, spaces collapsed ‖ balance or '')`.
   - **Occurrence:** the line's count among identical keys within the file (1, 2, …).
   - `unique (org, account, line_key, occurrence)`. Import inserts with `on conflict do nothing`, and the preview counts what's already stored ("12 lines already imported"). Two identical ₦50 SMS charges on one day without a balance column stay two lines, and a later overlapping file skips both.
4. **Statement facts at Import:**
   - **Period:** `period_from` is the earliest line date and `period_to` is the latest. The person may move `period_to` later, up to Lagos today (banks export to the last transaction, not the month's end).
   - **Closing balance:** the balance column at the last line in date order, or typed when there is no balance column (required).
   - **Opening continuity:** the opening balance is the first line's balance less (or plus) its amount. When it differs from the previous statement's closing on that account, the warning reads "This statement starts at ₦…; the last one ended at ₦… on 25 Nov. Lines may be missing." It never refuses.
5. **Exact rules, credits only.** They run in the Import transaction, set-based, in this order, and the first that applies wins (an existing record always beats a new receipt):
   1. **Already recorded:**
      - **Candidates:** receipts with `kind = 'receipt'`, into this account, not reversed or held, the same currency and amount, `received_on` within ±3 days of the line, and not linked to another line.
      - **References:** when both have a reference, they must agree (case and spaces ignored).
      - **Result:** one candidate is `already_recorded`; two or more is `check` ("RCT-0031 or RCT-0035 could be this line").
   2. **Paystack settlement:**
      - **Candidates:** `paystack_settlements` with `bank_account_id` = this account, check not `not_naira`, `effective_amount` = amount, `settled_on` within ±2 days, not linked.
      - **Result:** one is `settlement`, more than one is `check`.
      - **(2b)** None on this account, but one on another of the company's accounts matches amount and date: `check` with "Paystack settlement 3090024 was posted to Access ··1234. Check *Settles to* in Paystack." It is never linked (slice 13 §12).
   3. **SUB number:**
      - **Finding it:** the narration holds exactly one `SUB` reference (`SUB-0142`, `SUB0142`, `SUB 0142`, `SUB/0142`) of a sale in this company and the account's currency that takes money.
      - **Result:** the amount equals what's due or overdue on it (§13 Q3) and the account is NGN: `exact`. Otherwise it is `check`: the amount differs, the account is foreign ("confirm the rate"), or the narration looks like a cash deposit (§13 Q4).
   - **Everything else:** `none`, which puts a credit in the queue.
   - **Lines on or before the books' start:** only rule (1) runs; otherwise `before_start` ("In the opening balances"). These are never queued, receipted or itemised (§13 Q2).
   - **Debits:** `none` (or `before_start`). They are never matched in R1 and never queued, but they can get a bank item.
   - **Check again** re-runs the rules on the statement's unmatched lines, for example after a receipt is recorded elsewhere or settlements are read.
6. **Confirm all exact matches** (Finance create):
   - **The button:** the count and total of `already_recorded`, `settlement` and `exact` lines that are unmatched, in naira accounts.
   - **Batching:** the client sends line ids in batches of 25. The server handles each line **in its own transaction**: it re-reads the proposal (a line that changed is skipped with "changed since you looked; check it again") and links or records. The response gives counts and skipped reasons.
   - **Receipts:** a new receipt is a normal receipt through `recordReceiptIn`:
     - method `bank_transfer`, into the line's account, `bank_reference` the line's reference, recorder the confirmer;
     - allocation oldest due first, beyond the balance as credit on the sale;
     - snapshot "From Wema ··6789 statement · 28 Dec 2026", and an audit row;
     - `onMoneyChanged`, then `deliverReceipt` after each commit.
7. **Confirm one by one** (`check` lines, or any line):
   - **Link:** pick the receipt or settlement from the candidates.
   - **Match** (Find buyer): the slice 13 match panel with the proposed sale pre-filled, otherwise a search pre-filled from the narration. Preview, digest, then **Match and issue receipt**. A foreign account shows the rate fields pre-filled from FX rates (`offeredRate`), as Record receipt does.
   - **Lock order:** company posting lock (shared) → project → buyer KEY SHARE → sale FOR UPDATE → the line FOR UPDATE → books → chart.
8. **Dating** a receipt from a line (0094, §13 Q2): `received_on = firstOpenDay(books, the latest of line date and sale's subscribed_on)`. A moved date shows "Paid into Wema ··6789 on 28 Oct · dated 1 Nov because October is locked". A line on or before the start is never receipted (rule 5).
9. **Leave for later:** a note of 5–500 characters, with who and when, on an unmatched credit. It is still counted in the queue and the balance check.
10. **Record bank item** (Accounting create, `finance.ledger`, no approval: Q11):
    - **Templates by direction:**
      - credit: *Interest received*, Dr bank / Cr `interest_income`;
      - debit: *Bank charges*, Dr `bank_charges` / Cr bank (charges, SMS alerts, the transfer levy and the VAT on them);
      - debit: *WHT deducted by the bank*, Dr `wht_receivable` / Cr bank.
    - **Amount:** always the line's. No rate is coded: Vento posts what the bank took.
    - **Date:** the line's date, moved to `firstOpenDay` (§13 Q2). It needs the books started ("Start Victoria Gardens Dev. Ltd's books first."). A foreign account takes the FX rate for the day from FX rates, or refuses with "Add the GBP rate for 22 Nov 2026 first."
    - **Posting:** source `bank_item`, event `recorded`, keyed on the line, posted in the same transaction, with audit `finance.bank_item.recorded`.
11. **Clear with a journal** (Accounting create, `finance.ledger`; 0095, §13 Q1):
    - **What it does:** on a Paystack row or any statement line, it opens New journal with one **fixed clearing line**:
      - a Paystack row: Dr `suspense`, or `opening_equity` for a covered row (`queueMoneyIn`), for the row's amount;
      - a credit line: Dr the account's ledger account;
      - a debit line: Cr it.
    - The person adds the other side. The draft names what it clears (one live draft per row or line) and goes through *Post a manual journal* as usual.
    - **Execute:** checks that the row or line is still open and the clearing line unchanged (else StaleError), posts, and marks the row `cleared` or the line `journal` in the same transaction.
    - **Reversal:** **Reverse journal**'s execute reopens it.
12. **Reversal reopens a line:**
    - In `receipt-reverse.approvals.ts` `execute`, a line linked to or recorded from the reversed receipt goes back to unmatched for *Wrong subscription*, *Wrong amount*, *Other* (`REQUEUE_REVERSAL_REASONS`) and *Recorded twice*, in the same transaction, with audit `finance.bank_statement.line_reopened`. On **Check again**, a line whose duplicate was reversed links to the receipt that remains.
    - *Recalled by the bank* and *AML review* leave it matched with "RCT-0031 was reversed · Recalled by the bank": the recall's debit on a later statement explains the money.
13. **Balance check:**
    - **Figures:** `ledgerBalanceOn(account's ledger account, period_to)` in the account's currency, against `closing_balance`. The result is `agrees` or `differs` (difference = statement − ledger), with the count and total of unmatched lines and bank-item-able debits.
    - **When:** shown only with `finance.ledger` and the books started; otherwise "The books for this company haven't started yet".
    - **Where:** the statement page, the account card (latest statement) and the checklist.
14. **Checklist `bank_statements`** (spec item 4, appended key, after `paystack_clearing`):
    - **Which accounts:** each `bank` account of the company with at least one statement.
    - **Which statement:** the latest one with `period_to <=` the span's end.
    - **Open when:** it differs; or it ends before the span's end ("Wema ··6789: last statement ends 25 Nov"); or a later statement isn't imported.
    - **Display:** per account, the statement, its difference and its lines to match, linking to the statement page.
    - **Feature:** `finance.bank_import`. The item is left out when the company has no statements.

## 3. Database

**`0132_bank_statements`** (PR 1, generated):
- **Enums:**
  - `import_kind` gains `bank_statement`;
  - new `bank_line_direction` (`credit`, `debit`);
  - new `bank_line_proposal` (`already_recorded`, `settlement`, `exact`, `check`, `none`, `before_start`);
  - new `bank_line_match` (`receipt_linked`, `settlement_linked`, `receipt_recorded`). PR 2 adds `bank_item` and `journal`.
- **`import_jobs`** gains:
  - `entity_id uuid`, `collection_account_id uuid` (nullable), FK `(org, entity_id, collection_account_id)` → `collection_accounts`;
  - check `import_jobs_account_needed`: `(kind::text = 'bank_statement') = (collection_account_id is not null)`;
  - partial index `(org, collection_account_id, created_at desc) where collection_account_id is not null` (the Statements sheet).
- **`collection_accounts.statement_mapping jsonb`** (nullable): `{ headings: { date, narration, credit?, debit?, amount?, balance?, reference? }, style: 'two_columns' | 'signed' }`, checked by zod.
- **`bank_statements`:**
  - **Columns:**
    - `id`, `organization_id`, `entity_id`, `collection_account_id`, `currency char(3)`, `import_job_id uuid not null`;
    - `period_from date`, `period_to date`, `lines integer`, `left_out integer` (already imported), `credits numeric(14,2)`, `debits numeric(14,2)`;
    - `opening_balance numeric(14,2)` (null without a balance column), `closing_balance numeric(14,2) not null`;
    - `imported_by_user_id`, timestamps.
  - **Keys:** `unique (org, id)`, `unique (org, entity, id)`, `unique (org, import_job_id)`. FKs: job; `(org, entity, collection_account_id, currency)` → `collection_accounts`; the user.
  - **Checks:** `period_from <= period_to`; `lines >= 1`; totals `>= 0`.
  - **Indexes:** `(org, collection_account_id, period_to desc)` (latest per account, the checklist).
- **`bank_statement_lines`:**
  - **Columns:**
    - **What the bank says:** `id`, `organization_id`, `entity_id`, `collection_account_id`, `currency`, `statement_id`, `import_job_id`, `row_number integer`, `line_on date`, `narration text`, `reference text`, `direction`, `amount numeric(14,2)`, `balance numeric(14,2)`, `line_key char(64)`, `occurrence smallint`.
    - **Proposal:** `proposal`, `proposed_receipt_id`, `proposed_settlement_id`, `proposed_subscription_id`, `proposal_note text` (≤ 200), `proposed_at`.
    - **Match:** `match bank_line_match`, `receipt_id`, `paystack_settlement_id`, `posted_on date` (the receipt's or bank item's day), `matched_by_user_id`, `matched_at`.
    - **Leave for later:** `left_note`, `left_by_user_id`, `left_at`.
    - timestamps.
  - **Keys:**
    - `unique (org, id)`, `unique (org, entity, id)`;
    - **`unique (org, collection_account_id, line_key, occurrence)`** (dedupe);
    - `unique (org, statement_id, row_number)`;
    - partial unique `(org, receipt_id) where match in ('receipt_linked','receipt_recorded')`;
    - partial unique `(org, paystack_settlement_id) where paystack_settlement_id is not null`.
  - **FKs:** statement `(org, entity, statement_id)`; account `(org, entity, collection_account_id, currency)`; `(org, entity, receipt_id)` → receipts; `(org, entity, paystack_settlement_id)` → `paystack_settlements`; `(org, proposed_subscription_id, entity)` → subscriptions; users.
  - **Checks:**
    - `amount > 0`; `occurrence >= 1`; `line_key ~ '^[0-9a-f]{64}$'`; narration 1–500, reference ≤ 100, notes 5–500;
    - match kinds and columns agree (`receipt_*` ⇒ `receipt_id`, `settlement_linked` ⇒ `paystack_settlement_id`; matched ⇒ by and at);
    - `receipt_*` and `settlement_linked` only on credits;
    - left columns all or none.
  - **Indexes:**
    - `(org, statement_id, proposal)` (the tabs);
    - partial `(org, entity, line_on) where direction = 'credit' and match is null and proposal <> 'before_start'` (the queue, the checklist);
    - `(org, collection_account_id, line_on)`.
- **`receipts`:** index `receipts_account_day_idx (org, collection_account_id, received_on)` (rule 1). The old `receipts_account_idx` stays and is dropped in a later migration.

**`0133_bank_statements_guards`** (PR 1, custom):
1. **`bank_statement_lines_kept`** (before update or delete):
   - The bank's columns and keys never change.
   - Proposal columns change only while `match is null`.
   - `match` goes null → set once, with its columns.
   - `match` goes `receipt_*` → null only when the receipt has a `receipt_reversals` row whose reason is in the reopen set.
   - Left columns change only on unmatched lines.
   - Delete only when `match is null` and the line's job is being undone (job `imported`, `undo_until > now()`, and the session flag set by `undo.ts`, as 0037's pattern).
   - TRUNCATE is refused.
2. **`bank_statements_kept`:** no update. Delete only when no line remains.
3. **`bank_line_targets`** (before update of `receipt_id`, `paystack_settlement_id`):
   - the receipt is into the line's account, in its currency, amount equal, `kind = 'receipt'`;
   - the settlement's `bank_account_id` is the line's account, with `effective_amount` equal to the amount.
4. **`import_jobs` flow trigger re-created** so `entity_id` and `collection_account_id` are fixed after insert.

**`0134_not_buyer_money`** (PR 2, generated):
- **Enums:**
  - `ledger_source` gains `bank_item`;
  - `bank_line_match` gains `bank_item`, `journal`;
  - new `bank_item_kind` (`bank_charges`, `interest_received`, `wht_deducted`);
  - `unmatched_status` gains `cleared`.
- **`bank_statement_lines`** gains `bank_item_kind`, `fx_rate numeric(18,6)`, `fx_rate_source`, `fx_rate_date` (foreign bank items), `journal_draft_id uuid`.
- **`unmatched_money`** gains `cleared_draft_id`, `cleared_by_user_id`, `cleared_at`. `unmatched_money_status` is re-created with `cleared` (the cleared columns set, the others null).
- **`journal_drafts`** gains:
  - `clears_unmatched_money_id`, `clears_statement_line_id` (nullable, at most one), with composite FKs;
  - partial uniques on each `where status in ('draft','waiting')` (one live clearing draft).

**`0135_not_buyer_money_guards`** (PR 2, custom):
1. **`journal_entries_source_event` re-created** with `('bank_item','recorded')` (NOT VALID, then VALIDATE, 0115's pattern).
2. **`bank_item_open`** (before update setting `bank_item_kind`): `ledger_source_open(org, entity, posted_on, …)`. This is spec *Month locking* "bank items" at the source.
3. **`bank_statement_lines_kept` re-created:**
   - `bank_item` is final;
   - `journal` is set only when the draft's posted entry exists, and goes back to null only when that entry has a reversal;
   - templates fit the direction.
4. **`unmatched_money_kept` re-created:** `open → cleared` and `cleared → open` under the same journal conditions.

**Migration safety:**
- 0132 adds nullable columns to `import_jobs` and `collection_accounts` (no rewrite), plus a check validated NOT VALID then VALIDATE (every existing row is a BoQ or register with a null account).
- **The receipts index** is built inside the migration transaction. Pre-deploy query for the PR description: `select count(*) from receipts`. If it is above 1,000,000, the index moves to its own `CONCURRENTLY` migration.
- 0134: enum adds and nullable columns. Two checks are re-created on `unmatched_money` (small while `internal`).
- **Rollback:** additive. Revert only while `internal`. Posted bank items stay valid because the source is registered in shared code.

## 4. Contract (`packages/shared/src/statements/`, zod; all in PR 1's first commit)

```ts
bankLineProposal = z.enum(['already_recorded','settlement','exact','check','none','before_start'])
bankLineMatch    = z.enum(['receipt_linked','settlement_linked','receipt_recorded','bank_item','journal'])
statementMapping = z.object({ date: col, narration: col, credit: col.optional(), debit: col.optional(),
                     amount: col.optional(), balance: col.optional(), reference: col.optional() })  // one style

statements.start        input  { collectionAccountId, fileName, fileBytes, fileSha256, sheetName?, headerRow,
                                 mapping, headings: Record<field, string>, rowCount }   output { jobId }
statements.addRows      input  { jobId, rows: { rowNumber, cells }[] (≤500) }          output { received }
statements.preview      input  { jobId }  output { lines, alreadyImported, leftOut, needsFix: Problem[],
                                 periodFrom, periodTo, closingBalance | null, openingBalance | null,
                                 continuity: { lastClosing, lastPeriodTo } | null, credits, debits }
statements.skipRow      input  { jobId, rowNumber, skip }                               output preview
statements.import       input  { jobId, periodTo, closingBalance }                     output { statementId }
statements.undo         input  { statementId }                                          output { undone: true }
statements.list         input  paginationInput.extend({ collectionAccountId })         output paginated(statementRow)
statements.get          input  { id }  output { statement, account, balanceCheck, counts per tab, exactTotal }
statements.lines        input  paginationInput.extend({ statementId, tab: 'exact'|'check'|'unmatched'|'debits'|'done' })
                        output paginated(lineRow { id, lineOn, narration, reference, direction, amount, balance,
                                 proposal, proposalWords, candidate: { receipt|settlement|sale } | null,
                                 match, matchWords, left, postedOn, movedWords })
statements.latest       input  { entityId? }   output { items: { collectionAccountId, statementId, periodTo, balanceCheck }[] }
statements.recheck      input  { statementId }                                          output { changed }
statements.confirm      input  { lineIds: id[] (1–25), expected: Record<id, proposalDigest> }
                        output { done: { lineId, match, receipt? }[], skipped: { lineId, words }[] }
statements.link         input  { lineId, receiptId | settlementId }                     output lineRow
statements.matchPreview input  { lineId, subscriptionId, fx? }  output { receivedOn, paidOn, lines, credit, digest }
statements.matchLine    input  { lineId, subscriptionId, expectedAllocation, fx? }
                        output { receipt: { id, number }, emailTo: masked | null }
statements.leaveLine    input  { lineId, note }                                         output lineRow
statements.unmatched    input  paginationInput.extend({ entityId?, status })           output paginated(lineRow + account)
// PR 2
statements.bankItem     input  { lineId, kind: bankItemKind, fx? }   output { line: lineRow, entry: { id, number } }
accounting.saveDraft    input  gains clears?: { kind: 'unmatched', id } | { kind: 'statement_line', id }
```
- **`paystack.unmatched`** status gains `cleared`. Its row gains `cleared: { journal: { id, number }, by, at } | null`.
- **Close checklist:** `CLOSE_CHECK_KEYS` appends `bank_statements`, and `checkLink` gains `{ kind: 'bank_statement', statementId }`.
- **Ledger:** `LEDGER_SOURCES` gains `bank_item`, and `LEDGER_SOURCE_EVENTS.bank_item = ['recorded']`.
- **Import:** `IMPORT_KINDS` gains `bank_statement`. Fields, synonyms and the mapping rule live in `statements/import.ts`.
- **Audit:**
  - `finance.bank_statement.imported`, `.undone`, `.line_matched` (spec), `.line_left`, `.line_reopened`, `.rechecked`;
  - `finance.bank_item.recorded` (spec);
  - `finance.unmatched.cleared`, `.reopened` (existing).
  - Values are ids, counts and amounts only, never narration.
- **Errors** (words in `statements/words.ts`):
  - **NOT_FOUND:** another organization; an account, statement, line, sale or row outside the member's scope; a project-limited member; the feature off.
  - **BAD_REQUEST:**
    - `mapping_incomplete` ("Map a column to Date, Narration and either Credit and Debit or Amount.");
    - `too_many_rows`;
    - `rows_unread` ("3 lines can't be read. Skip them or fix the file.");
    - `period_to_invalid`;
    - `closing_needed`.
  - **CONFLICT:**
    - `account_not_bank` ("Statements are imported into bank accounts. Paystack's account reads its own settlements.");
    - `account_archived`;
    - `job_not_staged`;
    - `undo_matched` ("12 lines are already matched. Undo isn't possible.");
    - `undo_expired`;
    - `line_not_open` ("Aisha Bello matched this to RCT-0031 at 14:02.");
    - `line_before_start`;
    - `line_direction` (a receipt on a debit);
    - `allocation_changed` (with the fresh preview);
    - `sale_not_taking_money`;
    - `wrong_currency`;
    - `books_not_started`;
    - `fx_rate_missing`;
    - `template_direction`;
    - `clearing_waiting` ("A journal to clear this is waiting for approval: JE draft by Tunde Ola.").
  - **Books closed** (locked month, before the start) comes from `closedOr` as everywhere. Bank items move to the first open day instead (§13 Q2), so only a bank item on or before the start is refused.

## 5. Services and code

**Statement files: what Nigerian banks export** (*unverified* until checked against pilot files):
- **Typical headings:**
  - GTBank: "Trans. Date, Value Date, Reference, Debits, Credits, Balance, Remarks".
  - Access: "Posted Date, Value Date, Description, Debit, Credit, Balance".
  - Zenith: "Date Posted, Value Date, Description, Debit, Credit, Balance".
  - First Bank: "Trans Date, Reference, Value Date, Narration, Debit, Credit, Balance".
  - UBA: "Tran Date, Value Date, Narration, Chq. No, Debit, Credit, Balance".
  - Wema/ALAT: "Date, Narration, Reference, Debit, Credit, Balance".
  - Stanbic, Fidelity and FCMB are similar.
- **Common traits:**
  - 5–15 preamble rows (account name and number, period, opening balance) before the heading row;
  - "Opening Balance" and "Closing Balance"/"Total" rows with no amount;
  - thousands separators, with blank, `0.00` or `-` in the unused column;
  - day-first dates ("02/01/2027", "02-Jan-2027", sometimes with a time) or Excel serials;
  - some exports newest first;
  - corporate internet banking often offers `.xls` (BIFF) and PDF.
- **The lean answer:**
  - CSV and `.xlsx` through 0033's browser parser and heading-row finder;
  - two-column or signed-amount styles (`DR`/`CR` suffixes accepted);
  - synonyms per field (date: trans date, tran date, transaction date, posted date, date posted, value date is ignored; narration: narration, description, remarks, details, particulars; credit: credit(s), deposit(s), lodgement, money in; debit: debit(s), withdrawal(s), money out; balance: balance, running balance, book balance; reference: reference, ref, ref no, chq no, cheque no, tran id);
  - the map saved per account as **headings** (not column letters), so a bank adding a column doesn't break it;
  - `.xls` and PDF refused at upload with "Open it in Excel and save it as .xlsx or CSV, then upload that." No OFX or MT940 (not asked by the spec).

**Shared (PR 1):**
- `statements/import.ts` (pure): fields, synonyms, `mappingProblem`, `readLine(cells, style)`, `lineKey`, occurrence counting, the running-balance check and `closingOf`.
- `statements/sub-ref.ts` finds SUB references.
- `statements/schema.ts`, `words.ts` (proposal and match words, tab names), `contract.ts`.

**Import (PR 1, `modules/finance/statements/`):**
- `access.ts`: `accountInScope` (live `bank`, company in scope, `finance.bank_import`) and `loadStatementJob`.
- `start.ts`, `rows.ts` (staging through `import-jobs.ts`), `check.ts` (`readLine` per row, problems), `preview.ts` (counts, dedupe probe by key, continuity).
- `commit.ts` `importStatement(tx, …)`:
  - **Locks:** the account advisory lock, then the job FOR UPDATE.
  - **Writes:** re-checks every row; inserts the statement and lines (`unnest`, `on conflict do nothing`); runs `propose.ts` for the new lines; saves `statement_mapping`; marks the job `imported`; audits.
- `undo.ts` follows 0033: the job FOR UPDATE, every line unmatched, then delete lines and statement, job `undone`.

**Matching (PR 1):**
- `propose.ts`:
  - rules (1)–(3) and (2b) as three set-based statements over the statement's unmatched credits (a `lateral` join each);
  - each candidate set is ranked and counted, so `already_recorded` needs exactly one;
  - `proposed_*`, `proposal_note`, `proposed_at`;
  - pure due logic through `allocatable` and `@vento/shared` `allocate`.
- `recheck.ts`: `propose.ts` on the statement's unmatched lines.
- `confirm.ts`: per line, its own `ctx.db.transaction`: lock the line, compare its proposal digest, then `linkIn` or `matchIn`. The router delivers receipts after each commit.
- `link.ts` `linkIn`: lock the receipt KEY SHARE (or settlement), then the line FOR UPDATE, set `match`, audit.
- `match-preview.ts` and `match.ts`:
  - built like `paystack/money/match-preview.ts` and `resolve.ts`;
  - `lineMatchDay` is rule 8;
  - writes through `payments/receipts.service.ts` `recordReceiptIn(tx, ctx, input, { statementLineId })`, which sets the snapshot line and skips the duplicate warning when the duplicate is the linked receipt.
- `leave.ts`; `read-statements.ts` (list, get, latest, balance check through `ledgerBalanceOn`); `read-lines.ts` (tabs); `read-queue.ts` (`statements.unmatched`).
- `payments/receipt-reverse.approvals.ts` `execute` implements rule 12. `payments/receipt-snapshot.ts` and `receipts-read.ts` add "From Wema ··6789 statement · 28 Dec 2026".
- `ledger/close/checklist/bank-statements.ts` `BANK_STATEMENTS_CHECK`, with `registry.ts`.
- `finance/paystack/money/home-item.ts` → the Finance Home item counts open statement credits with `finance.bank_import`: "Unmatched money in · 3 Paystack, 6 bank lines".

**Not buyer money (PR 2):**
- `statements/bank-item.ts`: rule 10, lock order company posting lock (shared) → the line FOR UPDATE → books → chart, then `ledgerPost({ source: 'bank_item', event: 'recorded' })`.
- `ledger/sources/bank-item.ts`: the three line builders, and foreign at the stored rate. It is registered in `sources/index`.
- `ledger/manual/draft.ts`: `clears` adds the fixed clearing line, refused when the row or line isn't open or a live draft exists.
- `ledger/manual/execute.ts`: re-checks the target, then marks it cleared.
- `ledger/manual/reverse-approval.ts`: reopens it.
- `finance/paystack/money/read-unmatched.ts`: `cleared`, and the waiting draft.

**Performance (measured in each PR):**

| Read or write | Budget | World |
|---|---|---|
| `statements.import`, 5,000 lines incl. proposals | 2.5 s DB time | 500,000 receipts, 5,000 settlements, 60,000 sales |
| `statements.preview` (dedupe probe) | 400 ms | 200,000 stored lines on the account |
| `statements.confirm`, 25 lines | 4 s | as above, emails after commit |
| `statements.lines` and `statements.unmatched` p95 | 100 ms | 200,000 lines |
| `bank_statements` checklist item p95 | 100 ms | 20 accounts |
| `statements.bankItem` DB time | 80 ms | |

## 6. Permissions

| Procedure | Module × action | Default roles | Limits |
|---|---|---|---|
| `statements.start`, `.addRows`, `.preview`, `.skipRow`, `.import`, `.undo` | `finance.create` (spec: "import a statement") | Owner, Admin, Finance | The account's company in scope; staged jobs are their creator's alone (0033); project-limited: none |
| `statements.list`, `.get`, `.lines`, `.latest`, `.unmatched` | `finance.view` | Owner, Admin, Finance, Viewer | The member's companies; under the location filter (`entityId` intersected) |
| `statements.recheck`, `.confirm`, `.link`, `.matchPreview`, `.matchLine`, `.leaveLine` | `finance.create` (spec: "resolve unmatched money") | Owner, Admin, Finance | The line's company and the sale both in scope; two-step as Finance needs |
| `statements.bankItem` | `accounting.create` (spec line 172) + `finance.ledger` | Owner, Admin, Finance | Company-level; two-step |
| `accounting.saveDraft` with `clears` | `accounting.create` (as journals) | Owner, Admin, Finance | The target's company in scope; then *Post a manual journal* approval |
| Checklist item | as the checklist (`finance.close`, Accounting view) + `finance.bank_import` | | Per company |

- **Maker-checker:**
  - Confirming and matching need no approval (as Record receipt and slice 13's resolve): the bank already has the money, and the approved *Reverse receipt* is the control, which reopens the line.
  - Bank items need no approval (spec Q11: three templates, and the statement is the evidence).
  - Every other non-buyer entry goes through the manual journal approval (0095).
  - Every step is audited.
- The procedure-guard, isolation and permissions-matrix walks gain the new procedures.

## 7. UI

| Screen | SCREENS | Board | Route |
|---|---|---|---|
| **Import statement** (shared steps, kind `bank_statement`) | row 172 (changed) + row 288 (kind added) | ImportWizard, ImportMobile | `/finance/bank-accounts/import?account=` |
| **Statement matching page** | row 172 | PaymentMatching, MatchingMobile (+ Dark), manual mode | `/finance/bank-accounts/statements/$statementId?tab=&line=` |
| **Statements sheet** on a bank account (history, Undo) | **new row** under row 187 | none (`pattern`, the import-history sheet) | `/finance/bank-accounts?sheet=statements&account=` |
| Bank accounts card: statement line, ⋯ **Import statement**, **Statements** | row 187 (changed) | Finance, FinanceMobile | existing |
| Unmatched money in: tabs *Paystack* · *Bank statements*, bank line item, **Not buyer money**, chip *Cleared* | row 173 (changed) | UnmatchedReceipts, UnmatchedMobile | `/finance/unmatched?source=statement&entity=&status=&line=` |
| **Not buyer money / Record bank item** sheet | row 177 (built) | none (`pattern`) | `?sheet=not-buyer-money` on the line or row |
| New journal with a fixed clearing line | row 185 (changed) | Finance (list only) | existing journal sheet |
| Month locking: *Bank statements* item | row 197 | PeriodClose | existing |
| Receipt page: "From Wema ··6789 statement · 28 Dec 2026" | Receipt detail row | existing | existing |

**Import (3 clicks end to end):**
- **Upload** names the account ("Wema ··6789 · Victoria Gardens Dev. Ltd"). With `?account=` missing (⌘K **Import statement**), it starts with an account select.
- **Map columns:** skipped when the saved headings are all found ("Columns as last time · Change").
- **Preview** strip: "42 lines · 12 already imported · 3 rows without an amount left out". It shows *Statement to* (date, **Change**) and *Closing balance* ("₦612,500,000.00 from the balance column", or a required field). An amber continuity line appears when it applies. Rows that can't be read get **Skip row** only.
- **Import 42 lines** lands on the matching page.
- The privacy line: "Only the columns you match are sent. The file stays on your device."

**Matching page:**
- **Header:** "Wema ··6789 · 1–31 Dec 2026 · 42 lines · imported 09:14 by Aisha Bello", the balance check chip (emerald "Agrees with the bank" / rose "Differs by ₦45,000.00"), ⋯ **Check again**, and **Undo import** (7 days, nothing matched).
- **Tabs:** *Exact · 31* · *Check · 4* · *Unmatched · 6* · *Debits · 1* · *Done · 0*.
- **Table** (cards on phones): Date · Narration · Amount · Match to · action.
  - Exact rows show "Already recorded · RCT-0031", "Paystack settlement · 2 Jan" or "Exact · SUB-0142 · instalment 4".
  - Check rows show the amber reason and **Confirm**.
  - Unmatched rows show **Find buyer** and **Not buyer money**.
  - Debits show **Record bank item** for Accounting create (otherwise "Not matched in Release 1").
- **Sticky bulk button:** **Confirm 31 exact matches · ₦96,400,000.00**.
  - **Progress:** "Confirming 25 of 31…", with keep-going on retry.
  - **Result:** the toast "31 matched · 2 receipts issued and emailed". Skipped lines stay with their words.
- **Line sheet** (full screen on phones, the action stuck to the bottom):
  - facts (date, narration, reference, balance);
  - the candidates to link;
  - otherwise the slice 13 match panel (`match-panel.tsx`, `subscription-picker.tsx`, `allocation-preview.tsx`; `fx-fields.tsx` for foreign accounts), pre-filled with the proposed sale or the narration's name;
  - **Leave for later** (`note-form.tsx`).
- **Not buyer money sheet:**
  - **Templates:** the three by direction, each with its posting in words: "Records ₦2,350.00 bank charges from Wema ··6789 on 28 Dec 2026". Then **Record ₦2,350.00 bank charges**, and the toast "Bank charges recorded · JE-0262".
  - **Clear with a journal** (Accounting create): opens the journal sheet with the fixed line, locked, with the note "This line clears the bank line. Add where the money belongs.".
  - **Paystack rows** show **Clear with a journal** only.
  - **Without Accounting:** "Ask someone with Accounting to record this."
- **States:** skeleton, empty per tab ("No exact matches. Lines that need you are under Check."), error with **Try again**, offline (Import and Confirm off), 375 px, 44 px targets, dark mode.

**Departures (CHANGES):**
- Manual mode only: no confidence or AI, and tabs renamed to the spec's words.
- No "Undo until the day is closed" (reversal is the undo).
- Statement lines aren't sent WhatsApp receipts (email as usual).
- *Debits* is a tab not on the board.

**Budgets:**
- The matching route chunk ≤ 35 KB gzip. The match panel, FX fields and journal sheet are lazy imports.
- The import route reuses the parser chunk.
- No shell or Home additions beyond the existing queue item's words. No new dependency.

## 8. Files

**packages/shared**
- `src/statements/` (new): `schema.ts`, `import.ts` (+test), `sub-ref.ts` (+test), `words.ts` (+test), `contract.ts`, `index.ts`.
- `src/import/schema.ts` (kind).
- `src/ledger/enums.ts` (source, events), `month-lock.ts` (key, link), `close-words.ts`, `manual.ts` (`clears`).
- `src/paystack/money-schema.ts` (`cleared`), `money-words.ts`; `src/audit/labels.ts`, `actions.ts`; `src/common/errors.ts`; `src/contract.ts`.

**apps/api**
- `drizzle/0132_bank_statements.sql`, `0133_bank_statements_guards.sql` (PR 1); `0134_not_buyer_money.sql`, `0135_not_buyer_money_guards.sql` (PR 2); meta.
- `src/db/schema/statements.ts` (new), `imports.ts`, `receipts.ts` (mapping column, index), `paystack.ts`, `journal-drafts.ts`, `index.ts`.
- `src/modules/finance/statements/` (new): `access.ts`, `start.ts`, `rows.ts`, `check.ts`, `preview.ts`, `commit.ts`, `undo.ts`, `propose.ts` (+test), `recheck.ts`, `confirm.ts`, `link.ts`, `match-preview.ts`, `match.ts`, `leave.ts`, `read-statements.ts`, `read-lines.ts`, `read-queue.ts`, `bank-item.ts` (PR 2), `statements.router.ts`, `statements.test-world.ts`.
- `src/modules/payments/receipts.service.ts` (`recordReceiptIn`), `receipt-reverse.approvals.ts` (reopen line), `receipt-snapshot.ts`, `receipts-read.ts`.
- `src/modules/ledger/sources/bank-item.ts` (+test), `sources/index`.
- `src/modules/ledger/manual/draft.ts`, `execute.ts`, `reverse-approval.ts`, `read.ts` (clears).
- `src/modules/ledger/close/checklist/bank-statements.ts`, `registry.ts`.
- `src/modules/finance/paystack/money/read-unmatched.ts` (`cleared`), `home-item.ts`.
- `src/router.ts`.
- `src/test/factories.ts` (`bankStatement`, `statementLine`), `e2e-statements.ts` (new), `isolation.test.ts`, `permissions-matrix.test.ts`, `procedure-guard.test.ts`.

**apps/web**
- `src/routes/_app/_shell/finance/bank-accounts_.import.tsx`, `bank-accounts_.statements.$statementId.tsx` (new).
- `src/features/finance/statements/` (new):
  - `statement-fields.ts` (`ImportFields`);
  - `statement-import-page.tsx`, `statement-preview.tsx`;
  - `statement-page.tsx` (+test), `statement-lines.tsx`, `confirm-exact.tsx` (+test), `line-sheet.tsx` (+test), `balance-check.tsx`;
  - `not-buyer-money.tsx` (+test), `statements-sheet.tsx`;
  - `statement-words.ts`, `statement-queries.ts`, `statement-search.ts`, `statements.fixture.ts`.
- `src/features/finance/accounts/account-menu.tsx`, `account-groups.tsx` (statement line).
- `src/features/finance/unmatched/`: `unmatched-page.tsx` (source tabs), `unmatched-search.ts` (`source`, `line`), `unmatched-list.tsx`, `unmatched-item.tsx` (Not buyer money, Cleared), `match-source.ts` (statement line source), `unmatched-words.ts`.
- `src/features/finance/accounting/journals/manual/*` (fixed clearing line), `accounting/close/check-row.tsx`, `check-words.ts`.
- `src/features/finance/receipts/receipt-header.tsx`.
- `src/features/import/upload-step.tsx` (`.xls`/PDF words), `heading-row.ts` (saved headings).
- `scripts/bundle-check.mjs`.
- `e2e/finance/statement-matching.spec.ts`, `not-buyer-money.spec.ts`, `e2e/fixtures/wema-statement.csv`, `wema-statement.xlsx`.

**docs:** §11.

## 9. Tests

**Pure (shared):**
- `readLine`:
  - two columns and signed (with `-`, `DR`/`CR`);
  - blank, `0.00` and `-`;
  - both filled refused;
  - day-first dates, a time part dropped, Excel serials, a future date.
- **Running balance:** oldest first and newest first, plus a swapped mapping.
- **`lineKey`:** stable across case and spaces; occurrence for identical lines.
- **`sub-ref`:** `SUB-0142`, `SUB0142`, `SUB/0142`, two references, a word containing "SUB".
- **Mapping rule** and the synonyms for the six banks' headings.

**Import (`statements.import.test.ts`):**
- The fixture imports 42 lines.
- **Overlap:** a second file with 12 old lines skips exactly 12. Two identical ₦50 charges are kept twice, and both are skipped again.
- Rows without an amount are left out. A row that can't be read blocks Import until skipped.
- `closingBalance` comes from the balance column, or is typed when there is none. `periodTo` can't be after today.
- The continuity warning appears.
- **Mapping:** saved per account by headings, and found again after a column was added.
- **Undo** works with nothing matched, and is refused with a line matched or after 7 days.
- Two imports of overlapping files at once: no doubles (advisory lock plus unique).
- Gateway and archived accounts are refused. 5,000 rows pass; 5,001 are refused.

**Matching (`statements.propose.test.ts`, `statements.confirm.test.ts`):**
- **Rule (1):** RCT-0031 two days later is linked and nothing posts. Four days later is `none`. Two candidates give `check`. A different reference gives `none`. A reversed receipt is ignored. A receipt already linked elsewhere is ignored.
- **Rule (2):** a settlement ±2 days is linked. (2b): a settlement on another account gives `check` with the words.
- **Rule (3):** ₦2,479,167 with that due gives `exact`, records RCT-…, posts Dr 1100-01 / Cr 2200 (and 2210 by split), emails after commit, and the line reads `receipt_recorded`. A different amount gives `check`, which is not in the bulk confirm. Another company's SUB gives `none`. A foreign account gives `check` with the rate. A closed sale gives `check`.
- **Order:** a line that is both rule (1) and rule (3) is linked, never receipted.
- **Bulk:** confirm 31 in two batches; a line changed between the read and the confirm is skipped with words; the same batch again matches nothing twice.
- **Dating:** a line in a locked month is dated the first open day with the moved words. A line on or before the start is `before_start` and can't be matched. Books not started: dated the line day, and the catch-up posts it.
- **Find buyer** on an unmatched line gives the receipt. `allocation_changed` is refused.
- Leave for later. **Check again** after a receipt is recorded elsewhere links the line.

**Reversal (`statements.reversal.test.ts`):**
- A wrong-sale reversal of a recorded receipt reopens the line, and matching it again works.
- *Recorded twice* reversing the linked receipt reopens the line, and Check again links the other receipt.
- *Recalled by the bank* leaves the line matched with words.

**Not buyer money (PR 2, `bank-item.test.ts`, `clear-journal.test.ts`):**
- **Templates:** charges post Dr 6400 / Cr 1100-01, interest Dr 1100-01 / Cr 4300, WHT Dr 1310 / Cr 1100-01, each posted once and the line final.
- **Refusals and dates:** a template on the wrong direction is refused. A locked month moves to the first open day. Before the start, and with the books not started, it is refused. A foreign account uses the rate for the day, and is refused without one.
- **Clear with a journal:**
  - A Paystack row: the draft holds the fixed Dr 2290 line, the approval posts it, the row is `cleared` and suspense is nil. A covered row uses Dr 3200.
  - A statement credit: Dr bank.
  - A second live draft is refused. A changed clearing line expires the request.
  - The journal's reversal reopens the row or line.

**Balance check and checklist:**
- "Differs by ₦45,000.00" with 6 lines to match, then agrees after matching and the bank item.
- Foreign accounts compare the currency amount. With the books not started, the check is left out.
- `bank_statements`:
  - open when the statement differs, and when the last statement ends before the month's end;
  - done when each account agrees at the month's end;
  - per company, under the location filter; snapshot keys stable.

**Database guards (raw SQL):**
- A line's bank columns can't change.
- Matching twice is refused. Unmatching without a reversal is refused.
- A receipt in another account, or a settlement on another account, is refused (`bank_line_targets`).
- Delete outside Undo is refused. A statement update is refused.
- A bank item in a locked month is refused by trigger. `cleared` without a posted journal is refused.
- The journal pair check takes exactly the new pair.

**Races and lock order:** two people confirming one line give one receipt; confirm against a reversal; matchLine against slice 13's `resolveUnmatched` on the same buyer; import against Check again; bank item against month locking; no deadlocks (modelled on `money.lock-order.test.ts`).

**Isolation:**
- Every new id-taking procedure gives NOT_FOUND for another organization's account, statement, line or sale (`isolation.test.ts`).
- A line matched to a sale of another company in the same organization gives NOT_FOUND.
- A staged job is invisible to another member.

**Entity scoping:**
- A member limited to company A sees A's statements, lines and queue only. Importing into B's account is NOT_FOUND.
- `statements.unmatched` with `entityId` = B for that member gives an empty list.
- A project-limited member gets NOT_FOUND everywhere.

**Permissions:**
- Viewer can view but not import or confirm (FORBIDDEN with "Only … can import bank statements.").
- Finance without Accounting can't record a bank item.
- With `finance.bank_import` off everything is NOT_FOUND, while the reversal still reopens the line.
- `platform.import` off doesn't block it (§13 Q5).

**Web (Vitest and Testing Library):**
- Import preview: counts, period change, closing typed, skip row.
- Matching page tabs, the bulk loop (progress, retry, skipped), and the line sheet's link, match and leave.
- Not buyer money: by direction, without Accounting, and the Paystack row.
- The account card's balance line, and the Unmatched source tabs (one feature: no tabs).
- The checklist link.

**e2e (Playwright, fixture CSV):**
- **`statement-matching.spec.ts`** (J-FIN-03):
  - Bank accounts → Wema ··6789 ⋯ **Import statement**, then the CSV, then **Import 42 lines**, then **Confirm 31 exact matches**, then RCT-0031 *Done*, Adaeze's new receipt "From Wema ··6789 statement", the *Check* line confirmed one by one, and "NIP/ADEBAYO T/PAYMENT" in Unmatched money in → Bank statements, matched with **Find buyer**;
  - a second import says "12 lines already imported";
  - the balance check moves from "Differs by ₦45,000.00" to agrees;
  - 375 px and dark mode.
- **`not-buyer-money.spec.ts`** (J-FIN-11 step 3, J-FIN-02 step 4): the charge line, then *Bank charges*, then the line matched and JE shown; a Paystack row, then **Clear with a journal**, then approval by another member, then the row *Cleared*; month locking shows *Bank statements*.

## 10. PRs and build order

| PR | Branch | Builder | Contents | Size (non-test / with tests) |
|---|---|---|---|---|
| 1 | `feat/bank-statements-api` | payments (finance reviews `propose.ts`, `recordReceiptIn`, the reversal) | **Shared contract for the whole slice, pushed first**; 0132, 0133; import kind (start, rows, preview, import, undo, mapping memory); rules and proposals; confirm, link, match, leave, recheck; balance check, latest, checklist item; reversal reopen; queue read; Home item; tests and perf | ~1,400 / ~3,300 |
| 2 | `feat/not-buyer-money-api` (on 1) | finance (payments reviews the Paystack row) | 0134, 0135; `bank_item` source and service; journal `clears` in draft, execute and reverse; `cleared` on Paystack rows; tests and perf | ~600 / ~1,500 |
| 3 | `feat/bank-statements-web` (on 1's shared commit, then 1 and 2) | frontend | Import route and preview, matching page, bulk loop, line sheet, Not buyer money sheet, Statements sheet, account card line, Unmatched source tabs, journal fixed line, checklist link, receipt header; web tests; budget | ~1,250 / ~2,100 |
| 4 | `feat/bank-statements-e2e` (on 3) | frontend | e2e world (`e2e-statements.ts`), fixtures, both specs, docs (§11) | ~350 + docs |

- **Parallel:**
  - PR 2 starts in its own worktree and test database once PR 1's schema commit lands.
  - PR 3 builds against the shared commit while PRs 1–2 are reviewed.
  - One fix pass per PR by the same builder.
  - The ui-designer reviews the matching page, the line sheet and the Not buyer money sheet before PR 3 opens.
- **Before `finance.bank_import` leaves `internal`:** the PR 1 builder imports one real month exported by each of the pilot company's banks (names redacted, never committed) and records the headings found in the help article and §5.

- **As built (PR 1):**
  - **Foreign keys:** a line points at its receipt with `(organization_id, receipt_id)`, because receipts have no `(org, entity, id)` unique. The `bank_line_targets` trigger checks the account, currency and amount. Import jobs point at `(org, entity)` and `(org, account)` separately. There is no live hole, so the shape stays as is (§3 drift, accepted at review).
  - **Lines:** `candidate_ids uuid[]` (up to 5) replaces a single candidate, and the contract's `candidates[]` follows. `matched_digest` makes a replay idempotent. `reopened_at` marks a line a reversal reopened: it is never Exact again and keeps its "was reversed" reason on Check again.
  - **Method:** a line's receipt is `cash` for a cash-deposit narration (§13 Q4), `foreign_transfer` on a foreign-currency account, otherwise `bank_transfer`. `lineMatchPreview.method` carries all three. The AML cash limits count the line's own day, not the open day it's dated.
  - **Rule (1):** held receipts are candidates but only ever a Check ("RCT-0031 is held for AML review · link it"). Confirm runs rule (1) again under the sale's lock and skips a line a receipt typed since may explain.
  - **Duplicates:** the line path never records over a possible duplicate (same reference and amount within 90 days). It refuses with `possible_duplicate_receipt` and the receipt, and **Link** takes that receipt within the duplicate window when the references agree.
  - **Match** gains `emailReceipt` (default on). Bulk Confirm always emails.
  - **Statements:** the period starts at the first new line. The opening balance and the continuity warning use the balance before the first new line, compared with the statement ending on or before that day. After a skipped row, the running-balance check starts again. Import deletes the staged rows (NDPA).
  - **Checklist:** an archived account is left out. "A later statement isn't imported" is not built.
  - **Perf:** measured without the 500,000-receipt world. The proposal reads are one indexed lookup per line.

- **As built (PR 2):**
  - **Clearing line:** the server puts the fixed line first (position 1) on every save and send; the person's lines follow, 100 in all. The draft gives `clears { kind, id, label, open }`, and each line gets `fixed`. A draft's target is set when it is first saved and can't change (`clears_fixed`).
  - **Waiting = `sent`:** "one live journal" means one draft with status `draft` or `sent` (partial unique indexes). A second journal is refused with `clearing_drafted` or `clearing_waiting`. Match, slice 13's resolve and Record bank item do not wait for a *draft*. Only a *sent* journal blocks a bank item. When a row or line is taken meanwhile, approving the journal expires the request (`StaleError`, "already matched or cleared").
  - **Approval re-check:** under the row or line lock, the target must still be open and not dated before the money came in. The first stored line must still be its clearing line (account, side, amount). For a Paystack row, that catches its money moving into or out of the opening balances.
  - **Dating:** a clearing journal can't be dated before the money came in. For a Paystack row that is the queued day, which now also counts a clearing journal's reversal (`queuedOnSql`). For a line it is the line day. A line on or before the books' start is refused.
  - **Rates (decided at review):** a foreign clearing line takes `clears.fx`, else the rate offered for the **line's own day** (IAS 21, the transaction date, as Record bank item does), else `fx_rate_missing`. A later save without `clears` keeps the rate stored on the fixed line. A foreign bank item takes the rate given (dated no later than the bank's day), else the rate offered for the bank's day. Its other side is the naira, rounded once half up. Only the bank's line carries the bank dimension, because its FK names the account's currency.
  - **Reversal:** reversing a clearing journal reopens its row (`open`) or line in the same transaction. A money-in line goes to Check with "JE-…, which cleared this line, was reversed. Match it again." A debit goes back to Debits. Both are audited (`finance.unmatched.reopened`, `finance.bank_statement.line_reopened`).
  - **Undo** is refused while a draft, sent or posted journal names a line on the statement. A discarded journal lets go of its line on Undo. 0135's `journal_drafts_undo_release` allows that one change, only under `vento.statement_undo`, in both `journal_drafts_flow` (replaced) and `journal_drafts_clears`.
  - **Balance check, moved items (decided at review):** a bank item, receipt or clearing journal for a line on or before `period_to` can be dated later (the first open day after a locked month, rule 8, or a journal dated later). The statement's check and the `bank_statements` close item add those lines' signed amounts (`ledger/views/moved.ts`, index `bank_statement_lines_account_posted_idx` in 0136). It agrees when ledger + moved = closing. The contract's `balanceCheck.moved { count, total, on }` lets the screen say "₦50.00 dated 1 Jan 2027 because Dec 2026 is locked".
  - **VAT in bank charges:** R1 posts the whole charge, VAT included, to 6400. The accountant is to confirm this under the Nigeria Tax Act 2025. A manual journal can move the VAT to 1320 (also for the PR 4 help article).
  - **Tests:** a real `TRUNCATE journal_drafts cascade` still runs once (`not-buyer.races.test.ts`), with a 200 ms lock timeout and retries, so it never deadlocks other files.
  - **Guards (0135):** `bank_statement_lines_kept` gains the bank item and journal transitions. `bank_item_open` is the month lock at the source. `unmatched_money_kept` gains `cleared`, which needs the entry's NGN debit on 2290 or 3200, and its reversal to reopen. `journal_drafts_clears` checks that the target is open on insert and that the clears columns never change. The source-event pair is re-added `NOT VALID` and then validated.
  - **Tests:** two guard tests no longer run `TRUNCATE` (`journal_drafts cascade`, `bank_statement_lines`); they read `truncateGuardedTables`. The new foreign keys make the cascade lock `unmatched_money` and `bank_statement_lines`, which deadlocked parallel test files.
  - **Perf:** `statements.bankItem` is measured as the whole call (p95 of 20), which bounds its DB time from above. The assertion runs with `PERF=1`.
- **As built (PR 3):**
  - **Routes:** Import statement is `/finance/bank-accounts/import?account=&step=&job=`; a statement's matching page is `/finance/bank-accounts/statements/$statementId?tab=&page=&line=&sale=&sheet=not-buyer-money&journal=`. Unmatched money in takes `source=statement` with `line`, `sheet` and `journal`. The Statements sheet is `?statements=<account>` on Bank accounts. Both new pages sit behind Finance's back link (no tabs).
  - **Column map memory follows the account:** the bank accounts list returns each account's saved `statementMapping` (the headings Import saved), and the next file lays them on when every heading is found: "Columns as last time · Change the columns". The browser copy (`vento:finance:statement-columns:<id>`) is only the fallback before the first import.
  - **No template:** the upload step offers none. A template with both an Amount column and Credit/Debit columns breaks the one-style rule, and a bank's own export is the file people have.
  - **PDF refused in words:** "This is a PDF. Download the statement from your bank as Excel or CSV…". The `.xls` words stay as the register import's (an e2e spec pins them).
  - **Tabs are buttons with `aria-current`**, the way Finance's tabs are: there is no Tabs primitive. The bulk button sits in the header from `md` and sticks above the tab bar on phones.
  - **Foreign lines:** the line sheet asks for the rate (rate, source, date), offered from the sale's CBN or last rate when it is dated on or before the bank's day, which is the latest date it takes. Confirm all stays naira only.
  - **Possible duplicate:** when Match is refused with `possible_duplicate_receipt`, the sheet offers **Link to RCT-…** in place of the button (the refusal's data is the shared `possibleDuplicateData`).
  - **Preview:** totals count the new lines only; a file that is all in already says "All 11 lines are already imported" with **Open statement** (`alreadyIn`). The first 5 lines show as mapped, from the file on the device (none after a reload, where only the server's preview is left).
  - **Lines that need nothing:** money out on or before the books' start offers no action (it is in the opening balances), and a line with a clearing journal drafted or waiting says so ("Clearing journal by Aisha Bello, waiting for approval") with **Review** in place of the actions. Check lines and reopened lines say **Review**, not **Confirm**. Record bank item starts on WHT or interest when the narration says so.
  - **Foreign bank items** ask for the rate on the same form as Find buyer and show the naira before **Record**.
  - **The journal's approval** shows what it clears: "Clears · Wema Bank ··6789 · ₦40,000.00 · 2 Jan 2027" and the bank's narration (or the Paystack payer).
  - **Close checklist item:** rows carry the account's currency and read "differs by …" as the other control checks do; the detail says which accounts differ and which accounts' last statement ends before the span.
  - **Finance Home, bank lines only:** "4 bank lines to match · ₦…" → **Match lines**; with Paystack rows too it stays "3 Paystack, 6 bank lines".
  - **Statements sheet:** each statement shows a *N to match* / *Matched* chip, not the balance check (the list reads no ledger balances; the statement page has it).
  - **Unmatched money in** opens on Paystack when both sources are on, whatever has items: choosing the tab with items needs both counts before the list loads (a waterfall). Finance Home's bank-only item opens the statement lines directly.
  - **Not buyer money on Paystack rows** shows with `finance.bank_import` as well as `finance.paystack` (the journal path ships with this slice), and with Accounting create. The *Cleared* chip shows on the same terms.
  - **Clearing journal before its first save:** the fixed line shows the label, side and amount (naira known; a foreign line's naira waits for the server). The server's code and name replace the label once saved.
  - **Budgets (bundle-check):** matching page 4.3 KB, line match panel 2.6 KB, Import statement 6.2 KB, Unmatched money in 9.9 KB gzip. Home first load is unchanged under 200 KB. `statement-access.ts` (the routes' guards) is allowed in the entry, as `accounting-nav.ts` is.
  - **Fixtures:** `apps/web/e2e/fixtures/statements/wema-statement.{csv,xlsx}`: Wema ··6789 (Victoria Gardens), 31 Dec 2026 – 1 Jan 2027, title rows above the headings and a closing row. It holds 2 lines already recorded (RCT references), 1 exact (SUB-0001's next due ₦654,169.00 on a seed run on 1 Jan 2027), 2 checks (a part payment; a cash deposit), 3 unmatched credits (a payer, a vendor refund, interest), and 3 debits (SMS charges, maintenance, WHT). The seed's dates move with the day it runs, so PR 4's world should build its own.

- **As built (PR 4):**
  - **e2e world:** `paystack-state <org> statements matching|bare` builds the statements' world on the Paystack world with the books started at last month's end, so the specs don't depend on the day the seed runs; `statement-receipt` records a receipt elsewhere for **Check again**. The specs write their Wema CSV at run time for that world's today (`e2e/support/e2e-statements.ts`), running balance and closing row included. `statement-matching.spec.ts` covers J-FIN-03, `not-buyer-money.spec.ts` J-FIN-11 step 3 and J-FIN-02's clearing journal, both on desktop and the phone project with axe in light and dark.
  - **Nothing new to import:** a preview with every line already in shows no **Leave this import?** guard and **Open statement** (a button-styled link) in place of the disabled Import button.
  - **Found by the specs:** the phone line card had an `aria-label` that didn't contain its visible text (WCAG 2.5.3), now removed; a picked bank-item template and the selected Unmatched money in row used muted text under AA on the selected tint, now `selected-foreground`; the preview's sample skips the file's title and closing rows; "1 line can't be read" in the singular; the checklist reads "2 bank accounts differ from their statements".

## 11. Docs at ship (PR 4)

- **SCREENS:**
  - Row 172 built (manual mode; departures).
  - Row 173: the Bank statements tab, Not buyer money, Cleared.
  - Row 177 built (`pattern`, needs-design).
  - Row 187: the statement line, Import statement, Statements.
  - A new row "Statements sheet on a bank account" (`pattern`).
  - Row 185: the fixed clearing line.
  - Row 197: the *Bank statements* item.
  - Row 288: the `bank_statement` kind.
- **CHANGES:** §7's departures. Slice 4's "No Reconciled line until slice 14" is closed.
- **DOMAIN.md:**
  - *Bank statement*, *Statement line* (proposal and match words), *Exact match* (the three rules and 2b), *Check*;
  - *Confirm all exact matches*, *Balance check*, *Not buyer money*, *Clear with a journal*;
  - *Bank item* amended (first open day, templates by direction);
  - *Unmatched money in* amended (statement credits; `cleared`);
  - *Close checklist* amended (item 4).
- **Spec:**
  - line 234 gains "*as built*: the map is saved as headings; CSV and .xlsx only; dedupe by line key and occurrence (0094)";
  - line 235 gains rule (2b) and "lines on or before the start are only linked";
  - line 237 gains "Not buyer money: bank items for the three templates, a journal with approval for anything else, Paystack rows included (0095)";
  - line 172 gains the first-open-day dating (§13 Q2).
- **Decisions:** 0094 and 0095 (text below), plus README rows. 0033 gains a "Superseded in part by 0094: statement import doesn't need `platform.import`" line if §13 Q5 is accepted.
- **Skill** (`paystack/SKILL.md` *Reconciliation*): statement lines live in their own table and are read beside `unmatched_money`; rule (2) links settlements; Not buyer money clears Paystack rows with a journal.
- **Journeys:**
  - J-FIN-03 `built`: steps as built, *Behind the scenes* (links post nothing, receipts post like J-FIN-01, dating), *Watch for* (overlaps, .xls and PDF, cash deposits, a settlement posted to another bank), test `statement-matching.spec.ts`;
  - J-FIN-11 step 3 `built`, test `not-buyer-money.spec.ts`;
  - J-FIN-02 step 4 gains **Not buyer money → Clear with a journal**;
  - the journeys README rows.
- **Help:**
  - `finance/import-bank-statement.md` (new: exports from each bank, Save as .xlsx, the column map, overlaps, closing balance, Undo);
  - `finance/match-bank-statement.md` (new: exact, check, unmatched, debits, bank items, balance check);
  - `finance/unmatched-money-in.md` (the Bank statements tab, Not buyer money, clearing journals);
  - `month-locking.md` (item 4);
  - `HELP_CATALOG` entries behind `finance.bank_import`.
- **CHANGELOG:** "Bank statements (early access): import your bank's CSV or Excel statement, confirm the exact matches in one click, record bank charges and interest from the statement, and see whether each account agrees with the bank."

### Decisions

**`docs/decisions/0094-bank-statement-lines-are-imported-unposted-matched-by-exact-rules-and-wait-in-unmatched-money-in.md`**

```markdown
# 0094 · Bank statement lines are imported unposted, matched only by exact rules a person confirms, and wait in Unmatched money in

- **Date:** 2026-12-31
- **Status:** proposed ([Finance slice 14 plan](../plans/finance-slice-14.md)). Builds on 0033, 0042, 0043, 0057, 0063, 0073, 0092, 0093.

## Context
Finance imports each bank account's statement to find money Vento hasn't recorded and to prove
the ledger agrees with the bank. Banks export CSV or Excel with different columns, preambles and
date styles, statements overlap, and the same line arrives twice. Some credits are receipts
already recorded, some are Paystack payouts already posted, some name a SUB number, and the rest
are unknown. Paystack's unknown money already posts to suspense and waits in Unmatched money in;
the spec wants one queue and nil suspense at close.

## Decision
- A statement is an `import_jobs` kind (0033): the browser reads the file, the server receives
  mapped cells as text and checks them, nothing is kept until Import. The column map is saved per
  bank account as headings. CSV and .xlsx only.
- A line's figures (date, narration, reference, direction, amount, balance) are the bank's and
  never change. A line is kept once per bank account: a key over date, direction, amount,
  narration and balance, plus its occurrence within the file.
- Lines are not posted. A statement credit Vento can't place stays off the ledger (the bank
  balance check shows it) rather than going to suspense, because the statement itself is the record
  of it; the `unmatched_money` source stays Paystack's.
- Exact rules only, credits only, in order: an existing receipt in that account for the amount
  within 3 days (linked, nothing posts); a Paystack settlement into that account for the amount
  within 2 days (linked, nothing posts); one SUB number of the company with the amount due (a new
  ordinary receipt on confirm). Anything ambiguous is Check, and a person confirms every match.
- A receipt from a line is dated the first open day on or after the line's date, never in a locked
  month or on or before the books' start; lines on or before the start are only linked.
- Lines wait in Unmatched money in beside Paystack rows (one screen, two sources, their own
  tables). Reversing a receipt for the wrong sale, the wrong amount, another reason or recorded
  twice reopens its line.
- Statement import needs `finance.bank_import` only, not `platform.import` (owner, slice 14 §13 Q5).

## Consequences
- The bank balance check (statement closing vs ledger on the statement's last day) shows unmatched
  lines and missing bank items as the difference.
- Receipts, allocation, AML, statements and reversal apply unchanged to money from a statement.
- A month locked before its statement was matched leaves a reconciling item that month (the
  receipt is dated later), shown on the checklist.
- Bank feeds, OFX/MT940 and PDF parsing can be added later as other ways to produce the same lines.

## Alternatives considered
- Post every unknown credit to suspense: duplicates the bank statement in the ledger and posts
  money that may already be recorded.
- Statement lines as rows of `unmatched_money`: its keys, triggers and posting are Paystack's.
- Fuzzy matching on names: guesses; it waits for the AI add-on, suggest-only.
- Parse files on the server: 0033's reasons stand.
```

**`docs/decisions/0095-not-buyer-money-is-a-bank-item-or-a-clearing-journal-with-approval.md`**

```markdown
# 0095 · Not buyer money is a bank item from a statement line, or a clearing journal with approval

- **Date:** 2026-12-31
- **Status:** proposed ([Finance slice 14 plan](../plans/finance-slice-14.md), §13 Q1). Builds on 0024, 0057, 0063, 0093, 0094.

## Context
Some money in Unmatched money in, and some statement lines, aren't from buyers: bank charges,
interest, WHT the bank deducted, a vendor's refund, a loan, a transfer between companies. The spec
lets three bank-item templates post with no approval because the statement is the evidence; every
other manual journal needs approval. Paystack rows already sit in suspense.

## Decision
- **Record bank item** (Accounting create) exists only on a statement line, by direction: interest
  received on a credit; bank charges and WHT deducted by the bank on a debit. It posts the line's
  amount at once (source `bank_item`, event `recorded`), dated the first open day on or after the
  line's date, and the line is matched for good.
- Everything else, Paystack rows included, is **Clear with a journal**: a manual journal draft with
  one fixed line that clears the row or line (Dr suspense, or opening balance equity for a covered
  Paystack row; Dr or Cr the bank for a statement line) for its amount. It goes through the normal
  *Post a manual journal* approval; when it posts, the row is `cleared` or the line matched, in the
  same transaction. One live clearing draft per row or line.
- Reversing the clearing journal reopens the row or line.

## Consequences
- Suspense reaches nil without unapproved free-form entries.
- Manual journals learn an optional target; their execute and reversal check it.
- A wrong bank item is corrected with a manual journal (no Reverse bank item in Release 1).

## Alternatives considered
- More no-approval templates (vendor refund, loan): free choice of account without a second person.
- Close Paystack rows as "not buyer money" with a note and a separate journal: suspense and the
  queue could disagree.
```

## 12. Risks

- **Bank export formats** (*unverified*):
  - The headings in §5 come from general knowledge, not the pilot's files.
  - Wrong synonyms only cost a manual map once per account, because the map is remembered.
  - A swapped Credit and Debit mapping is caught by the running-balance check only when a balance column exists. Without one, the preview totals ("Credits ₦… · Debits ₦…") and the first five lines as mapped are the person's check.
  - Dates such as `02/01/2027` are read day-first, as Nigerian banks print them. A month-first export would be read wrong without a refusal when every day is 12 or under: check it on each pilot bank's file before `pilot`.
- **.xls and PDF** are the most common downloads from some banks. Refusing them with clear words is lean but adds a step. A server-side `.xls` reader would bring back 0033's untrusted-zip concern (follow-up if pilots ask).
- **Re-exported narrations:** some banks rewrite narrations on re-export ("REV-…", longer text), which defeats dedupe and gives a "new" line. No money doubles, because rule (1) links it to the existing receipt and the continuity warning and balance check show it. **Undo import** clears a wrong file.
- **False exact matches:** a buyer typing another sale's SUB number with the right amount. The page names buyer, sale and instalment before **Confirm**, and the approved reversal undoes it and reopens the line.
- **Dating into a later month** (§13 Q2) leaves a known reconciling item in a locked month. The checklist and the moved words make it visible.
- **A Paystack settlement posted to the wrong bank child** (slice 13 §12) shows as a `check` line (rule 2b), never linked and never receipted. The fix is a journal.
- **Cash deposits** recorded as bank transfers would slip past the AML cash limits (§13 Q4).
- **Foreign accounts:** receipts and bank items need a rate. Missing rates refuse with words, and receipts are never in the bulk confirm.
- **Lock order:**
  - Confirm and match: company, project, buyer, sale, line, books, chart.
  - Bank item: company, line, books, chart.
  - Import: the account advisory lock, then the job.
  - There is never a network call; emails go after commit.
  - All tested against slice 13's resolve, receipt reversal and month locking.
- **Long statements:** 5,000 rows per file (0033). A busy collection account's month may exceed it; the help says to export by fortnight. A job runner lifts this later.
- **NDPA:** narrations hold payer names and sometimes account numbers. They are financial records kept for tax and AML retention, shown only to Finance view, never logged, audited or put in error text. Account numbers inside narrations are shown as the bank printed them (follow-up: mask digit runs of 10 on screen).

## 13. Questions for the owner

Only real decisions are listed.

1. **What "Not buyer money" does for Paystack rows and other non-bank-item money** (*for the accountant*). The spec's three templates (charges, interest, WHT deducted by the bank) fit statement lines, but a Paystack row that isn't buyer money is something else: a vendor's refund, a staff payment, a mistake.
   - **Recommend:**
     - statement lines get **Record bank item** with the three templates, posting at once with no approval, as the spec says;
     - anything else, Paystack rows included, gets **Clear with a journal**: a manual journal with the clearing line fixed (Dr Suspense for a Paystack row), the other side chosen by the accountant, sent through the normal *Post a manual journal* approval. The row or line clears when it posts, and reopens if the journal is reversed.
   - **Why:** it keeps the rule the spec set, that only the three bank-evidenced templates skip approval. It gives one design for both sources, as you asked, and it gets suspense to nil without the free-form manual journal slice 13 left the accountant using, which knew nothing about the row.
   - **Owner:** accepted the recommendation (31 Dec 2026).
2. **The date of a receipt or bank item when the bank's day is in a locked month or before the books' start.**
   - **Recommend:**
     - a locked month: dated the first open day, showing "Paid into Wema ··6789 on 28 Oct · dated 1 Nov because October is locked". The October checklist's *Bank statements* item shows the gap.
     - On or before the books' start: the line is only linked to an existing receipt, never receipted or itemised ("In the opening balances").
   - **Why:** this is what slice 13 does for Paystack matches (0093) and what goods received do. Refusing would force a reopen for every late ₦50 charge. Money before the start is already inside the opening bank balance, so a receipt or bank item would count it twice.
   - **Owner:** accepted the recommendation (31 Dec 2026).
3. **What "the amount equals what's due or overdue" means for an Exact SUB match.**
   - **Recommend:** *Exact* when the credit equals either the balance left on the earliest unpaid instalment, or everything due on or before the line's date (all overdue plus today's). Any other amount is *Check*, confirmed one by one with the allocation shown.
   - **Why:** these are the two amounts buyers actually send (the next instalment, or catching up). Anything broader, like "any amount up to the balance", would put part-payments and overpayments in the one-click confirm, where nobody looks at them.
   - **Owner:** accepted the recommendation (31 Dec 2026).
4. **Cash deposits on a statement** (*AML*). Lines like "CASH DEP LEKKI BR" are buyer cash paid in at a branch, and the AML cash limits apply to cash.
   - **Recommend:** a line whose narration looks like a cash deposit (a configurable list of words: "CASH DEP", "CSH DEP", "CASH LODGEMENT") is never *Exact*. Confirming it records the receipt with method **Cash**, so the existing cash limits (`aml.cash_limit_individual` / `_company`) hold it for AML review when it's over.
   - **Why:** recording cash as a bank transfer would quietly skip the checks the law expects of a DNFBP (MLPPA 2022, SCUML). The word list is product configuration and the limits stay statutory rules, so no threshold is coded.
   - **Owner:** accepted the recommendation (31 Dec 2026).
5. **Which plans get statement import, and when it leaves `internal`.**
   - **Recommend:** statement import needs `finance.bank_import` only, not `platform.import` (Excel import of buyers, BoQs and registers), recorded as an amendment in 0094. `finance.bank_import` stays `internal` when this slice ships, and moves to `pilot` once the pilot company's accountant has imported one real month from each of their banks and the headings are recorded.
   - **Why:** reconciling the bank is core finance work every company with bank import needs, so a plan without Excel import shouldn't block it. Bank exports vary enough that a real file from each bank should be checked before anyone else relies on it.
   - **Owner:** accepted the recommendation (31 Dec 2026).

## Sources and policies relied on

- **Internal:** spec lines 53, 87, 113, 150, 172, 177, 179, 233–239, 304–318, 350–352, 378, 406–407, 448–449, 459, 495, 502; slice 13 plan §1, §10 "As built", §12; slice 4 plan §5 (`ledgerBalanceOn`); slice 5 plan Q1; decisions 0033, 0073, 0092, 0093; J-FIN-03, J-FIN-11.
- **Bank export headings:** general knowledge of Nigerian internet-banking exports, *unverified* (§5). They are confirmed against the pilot's files before `pilot` (§13 Q5).
- **AML (statutory):** the Money Laundering (Prevention and Prohibition) Act 2022 designates real estate developers as DNFBPs supervised by SCUML. The cash limits are the existing `statutory_rules` rows, and no new value is coded.
- **Bank charges, the transfer levy and WHT on interest:** Vento posts what the bank deducted and codes no rate. Whether VAT on charges is recoverable for *Claim back* companies is a follow-up for the accountant (as slice 13 Q2).
- **NDPA 2023:** narrations are kept as financial records under retention duties. They are never logged or sent to analytics.
- **Product rules, not statutory:** ±3 days (rule 1) and ±2 days (rule 2) from the spec; 25 lines per confirm batch; notes of 5–500 characters; the 7-day Undo and the 5,000-row and 10 MB limits (0033); the cash-deposit word list. Each is named once in code.
