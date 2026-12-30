# Plan: Finance, slice 10 (Taxes, WHT remittance and credit notes)

- **Status:** accepted 29 Dec 2026: the owner accepted all four [§13](#13-questions-for-the-owner) recommendations and decisions 0085–0086. The statutory rows in §3 marked *needs confirmation* wait for the owner's accountant (spec Q15). `finance.tax` stays at `internal` until then.
- **Spec:** [finance.md](../specs/finance.md), approved 23 Dec 2026. The parts this plan uses:
  - *Slices*, row 10 (`finance.tax`, relabelled "Taxes"; SCREENS "Taxes · WHT credit note")
  - *Taxes, remittance and credit notes (slice 10)*
  - *Sources and events*: `wht_remittance` · `paid` · `wht_remittances` · paid on
  - *Postings*: "WHT remittance · Dr 2310 ₦392,000 / Cr 1100-xx Bank ₦392,000 · One per authority per month."
  - *Statutory rules*: `wht.remittance_day_federal` (21) and `wht.remittance_day_state` (30, one NG-wide day, Q15)
  - *The overview*: **Taxes due next** ("WHT to the NRS and to state IRSs, with the due date", opens Taxes)
  - *Bill payments with WHT*, line 207: the pay toast gains the remittance due date once slice 10 reads `wht.remittance_day_*`
  - *Close checklist*, item (6) "WHT for the month ready to remit"
  - *Permissions* (Taxes `finance.view`; "record a … remittance" `finance.create`), *Approvals* ("Recording … a remittance … are **not** approvals"), *Acceptance criteria → Bills and WHT* (the Ogun individual's last 4 on the credit note and export; "a remittance clears 2310 for the month and each credit note shows the reference"), *UI copy* (Taxes, WHT credit note PDF, Overview), *Behind the scenes* (`wht_remittances`, `wht_credit_notes`; audit `finance.wht.remitted`, `finance.wht_credit_note.issued`, `.emailed`; email "WHT credit note to the vendor (company's name, PDF attached)"), *User flows → Pay a contractor bill* (Taxes → **Record remittance** → reference → **Record ₦892,000.00 remittance** → **Email credit notes**)
  - Owner questions 15, 16 and 17
- **Also promised to this slice:**
  - [Finance slice 9](finance-slice-9.md) §5: the close checklist's item 6 and "a WHT payable control check (2310 and 2315 against payments' WHT less remittances)"; §12: "slice 10 adds 'its WHT isn't remitted' to the reversal's checks" and "decides whether [2310 and 2315] become control accounts"; §7: the bill page's *WHT remitted* and *Credit note* steps and the remit line on *After payment*.
  - Decision [0084](../decisions/0084-a-bill-payment-is-corrected-only-by-an-approved-reversal.md), Consequences: "Slice 10 must refuse to reverse a payment whose WHT is remitted or on an issued credit note, or define a credit note's cancellation first."
  - `payment-reversal-approval.ts` header: "From slice 10, also that its WHT isn't remitted."
- **Decisions relied on:** 0005 and 0015 (statutory rules are platform data), 0012 (composite keys), 0024/0026 (approvals; refuse with no rule), 0037 (documents from a frozen snapshot, stored once), 0041 and 0081 (an individual's tax ID sealed; last 4 only), 0045 (documents and emails in the developer's branding, no Vento mark), 0056 (posts once per source and event), 0057 (start freeze), 0059 (posting roles), 0062 and 0083 (WHT per line at payment; who receives it), 0063 and 0075 (locks refused at the source), **0064** (the record is the queue; in-process follow-ups and a cron sweep), **0065** (`WHT-CN` numbered per company), 0072 (reports from lines), 0076 (registered checks), **0084** (a payment is corrected only by an approved reversal).
- **New decisions (accepted 29 Dec 2026):**
  - [0085](../decisions/0085-wht-is-remitted-per-company-authority-and-month-and-a-remitted-payment-is-never-reversed.md) WHT is remitted per company, authority and month over the payments recorded by then; credit notes are issued at remittance; a remitted payment is never reversed. Amends 0084's consequence.
  - [0086](../decisions/0086-a-wht-remittance-is-corrected-only-by-an-approved-reversal-that-cancels-its-credit-notes.md) A WHT remittance is corrected only by an approved reversal, which cancels its credit notes.
- **Built on:** this branch, which carries the whole of slice 9 (PRs #152–#157; migrations 0110–0113). PR 1 rebases on `main` once #157 merges.
  - Bill payments: `modules/finance/bills/` `pay.ts` (`noticeFor`, the lock order), `pay-read.ts` (`accountsOf`, `blockedOf`, the books refusals), `pay-facts.ts`, `wht.ts`, `reverse-payment.ts`, `payment-reversal-approval.ts` (`paymentFacts`, `executeReversal`, `holdCompanyVendor`), `payments-read.ts` (`billPaymentsOf`), `scope.ts` (`inCompanies`, `isLive`), `void-approval.ts` (`lagosTodayOf`).
  - Tables: `bill_payments` (`wht_amount`, `payee_kind`, `payee_has_tax_id`, `payee_tax_id_last4`, `unique (organization_id, entity_id, id)`, index `(org, entity, paid_on)`), `bill_payment_wht` (`authority`, `authority_state`, `base`, `rate`, `multiplier`, `amount`; index `(org, payment_id)`), `bill_payment_reversals` (`unique (payment_id)`), 0113's `bill_payments_live`.
  - Ledger: `sources/bill-payment.ts` (the model: Cr 2310/2315 per WHT line with the vendor), `post.ts` (`SOURCES`, `ORIGINAL`), `lines.ts` (`line`, `mirror`, `assertBalanced`), `seam.ts` (`holdBooks`, `readBooks`, `closedFor`, `booksClosedError`, `unusableAccount`, `companyInScope`), 0103's `ledger_source_open`, `close/checklist/` (`registry.ts`, `payables.ts`, `sums.ts`: `heldBy`, `roleAccounts`, `differences`), `close/waiting.ts`.
  - Numbering: `entity_record_counters` already allows the kind `wht_credit_note` (0090's check) and `lib/counters.ts` has `EntityCounterKind = … | 'wht_credit_note'` and `nextEntityNumbers`. This is what the spec calls "`record_counters` keyed by entity"; nothing to migrate.
  - Statutory: `platform/statutory.ts` (`ruleOn`, `findRuleOn`, `missingText`); `statutory/codes.ts` (`STATUTORY_CODES`, `STATUTORY_UNITS = percent | naira | multiplier`). No `day_of_month` unit and no remittance rows exist yet.
  - Documents: `documents/pdf/render.ts` (`renderPdf`), `letterhead.tsx`, `brand.ts` (`loadLogo`), `receipt.tsx` and `modules/payments/receipt-delivery.ts` (the nearest model: a frozen snapshot, render after commit, stored once under a generated purpose, a "Reversed" re-render, emailed with the PDF attached, `emailedAt`, audited), `files.records` (`storeGenerated`, `signDownload`).
  - Email: `email/mailer.ts` (`Mailer`, `sendAll`, `withSafeHeaders`, `EmailTag`), templates beside `receipt.ts` and `statement.ts`. Transports are `dev` (writes to a folder) and `memory`; `createMailer` refuses to start in production without a provider. Postmark is on hold, so this slice plans nothing around it: credit notes go through `Mailer` exactly as receipts and statements do, and reach vendors once a provider transport lands.
  - Exports: `ledger/views/exports.ts` (CSV with `CSV_BOM`, `csvCell`, plain numbers, a cap with the count in the refusal, audited without amounts) and `audit.export`. No spreadsheet writer exists in the API (the web reads Excel with `read-excel-file`; 0033), so "Export schedule (Excel)" needs §13 Q4.
  - Approvals: `approvals/engine.ts` (`requestOrRun`), the catalog's `finance.bill_payment.reverse` (the model for PR 4).
  - Overview and Home: `finance/overview.service.ts` (`OVERVIEW_TILES`; its header already names "Taxes due next (`finance.tax`)"), `finance/home.service.ts` and `bills-due.ts` (the *Bills to pay* rows), `features/shell/home-queue.tsx`.
  - Catalog: `finance.tax` is already `feature('Taxes', ['finance.ledger'])` (the relabel is done). It is in `platform/plans/enterprise.json` only; spec Q4 puts it in new plan versions for every plan at release (devops, not this slice).
- **Design boards:** [WHTCreditNote](../design/claude-design/WHTCreditNote.dc.html) (the PDF; light only, as a document). [Finance](../design/claude-design/Finance.dc.html) has the *Taxes* summary cards only ("WHT ₦9,860,000 · Deducted from 7 contractors · remit by 21 Dec · credit notes auto-issued", **Remit WHT**); there is **no board for the Taxes page or the Record remittance sheet**. [VendorBill](../design/claude-design/VendorBill.dc.html) (+ Dark, Mobile, MobileDark): steps "5 WHT remitted · 6 Credit note" and *After payment* "Remit to NRS · Due 21 Dec 2026 · on the December WHT schedule". [HomeFinance](../design/claude-design/HomeFinance.dc.html): a "Remit WHT ₦9.86m" queue row. SCREENS rows 179 (Taxes page), 191 (Tax summary and WHT credit notes), 309 (WHT credit note), 186 (bill steps), 163 (overview), 46 (Finance Home), 192 (Period close).
- **Journeys:** J-FIN-06 step 4 becomes built; J-FIN-08 step 1's checklist gains *WHT to remit* and *WHT payable*. §11.
- **Flag:** every new procedure rides `forFeature('finance.tax')`. The lock and start triggers on `wht_remittances` and the refusal to reverse a remitted payment are not behind the flag. The tile, Home rows, checklist items, the bill page's remittance facts and the toast's due date are left out without it.
- **Branches:** six PRs (§10). Migrations `0114` (generated, hand-written enum header) and `0115` (custom) in PR 1; `0116` (generated) and `0117` (custom) in PR 4.
- **Written:** 29 Dec 2026 by the architect.

## 1. Summary

**The jobs.**
- **Aisha (finance manager) remits December's WHT to the NRS in three clicks** (J-FIN-06 step 4). *Finance → Taxes* opens on the earliest month with WHT left to remit for Victoria Gardens Dev. Ltd: "WHT to NRS · December 2026 · ₦892,000.00 · 2 payments · due 21 Jan 2027". She pays it on the NRS portal, then **Record remittance** (1): *Paid on* today, *From account* "Wema ··6789 · ₦612.5m", *Authority's receipt reference* "NRS-WHT-2027-01-0048817". **Record ₦892,000.00 remittance** (2). JE-0240 posts: Dr 2310 WHT payable: NRS ₦392,000.00 [BUA], ₦500,000.00 [Lagos Roofing Co.] / Cr Wema ··6789 ₦892,000.00. WHT-CN-0001 (BUA) and WHT-CN-0002 (Lagos Roofing) are issued in the same transaction with the NRS, the date and the reference. Toast "December WHT to the NRS recorded · ₦892,000.00 · 2 credit notes ready". **Email credit notes** (3) → "2 credit notes emailed".
- **A person's WHT goes to their state.** Ade Okafor (resident in Ogun) appears as "WHT to Ogun State IRS · ₦40,000.00 · due 30 Jan 2027", remitted on its own; his credit note and the export show his TIN as ••••4821.
- **The accountant gets the schedule.** **Export schedule** on a month and authority gives one row per WHT line: vendor, TIN (last 4 for a person), payment date, bill and invoice, category, base, rate, WHT, and once remitted the date, reference and credit note.
- **Olumide sees what's due.** The overview's **Taxes due next**: "WHT ₦892,000 to NRS by 21 Jan 2027", rose when overdue. Aisha's Home queue lists "Remit December WHT · ₦892,000.00 to the NRS · due 21 Jan 2027" with **Record remittance** from 7 days before the due date.
- **The pay toast says when.** "BILL-0001 paid · ₦392,000.00 WHT kept back for the NRS, due 21 Jan 2027".
- **Month locking says whether WHT is ready.** November's checklist reads "WHT for November ready to remit: ₦892,000.00 to the NRS by 21 Dec 2026", open when an earlier month is overdue or when 2310 or 2315 don't agree with the payments and remittances.
- **A payment whose WHT is remitted can't be reversed** (Q1, 0085): "Its ₦392,000.00 WHT was remitted to the NRS on 15 Jan 2027 (ref NRS-WHT-2027-01-0048817) and WHT-CN-0001 was issued, so this payment can't be reversed. If the remittance is wrong, reverse the remittance first."
- **A wrong remittance is reversed with approval** (Q3, 0086, PR 4): ⋯ **Reverse remittance** with a reason; on approval the mirror posts that day, its credit notes are cancelled, the payments are to remit again, and vendors who were emailed a note get a cancellation.

**Ships:**
- `wht_remittances` (one per company, authority and month, plus one per later batch; §2), `wht_remittance_items` (the payments it covers, frozen at record time), `wht_credit_notes` (one per covered payment, numbered `WHT-CN-0001` per company, snapshot frozen at issue). All append-only except a credit note's file and email fields.
- Two statutory rows and the `day_of_month` unit; the due-date reader (`taxes/due.ts`).
- The **Taxes** page (`/finance/taxes`): months, authorities, the payments behind each, remittances, credit notes.
- **Record remittance** sheet; the `wht_remittance` ledger source (`paid`; `reversed` in PR 4).
- The **WHT credit note** PDF (download and email, queued as 0064 says).
- **Export schedule** (CSV, §13 Q4).
- **Taxes due next** tile; Finance Home *WHT to remit* rows.
- Close checklist: *WHT for the month ready to remit* (item 6) and *WHT payable* (item 8's control pair).
- The pay toast's due date; the bill page's *WHT remitted* and *Credit note* steps.
- The refusal to reverse a remitted payment (service, approval re-check and trigger).
- **Reverse remittance** with approval (PR 4; Q3).

**Not in this slice:**
- VAT on the Taxes page. The spec shows VAT "only for a company with output VAT", and nothing in Release 1 credits output VAT (service charge with output VAT is R4), so no company has any. The section is left out until a source exists.
- CIT, development levy, PAYE and stamp duty schedules (R3, R4).
- An amount-level part remittance (Q2): a remittance covers whole payments.
- Picking which payments a remittance covers (Q2; follow-up).
- WHT on payments recorded outside Vento, including old-books WHT owed at the start: it sits in 2310 or 2315 from the opening balances and is cleared with a manual journal, as now.
- Penalties and interest for late remittance (a bill or a manual journal).
- Offsetting WHT remitted in excess (only reachable if Q1 goes the other way).
- Filing on the NRS or state portal, or fetching their credit notes. Vento records; it doesn't file or issue the official credit (spec).
- A "deduction advice" at payment time (§12: the 2026 Regulations let the vendor keep the credit whether or not the payer remits; ask the accountant before adding it).
- A real email provider (Postmark on hold).

**Codebase facts that shaped this:**
- A payment's WHT lines all go to one authority: the authority follows the payee (company or non-resident → NRS; resident person → their state), and every line of a payment has the same payee. So a credit note and a remittance item are per payment, not per line. 0115 checks it for each covered payment.
- `ledger_accounts.is_control` never changes once set (0090's `ledger_accounts_frozen`), and a control account can't be typed in opening balances (0093). WHT owed from the old books has to be typed onto 2310 and 2315 at the start, so **they stay non-control**. Slice 9 left this to slice 10. The *WHT payable* checklist item compares movements since the start, as construction cost does, and a manual journal on them shows as a difference.
- Every payment, payment reversal and approval decision already takes `lockOrganization` first. A remittance taking it first too sees a set of payments no other writer can change until it commits, so "what it covers" is exact without a new lock.
- `statutory_unit` has no `day_of_month`, and 0115 inserts rows with it in the same migrator transaction, so 0114's header commits the enum value first (as 0107 and 0110 did).
- `bill_payments` and `bill_payment_wht` are append-only (no UPDATE), so "remitted" can't be a column on them. It is the existence of a live `wht_remittance_items` row. The Taxes reads and the tile anti-join on it, with a new partial index (§3).
- `noticeFor` in `pay.ts` builds the toast from stored rows, so a repeated request key gets the same words, due date included.
- Today is 29 Dec 2026. December's WHT is due 21 Jan 2027 under the seeded rule.

## 2. Domain model

| Entity | Owned by | Notes |
|---|---|---|
| **WHT period** | read model | Company × authority (NRS, or a state's IRS) × calendar month of the payments' paid-on day. Withheld = Σ WHT of live payments in it; remitted = Σ their live remittance items; left = withheld − remitted; due on from the rule. Never stored. |
| **WHT remittance** (`wht_remittances`, new) | company | One period; paid on, from account (an NGN bank account of the company), the authority's receipt reference, amount, count. Append-only. |
| **Remittance item** (`wht_remittance_items`, new) | company | One covered payment: its vendor and WHT amount, frozen. Append-only. |
| **WHT credit note** (`wht_credit_notes`, new) | company | One per covered payment, `WHT-CN-0001` per company, issued in the remittance's transaction from a frozen snapshot. Its PDF and email state change; nothing else does. |
| **Remittance reversal** (`wht_remittance_reversals`, new in PR 4) | company | The remittance, reason, the day it posted, the approval request, who asked, who approved last. |
| **WHT due date** | read model | Day `wht.remittance_day_federal` (NRS) or `wht.remittance_day_state` (state) of the month after the period, read from the rule in force on that month's first day; a day past the month's end is its last day. |

### Lifecycle
```
WHT period:   to remit ──Record remittance──▶ remitted
                 ▲  └─ a payment recorded later in the month ─▶ part remitted ──Record remittance──▶ remitted
                 └──────────── (PR 4) remittance reversed ──────────────┘
Shown as:     Due in N days (slate) · Due in ≤ 7 days (amber) · Overdue (rose) · Remitted (emerald) · Remitted late (emerald, "4 days late")

Remittance:   recorded ──Reverse remittance (reason)──▶ reversal waiting ──last approval──▶ reversed
                                                             └──rejected, expired, cancelled──▶ recorded

Credit note:  issued ──(PR 4) its remittance reversed──▶ cancelled
Email state:  not_sent ──Email credit notes──▶ queued ──sent──▶ sent
                                                  ├──no email on the vendor──▶ no_email
                                                  └──failed (retried, 5 tries)──▶ failed ──Email again──▶ queued

Payment (slice 9) gains: covered by a live remittance ⇒ Reverse payment refused (0085)
```

### Rules
1. **Grain (0085, Q2).** A remittance belongs to one period: company, authority (with the state for a state IRS) and month. It covers every live payment in that period with WHT above zero, not covered by another live remittance, and paid on or before the remittance's paid-on day, as they stand when it is recorded. Usually that is the whole month in one remittance. A payment recorded or dated later in an already remitted month is left to remit, and the next **Record remittance** on that period covers it.
2. **No part amounts (Q2).** The amount is the sum of the covered payments' WHT, worked out, never typed. The sheet shows it before the button; the authority's own receipt should match it.
3. **Paid on:** not after today (Lagos), not before the period's first day ("Date it on or after 1 Dec 2026: December's WHT can't be remitted before December."), in an open month and after the books' start (service, and `ledger_source_open` in the trigger). The period's own month may be locked: only the remittance's day must be open.
4. **From account:** an active NGN bank account of the company (`accountsOf`, as the pay sheet). The balance shows; more than it is amber and allowed.
5. **Reference:** required, 1–60 characters ("Add the NRS receipt reference."). Not unique: an authority may reuse a reference across months.
6. **Nothing to remit** refuses (`nothing_to_remit`): "Nothing is left to remit to the NRS for December 2026 on or before 15 Jan 2027."
7. **A payment reversal waiting** on a payment the remittance would cover refuses (`reversal_waiting`): "A reversal of the 12 Dec payment on BILL-0002 is waiting for approval. Decide it before remitting December's WHT." with **See the request**. Remitting tax on a payment about to be reversed would make Q1's refusal bite at once.
8. **Stale:** the sheet sends the amount and count it showed. Different at record time → `stale`: "December's WHT to the NRS changed since you opened it: ₦932,000.00 from 3 payments now. Check and record again."
9. **Idempotent:** a request key; the same key again returns the remittance, or `request_key_reused`.
10. **Credit notes at remittance (0085).** In the remittance's transaction, one per covered payment, numbered in paid-on then payment order, with a snapshot (§5) that already names the authority, the date and the reference. A credit note never exists for unremitted tax.
11. **A remitted payment is never reversed (0085, Q1).** `bills.reversePayment` refuses (`wht_remitted`); a reversal waiting when its payment gets covered can't happen (rule 7); the reversal's `execute` re-checks; a trigger on `bill_payment_reversals` backs it.
12. **Correction (0086, Q3, PR 4).** ⋯ **Reverse remittance** with a reason, through *Reverse a WHT remittance* (Finance or Owner; not the asker, not whoever recorded it; refused with no rule). Refused when today is locked or the bank or WHT account is off. On approval: the reversal row dated the Lagos day, the mirror entry, its credit notes cancelled, its payments to remit again. Vendors whose note was emailed get a short cancellation email after commit.
13. **Due date** is data: from the rule, never a constant. A missing rule shows "No due-date rule for state WHT in January 2027. Ask Vento Real Estate support." on the period and leaves **Record remittance** on (paying is still right). Unverified rules show "Due dates aren't confirmed by an accountant yet."
14. **Weekends and public holidays don't move the due date** (§12 asks the accountant).

## 3. Database

**`0114_wht_remittances`** (generated by drizzle-kit, then a hand-written header as 0110):
- **Header, before `COMMIT; BEGIN;`:**
  - `ledger_source` ADD VALUE IF NOT EXISTS `wht_remittance`;
  - `statutory_unit` ADD VALUE IF NOT EXISTS `day_of_month` (0115 inserts rows with it: this one is required);
  - `file_purpose` ADD VALUE IF NOT EXISTS `wht_credit_note_pdf`.
- **New enum:** `wht_credit_note_email` (`not_sent`, `queued`, `sent`, `no_email`, `failed`).
- **`wht_remittances`:**
  - **Columns:** `id`, `organization_id`, `entity_id`; `authority wht_authority not null`, `authority_state text`; `period_month date not null` (the month's first day); `paid_on date not null`; `collection_account_id uuid not null`, `currency char(3) not null default 'NGN'`; `amount numeric(14,2) not null`; `payment_count integer not null`; `reference text not null`; `note text`; `request_key uuid not null`; `recorded_by_user_id uuid not null`; timestamps.
  - **Keys:** `unique (org, id)`, `unique (org, entity, id)`, `unique (org, request_key)`; FK `(org, entity)` → `entities`; FK `(org, entity, collection_account_id, currency)` → `collection_accounts (organization_id, entity_id, id, currency)`; FK `recorded_by_user_id` → `users`.
  - **Checks:** `currency = 'NGN'`; `amount > 0`; `payment_count > 0`; `period_month = date_trunc('month', period_month)::date`; `paid_on >= period_month`; `(authority = 'state') = (authority_state is not null)`, `authority_state` in `NIGERIAN_STATES`; `char_length(reference) between 1 and 60`; note ≤ 300.
  - **Indexes:** `(org, entity, period_month, authority, authority_state)`; `(org, collection_account_id, paid_on)`; `(org, entity, paid_on)`; one per user FK.
- **`wht_remittance_items`:**
  - **Columns:** `id`, `organization_id`, `entity_id`, `remittance_id`, `payment_id`, `vendor_id`, `amount numeric(14,2) not null`, timestamps.
  - **Keys:** `unique (org, id)`; `unique (org, remittance_id, payment_id)`; FK `(org, entity, remittance_id)` → `wht_remittances (org, entity, id)`; FK `(org, entity, payment_id)` → `bill_payments (organization_id, entity_id, id)` (same company); FK `(org, vendor_id)` → `vendor_profiles (organization_id, contact_id)`.
  - **Checks:** `amount > 0`.
  - **Indexes:** `(org, payment_id)` (not unique: a reversed remittance's payment is covered again); `(org, entity, vendor_id)`.
- **`wht_credit_notes`:**
  - **Columns:** `id`, `organization_id`, `entity_id`, `number integer not null`, `remittance_id`, `payment_id`, `vendor_id`, `snapshot jsonb not null`; `pdf_file_id uuid`, `cancelled_pdf_file_id uuid` (PR 4 fills it); `email_status wht_credit_note_email not null default 'not_sent'`, `email_attempts smallint not null default 0`, `email_next_at timestamptz`, `emailed_at timestamptz`, `email_requested_by_user_id uuid`; timestamps.
  - **Keys:** `unique (org, id)`; `unique (org, entity, number)`; `unique (org, remittance_id, payment_id)`; FK `(org, remittance_id, payment_id)` → `wht_remittance_items (org, remittance_id, payment_id)`; FKs to `files` for both PDFs (restrict), `users`.
  - **Checks:** `number > 0`; `email_attempts between 0 and 5`; `(email_status = 'sent') = (emailed_at is not null)`.
  - **Indexes:** `(org, remittance_id, number)`; `(org, payment_id)`; partial `(email_next_at) where email_status in ('queued', 'failed')` (the sweep, across organizations, as 0064's sweeps); FK indexes.
- **`bill_payments`, new partial index:** `bill_payments_wht_open_idx (organization_id, entity_id, paid_on) where wht_amount > 0` (the Taxes reads, the tile and the checklist read only payments with WHT). Plain `CREATE INDEX`: the table holds internal organizations' payments only (`finance.vendor_bills` is `internal`); the PR quotes `select count(*) from bill_payments`. If that ever exceeds ~100,000 rows before this ships, move the index to its own migration with `CONCURRENTLY`.
- **Schema checks moved by hand:** drizzle-kit regenerates `journal_entries_source_event` from `LEDGER_SOURCE_EVENTS`; move it to 0115, as 0111 did.

**`0115_wht_remittances_guards`** (custom SQL, as 0111):
1. **`journal_entries_source_event`** re-added NOT VALID with `('wht_remittance','paid')` and `('wht_remittance','reversed')`, then validated (ACCESS EXCLUSIVE on `journal_entries` until the migrator commits, as 0111).
2. **`wht_remittances_open`** (before insert): `PERFORM ledger_source_open(org, entity, paid_on, 'a WHT remittance')`; refuses a company whose books haven't started.
3. **Append-only** (before update, delete; truncate refused): `wht_remittances`, `wht_remittance_items`. **`wht_credit_notes_frozen`** (before update): only `pdf_file_id` and `cancelled_pdf_file_id` (each set once, from null), the email columns, and `updated_at` change; delete and truncate refused.
4. **`wht_remittance_items_coverable`** (before insert): the payment has no reversal; its `paid_on` is in the remittance's month and on or before its `paid_on`; its `wht_amount = NEW.amount`; every `bill_payment_wht` row of it with an amount has the remittance's authority and state; the vendor is the payment's.
5. **`wht_remittances_balanced`** (deferred constraint trigger, at commit, per remittance; skip-if-checked as 0111's `bill_payment_wht_balanced`): `amount = Σ items.amount`, `payment_count = count(items)`; no item's payment is on another remittance without a reversal row (PR 4 adds the table; until then "another remittance"); one credit note per item.
6. **`wht_remittances_posted`** (deferred, at commit): a `posting_links` row (`wht_remittance`, `paid`, `posted`) exists; its entry is in the company, dated `paid_on`, credits the account's own ledger account `amount`, and debits the authority's role (`wht_payable_federal` or `wht_payable_state`) per vendor exactly Σ that vendor's items.
7. **`bill_payment_reversals_unremitted`** (new before-insert trigger on `bill_payment_reversals`): refuses when the payment is on a remittance without a reversal row (`wht_remitted`). 0113's functions are not touched.
8. **`statutory_rules` check** `statutory_rules_day_of_month`: `unit <> 'day_of_month' or (value between 1 and 31 and value = trunc(value))`, NOT VALID then validated (a few dozen rows).
9. **Statutory rows** (table below), idempotent as 0108 (`WHERE NOT EXISTS … ON CONFLICT DO NOTHING`), `verified_at` null.

| Code | Value | Unit | From | Source | Status |
|---|---|---|---|---|---|
| `wht.remittance_day_federal` | 21 | day_of_month | 2025-01-01 | Deduction of Tax at Source (Withholding) Regulations 2024 (remit by the 21st of the month after deduction), continued under the Nigeria Tax Administration Act 2025 from 1 Jan 2026 | High (spec); **unverified** until the accountant confirms it, and that the 2026 Regulations keep it |
| `wht.remittance_day_state` | 30 | day_of_month | 2025-01-01 | One NG-wide day for state IRSs (spec Q15, 0062) | **Needs confirmation**: Legal500's 2025-reform guide lists the 21st for state IRSs too; states may differ (§12) |

`STATUTORY_CODES` gains both codes with their words ("Vento Real Estate has no due-date rule for state WHT in January 2027. Ask Vento Real Estate support."); `STATUTORY_UNITS` gains `day_of_month`.

**`0116_wht_remittance_reversals`** (PR 4, generated):
- `wht_remittance_reversals`: `id`, `organization_id`, `entity_id`, `remittance_id`, `reason text not null` (3–300), `reversed_on date not null`, `approval_request_id uuid not null`, `asked_by_user_id`, `reversed_by_user_id`, timestamps. Keys: `unique (org, id)`; `unique (remittance_id)`; FK `(org, entity, remittance_id)` → `wht_remittances`; FK `(org, approval_request_id)` → `approval_requests`; user FKs. Index `(org, entity, reversed_on)`.

**`0117_wht_remittance_reversals_guards`** (PR 4, custom):
1. Append-only and no truncate; `reversed_on` open (`ledger_source_open`, 'a remittance reversal') and not before the remittance's `paid_on`.
2. **`wht_remittance_reversals_posted`** (deferred): a `reversed` link whose entry reverses the remittance's `paid` entry, dated `reversed_on`.
3. "Without a reversal row" in 0115's triggers 4, 5 and 7 now reads the new table (the functions re-created, as 0113 re-created 0111's).
4. Default approval rule *Reverse a WHT remittance* for every organization with an active owner and none yet: any amount, one step, Finance or Owner, all companies (0113's statement).

**Migration safety:**
- 0114: three enum values committed early, one new enum, three empty tables, one partial index on a small table. No backfill.
- 0115: triggers on new tables; one new trigger on `bill_payment_reversals` (no scan); one check re-added and validated on `journal_entries` (one scan under ACCESS EXCLUSIVE, as 0111); one validated check and two inserts on `statutory_rules`.
- 0116–0117: one empty table, function replacements, one approval rule row per organization.
- Pre-deploy queries for the PR descriptions: `select count(*) from journal_entries`; `select count(*) from bill_payments`; `select count(*) from statutory_rules`; `select count(*) from organizations`.

## 4. Contract (`packages/shared/src/taxes/`, zod)

Pure helpers in `taxes-maths.ts`, used by the API and the web's tests: `periodOf(paidOn)` → first of month; `dueOn(periodMonth, day)` → the date (clamped to the month's end); `dueState(dueOn, today, left, remittedOn?)` → `due | due_soon | overdue | remitted | remitted_late` with days; `periodLabel` ("December 2026"). No due day lives here: it's passed in from the rule.

```ts
whtPeriodKey = z.strictObject({ entityId: id, month: isoMonth /* '2026-12' */,
  authority: whtAuthority, state: nigerianState.nullable() })   // state null ⇔ nrs

taxesInput = z.strictObject({ entityId: id.optional(), month: isoMonth.optional() })
taxesMonth = z.object({ month: isoMonth, label: z.string(), today: isoDate,
  companies: z.array(z.object({ entityId: id, name: z.string(), books: booksStatus,
    periods: z.array(whtPeriod).max(40),
    earlier: z.array(z.object({ month: isoMonth, label: z.string(), leftNgn: money, overdue: z.boolean() })).max(12) })).max(50),
  verified: z.boolean() })              // false while a due-date rule read is unverified
whtPeriod = z.object({ key: whtPeriodKey, authorityLabel: z.string() /* "NRS", "Ogun State IRS" */,
  withheld: money, remitted: money, left: money, paymentCount: int, leftCount: int,
  dueOn: isoDate.nullable(), dueWords: z.string(), state: dueStateEnum, daysLate: int.nullable(),
  remittances: z.array(remittanceRow).max(20), reversalsWaiting: int,
  can: z.object({ remit: z.boolean(), export: z.boolean(), email: z.boolean(), reverse: z.boolean() }) })
remittanceRow = z.object({ id, paidOn: isoDate, reference: z.string(), amount: money, paymentCount: int,
  account: z.string(), entry: z.object({ id, number: z.string() }).nullable(), recordedBy: z.string(),
  creditNotes: z.object({ count: int, first: z.string(), last: z.string(),
    emailed: int, queued: int, noEmail: int, failed: int }),
  reversal: z.object({ state: z.enum(['waiting','reversed']), reason: z.string(), by: z.string(),
    on: isoDate.nullable(), entry: z.object({ id, number: z.string() }).nullable(), requestId: id.nullable() }).nullable() })

periodPaymentsInput = whtPeriodKey.extend({ filter: z.enum(['left','remitted','all']).default('all'),
  page, pageSize })
periodPayment = z.object({ paymentId: id, paidOn: isoDate, bill: z.object({ id, number: z.string() }),
  vendor: z.object({ id, name: z.string(), tin: z.string() /* "20417765-0001", "••••4821", "No TIN" */ }),
  lines: z.array(z.object({ category: whtCategory, rate: z.string(), doubled: z.boolean(), base: money, amount: money })).max(100),
  wht: money, remittance: z.object({ id, paidOn: isoDate, reference: z.string() }).nullable(),
  creditNote: z.object({ id, number: z.string(), cancelled: z.boolean() }).nullable(),
  reversalWaiting: z.boolean() })

remitStart = z.object({ key: whtPeriodKey, companyName: z.string(), authorityLabel: z.string(),
  amount: money, count: int, vendors: int, dueOn: isoDate.nullable(), today: isoDate,
  firstDay: isoDate /* max(period start, first open day) */, accounts: payAccounts /* slice 9's */,
  blocked: refusal.nullable() /* books locked through today, reversal waiting, nothing to remit */ })
remitStartInput = whtPeriodKey.extend({ paidOn: isoDate.optional() })   // the amount on that day
remitInput = whtPeriodKey.extend({ requestKey: id, paidOn: isoDate, collectionAccountId: id,
  reference: z.string().trim().min(1).max(60), note: z.string().trim().max(300).optional(),
  expectedAmount: money, expectedCount: int })
remitOutput = z.object({ remittanceId: id, notice: z.string(), creditNotes: int })

creditNotesInput = z.strictObject({ remittanceId: id, page, pageSize })      // paginated rows
creditNoteRow = z.object({ id, number: z.string(), vendor: z.string(), wht: money,
  email: z.enum([...]), emailedAt: z.iso.datetime().nullable(), cancelled: z.boolean() })
creditNoteDownloadInput = z.strictObject({ id })  →  z.object({ url: z.string(), fileName: z.string() })
emailCreditNotesInput = z.strictObject({ remittanceId: id, ids: z.array(id).max(200).optional() })
emailCreditNotesOutput = z.object({ queued: int, noEmail: int, alreadySent: int, notice: z.string() })

exportScheduleInput = whtPeriodKey      // → z.file(), CSV (Q4)

// PR 4
reverseRemittanceInput = z.strictObject({ remittanceId: id, reason: z.string().trim().min(3).max(300) })

// overview (finance/overview-schema.ts) gains
taxesDue = z.object({ next: z.object({ entityId: id, month: isoMonth, authorityLabel: z.string(),
    amountNgn: money, dueOn: isoDate.nullable(), overdue: z.boolean() }).nullable(),
  overdueNgn: money, overdueCount: int, moreNgn: money,
  perCompany: z.array(z.object({ entityId: id, name: z.string(), leftNgn: money, nextDueOn: isoDate.nullable() })) })
// finance home (finance/home-schema.ts) gains whtDue?: z.array(whtDueRow).max(5), whtDueMore?: int
whtDueRow = z.object({ key: whtPeriodKey, label: z.string(), companyName: z.string(), amount: money,
  dueOn: isoDate.nullable(), dueWords: z.string(), overdue: z.boolean() })
```

**Procedures.** A new `financeContract.taxes`, built from `forFeature('finance.tax')`:

| Procedure | In → out | Errors |
|---|---|---|
| `taxes.month` | `taxesInput` → `taxesMonth` | NOT_FOUND (company out of scope). Defaults: the company from `?entity=`; the month with the earliest WHT left, else last month |
| `taxes.payments` | `periodPaymentsInput` → `paginated(periodPayment)` | NOT_FOUND |
| `taxes.remitStart` | `remitStartInput` → `remitStart` (refusals as data) | NOT_FOUND |
| `taxes.remit` | `remitInput` → `remitOutput` | NOT_FOUND. CONFLICT `nothing_to_remit`, `stale`, `reversal_waiting`, `account_unavailable`, `books_locked`, `before_books`, `request_key_reused`. BAD_REQUEST `date_in_future`, `before_period` |
| `taxes.creditNotes` | `creditNotesInput` → `paginated(creditNoteRow)` | NOT_FOUND |
| `taxes.creditNoteDownload` | `creditNoteDownloadInput` → signed link | NOT_FOUND. CONFLICT `pdf_failed` |
| `taxes.emailCreditNotes` | `emailCreditNotesInput` → `emailCreditNotesOutput` | NOT_FOUND. CONFLICT `remittance_reversed`, `too_many_emails` (a note sent 3 times today) |
| `taxes.exportSchedule` | `exportScheduleInput` → CSV file | NOT_FOUND. BAD_REQUEST `too_many_lines` (50,000) |
| `taxes.reverseRemittance` (PR 4) | `reverseRemittanceInput` → `{ notice, emails }` | NOT_FOUND. CONFLICT `remittance_reversed`, `reversal_pending`, `books_locked` (today), `account_off`, the engine's `no_rule`, `no_approver` |

**Changes to existing schemas and words:**
- `ledger/enums.ts`: `LEDGER_SOURCES` + `wht_remittance`; `LEDGER_SOURCE_EVENTS.wht_remittance = ['paid', 'reversed']`.
- `statutory/codes.ts`: the two codes; `day_of_month`.
- `files/purposes.ts`: `wht_credit_note_pdf` (generated only, `uploadable: false`).
- `ledger/month-lock.ts`: `CLOSE_CHECK_KEYS` + `wht_to_remit`, `wht_payable` (appended); `checkLink` + `{ kind: 'taxes', entityId, month }`.
- `bills/bill-payment-schema.ts`: `billPayment` gains `remittance: { id, paidOn, reference, authorityLabel, creditNote: { id, number } | null } | null` and `dueOn: isoDate.nullable()`; `reversal` refusal words for a remitted payment.
- `bills/bill-payment-words.ts`: `billPaidNotice(bill, wht, authorities, dueOn?)` → "…kept back for the NRS, due 21 Jan 2027"; `whtRemittedMessage`.
- `common/errors.ts`: the reasons above. `audit/labels.ts`: `finance.wht.remitted` (spec), `finance.wht_credit_note.issued` (one event per remittance with the first and last numbers), `.emailed` (per note), `.cancelled` (PR 4), `finance.wht.schedule_exported`, `finance.wht_remittance.reversal_requested`, `.reversed`, `.reversal_ended` (PR 4).
- `approvals/catalog.ts` (PR 4): `finance.wht_remittance.reverse` (module `finance`, `companyLevel: true`, feature `finance.tax`, label "Reverse a WHT remittance", doing "Reversing a WHT remittance", chip "Taxes", `hasAmount: true`, `irreversible: false`, `whenNoApprover: 'refuse'`, `whenNoRule: 'refuse'`, extra condition "Not whoever asked or recorded it", approve label "Approve reversal of ₦892,000.00", defaults one step Finance or Owner).
- `email/mailer.ts` `EmailTag` + `wht_credit_note` ("in the developer's branding, no Vento mark").

## 5. Services (`apps/api/src/modules/finance/taxes/`)

**Due dates (`due.ts`).** `whtDueOn(tx, authority, periodMonth)` → `{ dueOn, ruleId, verified } | { missing }`: `findRuleOn` for the authority's code on the first day of the month after the period, `dueOn` clamped. One reader per request, each code and month asked once.

**The period read (`periods.ts`).** One grouped query per company page:
```
payments p (org, entity, paid_on in [month, month+1), wht_amount > 0, isLive)   -- partial index
  join bill_payment_wht w (org, payment_id, amount > 0)                         -- authority, state
  left join live items i (org, payment_id) and their remittance                 -- remitted
group by authority, authority_state
```
`earlier`: the same grouped by month, `left > 0` only, months before this one, newest 12. Remittances for the month from `wht_remittances (org, entity, period_month, …)` with their credit-note counts (one grouped query). `can.remit` needs Finance create; `can.export` Finance export; `can.email` Finance create; `can.reverse` Finance edit.

**Payments behind a period (`period-payments.ts`).** Paginated, ordered by paid on then payment id; WHT lines read with `inArray` over the page (no N+1); TIN: a company's `contacts.tin` when the payment had a tax ID, a person's `payee_tax_id_last4` as "••••4821", else "No TIN". The full TIN of a person is never opened (0041, 0081).

**Record remittance (`remit.ts`).** One transaction:
1. Company in scope (Finance create); the request key: a remittance with it → return it if its period, day and account match, else `request_key_reused`.
2. **Locks:** `lockOrganization` → pending `finance.bill_payment.reverse` requests on the candidate payments FOR UPDATE (any → `reversal_waiting` with the first's words and id) → `holdBooks` (shared) and the books row → the account FOR KEY SHARE.
3. Re-check: paid on (rule 3; `assertOpen`), account (rule 4). Read the candidates (rule 1). None → `nothing_to_remit`. Amount and count against `expected*` → `stale`.
4. Insert the remittance and its items (one multi-row insert).
5. **Issue credit notes (`credit-notes.ts`):** `nextEntityNumbers(tx, org, entity, 'wht_credit_note', n)`; the snapshots built in one query over the items (below); one multi-row insert.
6. `post(tx, ctx, { source: 'wht_remittance', id, event: 'paid' })`.
7. Audit `finance.wht.remitted` (period, authority, amount, count, account id, reference, entry id) and `finance.wht_credit_note.issued` (count, first and last numbers). Never a TIN.
8. Return the notice: "December WHT to the NRS recorded · ₦892,000.00 · 2 credit notes ready".

**The credit note snapshot (`credit-note-snapshot.ts`, zod, `version: 1`)**, frozen at issue (0037): number; company (name, RC, TIN, address, the brand's logo file id); vendor (name, kind, the TIN as shown above); the bill (number, invoice number, PO numbers, first line's description with "and 2 more lines"); the payment (paid on, amount settled); lines per category and rate (category, rate applied, "doubled: no TIN", base, WHT); total base ("Gross amount (before VAT)"), total WHT; period label; authority's full name ("Nigeria Revenue Service", "Ogun State Internal Revenue Service"); remitted on; reference; prepared by (the recorder's name).

**The ledger source (`ledger/sources/wht-remittance.ts`)**, in `SOURCES` (table `wht_remittances`) and `ORIGINAL` (`wht_remittance: 'paid'`):
- `paid`, dated `paid_on`, description "WHT remittance · December 2026 · NRS · ref NRS-WHT-2027-01-0048817":
  - Dr `wht_payable_federal` or `wht_payable_state` per vendor, Σ that vendor's items [contact = vendor], memo "WHT December 2026" (with "· Ogun" for a state);
  - Cr `{ bank: collection_account_id }` the amount [collection account], memo the reference.
  - Per vendor, not per payment: a month of 3,000 payments to 200 vendors is a 201-line entry, and 2310's per-vendor balance still nets to nil.
- `reversed` (PR 4): the mirror, dated the reversal's `reversed_on`, with its reason and request.
- A remittance is always after the books' start (its payments are), so it is never *covered*; `cover.ts` and the catch-up don't list it.

**Credit note PDF and download (`credit-note-delivery.ts`)**, as `receipt-delivery.ts`: render from the snapshot with no lock held (`documents/pdf/wht-credit-note.tsx` on `letterhead.tsx`); under the note's row lock, a file stored meanwhile wins; store under `wht_credit_note_pdf`; sign on each download (5 minutes, audited as files are). A render failure is `pdf_failed` and changes nothing. A cancelled note (PR 4) renders once more with "Cancelled on 20 Jan 2027 · the remittance was reversed" into `cancelled_pdf_file_id`; the original stays.

**Email credit notes (`credit-note-send.ts`; 0064).** The record is the queue:
- `taxes.emailCreditNotes`: under the remittance's row FOR SHARE and each note FOR UPDATE, notes `not_sent` or `failed` (or the `ids` given) become `queued` with `email_next_at = now()`, or `no_email` when the vendor's contact has no email. Refused for a reversed remittance; a note sent 3 times today is `too_many_emails`. Returns the counts.
- After commit, the router starts the drain for this remittance with `setImmediate`: claim up to 50 queued notes `FOR UPDATE SKIP LOCKED` in a short transaction, render or read each PDF, group by vendor, and send **one email per vendor** with their notes attached (at most 10 attachments per email; more split), through `Mailer`: from the company's name, reply-to the brand's contact email (0045), template `wht-credit-note.ts` ("Withholding tax credit notes from Victoria Gardens Dev. Ltd · December 2026"). Then `sent` with `emailed_at` and audit `finance.wht_credit_note.emailed` per note, or `failed` with `email_attempts + 1` and backoff (1, 5, 30, 120 minutes). Five failures stay `failed` for a person to **Email again**.
- **Cron `finance credit-notes-send`** every 5 minutes (RUNBOOK, devops): the same drain across organizations for due rows, checking `availabilityForOrganization` at run time, idempotent, batched, counts-only logs, `--by` a super-admin by hand. If it stops, notes stay `queued` and the page says "Sending…" until it runs.
- The web polls the remittance row every 3 seconds while any note is queued, and toasts "2 credit notes emailed" when done.

**Export schedule (`schedule-export.ts`)**, as `ledger/views/exports.ts`: CSV with the BOM, a header block (company, TIN, authority, period, "Generated 15 Jan 2027"), then one row per WHT line with an amount: vendor, vendor TIN (as shown above), payment date, bill, invoice, category, base, rate, WHT, remitted on, reference, credit note. Plain numbers. Cap 50,000 lines with the count. Audited `finance.wht.schedule_exported` with the period and row count.

**Taxes due next (`taxes-due.ts`)**, a tile in `OVERVIEW_TILES` (`taxesDue`): per company in scope, periods with WHT left (all months, the partial index plus the anti-join), each with its due date; `next` is the earliest due (overdue first), `overdueNgn` and `moreNgn` the rest. Available with `finance.tax` and `finance.ledger`, a company in scope with books started, and not for members limited to projects (company data, 0073). Empty: "Nothing to remit." with the last remittance's date.

**Finance Home: WHT to remit (`home.service.ts`).** For Finance create: periods due within 7 days of Lagos today or overdue, by due date then amount, up to 5 with `whtDueMore`: "Remit December WHT · ₦892,000.00 to the NRS" · company · "Due 21 Jan 2027" / "3 days overdue" → **Record remittance** (Taxes with `?sheet=remit` on that period). Merged with *Bills to pay* and *Refund due* by due date. Optional fields (absent without the flag or Finance create, for project-limited members, with `?project=`), as `billsDue`.

**Close checklist (`ledger/close/checklist/wht.ts`)**, two registered checks with feature `finance.tax`:
- **`wht_to_remit`** (spec item 6, placed after *Goods received over 60 days*): as at the span's last day, open when any earlier period's due date is on or before it with WHT left ("October 2026: ₦300,000.00 to the NRS was due 21 Nov 2026"), or a payment reversal waits on a payment dated in the span. Done otherwise, with the span's figures: "₦892,000.00 to the NRS by 21 Dec 2026 · ₦40,000.00 to Ogun State IRS by 30 Dec 2026". Link `taxes`.
- **`wht_payable`** (item 8's control pair, placed after *Trade payables*): per authority account and vendor, the ledger's movement on 2310 and 2315 since the start through the span's end (`heldBy` from the day after the start, as `construction_cost` reads 1420) against payments' WHT paid on or before it and not reversed on or before it, less items of remittances paid on or before it and not reversed on or before it. Differences listed up to 5 ("BUA Distributors Ltd · differs by ₦392,000.00") with **Open 2310 ledger**. Opening balances from the old books are outside the movement, so they never show here.
- The count becomes "of 13" with bills and taxes on.
- `close/waiting.ts` (PR 4): a remittance reversal waiting while its company's current month is being locked, in 0082's words.

**Bill payments (slice 9 files).**
- `bills/reverse-payment.ts`: after the payment's re-read, a live remittance item on it → CONFLICT `wht_remitted` with the words in §1. `payment-reversal-approval.ts` `executeReversal`: the same check, as a `StaleError` with the same words. The 0115 trigger backs both.
- `bills/payments-read.ts`: each payment gains `remittance` (its live item's remittance and credit note) and `dueOn` (when it has WHT and isn't remitted, with `finance.tax`); `can.reversePayment` per payment is false when remitted, with the reason the web shows.
- `bills/pay.ts` `noticeFor`: with `finance.tax` available and WHT above zero, reads `whtDueOn` for the payment's period and authority; a missing rule leaves the date out, never refuses a payment.

**Reverse remittance (PR 4; `reverse-remittance.ts`, `remittance-reversal-approval.ts`)**, as 0084's payment reversal:
- Ask: Finance edit; the remittance in scope; locks `lockOrganization` → the remittance's pending reversal FOR UPDATE → `holdBooks` → the remittance FOR UPDATE (it's append-only; the lock only serialises asks); refused when reversed, a reversal waits, today is locked, or an account on its entry is off. `requestOrRun`; audit `.reversal_requested`.
- Plug-in `finance.wht_remittance.reverse`: `permission` `finance.edit`; `subject` the remittance; `describe` the company, period, authority, paid on, account, reference, amount, the vendors and their amounts (up to 20, then "and 180 more"), the credit notes it cancels and how many were emailed ("WHT-CN-0001 to WHT-CN-0002 are cancelled; 2 were emailed and their vendors are told"), "₦892,000.00 goes back on WHT payable: NRS"; `excluded` the asker (engine) and the recorder; `execute`: the same locks, re-checks (live, today open, accounts usable), insert the reversal (Lagos day), `post(… 'reversed')`, audit `.reversed` and `finance.wht_credit_note.cancelled`; `afterCommit` sends the cancellation emails (one per vendor whose note was `sent`) with `sendAll`; a failure is logged, never undoes.

**Router (`taxes.router.ts`).**
- `month`, `payments`, `creditNotes`, `creditNoteDownload`: `requirePermission('finance', 'view', 'see taxes')`;
- `remitStart`, `remit`, `emailCreditNotes`: `requirePermission('finance', 'create', 'record WHT remittances')`;
- `exportSchedule`: `requirePermission('finance', 'export', 'export the WHT schedule')`;
- `reverseRemittance`: `requirePermission('finance', 'edit', 'reverse WHT remittances')`;
- rate limits: reads 120 a minute; writes 30; export 10.

## 6. Permissions

| Procedure | Module × action | Default roles | Limits |
|---|---|---|---|
| `taxes.month`, `.payments`, `.creditNotes`, `.creditNoteDownload` | `finance.view` | Owner, Admin, Finance, Viewer | Company-level: the member's companies; a member limited to projects sees none |
| `taxes.remitStart`, `.remit`, `.emailCreditNotes` | `finance.create` | Owner, Admin, Finance | Company in scope; two-step |
| `taxes.exportSchedule` | `finance.export` | Owner, Admin, Finance | Company in scope; two-step |
| `taxes.reverseRemittance` | `finance.edit` | Owner, Admin, Finance | Company in scope; two-step |
| *Reverse a WHT remittance* (approve) | `finance.approve`, in the rule, not the asker or the recorder | Owner, Admin, Finance (rule: Finance or Owner) | The remittance's company in the approver's scope |
| Taxes due next tile | `finance.view` + `finance.tax` + `finance.ledger` | Owner, Admin, Finance, Viewer | Not for project-limited members; `?entity=` |
| Home *WHT to remit* rows | `finance.create` | Owner, Admin, Finance | The member's companies; `?entity=` |
| Checklist items | `accounting.view` (the checklist's own) | Owner, Admin, Finance | As the checklist |

- `finance.tax` keeps its catalog label "Taxes" (already relabelled). There is no `tax` permission module: Taxes are Finance actions, as the spec's table says.
- Missing permission answers FORBIDDEN with the helper's words. Another organization's remittance, credit note or company, or a company out of scope: NOT_FOUND.
- The procedure-guard, isolation and permissions-matrix walks gain the nine procedures.

## 7. UI

| Screen | SCREENS | Board | Route |
|---|---|---|---|
| **Taxes** page | row 179 (and 191's WHT part) | **none** for the page; Finance board's summary card for the per-authority card | `/finance/taxes?entity=&month=2026-12` |
| **Record remittance** sheet | row 179 | none: the pay sheet's pattern | `?sheet=remit&authority=nrs` (`&state=Ogun`) |
| Payments behind a period | row 179 | none: list pattern | `?period=nrs` (panel) |
| **WHT credit note** PDF | rows 309, 191 | [WHTCreditNote](../design/claude-design/WHTCreditNote.dc.html) | server-rendered |
| **Reverse remittance** sheet (PR 4 API, PR 5 web) | row 179 | none: the reverse-payment sheet | `?sheet=reverse&remittance=<id>` |
| Bill page: *WHT remitted*, *Credit note* steps; *After payment* remit line; payment's remittance | row 186 | VendorBill | existing |
| Overview: **Taxes due next** | row 163 | Finance | existing |
| Finance Home: *WHT to remit* rows | row 46 | HomeFinance | existing |
| Month locking: two items | row 192 | PeriodClose | existing |

No approved design exists for the Taxes page, the remittance sheet or the reversal sheet. The ui-designer reviews them before PR 5 opens.

**Reuse.** The Finance tabs (`finance-layout.tsx`: **Taxes** after Bills, shown with `finance.tax`, hidden for project-limited members); `features/finance/accounting/company-pick.tsx` and `period-picker.tsx` (month); `SheetFrame` (`@vento/ui`); slice 9's `pay-bill-fields.tsx` *From account* select and date field with Lagos limits; `StatusBadge`; `WaitingForApproval`; `use-books-export.ts` and `lib/pdf-share.ts` `downloadFile`; `bill-steps.ts`, `bill-payments.tsx`; `overview-tile.tsx`; `home-queue.tsx` rows; `reverse-payment-sheet.tsx` for the reversal sheet.

**Taxes page.**
- Header "Taxes" · company (the location switcher; All companies lists each company's section) · month picker ("December 2026", previous and next). "Due dates aren't confirmed by an accountant yet." while unverified.
- **Earlier months to remit** strip when any: "November 2026 · ₦300,000.00 · overdue" chips, rose when overdue, each opening that month.
- One card per authority (Finance board's card): "WHT to NRS" · "₦892,000.00" · "2 payments · 2 vendors" · badge "Due 21 Jan 2027" / "Due in 5 days" (amber) / "3 days overdue" (rose) / "Remitted 15 Jan 2027" (emerald) / "Remitted 4 days late". Actions: primary **Record remittance** (when left > 0), ⋯ **Export schedule**, **Show payments**.
- Part remitted: "₦40,000.00 left · 1 payment recorded after the remittance of 15 Jan".
- Remittances under the card: "15 Jan 2027 · Wema ··6789 · ref NRS-WHT-2027-01-0048817 · ₦892,000.00 · JE-0240 · by Aisha Bello", then the credit notes line "WHT-CN-0001 to WHT-CN-0002 · 2 emailed" with **Email credit notes** (or "Sending 2…", "1 vendor has no email", "1 failed · Email again") and **Show credit notes** (rows with **Download**, **Email** per note). ⋯ **Reverse remittance** (PR 5). Waiting and reversed states as the payment card's.
- **Show payments** opens the period's payments (paginated, filter chips *Left to remit* · *Remitted* · *All*): paid on, BILL-0002 (link), vendor and TIN, category and rate per line, base, WHT, CN number.
- Empty month: "No WHT kept back in December 2026." Loading skeleton in the final layout; error with **Try again**.

**Record remittance sheet.**
- Title "Remit WHT to the NRS" · "December 2026 · Victoria Gardens Dev. Ltd".
- The figure first: "₦892,000.00 from 2 payments to 2 vendors" (from `remitStart`, refetched when *Paid on* changes: "Payments up to 15 Jan 2027").
- *Paid on* (today; earliest the period's first day or the first open day; latest today). *From account* (balance; amber over it). *Authority's receipt reference* (required). *Note* (optional, collapsed).
- `blocked` replaces the form with its words (a reversal waiting with **See the request**; books locked through today; nothing to remit).
- Footer: primary **Record ₦892,000.00 remittance**. Toast "December WHT to the NRS recorded · ₦892,000.00 · 2 credit notes ready" with **Email credit notes**.

**WHT credit note PDF (board WHTCreditNote).** The board's layout and copy: letterhead, "Withholding tax credit note", number and date, "Issued to BUA Distributors Ltd · TIN 20417765-0001", *Transaction*, "Gross amount (before VAT)", "Rate · 2% supply of goods, resident company" (a row per category when there are several; "4% · building construction · no TIN, doubled"), "Tax withheld", "Paid to Nigeria Revenue Service · 15 Jan 2027", "Receipt reference", "Period", the closing sentence and "Prepared by Aisha Bello". A person's TIN reads "TIN ••••4821".

**Bill page (board VendorBill).** Steps: **5 WHT remitted** (ticked when every live payment with WHT on the bill is remitted; "To remit by 21 Jan 2027" while not) and **6 Credit note** ("WHT-CN-0001", opens the PDF). *After payment*: "Remit to NRS · due 21 Jan 2027 · on the December WHT schedule" with **Open Taxes**, then "Remitted 15 Jan 2027 · ref … · WHT-CN-0001 · Download". Each payment: "Remitted 15 Jan · WHT-CN-0001"; ⋯ **Reverse payment** is replaced by the refusal words when remitted.

**Elsewhere.**
- Overview **Taxes due next**: "WHT ₦892,000 to NRS by 21 Jan 2027", beneath "₦40,000 to Ogun State IRS by 30 Jan" or "₦300,000 overdue since 21 Dec" (rose); By company under All companies; empty "Nothing to remit."; opens Taxes on that month.
- Finance Home: *WHT to remit* rows with **Record remittance**.
- Pay toast: "BILL-0001 paid · ₦392,000.00 WHT kept back for the NRS, due 21 Jan 2027".
- ⌘K: "Go to Taxes", "Record WHT remittance" (opens Taxes on the earliest month to remit).

**Phones (375 px).** Cards stack; actions under a ⋯ menu except the primary; the sheet is full screen with a sticky footer; payments as stacked cards; 44 px targets.

**Departures from the boards (CHANGES):**
- WHTCreditNote: no "Generated by Vento · verify at …" (0045: no Vento mark on the developer's documents; there is no verify service); the closing sentence reads "This note records tax deducted from the payment above and remitted to the Nigeria Revenue Service. The official credit is in the authority's records under your TIN." (Vento records, it doesn't issue the credit, spec); "NRS receipt / reference" becomes "Receipt reference" under the authority's name; one row per category and rate.
- Finance board's WHT card: "credit notes auto-issued" holds (issued at remittance); its "Remit WHT" is **Record remittance**; the VAT, PAYE and CIT cards are left out (no source in Release 1).
- VendorBill: the *After payment* card's "Remit to NRS" opens Taxes (no remit from the bill page).
- Taxes page, remittance sheet, reversal sheet: no board.

**Budgets.** The Taxes route chunk ≤ 30 KB gzip with the sheet lazy (≤ 15 KB); the overview and Home stay within their budgets; no new dependency.

## 8. Files

**packages/shared**
- `src/taxes/` (new): `taxes-maths.ts` (+test), `taxes-schema.ts` (+test), `taxes-words.ts` (+test), `credit-note-snapshot.ts` (+test), `contract.ts`, `index.ts`.
- `src/contract.ts` (register `taxes` under finance); `src/index.ts`.
- `src/ledger/enums.ts`; `src/ledger/month-lock.ts` (keys, link); `src/statutory/codes.ts`; `src/files/purposes.ts`; `src/bills/bill-payment-schema.ts`, `bill-payment-words.ts`; `src/finance/overview-schema.ts`, `home-schema.ts`; `src/common/errors.ts`; `src/audit/labels.ts`, `actions.ts`; `src/approvals/catalog.ts` (PR 4).

**apps/api**
- `drizzle/0114_wht_remittances.sql` (generated, hand header), `0115_wht_remittances_guards.sql` (custom), `0116_wht_remittance_reversals.sql`, `0117_wht_remittance_reversals_guards.sql` (PR 4), meta.
- `src/db/schema/taxes.ts` (new: enums, three tables, PR 4's fourth); `src/db/schema/bills.ts` (the partial index); `src/db/schema/index.ts`.
- `src/modules/finance/taxes/` (new): `due.ts`, `periods.ts`, `period-payments.ts`, `remit-read.ts`, `remit.ts`, `credit-notes.ts`, `credit-note-snapshot.ts`, `credit-note-delivery.ts`, `credit-note-send.ts`, `schedule-export.ts`, `taxes-due.ts`, `approvals-keys.ts`, `taxes.router.ts`, `taxes.test-world.ts`; PR 4: `reverse-remittance.ts`, `remittance-reversal-approval.ts`.
- `src/modules/ledger/sources/wht-remittance.ts` (new); `post.ts`.
- `src/modules/ledger/close/checklist/wht.ts` (new), `registry.ts`; `close/waiting.ts` (PR 4).
- `src/modules/finance/bills/reverse-payment.ts`, `payment-reversal-approval.ts`, `payments-read.ts`, `pay.ts`, `read.ts` (steps data).
- `src/modules/finance/overview.service.ts`, `home.service.ts`.
- `src/documents/pdf/wht-credit-note.tsx` (+ `wht-credit-note.pdf.test.ts`).
- `src/email/mailer.ts` (tag), `src/email/templates/wht-credit-note.ts` (+ cancellation in PR 4).
- `src/platform/statutory.ts` (words); `src/platform/cli/finance.ts` (`credit-notes-send`); `RUNBOOK.md` row (devops).
- `src/approvals/registry.ts` (PR 4); `src/router.ts`.
- `src/test/factories.ts` (`remitWht`); `src/test/e2e-taxes.ts` (fixture world); `isolation.test.ts`, `permissions-matrix.test.ts`, `procedure-guard.test.ts` (automatic).

**apps/web**
- `src/routes/_app/_shell/finance/taxes.tsx` (new).
- `src/features/finance/taxes/` (new): `taxes-page.tsx` (+test), `taxes-queries.ts`, `taxes-search.ts` (+test), `period-card.tsx` (+test), `period-payments.tsx`, `remittance-row.tsx`, `credit-notes-panel.tsx`, `remit-sheet.tsx` (+test), `remit-lazy.tsx`, `reverse-remittance-sheet.tsx` (+test, PR 5), `taxes-words.ts` (+test), `taxes.fixture.ts`.
- `src/features/finance/finance-layout.tsx` (tab); `src/features/finance/overview/taxes-due-tile.tsx`, `overview-tiles.tsx`, `overview-words.ts`; `src/features/finance/home/finance-home.ts`, `src/features/shell/home-queue.tsx`; `src/features/finance/bills/bill-steps.ts`, `bill-payments.tsx`, `pay-words.ts`; ⌘K commands beside `bill-commands.tsx`.
- `scripts/bundle-check.mjs`: the Taxes chunk's budget.
- `e2e/finance/wht-remittance.spec.ts`, `taxes-click.spec.ts` (new).

## 9. Tests

**Shared (Vitest):**
- `dueOn`: December 2026 at 21 → 21 Jan 2027; February at 30 → 28 Feb 2027 (29 Feb 2028); `dueState` at the edges (due today is *due soon*, the day after *overdue*; remitted on the due day isn't late).
- `periodOf` across month ends; `periodLabel`.
- Snapshot schema: a person's TIN only as `••••` and 4 digits; a full TIN refused for `kind = 'individual'`.
- No floats (`no-floats.test.ts` covers the new files).

**Service (real Postgres, `withRollback`):**
- **Golden remittance (acceptance):** BUA's ₦392,000.00 and Lagos Roofing's ₦500,000.00 in December → the period reads ₦892,000.00, 2 payments, due 21 Jan 2027; remit on 15 Jan → JE dated 15 Jan: Dr 2310 [BUA] ₦392,000.00, Dr 2310 [Lagos Roofing] ₦500,000.00 / Cr Wema ₦892,000.00; 2310 for December nets to nil per vendor; WHT-CN-0001 and -0002 in paid-on order with the reference in their snapshots; the period reads *Remitted*.
- **State:** Ade Okafor (Ogun) ₦40,000.00 → a separate Ogun period due 30 Jan 2027 (the seeded unverified rule); its remittance debits 2315 [Ade]; the credit note and export show ••••4821 and never the sealed value (a test reads every output for the plaintext fixture TIN).
- **Grain and freeze:** a payment dated 20 Dec recorded after the 15 Jan remittance is left to remit; a second remittance covers only it; a remittance dated 10 Dec covers payments up to 10 Dec only; nothing to remit refuses with the words.
- **Rule dates:** a fixture rule changing the federal day from 1 Feb → January's period uses the new day; a missing rule shows the words, and remittance still records; the pay toast has no date then.
- **Refusals:** paid on in the future, before the period, in a locked month (service and trigger), before the books; a gateway (once slice 11 adds them), foreign, archived or another company's account (`account_unavailable`; the composite key refuses a raw insert); stale amount and count; the same key returns the same remittance; a reused key refused; a reversal waiting refuses with its request id.
- **Payment reversal after remittance:** `reversePayment` → `wht_remitted` with the words; a request asked before the remittance can't exist (rule 7), but one forced through raw SQL is expired by `execute` with the same words; the raw `bill_payment_reversals` insert refused by the trigger.
- **Credit notes:** numbers per company (Parkview's start at WHT-CN-0001 too); PDF stored once under two concurrent downloads; `pdf_failed` changes nothing; the email queue: `no_email` for a vendor without an email, one email per vendor with their notes attached, `sent` with `emailed_at`, a failing transport → `failed` with backoff, five failures stop; **Email again**; 3 a day; the cron drain picks up rows an interrupted drain left; `availabilityForOrganization` off → skipped.
- **Export:** rows per WHT line; plain numbers; a person's last 4; cap refusal; audited without amounts.
- **Tile and Home:** next due, overdue first; per company and All companies; empty; left out without `finance.tax`, without the ledger, for project-limited members; Home rows within 7 days and overdue, merged order with bills and refunds, absent without Finance create.
- **Checklist:** `wht_to_remit` open for an overdue earlier period and for a waiting reversal, done otherwise with the month's figures; `wht_payable` done after payments and remittances; open when a manual journal moves 2310 for BUA; opening balances on 2310 never differ; a remittance dated after the span isn't subtracted.
- **Bill read:** the payment's remittance and credit note; `dueOn`; `can.reversePayment` false when remitted.
- **Reversal of a remittance (PR 4):** no rule → refused, nothing changes; asker and recorder can't approve; on approval the mirror posts that day, items are no longer covered, credit notes read cancelled and render with the mark, the payments' reversal is allowed again, vendors emailed get one cancellation each; today locked → refused to ask, and an approval landing after a lock expires with the words.

**Database (`taxes/taxes.guards.test.ts`, raw SQL):**
- update or delete of a remittance or item refused; truncate refused; a credit note's snapshot, number or payment can't change; its PDF ids set once;
- an item for a reversed payment, a payment of another month, a payment after the remittance's day, an amount ≠ the payment's WHT, or a payment with lines to another authority refused;
- a payment on two live remittances refused at commit; amount ≠ Σ items refused at commit; a remittance without its `paid` link, or whose entry debits a vendor a different amount, refused at commit;
- `paid_on` in a locked month or before the start refused; `paid_on` before `period_month` refused;
- `journal_entries_source_event` accepts the two pairs; `statutory_rules_day_of_month` refuses 32 and 21.5; 0115 twice changes nothing; the migrator test runs 0114–0115 together (the header's enum commits).

**Races (`taxes/taxes.races.test.ts`, committed world):**
- Two remittances of one period at once: serialised on the organization lock; the second is `stale` or `nothing_to_remit`; never a payment covered twice.
- A remittance and a new payment in the same month at once: either the payment is covered or it is left to remit; totals agree at commit.
- A remittance and a payment reversal's approval at once: one waits; either the reversal lands and the remittance doesn't cover it, or the remittance lands and the approval expires with `wht_remitted`.
- A remittance while the month of its day is being locked: the loser is `lock_changed` or `books_locked`.
- Email drain from two processes: `SKIP LOCKED`; each note sent once.
- Lock order (organization → payment-reversal requests → books → account → counters → post) against `pay.ts`, `reverse-payment.ts` and the engine's decide under the slice 7 harness: no deadlock.

**Isolation and permissions:**
- Another organization's company, remittance or credit note → NOT_FOUND on all nine; another organization's account id → `account_unavailable`.
- A member limited to Victoria Gardens: Taxes for it only; Parkview NOT_FOUND; a project-limited member has no Taxes tab and NOT_FOUND.
- Viewer reads Taxes and downloads a credit note, can't remit, export or email; Sales FORBIDDEN; two-step required.
- `finance.tax` off: NOT_FOUND on all nine; tile, Home rows, checklist items, the toast's date and the bill page's remittance facts left out; the triggers still refuse raw writes, and a remitted payment still can't be reversed.

**Perf (`taxes/taxes.perf.test.ts`, `PERF=1`):** a company with 200,000 historical payments with WHT (all remitted) and 5,000 in the current month to 300 vendors: `taxes.month` ≤ 100 ms; `taxes.payments` page ≤ 100 ms; `remit` covering 5,000 payments (items, 5,000 credit notes, a 301-line entry) ≤ 2 s; the tile ≤ 50 ms (the plan must show the partial index and the items index, `EXPLAIN ANALYZE` in the PR); the checklist items within the checklist's budget; the schedule export of 5,000 payments ≤ 1 s; a credit note render ≤ 30 ms warm; a drain batch of 50 ≤ 3 s with the memory transport.

**Web (Testing Library):** Taxes page states (empty, part remitted, overdue, remitted late, unverified, earlier months); the sheet's figure refetch on date change, `blocked` words, the stale refusal kept in the form; credit notes panel (sending, no email, failed, email again); the reversal sheet and waiting states; the tile; Home rows; bill steps 5 and 6; the payment's refusal words; 375 px.

**Playwright `e2e/finance/wht-remittance.spec.ts`** (J-FIN-06 step 4) on a new `e2e-taxes` world (Victoria Gardens Dev. Ltd with books started, BUA's and Lagos Roofing's bills paid this month by the fixture, Ade Okafor in Ogun paid ₦40,000.00 WHT, a Wema-like account; all fictional):
1. Aisha opens *Finance → Taxes*: "WHT to NRS · ₦892,000.00 · due 21 Jan 2027" and "WHT to Ogun State IRS · ₦40,000.00".
2. **Record remittance** → reference → **Record ₦892,000.00 remittance** → toast; the card reads *Remitted*; the entry's 2310 and bank lines.
3. **Email credit notes** → "2 credit notes emailed" (memory transport); **Download** WHT-CN-0001 opens a PDF.
4. **Export schedule** downloads a CSV with Ade's ••••4821.
5. On BILL-0001, steps 5 and 6 are ticked; ⋯ **Reverse payment** shows the refusal.
6. The overview's Taxes due next moves to Ogun; Home lists the Ogun row.
7. 375 px, dark mode, axe on the page and the sheet.

`taxes-click.spec.ts` clicks every control: month picker, earlier-month chips, **Show payments** and its chips and pages, every **Export schedule**, the sheet's fields and refusals, **Email credit notes**, **Email again**, **Download**, each entry link, ⋯ **Reverse remittance**, **Cancel request**, **See the request**, Home's **Record remittance**, ⌘K "Go to Taxes"; **Try again** with `taxes.month` failing once.

**Seed.** No remittance is seeded: the seed leaves December's bills unpaid (golden step 16 pays BILL-0002 live). `seed-bills.test.ts` gains: the two statutory rows exist after migrate.

## 10. PRs and build order

| PR | Branch | Builder | Contents | Size (non-test / with tests) |
|---|---|---|---|---|
| 1 | `feat/wht-remittance-api` | finance | Shared schemas, maths, words, contract, codes, keys, labels (shared commit pushed first); 0114 and 0115 with the statutory rows; `due.ts`, `periods.ts`, `period-payments.ts`, `remit-read.ts`, `remit.ts` with credit notes issued (rows and snapshots, no PDF); the `wht_remittance` source (`paid`); the payment-reversal refusal; bill read additions; the toast's due date; guard, golden, refusal, isolation, permission and race tests | ~1,000 / ~2,600 |
| 2 | `feat/wht-credit-notes-api` (on 1) | finance | The PDF document, download, the email queue and drain, the cron command, the email template; their tests and perf | ~550 / ~1,300 |
| 3 | `feat/taxes-views-api` (on 1) | finance | Export schedule, Taxes due next tile, Home rows, the two checklist items; their tests and perf | ~450 / ~1,100 |
| 4 | `feat/wht-remittance-reversal-api` (on 1) | finance | 0116 and 0117; catalog entry; `reverseRemittance`, plug-in, `reversed` event, cancelled render and emails (needs 2; find the vendors emailed from the notes' `finance.wht_credit_note.emailed` audit events, not `email_status`, which Email again moves back to `queued`), the waiting-in-lock row. Only if Q3 is accepted | ~550 / ~1,500 |
| 5 | `feat/taxes-web` (on 1's shared commit) | frontend | Taxes page, remittance sheet, credit notes panel, reversal sheet, tile, Home rows, bill steps, toast words, tab, ⌘K; web tests; budget | ~1,100 / ~2,000 |
| 6 | `feat/taxes-e2e` (on 5, after 2–4) | frontend | The e2e world, both specs, docs (§11) | ~400 + docs |

**Parallel:**
- PR 1 pushes `packages/shared` first; PR 5 builds against it while PR 1 is reviewed.
- PRs 2, 3 and 4 start in their own worktrees and test databases once PR 1's schema commit lands; 2 and 3 touch different files (documents and email vs overview, home and checklist). PR 4's cancellation emails rebase on 2.
- PR 6 waits for 2–5. Devops adds the cron line and RUNBOOK row with PR 2.
- One fix pass per PR by the same builder. The ui-designer reviews the Taxes page, the sheet and the reversal sheet before PR 5 opens.
- Migration numbers move if anything else takes 0114–0117 first; decision numbers if anything takes 0085–0086.

**PR 1 as built:**
- A payment's `remittance` on the bill page shows whatever `finance.tax` says: it is why the payment can't be reversed (0085). Only `dueOn` and the toast's due date need Taxes.
- The months with WHT left (the default month, the earlier-months strip, and archiving a company) are found by sums (live WHT less remittance amounts), read index-only from `bill_payments_wht_open_idx` (`bill_payments_wht_open_cover_idx` since PR 4), which also carries `wht_amount` (and `id` since PR 4). Exact because a remittance covers live payments only and a covered payment is never reversed. PR 4 must leave reversed remittances out of `openMonths` and `whtLeftInCompany`.
- Archiving a company with WHT not yet remitted is refused (`wht_unremitted`, naming the amount and pointing to Taxes); an archived company's periods offer no **Record remittance**.
- A credit note and the period's payments show a company's TIN from what the payment froze: in full while the TIN on file ends in the same 4 digits, else "••••0001".
- The commit check skips rows at or below a per-remittance watermark, so 0115 refuses at insert time any item or credit note whose id is at or below it.

**PR 2 as built:**
- `taxes.creditNotes` (the panel's list) ships here with download and email; no row named it.
- The PDF uses the receipt's brand band (logo or company name, the company's RC and TIN), not `letterhead.tsx`: the snapshot holds no group name, and 0045 wants the developer's logo and colour. The board's "Generated by Vento · verify at …" line is left out (no Vento mark; no verify page exists).
- Each download link is audited as `finance.wht_credit_note.link_issued`, as POs' links are; files themselves audit nothing.
- A drain claims a note with a 10-minute lease (`email_next_at`), so two drains never send one note twice and an interrupted drain's notes are sent by the cron once the lease runs out. A mailer `skipped` (staging allow-list) counts as a failure.
- The lease is the fence: the claim sets `queued` and returns the lease; each send first renews it and sends only the notes still held; sent, failed and no-email marks land only under the same lease, and only notes a mark returned are audited. "3 times today" is counted after the notes are locked, in its own statement.
- The credit note snapshot gains `company.address` (from the company's branding; nullish, so earlier snapshots still parse), printed in the band. The closing sentence and "Receipt reference" follow §7, not the board.
- Email credit notes without `ids` also retries `no_email` notes (the vendor may have an email now). Re-queuing a sent note clears `emailed_at` (`wht_credit_notes_emailed`); "3 times today" counts the note's `emailed` audit events since Lagos midnight.

**PR 3 as built:**
- `taxes.exportSchedule` (Finance export, 10 a minute) writes the period's WHT lines with the ledger exports' CSV helpers (now on the ledger seam). Rate is the rate kept back, as a percentage ("4.00" when doubled). The file is `wht-schedule-nrs-2026-12.csv` (`-ogun-` for a state's). Audited as `finance.wht.schedule_exported` with the month, authority, state and row count.
- `taxesDue` also carries `authority`, `state` (so the tile can open the period) and `lastRemittedOn` (for "Nothing to remit."). `overdueNgn` and `overdueCount` include `next` when it is overdue; `moreNgn` is everything except `next`. `perCompany` is empty when `?entity=` names a company. The tile is left out while no company in scope (or the one named) has started its books, as Cash.
- Home's `whtDue` rows always have a due date: a period with no due-date rule isn't listed (the Taxes page says so instead). The due words are the Bills ones ("Due 21 Jan 2027", "Due today", "4 days overdue").
- The tile and Home read `leftPeriods` (the Taxes page's open months, generalised): the index-only totals first, then the open months, grouping the newest three payment months first and every month only for a company those three don't account for, then the detail per WHT line less each month's remittances (no lookup per payment), up to 120 months per company. The Taxes page reads the same, so its month also got faster (41 ms).
- Both checklist items work from the months with WHT left at the span's end, from the three index-only sums (payments, reversals, remittances, each on or before that day). In a month whose sums agree every live payment is covered (0115: a remittance covers whole live payments of its month paid on or before its day; 0085: a covered payment is never reversed), so only open months are read line by line. Both items share one read per run.
- `wht_to_remit` done reads "Nothing left to remit for December 2026." when the span left nothing. Its link is `{kind: 'taxes', entityId, month}`, at the first overdue month, else the span's last month. The web's close page shows the words without a link until PR 5 builds Taxes. `wht_payable` labels a 2315 difference "BUA Distributors Ltd · 2315" and links the ledger of the account with the largest difference.
- `wht_payable` keys the ledger by account: posting roles may map both WHT roles to one account (`ledger_posting_roles` keys on the role only), and that account is then held against each vendor's total to both authorities. `heldBy` reads the lines alone here (no entry join). A period with no due-date rule stays in `wht_to_remit`'s done words, undated ("₦40,000.00 to the Ogun State IRS, due date not set"). WHT due dates moved to `apps/api/src/platform/wht-due.ts`, beside the statutory rules, so the ledger's checklist reads them without importing Finance (decision 0056).
- Entries posted late to the first open day (a payment dated in a locked month) would show on `wht_payable` until that day's span. That can't happen in R1: payments are refused in locked months.

**PR 4 as built:**
- `taxes.reverseRemittance` returns `{notice}` only: the cancellation emails are built by the plug-in and sent by the approvals engine (or the procedure, when the rule lets it run at once) after the commit, never handed to the web.
- A live remittance is one with no `wht_remittance_reversals` row. The Taxes page (`openMonths`, the month, `leftPeriods`, `remittancesOf`, `COVERED_BY`, `lastRemittedOn`), credit notes (`cancelled`) and 0115's guards (balance check's double cover, `wht_remittance_items_coverable`, `bill_payment_reversals_unremitted`, re-created in 0117) count live remittances only. So a reversed remittance's payments are to remit again (new remittance, new credit notes numbered on) or may have their own reversal asked.
- The as-at checklist counts a remittance paid on or before the span's end and not reversed by then. One window counts both: A reversed after the end and B recorded in its place dated before it. `openMonthsAsAt` adds the months with a remittance reversed after the end, and `wht_payable`'s owed side subtracts what is covered twice, so it still equals the ledger.
- The reversal is dated the approval's Lagos day (the DB clock); 0117 refuses a day before the remittance's and, through `ledger_source_open`, one in a locked month. The waiting-in-lock row (`remittance_reversal`) shows while a request waits and the remittance's `paid_on` is in the span; its `on` is that day. It is a note, never a blocker: the mirror posts on the approval day, so the locked month doesn't change ("… · paid 15 Jan. It posts on the day it's approved, not in January 2027."). (Fixed after PR 6: it first showed only while Lagos today was in the span, which a lock never covers.) Beyond the rows shown it counts with the journals, never the bills. The web's close page treats it as a journal row until PR 5 lists it with its own words.
- Vendors told: the notes with a `finance.wht_credit_note.emailed` audit event, and the notes being sent at that moment. The drain marks `email_sending_at` (0116) on one email's notes right before calling the mailer, and every mark clears it; a note only claimed or queued is not "being sent". The reversal locks the notes first and reads in a fresh statement, so a send whose mark committed while it waited is seen. A send that lands after the reversal still records its `emailed` event (`afterReversal: true`) though its mark is refused. Queued and failed notes go back to `not_sent` (`requeueStopped` in the `cancelled` audit). A vendor told whose email address has since been removed can't be emailed: the notice says how many, and the audit names those vendors and notes.
- Archiving a company is refused while a remittance's reversal waits there (`wht_reversal_waiting`); an archived company's remittances offer no reversal. Email credit notes is refused (`remittance_reversed`) and the drain skips a reversed remittance's notes; the check runs in its own statement after the remittance's `FOR SHARE`, so it sees a reversal committed while it waited.
- A cancelled note's PDF is rendered once into `cancelled_pdf_file_id` (`WHT-CN-0001-cancelled.pdf`, a "Cancelled on … · the remittance was reversed" box); 0117 lets that column be set only once the remittance is reversed. The original PDF stays as issued.
- 0116 also replaces two indexes with covering ones: `bill_payment_wht (organization_id, payment_id, amount, authority, authority_state)` and `bill_payments_wht_open_cover_idx`, 0115's partial index with `id` added, so the 12-open-months detail joins payments to their WHT lines from the indexes alone.
- Lock order for asking and approving: organization → the remittance's waiting reversal request → books (shared) → the remittance (`FOR UPDATE`, re-read) → its notes → inside `post`. A remittance and a payment take the organization first too, so the races (`taxes.reversal.races.test.ts`) settle in one order.
- PR 5 (web): `use-decide.ts` should invalidate Finance and Accounting on `finance.wht_remittance.reverse` and show its notice (`NOTICE_WHEN_RAN`); `close-words.ts` `isBillRow`/heading should place `remittance_reversal`.

## 11. Docs at ship (PR 6)

- **SCREENS:** row 179 Taxes page built (no board; departures in CHANGES); row 191's WHT part built, VAT, CIT and PAYE still todo; row 309 WHT credit note built; row 186 steps 5–6; row 163 Taxes due next; row 46 *WHT to remit*; row 192 thirteen items.
- **CHANGES:** §7's board departures; the export as CSV if Q4 is accepted.
- **DOMAIN.md:**
  - *WHT period* (company, authority, month of the payment; due date from the rule);
  - *WHT remittance* (amended: covers the payments recorded by then; usually one per period; reversed only by approval, 0086);
  - *WHT credit note* (amended: issued at remittance, so it always names the authority, date and reference; cancelled when its remittance is reversed);
  - *Remitted payment* (can't be reversed, 0085);
  - *Taxes due next*; *Approvable action*: *Reverse a WHT remittance*.
- **Spec:** line 211 "and once remitted the authority, date and reference" → issued at remittance; the posting row's "One per authority per month" → "Usually one per authority per month; another for payments recorded after it"; *Export schedule (Excel)* → CSV if Q4; the statutory rows' status; the toast copy with the due date (line 207); the Taxes page's VAT left out until output VAT exists.
- **Decisions:** 0085 and 0086 accepted with README rows; 0084 gains "Amended by 0085 (a remitted payment is never reversed)".
- **Journeys:** J-FIN-06 step 4 built as shipped ("*Finance → Taxes*: 'WHT to NRS · December 2026 · ₦892,000.00 · due 21 Jan 2027' → **Record remittance** (1) → *Paid on*, *From account*, the NRS receipt reference → **Record ₦892,000.00 remittance** (2): JE dated that day, Dr 2310 per vendor / Cr bank; WHT-CN-0001 and WHT-CN-0002 issued with the NRS, date and reference → **Email credit notes** (3) → '2 credit notes emailed'. **Export schedule** for the accountant. A payment whose WHT is remitted can't be reversed; a wrong remittance is reversed with approval."), test `e2e/finance/wht-remittance.spec.ts` (and `taxes-click.spec.ts`), status built; *Watch for* gains "a payment recorded after the month was remitted (left to remit), a reversal waiting (decide it first), an overdue month (rose)"; the journeys README row. J-FIN-08 step 1: "WHT to remit and WHT payable join with Taxes (Finance slice 10)".
- **Help:** `finance/remit-wht.md` (the Taxes page, due dates, recording a remittance, later payments, overdue) and `finance/wht-credit-notes.md` (issued at remittance, download, email, no email, a person's TIN as last 4, cancelled notes); `pay-a-bill.md` gains the due date; `reverse-a-bill-payment.md` the remitted refusal; `month-locking.md` the two items. Each new article has a `docs/help/README.md` row and a `HELP_CATALOG` entry (`finance.tax`), with `help.test.ts` cases for remitting and credit notes.
- **CHANGELOG:** "Taxes (early access): see WHT kept back by month and tax office, with due dates; record what you remitted to the NRS or a state IRS, and issue and email WHT credit notes to vendors. Export the schedule for your accountant."

## 12. Risks

- **Statutory values unverified.** The federal day (21) is well attested for the 2024 Regulations; whether the 2026 Regulations (in force 1 Jan 2027) keep it isn't confirmed. The state day (30) is the spec's single NG-wide choice; Legal500's reform guide lists the 21st for state IRSs too, and states have set their own days. A wrong day only moves a due date on screen; nothing posts from it. `finance.tax` stays `internal` until confirmed.
- **The organization lock.** `remit` takes `lockOrganization`, as payments do. Remittances are a few a month; a 5,000-payment remittance holds it for about 2 s (perf).
- **Anti-join over history.** "Left to remit" can't be a column on append-only payments, so the tile and the earlier-months strip scan every payment with WHT in scope. The partial index keeps that to index entries; perf tests 200,000. If it misses the budget, the fallback is a small `wht_unremitted` queue table (inserted with the payment, removed by the item) under its own record.
- **Credit notes in the remittance's transaction.** 5,000 snapshots in one insert are well inside the budget; PDFs are rendered lazily and emailed by the queue, never in that transaction.
- **Taxes' views (PR 3).** On the same perf world, before December is remitted: Taxes due next p95 budget 50 ms, measured 33 ms; the schedule export of December's 5,002 lines budget 1 s, measured 107 ms; both checklist items together p95 budget 150 ms (inside the list's 400 ms), measured 69 ms. With twelve open months instead (two companies, three authorities each month, 14,400 payments left, all overdue but December's state ones): the tile measured 57 ms, over its 50 ms, because every open month mixes authorities and the detail reads each payment's WHT line (the authority isn't on the payment). PR 4 brought it under its 50 ms (measured 44 ms): 0116's covering indexes (`bill_payment_wht` by payment with the amount and authority, and the partial `bill_payments` index with `id`) make the detail index-only, and 0117's extended statistics on `bill_payments (organization_id, entity_id)` stop the planner from expecting one payment per open month and probing per payment. The checklist items measured 38 ms there. Due dates are read in parallel, one per distinct authority and month.
- **Emailing a 5,000-note remittance (PR 2).** **Email credit notes** locks every note, counts today's sends in a second statement and queues them in one update: budget 1 s, measured 349 ms on the perf world (200,000 earlier payments, 600,000 rows of noise). A drain batch of 50: budget 3 s, measured 943 ms. The lease is renewed right before each send, so only a send slower than its 10-minute lease (a provider hanging that long) can be sent again by the next drain.
- **Email in production.** `createMailer` refuses to start in production without a provider, and Postmark is on hold. Credit notes use the same `Mailer` as receipts and statements, so they go out once a provider lands; nothing here depends on Postmark.
- **A wrong payment found after remittance** has no way back in Release 1 under Q1's recommendation, other than reversing the remittance (if the remittance itself was wrong) or a manual journal by the accountant. The Taxes sheet's *reversal waiting* refusal and the checklist reduce how often it happens.
- **2310 and 2315 stay non-control** (is_control is frozen, and the old books' WHT must be typable at the start). A manual journal can still move them; *WHT payable* on the checklist shows it.
- **Lock order.** Organization → payment-reversal requests → books (shared) → account (key share) → counters → inside `post` the company lock and key. Payment and payment reversal take the organization first too. The race tests prove it.
- **Reversing a remittance (PR 4).** Asking to reverse a 5,000-payment remittance measured 49 ms, budget 1 s. Its approval measured 126 ms, budget 2 s: the reversal row, a 301-line mirror, 5,000 notes cancelled and 2,500 of them emailed, so their vendors are told.

### For the accountant to confirm
- **Due days:** the federal 21st under the 2026 Regulations; the state day (30 or 21, or per state: Lagos has been reported as earlier); whether a due day on a weekend or public holiday moves (Vento doesn't move it).
- **FCT:** WHT from FCT residents to the FCT IRS (treated as a state, as slice 9).
- **The schedule's columns** against the NRS portal's WHT schedule upload and the state IRSs' forms; whether a person's full TIN is needed there (Q17 keeps last 4; the accountant completes it on the portal).
- **The credit note's wording** and whether a "deduction advice" at payment time is wanted: under the 2026 Regulations the vendor keeps the credit whether or not the payer remits, so a note at deduction may matter to vendors.
- **Old-books WHT** owed at the start: cleared with a manual journal (Dr 2310 / Cr bank), not through Record remittance.
- **Late remittance penalties and interest** (NTAA): recorded as a bill or journal; Vento doesn't work them out.
- **WHT remitted in excess** (only if Q1 is answered the other way): how it is recovered or offset with the NRS.

## 13. Questions for the owner

Each question says whether it is a **real decision** or **applies an earlier choice**. Only real ones are listed.

1. **A payment found wrong after its WHT is remitted.** *Real decision* (amends 0084's consequence; decision 0085).
   - **Recommend:** refuse to reverse a payment whose WHT is on a live remittance, with words that say why and point to reversing the remittance if that is what's wrong. The remitted amount, its credit note and the Taxes figures stay as they are.
   - **Why:** once remitted, the tax has left the company and the vendor holds a credit note for it. Reversing the payment would put tax back on WHT payable that was already paid, and leave the vendor with a credit for tax the books say was never withheld. The correct treatment (tax remitted in excess, recovered or offset with the NRS, and a cancelled credit note) is real work for a rare case: wrong payments are usually caught at the bank reconciliation, weeks before the 21st. It can follow when a pilot needs it.
2. **What a remittance covers.** *Real decision* (the spec's "one per authority per month" and partial remittance).
   - **Recommend:** a remittance belongs to one company, authority and month, and covers every payment in it with WHT not yet remitted and paid on or before the remittance's date, as they stand when it is recorded. No typed or part amounts. A payment recorded later in a remitted month is left to remit, and the next remittance for that month covers it.
   - **Why:** the authority's receipt covers whole deductions, and a credit note per payment needs its whole tax remitted. Late-recorded payments are common (an invoice paid on the 30th, entered on the 3rd), so "only one per month" would leave their tax with no way to be recorded. Picking which payments to include can follow if accountants ask.
3. **Correcting a remittance recorded wrongly.** *Real decision* (scope: not in the spec; decision 0086).
   - **Recommend:** ⋯ **Reverse remittance** with a reason, through a new approval *Reverse a WHT remittance* (Finance or Owner; not whoever asked or recorded it; refused with no rule). On approval the mirror posts that day, its credit notes are cancelled (the PDF re-renders "Cancelled"), its payments are to remit again, and vendors who were emailed a note get a cancellation email. PR 4, droppable without touching the rest.
   - **Why:** a wrong reference, date, account or company otherwise has no way out: entries are never edited, and a manual journal would leave the credit notes and the Taxes page saying it was remitted. Approval matches 0084: money and tax records don't change on one person's word.
4. **The schedule export's format.** *Real decision* (the spec says Excel).
   - **Recommend:** CSV now, in the same pattern as the trial balance and account ledger exports (it opens in Excel). A real `.xlsx` writer comes with slice 15's statement exports, which also need it, and the schedule gains it then.
   - **Why:** the API has no spreadsheet writer, and adding one for a single schedule means a new dependency in this slice. Slice 4's owner answer chose CSV for the same reason. If the NRS portal's upload needs `.xlsx`, the accountant can save it as one until slice 15.

## Sources and policies relied on

Checked 29 Dec 2026. Everything statutory below is unverified until the owner's accountant confirms it (spec Q15).

- **WHT remittance by the 21st of the following month (2024 Regulations; reform guide):** Legal500, "Know your taxes: the tax reforms and your statutory filing obligations" (WHT monthly remittance "21st day of the month following the deduction", under "FIRS/SIRS"; related-party timing at the earlier of payment or recognition): https://www.legal500.com/intelligence/nigeria/tax/know-your-taxes-the-tax-reforms-and-your-statutory-filing-obligations-a-simplified-guide ; Legal500 on the 2024 Regulations (remittance by the 21st): https://www.legal500.com/intelligence/nigeria/tax/deduction-of-tax-at-source-withholding-regulations-2024-what-you-need-to-know
- **Nigeria Tax Administration Act 2025** (gazetted text, for the accountant's section check; unpaid naira remittances attract interest at the CBN MPR per KPMG's summary): https://gazettengr.com/wp-content/uploads/NIGERIA-TAX-ADMINISTRATION-ACT-2025.pdf ; KPMG: https://assets.kpmg.com/content/dam/kpmg/ng/pdf/2025/06/The%20Nigeria%20Tax%20Administration%20Act%20(NTAA)%202025.pdf
- **2026 WHT Regulations** (in force 1 Jan 2027; the vendor keeps the credit whether or not the payer remits): the Federal Ministry of Finance release and the rest in [finance-slice-9.md](finance-slice-9.md) *Sources*.
- **State due days:** no primary state source found for a state WHT day; the spec's single NG-wide day (Q15) stands as data until the accountant confirms.
- **Accounting policies** (IASB standards adopted through the FRC; cited from the standards, not re-fetched): IAS 37.11 and IFRS 9 (WHT withheld is a liability to the authority until remitted; remitting derecognises it, so Dr WHT payable / Cr bank); IAS 1.32 (no offsetting: a remittance debits each vendor's WHT, the bank in one line). Corrections by reversing entries, never edits (0056).
- **Product rules, not statutory:** one remittance item and credit note per payment; credit notes at remittance; one email per vendor per remittance; the 7-day Home window (as *Bills to pay*); 3 emails per note a day. Each is named once in shared.
