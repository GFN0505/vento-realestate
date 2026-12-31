# Finance: ledger, bills, Paystack, bank matching and the month

- **Status:** approved by the owner, 23 Dec 2026: all twenty owner questions answered as recommended (architect's feasibility check of 23 Dec 2026 folded in: M1–M7, S1–S16). Decision records 0056–0065 written 23 Dec 2026; slice 1 plan in [finance-slice-1.md](../plans/finance-slice-1.md)
- **Module:** Finance (`finance`). Daily money work (overview, receipts, bank accounts, bills, taxes) is Finance; the accountant's tools sit in an **Accounting** sub-menu with their own permission module (decision 0055). The ledger is its own code module (`modules/ledger`) with a seam; payments' `ledger-seam.ts` and Projects' goods received hand their calls to it.
- **Journeys:** J-FIN-02, J-FIN-03, J-FIN-06, J-FIN-08 (rewritten), J-FIN-01, J-FIN-04, J-FIN-05, J-FIN-09 (small changes), J-FIN-07 (R3), new J-FIN-10 *Start a company's books*, J-FIN-11 *Post a manual journal*, J-FIN-12 *See where the money stands*. See [Journeys](#journeys).
- **Screens:** see [Screens this spec touches](#screens-this-spec-touches)
- **Decisions:** builds on 0004, 0005, 0006, 0011, 0012, 0015, 0018, 0024/0026, 0030 (project limits), 0033 (imports), 0037 (frozen documents), 0041 (ID numbers), 0042, 0043, 0044/0046 (public routes), 0048 (openings), 0051, 0055. New records in [Decision records needed](#decision-records-needed); two amend 0041 and the paystack skill.
- **Takes over** [payments-and-collections](payments-and-collections.md) slice 7 (Paystack) and slice 8 (bank statement import), planned there and not built. What that spec decided stands: each company connects its own Paystack; a dedicated virtual account per buyer per company; webhook → verify → receipt allocated oldest due first; an unmatched queue; webhooks never gated by a flag; Paystack's fee handed to the ledger separately; exact-match rules only; a person confirms; lines already recorded are linked, never doubled. This spec adds the ledger side and four changes, each an owner question: a `gateway` kind of bank account (Q12), one queue for unmatched money (Q13), no virtual accounts where Paystack asks for BVN validation (Q12), and per-company Paystack keys in a secrets store (decision record 6).
- **Advice:** accounting and tax positions follow the finance specialist's note of 23 Dec 2026. Nothing here is legal or tax advice; every statutory value is unverified until the owner's accountant confirms it (Q15).

## Problem
Aisha, finance manager at Vento Homes, records every receipt in Vento Real Estate, but the books still live in an outside accountant's spreadsheet. At month end she exports receipts, the accountant re-keys them into three companies' ledgers, guesses the naira value of Chidi's pounds, and finds the bank balance doesn't agree with what Vento says was received. Contractor bills arrive on paper; whoever pays BUA Distributors works out WHT by hand, often at the wrong rate, and nobody can say what is owed to the NRS by the 21st. Paystack money lands in a Paystack balance, settles days later minus fees, and nobody can tie the settlement on the bank statement to the receipts behind it. When Olumide asks "how much cash do we have, what do we owe, and are we making money?", the answer takes a week and is wrong for off-plan sales: buyers' money looks like income when it is money held until handover. Vento Real Estate needs every receipt, refund, delivery and bill to post itself once, to the right company, in balanced entries nobody can edit; a month the accountant has signed off that can't move; and an overview that tells the MD the truth in plain words.

## Persona and job
| Who | Job | How often |
|---|---|---|
| **Finance manager** (Aisha Bello, `finance`, approver) | Approve bills and journals, pay contractors, remit WHT, lock the month, watch cash | Daily; month end |
| **Accountant** (Tunde Ola, `finance` with Accounting) | Start each company's books, post journals, match the bank, revalue foreign balances, produce the trial balance and statements | Daily to weekly; month end |
| **MD** (Olumide Bankole, owner) | Know cash, who owes, what we owe, taxes due; approve opening balances, reopening a month, Paystack | Daily glance; rare approvals |
| **Project manager** (Kunle Ojo) | Receive goods (built); every delivery now lands in the books, and he is never blocked by them | Weekly |
| **Buyer** (Adaeze) | Pay to her virtual account and get a receipt without anyone typing it | Monthly |
| **Outside accountant / auditor** | Receive a trial balance, P&L and balance sheet that won't change after the month is locked | Monthly, yearly |

## Success looks like
- **Nothing is typed twice.** Every receipt, reversal, refund due, refund payment, goods received note, bill, bill payment, Paystack fee and settlement posts itself in the same transaction as its source. Zero manual journals for those (audit query over the pilot).
- **The books always balance.** No entry can commit unbalanced, edited or deleted (database tests that try each). Trial balance debits equal credits per company for every date.
- **No double counting at start.** Sources dated on or before a company's ledger start date never post; everything after posts exactly once, however many times the catch-up runs (replay test).
- **A locked month never moves.** Any posting dated in it is refused, by every path, until an approved reopen (API and trigger tests).
- **Paystack is hands-off:** 95% of Paystack payments become allocated receipts within a minute without anyone acting (needs the job mechanism, decision record 9); the rest are in the queue with the reason; Paystack clearing equals unsettled receipts at every month end.
- **Bank matching:** a 200-line statement imported and its exact matches confirmed in under 3 minutes, in 3 clicks.
- **A bill paid with the right WHT in under a minute**, 2 clicks from the bill, with the rate and its source shown.
- **The MD reads cash, owed to you, you owe and taxes due in one screen on a phone**, under 2 seconds on a weak connection.
- Usable at 375 px; WCAG 2.2 AA in light and dark; every page and PDF its own chunk.

## Slices
Each slice is useful alone and ships behind its flag. Order: 1 alone; 2 → 3 → 4; 5–10 and 15 need 4 (journals and views); 11–13 can ship before 2 (their records carry what the ledger needs, as receipts do under 0043, and the catch-up posts them); 14 can ship before 2, but its balance check waits for 4 and its settlement rule for 13. A checklist item or tile whose source isn't built is left out.

| Slice | Contents | Release | Flag | SCREENS rows |
|---|---|---|---|---|
| **1 · Finance overview** | `/finance` opens on the overview (0055): **Collected** this month vs last, **Owed to you**; **Buyers who owe** page. Reuses `modules/finance/home.service.ts` and `payments/ageing.ts`. | R1 | `finance` | Finance overview · Buyers who owe |
| **2 · Ledger engine** | Chart template, posting roles, the `accounting` permission module, journal tables and the database guards, posting for receipts, reversals, refund due, refund payments, GRNs and openings, all doing nothing while a company's books haven't started. | R1 | `finance.ledger` (new, Q10) | Chart of accounts · Accounting sub-menu |
| **3 · Start the books** | Books settings (start date, VAT on costs), **opening balances** with approval, the **catch-up**. | R1 | `finance.ledger` | Books settings and opening balances |
| **4 · Ledger views** | Journals list, entry detail, account ledger, **Trial balance**, balances on Bank accounts, the **Cash** tile. | R1 | `finance.ledger` | Journal entries · Account ledger · Trial balance · Bank accounts and balances |
| **5 · Manual journals** | **New journal** with maker-checker; **Reverse journal**; counterparty company on 1710/2510 lines; **Record bank item** once slice 14 is on. | R1 | `finance.ledger`; the **Between companies** check rides `finance.intercompany` | Manual journal sheet · Record bank item · Intercompany entries |
| **6 · Month locking** | **Lock through** a date per company; **Reopen** with approval; the computed **close checklist**. | R1 (Q4) | `finance.close` | Period close and lock |
| **7 · FX rates and revaluation** | **FX rates** page (manual); Record receipt reads them; month-end **revaluation**. | R1 | `finance.ledger` | FX rates · Revaluation run · Record receipt |
| **8 · Bills and approval** | Vendor tax details on the vendor profile; **bills** from a PO's received goods or free lines; VAT per line; *Approve a bill*; void; **Bills to pay**; **You owe** tile. | R1 | `finance.vendor_bills` | Vendor bills · Bills to pay · Vendor tax details |
| **9 · Bill payments with WHT** | **Record payment** with WHT per line category, part payments, **Spent** tile. | R1 | `finance.vendor_bills` | Vendor bills (payment sheet) |
| **10 · Taxes, remittance, credit notes** | **Taxes** page (WHT by authority and month), **Record remittance**, **WHT credit note** PDF and email, **Taxes due next** tile. | R1 | `finance.tax` (relabelled "Taxes"; R3 adds CIT and levy schedules) | Taxes · WHT credit note |
| **11 · Paystack connection** | Per-company connection with Owner approval; keys in the secrets store; gateway account; virtual accounts for existing and new buyers; virtual account on new letters, reminders and statements. | R1 | `finance.paystack` | Integrations (Paystack) |
| **12 · Paystack receipts** | Webhook → verify → receipts (one per subscription reached); card payment link; Paystack money dated in a locked month or on or before the start goes to the queue. | R1 | `finance.paystack` | Unmatched money in |
| **13 · Paystack fees, settlements, queue** | Typed Paystack transactions; fee and settlement postings; daily settlement pull; **Unmatched money in** resolve. | R1 | `finance.paystack` | Unmatched money in · Integrations (settlement flags) |
| **14 · Bank statement import** | Upload per bank account (an `import_jobs` kind); exact-match rules; **Confirm all exact matches**; existing receipts linked; settlements matched (with 13); other credits to the queue; **balance check** (with 4). | R1 | `finance.bank_import` | Bank statement import · Unmatched money in |
| **15 · Statements** | **Profit and loss** (plain page and the accountant's), **Balance sheet**, per company and an unconsolidated sum; exports. | R1 (Q4) | `finance.close` (Q4) | Financial statements · Profit and loss |
| R2 | Cross-currency receipts with realised FX; outflow matching; retentions and mobilisation advances; vendor credit notes; foreign bills; commissions with WHT; VAT withholding agent; AI payment matching (`ai.payment_matching`, suggest-only) | R2 | – | – |
| R3 | Revenue and cost of sales at handover (IFRS 15); **construction facilities and drawdowns**; mirrored intercompany and consolidation; cash flow; CIT and development levy schedules; board pack | R3 | `finance.revenue_recognition`, `finance.facilities`, `finance.intercompany`, `finance.tax` | – |
| R4 | Payroll postings; service charge with output VAT and NRS e-invoicing | R4 | – | – |

**Catalog changes** (Q10): add `finance.ledger` ("Accounting", needs `finance`, starts at `internal` with no release row); `finance.close`, `finance.vendor_bills`, `finance.tax`, `finance.intercompany`, `finance.revenue_recognition` and `finance.facilities` gain `requires: ['finance.ledger']`; `finance.tax` is relabelled "Taxes". Plan versions are immutable, so `finance.ledger` (and, per Q4, `finance.close` and `finance.tax`) go into **new plan versions** and organizations move to them, or nobody gets them.

## How it works

### The overview (slice 1, decision 0055)
`/finance` opens on the overview for the current company or All companies. Each tile is per company, NGN totals with foreign amounts per currency beside, and only what the member's company and project limits allow. A tile whose source isn't built is **left out**, never shown empty.

| Tile | Figure | Opens | Slice |
|---|---|---|---|
| **Collected** | Receipts this month (not reversed), NGN equivalent, count; last month beside it | Receipts, filtered to the month | 1 |
| **Owed to you** | Due in the next 7 days and overdue, buyers late, oldest bucket (`subscriptionMoney` ageing) | **Buyers who owe** | 1 |
| **Cash** | Ledger balance of every bank and gateway account, per company | Bank accounts | 4 |
| **You owe** | Approved bills unpaid, due this week or overdue | **Bills to pay** | 8 |
| **Spent** | Paid to contractors and suppliers this month (cash out on bills), last month beside it | Bills to pay · Paid | 9 |
| **Taxes due next** | WHT to the NRS and to state IRSs, with the due date | Taxes | 10 |
| **Profit** | Left out in Release 1 (Q3) | – | R3 |

Two departures from 0055 and SCREENS row 165, to log in CHANGES: **You owe** reads bills only, not purchase orders (a PO isn't owed until goods arrive and a bill follows; goods received not billed show on the close checklist); **Cash** needs the ledger (collection accounts hold no balance).

**Buyers who owe** (Finance view): buyer, unit, project, company, overdue amount, oldest due date, days, bucket, next due; chips *Overdue*, *Due this week*, *All*; **Send reminder** per row (payments slice 4's wording). Rows open the subscription.

### The ledger (slice 2)
- **One chart per organization** (Q2), copied from the Vento template when the ledger first opens, with per-company activation. Account: code (unique in the organization), name, class, subtype, currency (for foreign bank accounts), *control* (posted only by Vento's own postings), *revalues* (foreign monetary item), required dimensions. Once an account has lines, its code, class and subtype never change.
- **Posting roles** (`ledger_posting_roles`): Vento posts to roles (`contract_liability`, `paystack_clearing`, `grni`, `wip_construction`, `wht_payable_federal` …), each mapped to an account, so renaming or renumbering needs no deploy.
- **Bank accounts get a child ledger account, parented by kind and currency**, never by *Show on letters*: `bank` + NGN → under 1100 *Bank: NGN accounts*; `bank` + foreign → under 1150 *Bank: foreign*; `gateway` → under 1180 *Paystack clearing*. Created when an account is added; on books start, every existing account gets one, archived accounts with receipts included. The Bank accounts page holds every company account (operating ones simply have *Show on letters* off).
- **Gateway accounts** (Q12; `collection_accounts.kind`, default `bank`, migration-safe): account number nullable for gateways only (the NUBAN, foreign-number and unique-number checks rewritten per kind); a check that a gateway is never *Show on letters*, is NGN and links to a Paystack connection, one per Paystack account (0087: a key change on the same Paystack account keeps the gateway). Gateways are left out of Record receipt's *Into account*, the refund payment's and the bill payment's *From account* lists; only Paystack writes to them.
- **Journal entry** (header): company, number `JE-0001` **per company** (Q16: a counter keyed by entity), **entry date** (`date`, decides the month), posted at, source type, source id, event, description, reverses (unique), reason, posted by, approval request (manual). **Lines:** account, debit or credit in NGN (exactly one above zero), currency, currency amount (signed), FX rate `numeric(18,6)` with source (`fx_rate_source`, reused) and date, dimensions (project, phase, subscription, contact, counterparty company, bank account), memo. JE numbers follow posting order, not date order (the catch-up posts old dates late); the list says "Numbered in the order posted".
- **NGN functional currency**: a check pins `entities.base_currency` to NGN for any company whose books start; starting books for another base currency is refused.
- **Guards, in the ledger's guards migration:** debits equal credits per entry at commit, at least two lines, every line in the header's company (composite keys); no UPDATE or DELETE on entries or lines; a reversal mirrors the original line for line; `unique (organization, source type, source id, event)`. **Lock and start-date triggers on the source tables** (receipts, refund payments, refunds, bills, bill payments, remittances, statement-line bank items, journal lines) read `books_settings` and refuse a date in a locked month or on or before the start date (openings excepted). Goods received have no lock trigger: their exception is the entry date (below).
- **Foreign lines:** NGN = currency amount × rate, rounded half up to the kobo; an entry whose rounded lines don't balance gets an explicit line to the `rounding` role. Revaluation lines carry currency amount 0.
- **System entries are reversed only through their source.** **Reverse journal** exists only for manual journals. Manual journals can't touch control accounts unless the maker has Accounting approve and gives a reason (still maker-checker).
- **Reports are worked out from lines**, never stored totals; sums use unbounded `numeric`. Lines are indexed (org, entity, account, entry date) and (org, entity, subscription).

### Sources and events (slice 2)
The posting key is (source type, source id, event). The built `LedgerPosting` gains `event`. The enum only grows.

| Source type | Event | Row it reads | Entry date |
|---|---|---|---|
| `receipt` | `recorded` | `receipts` (allocations as first written, 0054) | received on |
| `receipt` | `reversed` | `receipt_reversals` | Lagos day of its `created_at` |
| `receipt` | `reversed_covered` | same, original dated on or before the start | as above |
| `refund` | `due` | `refunds` (`received_ngn`, `kept_ngn`, `due_ngn`) | ending's `ended_on` |
| `refund_payment` | `paid` | `refund_payments` | paid on |
| `opening_position` | `imported` / `undone` | `receipts.kind = 'opening'` | the company's start date |
| `grn` | `received` / `reversed` / `reversed_covered` | `goods_receipts` (+ PO lines for phase), `reversed_at` | received on (or first open day) |
| `vendor_bill` | `recorded` / `voided` | `vendor_bills` | bill date / void day |
| `bill_payment` | `paid` | `bill_payments` + per-line WHT | paid on |
| `wht_remittance` | `paid` / `reversed` | `wht_remittances` (+ items) / `wht_remittance_reversals` | paid on / the approval's Lagos day |
| `paystack_transaction` | `fee` | `paystack_transactions` (once per transaction) | paid at (Lagos) |
| `paystack_settlement` | `settled` | `paystack_settlements` | settlement date |
| `unmatched_money` | `received` | `unmatched_money` (Paystack only) | paid at |
| `fx_revaluation` | `posted` | `fx_revaluations` + inputs | month-end |
| `opening_balance` | `posted` | approved opening journal | start date |
| `manual_journal` | `posted` / `reversed` | `journal_drafts` (approved) | date typed / reversal date |
| `bank_item` | `recorded` | `bank_statement_lines` | statement date |

Later: `drawdown`, `interest_accrual`, `loan_repayment`, `intercompany`, `revenue_recognition`, `cost_of_sales` (R3), `payroll`, `service_charge` (R4).

### Books settings, ledger start and opening balances (slice 3, Q1)
Per company, on **Accounting → Books settings**:
- **Ledger start date**: the last day before the books in Vento Real Estate begin. Default: the last day of the month before the company's first receipt with `kind = 'receipt'` (30 Nov 2026 for Victoria Gardens Dev. Ltd). Fixed once opening balances are sent for approval.
- **VAT on costs** (Q6): *Add to the cost (sells only land or buildings)*, the default, or *Claim back (has taxable sales)*.
- **Opening balances**: one journal dated the start date, typed or imported from the old trial balance (account code, project where the account needs one, amount). Four lines are **worked out** from Vento's records and can't be typed: **buyer money held** (2200, per subscription: opening positions plus receipts on or before the start, net of reversals and refunds, deposits and instalments at each receipt's NGN), **buyer charges held** (2210, the charge allocations the same way), **refunds payable** (2220, per refund still due) and **goods received not billed** (2120, per vendor and project: GRNs on or before the start). 1420 per project is typed from the old books; the control check compares only its movements since the start with Projects' actual cost since the start. The journal must balance; anything left on *Opening balance equity* shows on the close checklist until explained. **Send for approval** → *Post opening balances* (Owner by default).
- **Once sent**, receipts, reversals, GRNs and endings dated on or before the start date are refused ("Books for Victoria Gardens Dev. Ltd in Vento Real Estate start on 1 Dec 2026. Date it later, or ask your accountant to adjust the opening balances."), so the worked-out lines can't drift. `execute` works them out again and expires the request with "The opening balances changed since they were sent. Check them and send again." if they differ.
- **On approval** the books start: the catch-up posts every source dated after the start date, in date order, in batches (decision record 9), resumable; sources on or before it are recorded as **covered by opening balances** in `posting_links`, so the key stays idempotent. A per-company lock makes live postings (a `refund_due` in an ending, a receipt) wait for each batch. Before a company's books start, posting calls do nothing for it. Toast and banner: "Posting 214 records since 1 Dec 2026…".
- **Reversing something covered** (a receipt or GRN dated on or before the start, reversed after it) has no entry to mirror. It posts a **fresh entry** built from the source row at its original NGN, event `reversed_covered`, dated its own day, with no `reverses` link. It clears that subscription's (or vendor's) opening balance.
- **Adjusting openings** is another *Post opening balances* journal on the start date (approval again), allowed only while no month after the start is locked.

### Opening positions after the books start (M4)
A sales register import (0048) for a company whose books have started brings buyer money that is in neither the opening 2200 nor any posting. It **posts** as source `opening_position`, dated the start date: Dr 3200 Opening balance equity / Cr 2200 (and 2210 for charges) per subscription, in the import's transaction; the import's Undo posts the mirror (`undone`). The old books held that money already, so the accountant clears 3200 against wherever it sat (a manual journal), and the close checklist shows it until nil. Both the import and its Undo are **refused once any month after the start is locked**: "Victoria Gardens Dev. Ltd's books are locked through 31 Dec 2026. Record this money as receipts, or ask for December to be reopened." No separate approval: the import is Owner and Admin only and touches only 3200 and 2200, which the checklist watches.

### Postings (slices 2–14)
Golden-thread figures; NGN unless shown; every entry in the source's company.

| Event | Debit | Credit | Notes |
|---|---|---|---|
| Receipt, bank · RCT-0031 ₦29,750,000 | 1100-01 Bank: Wema ··6789 ₦29,750,000 | 2200 Buyer money held (SUB-0142) ₦25,500,000; 2210 Buyer charges held ₦4,250,000 | Split by schedule-row kind (charges to 2210, or 4110 when the charge's frozen income flag says so, Q5). Credit beyond the balance to 2200. Held cash posts the same. |
| Receipt, foreign · Chidi £12,600 at ₦1,960/£ | 1150-01 Bank: Access GBP £12,600 = ₦24,696,000 | 2200 £12,600 = ₦24,696,000 | 2200 is never revalued (non-monetary, IAS 21). |
| Receipt reversal | Mirror of the receipt's entry, at the original rate | | Dated its own day. Covered receipt: fresh entry (above). |
| Refund due · SUB-0098, ₦28,000,000 received, 15% kept | 2200 / 2210 split of `refunds.received_ngn` by allocation kind ₦28,000,000 | 2220 Refunds payable ₦23,800,000; 4100 Deductions kept ₦4,200,000 | From the refund row alone (0043, 0051), never the ledger balance, so an ending can't fail on drift; the control check catches drift. Foreign plan: `kept_ngn` and `due_ngn` at the refund's rate, the difference to 7100 realised FX. |
| Refund payment ₦10,000,000 | 2220 ₦10,000,000 | 1100-xx Bank ₦10,000,000 | Foreign: bank at the payment's NGN, 2220 at the refund's rate, difference to 7100. |
| Goods received · GRN-0003 1,200 bags × ₦9,800 | 1420 Property under development: construction (project, phase) ₦11,760,000 | 2120 Goods received not billed (BUA, project) ₦11,760,000 | Before VAT, at the PO rate. Reversal (`reversed_at`) posts the mirror on its day. |
| Bill · BUA for PO-0007, ₦19,600,000 + VAT ₦1,470,000 | 2120 ₦19,600,000; 1420 ₦1,470,000 (VAT added to cost) | 2100 Trade payables (BUA) ₦21,070,000 | *Claim back*: 1320 instead of 1420. Free lines debit their own account. Void posts the mirror. |
| Bill payment · BUA, WHT 2% supply of goods | 2100 ₦21,070,000 | 1100-xx Bank ₦20,678,000; 2310 WHT payable: NRS ₦392,000 | WHT from an individual or enterprise to 2315 (state). |
| WHT remittance · December to the NRS | 2310 per vendor: ₦392,000 (BUA), ₦500,000 (Lagos Roofing) | 1100-xx Bank ₦892,000 | Usually one per authority per month; another for payments recorded after it. A state's to 2315. Its reversal posts the mirror on the approval's day. |
| Paystack receipt · Adaeze ₦2,479,167 | 1180-01 Paystack clearing ₦2,479,167 | 2200 ₦2,479,167 | Buyer credited gross: what they meant to pay (the whole transfer, or the checkout's amount); the company bears Paystack's fee. Where Paystack passes its charges to the buyer, the extra is kept on the Paystack transaction and never credited; slice 13 posts it with the fee. Less than was asked goes to Unmatched money in (owner Q1, 30 Dec 2026). |
| Paystack fee | 6410 Payment processing fees (the verified `fees`) | 1180-01 | Once per transaction, however many receipts it became. Never from a fee table. *As built (slice 13):* the amount is the company's part of the fee (Paystack's fee less what the buyer paid towards it); the other way round when the buyer paid more than the fee. VAT included. Dated the first open day on or after the day paid; nothing for money covered by the opening balances. |
| Paystack receipt reversed, back to the queue (*as built, slice 13*: reason wrong sale, wrong amount or other; event `reversed_to_suspense`) | 2200 the receipt's amounts (and 2210 as the receipt split them) | 2290 Suspense | A receipt Paystack made: its lines with the gateway's credit moved to suspense, posted fresh (not a mirror). A matched receipt instead mirrors its entry, back into suspense (or 3200 when covered). The row reopens in Unmatched money in (decision 0093). |
| Matched Paystack receipt reversed, money gone (*as built, slice 13*: recalled by bank, recorded twice or AML review; event `reversed_to_gateway`) | 2200 (and 2210) | 1180-01 | The matched receipt's mirror with the suspense (or equity) credit moved to the gateway, posted fresh. Nothing goes back in the queue. |
| Paystack settlement | 1100-xx settlement bank, net | 1180-01 | One entry per settlement. |
| Unmatched Paystack money | 1180-01 | 2290 Suspense | Resolved receipt (with `receipts.unmatched_money_id`): Dr 2290 / Cr 2200. Nil at close. *As built (slice 13):* covered rows (paid on or before the books' start) post Dr 3200 opening balance equity instead (decision 0093, plan §13 Q1). |
| Bank item · charges | 6400 Bank charges and transfer duty | 1100-xx | Interest: Dr bank / Cr 4300. WHT the bank deducted: Dr 1310. |
| Revaluation · 31 Dec, £12,600 at ₦1,975 | 1150-01 ₦189,000 (currency amount 0) | 7110 FX unrealised ₦189,000 | Adjust to closing; monetary items only. |
| Opening position after start | 3200 Opening balance equity | 2200 / 2210 | Dated the start date. |

**No receivable for instalments in Release 1.** Booking receivables as instalments fall due grosses up both sides, changes no equity, and for cancellable contracts the right isn't unconditional. *Buyers who owe* stays a payments report from schedules, reconciled to nothing in the ledger by design.

**Revenue waits for handover** (Q3). Refund-on-cancellation terms (0051) mean no enforceable right to payment for work done (IFRS 15.35(c)), so revenue is recognised at handover. Release 1 posts no sales revenue and no cost of sales. R3 posts Dr 2200 / Cr 4010 and Dr 5010 / Cr 14xx at handover.

### Chart template (slice 2)
About 60 accounts (the advice note's list). On screen the names are plain; codes show in Accounting only.

| Range | Accounts (examples) |
|---|---|
| 1000s assets | 1010 Cash on hand · 1100 Bank: NGN accounts (children) · 1150 Bank: foreign (children, revalue) · 1180 Paystack clearing (children per gateway, control) · 1240 Prepayments · 1250 Advances to contractors · 1310 WHT receivable · 1320 Input VAT recoverable · 1410 Land held for development · 1420 Property under development: construction · 1430 … professional fees · 1440 … borrowing costs (R3) · 1450 … infrastructure · 1480 Completed property held for sale (R3) · 1610–1690 fixed assets · 1710 Due from related companies |
| 2000s liabilities | 2100 Trade payables (control) · 2110 Accrued expenses · 2120 Goods received not billed (control) · 2130 Retentions payable · 2200 Buyer money held (control) · 2210 Buyer charges held (control) · 2220 Refunds payable (control, revalues) · 2290 Suspense: unidentified money · 2310 WHT payable: NRS · 2315 WHT payable: state · 2320 Output VAT · 2330–2350 payroll (R4) · 2360–2370 CIT, levy, stamp duty · 2410–2420 construction loans and interest (R3) · 2430 Shareholder and director loans · 2510 Due to related companies |
| 3000s equity | 3010 Share capital · 3100 Retained earnings · 3200 Opening balance equity (should be nil) |
| 4000s income | 4010 Revenue: property (R3) · 4020 Revenue: land (R3) · 4100 Deductions kept on cancellation and default · 4110 Buyer charges earned (Q5) · 4200–4210 rent, service charge (R4) · 4300 Interest income |
| 5000s–8000s costs | 5010–5020 Cost of property and land sold (R3) · 6010 Salaries · 6100 Marketing · 6110 Commissions · 6200 Professional fees · 6300 Rent and office · 6400 Bank charges and transfer duty · 6410 Payment processing fees · 6500 Depreciation · 6900 Other admin · 7010 Interest expense · 7100 FX realised · 7110 FX unrealised · 7900 Rounding · 8010–8020 CIT and levy (R3) |

### Manual journals and bank items (slice 5, Q11)
- **New journal** (Accounting create): company, date, description, lines (account, debit or credit, required dimensions, memo; foreign lines need currency, rate, source and date). "Debits ₦1,250,000.00 · Credits ₦1,250,000.00 · Balanced". A draft (its own table) until **Send for approval** → *Post a manual journal*. On the last approval it posts with the next `JE` number; `execute` re-checks the month is open and every account still active.
- **Reverse journal** on a posted manual journal: reason and date (today) → the same approval → a mirror entry.
- **Record bank item** (Accounting create), only from an imported statement line: *Bank charges*, *Interest received*, *WHT deducted by the bank*, amount and date from the line. Posts at once with no approval (Q11): the statement is the evidence, and only those three templates exist. The line becomes matched.
- **Intercompany** (Q14): lines on 1710 or 2510 require the counterparty company. **Between companies** (with `finance.intercompany`) shows each pair: "Vento Homes Ltd: due from Victoria Gardens ₦570,000,000 · Victoria Gardens: due to Vento Homes ₦570,000,000 · Agrees", or "Differs by ₦2,500,000". Mirrored entries and eliminations are R3.

### Month locking (slice 6, Q4)
- **Lock through** a date per company ("Locked through 31 Oct 2026"), by month-end. Accounting edit; no approval (locking only restricts). From All companies, **Lock November** locks each company the member can.
- **Close checklist**, computed, each item linking to its screen; items without a built source are left out: (1) no cash held for AML review dated in the month; (2) unmatched money queue empty, suspense nil; (3) Paystack clearing equals unsettled transactions; (4) each bank account agrees with its last statement; (5) goods received over 60 days with no bill; (6) WHT for the month ready to remit; (7) revaluation run at month-end; (8) control accounts equal sub-ledgers (2200 per subscription vs payments' received; 2220 vs refunds due; 2100 vs open bills; 2120 vs unbilled goods; 1420's goods-received movements per project vs Projects' actual cost since the start); (9) opening balance equity nil; (10) companies' pairs agree. Open items don't block: **Lock with N open items** asks for a reason.
- **Reopen** back to a chosen month (later months reopen with it): reason → *Reopen a month*.
- **Refused at the source**, by service (`ledger.assertOpen(tx, companyId, date)`) and by trigger: receipts, reversals, refund payments, endings (Sales' `applyEnding`, and any approval's `execute` that would date a posting in a now-locked month: the request expires with the locked message), bills, payments, remittances, journals, bank items, opening-position imports. Copy: "October 2026 is locked for Victoria Gardens Dev. Ltd. Date it in November or ask for October to be reopened." Input stays.
- **Goods received are the one exception** (Q4): a GRN dated in a locked month (saved offline on site) posts on the first open day with the memo "Received 30 Nov · posted 1 Dec because November is locked", and shows on that month's checklist. Site staff are never blocked by the books.
- **Year end posts nothing.** Retained earnings are worked out in the report.

### FX rates and revaluation (slice 7, Q9)
- **FX rates** (Accounting): currency (USD, GBP, EUR), date, rate to NGN, source (`cbn_official`, `bank`, `manual`), entered by. Manual entry. A rate can be corrected until a posting or revaluation used it.
- **Record receipt** pre-fills the CBN rate for the received-on date (or the last before it, labelled "CBN · Fri 8 Jan 2027"); a typed rate shows "Edited" and "differs from CBN by 2.1%" (the payments spec's promise). Why? stays optional, saved in the note (as built).
- **Revalue at month-end** (Accounting create), per company: each *revalues* account with a foreign balance: currency balance, carrying NGN, closing rate with source and date, new NGN, difference. **Post revaluation** posts to 7110 in one entry with every input stored. A second run for the same date posts only what changed. "Add the GBP closing rate for 31 Dec 2026 first."
- **Never revalued:** 2200, inventory, advances, prepayments, equity. **Realised** FX only on settlement: foreign refunds in R1.

### Bills (slice 8, Q6–Q8)
- **Vendor tax details**, columns on the existing `vendor_profiles` (Finance edit): resident in Nigeria (default yes), state of residence (state WHT), small business (ticked by the accountant, the rule shown; since decision 0083 *Declared a small company* with its date, companies only, see slice 9). Payee kind comes from `contacts.kind`: a *company* deducts to the NRS; an *individual* (a business name is an individual with a trading name) to the state IRS. A company's TIN stays on the contact. **An individual's TIN is their NIN** (NTAA 2025), so it is stored through `apps/api/src/pii/` like ID numbers (ciphertext, hash, last 4), is removable personal data under the NDPA once tax retention ends, and shows as last 4 on screens, credit notes and the schedule export unless Q17 amends 0041.
- **New bill** (Finance create): company, vendor, invoice number (unique per vendor in the company: "BUA-INV-55821 from BUA Distributors Ltd is already recorded as BILL-0012."), bill date, due date (bill date + 30 days), lines, the invoice attached. Numbered `BILL-0001` per company.
  - **From a PO** (main path): lines fill with what's received and not yet billed, at the PO rate. More than that is refused ("Only 800 bags are received and not billed on PO-0007."); a different price shows in amber and on the approval ("₦9,900 a bag · PO says ₦9,800"); VAT at the bill date that differs from the PO's shows ("VAT on the PO was ₦1,470,000.00").
  - **Free lines**: description, *Project cost* (project and phase) or an expense account, amount.
  - Each line has a **WHT category** pre-filled from the vendor: contractor → *Building construction*; vendor → *Supply of goods*; `plant_hire` trade → *Rent or hire*; otherwise none until picked. The list: Building construction, Other construction, Supply of goods, Professional services, Rent or hire, Interest, Brokerage, Directors' fees, None. **VAT** 7.5% of the line from the rule on the bill date when the vendor is VAT registered (editable to 0).
  - **Send for approval** → *Approve a bill*. Statuses `draft → waiting → approved → part_paid → paid`, or `void` (before any payment, with a reason; posts the mirror).
- **Bills to pay** (Finance view): chips *To pay*, *Waiting for approval*, *Paid*; due and overdue worked out on read.

### Bill payments with WHT (slice 9, Q7)
**Record payment** (Finance create) on an approved or part-paid bill: **amount of the bill to settle** (all of what's left by default), paid on (today), from account (the company's NGN bank accounts, gateways left out), reference. WHT per line on the before-VAT part being settled (pro rata; the payment that settles the rest takes exactly what's left of each line), at the rule for the line's category and the vendor's residency **in force on the payment date**; doubled without a TIN; none for a *None* line. The sheet reads "WHT 2% · building construction: ₦500,000.00 kept back to the NRS" with the footer "Pay ₦26,375,000.00 from the bank" and the button **Pay ₦26,375,000.00**; the toast "BILL-0002 paid · ₦500,000.00 WHT kept back for the NRS". No second approval: the bill's approval is the control, and the payment records what the bank already paid (Q8). A missing rule refuses, never 0%.

**The two small-company exemptions (amended by decision 0083, 29 Dec 2026).** Both need the vendor's TIN or tax ID on file; each payment keeps what it used.
- **The paying company:** *Small company for WHT* on its Books settings, ticked by the accountant (Accounting edit). No WHT while the company's payments to that vendor in the paid-on month, counted before VAT (None lines count too; reversed payments left out), stay within `wht.small_business_monthly_limit`. The payment that crosses it carries WHT in full, and so do later ones that month. (This replaces the slice 8 reading, a *small business* tick on the vendor with the month's bills.)
- **The vendor:** *Declared a small company* with the day it declared, on the vendor's tax details (companies only). From 1 Jan 2027, `wht.small_supplier_multiplier` is 0, so a payment dated on or after the declaration has no WHT.

**Who receives it (0083):** a resident company's WHT goes to the NRS (2310), a resident individual's to their state of residence's IRS (2315), and a non-resident's, company or person, to the NRS.

**A wrong payment is reversed, never edited** (decision 0084): ⋯ **Reverse payment** with a reason goes for approval (*Reverse a bill payment*, Finance or Owner by default; not the asker, not whoever recorded it); on approval the mirror posts that day and the bill is back to *Approved* or *Part paid*.

The toast reads "BILL-0001 paid · ₦392,000.00 WHT kept back for the NRS", and with `finance.tax` (slice 10) adds the remittance due date: "BILL-0001 paid · ₦392,000.00 WHT kept back for the NRS, due 21 Jan 2027" (left out when no due-date rule applies; a payment is never refused for it). **Spent this month** on the overview reads bill payments from the ledger. Built in Finance slice 9 (29 Dec 2026; [plan](../plans/finance-slice-9.md)).

### Taxes, remittance and credit notes (slice 10)
Built in Finance slice 10 (30 Dec 2026; [plan](../plans/finance-slice-10.md); decisions [0085](../decisions/0085-wht-is-remitted-per-company-authority-and-month-and-a-remitted-payment-is-never-reversed.md) and [0086](../decisions/0086-a-wht-remittance-is-corrected-only-by-an-approved-reversal-that-cancels-its-credit-notes.md)).
- **Taxes** (`/finance/taxes`, Finance view, `finance.tax`; a Finance tab after Bills, hidden for members limited to projects; ⌘K **Go to Taxes**, and **Record WHT remittance** for Finance create): per company and month, one card per **WHT period** (company × authority, NRS or one state's IRS × the calendar month of the payments' paid-on day): "WHT to NRS · ₦892,000.00 · 2 payments · 2 vendors" with the due badge ("Due 21 Jan 2027", amber "Due in 5 days", rose "3 days overdue", emerald "Remitted 15 Jan 2027" or "Remitted 4 days late"). It opens on the earliest month with WHT left. *Earlier months to remit* chips ("November 2026 · ₦300,000.00 · overdue"), **Show payments** (paid on, bill, vendor and TIN, category and rate per line, base, WHT, credit note; chips *All*, *Left to remit*, *Remitted*), ⋯ **Export schedule**, and each remittance under its card with its credit notes. VAT is left out until a source credits output VAT (R4); CIT and PAYE with R3 and R4.
- **Due date** from the rule in force on the first day of the month after the period (`wht.remittance_day_federal` for the NRS, `wht.remittance_day_state` for states, one NG-wide day, Q15), clamped to the month's end; weekends and holidays don't move it. Unverified rules show "Due dates aren't confirmed by an accountant yet."; a missing rule shows "No due-date rule for state WHT in January 2027. Ask Vento Real Estate support." and leaves **Record remittance** on.
- **Record remittance** (Finance create; no approval, Q8): the sheet "Remit WHT to the NRS" shows the figure first ("₦892,000.00 from 2 payments to 2 vendors", "Payments up to 15 Jan 2027 · due 21 Jan 2027", worked out again for the day picked), then *Paid on* (today; not after today, not before the period's first day, open and after the books' start; the period's own month may be locked), *From account* (the company's NGN bank accounts with their balance; over it is amber and allowed), the "NRS receipt reference" (required, up to 60 characters) and an optional note → **Record ₦892,000.00 remittance** → "December WHT to the NRS recorded · ₦892,000.00 · 2 credit notes ready" with **Email credit notes**. The amount is never typed: a remittance covers every live payment of the period with WHT not on another live remittance and paid on or before its day (Q2). A payment recorded later is left to remit ("1 of 4 payments left to remit" · "1 payment recorded after the remittance of 15 Jan 2027") and the next remittance on the period covers it. Refused while a payment reversal it would cover waits ("A reversal of the 12 Dec 2026 payment on BILL-0002 is waiting for approval. Decide it before remitting December's WHT." with **See the request**), when nothing is left, or when the figure moved since the sheet opened (stale, with the new figure); a repeated request records once. Finance's Home lists "Remit December WHT · ₦892,000.00 to the NRS" from 7 days before the due date with **Record remittance**.
- **WHT credit note** `WHT-CN-0001` per company, one per covered payment, **issued at remittance** (0085) from a frozen snapshot, so it always names the authority, the day and the reference; never for tax not yet remitted. The PDF uses the receipt's brand band (logo or name, RC, TIN, address): vendor and TIN (last 4 for an individual, Q17; a company's in full while its TIN on file ends the same), the transaction, "Gross amount (before VAT)", a rate line per category ("2% · supply of goods", "4% · building construction · no TIN, doubled"), "Tax withheld", "Paid to Nigeria Revenue Service" with the day, "Receipt reference", the period, "Prepared by", and "This note records tax deducted from the payment above and remitted to the Nigeria Revenue Service. The official credit is in the authority's records under your TIN." Vento Real Estate records the tax; it doesn't issue the official credit or file with the authority.
- **Download** (Finance view) on each note in **Show credit notes** and on the bill's *Credit note* step: a 5-minute signed link, audited. **Email credit notes** (Finance create) queues the remittance's notes (0064): one email per vendor with their notes attached (10 to an email), from the company's name in its branding, "Withholding tax credit notes from Victoria Gardens Dev. Ltd · December 2026"; "Sending 2…" until "2 credit notes emailed". A vendor with no email address is *No email address* with **Add email** and **Email the rest**; a failure is retried (5 tries) and shows **Email again**; a note is emailed at most 3 times a Lagos day ("WHT-CN-0001 was emailed 3 times today. Try again tomorrow."). Email goes through `Mailer`, so it reaches vendors once a provider transport lands.
- **Export schedule** (Finance export; owner Q4: **CSV until slice 15** adds an `.xlsx` writer): `wht-schedule-nrs-2026-12.csv` (`-ogun-` for a state), a header block (company, company TIN, authority, period, generated) and one row per WHT line: vendor, vendor TIN, payment date, bill, invoice, category, base, rate %, WHT, remitted on, reference, credit note. Plain numbers; up to 50,000 lines; audited without amounts.
- **A remitted payment is never reversed** (0085, Q1): the bill's ⋯ **Reverse payment** is off with "Its ₦392,000.00 WHT was remitted to the NRS on 15 Jan 2027 (ref NRS-WHT-2027-01-0048817) and WHT-CN-0001 was issued, so this payment can't be reversed. If the remittance is wrong, reverse the remittance first." The service, the approval's re-check and a trigger refuse it, with or without `finance.tax`.
- **Reverse remittance** (Finance edit, 0086, Q3): ⋯ on the remittance → "Reverse the 15 Jan 2027 remittance?" with three lines ("Nothing changes until someone else approves.", "Then ₦892,000.00 goes back on WHT owed to the NRS and JE-0240 is reversed that day.", which credit notes are cancelled and whether their vendors are told), the approval chain, **Reason** → **Send for approval** → *Reverse a WHT remittance*. On approval the mirror posts that Lagos day, its payments are to remit again, its credit notes are cancelled (re-rendered once as `WHT-CN-0001-cancelled.pdf`, the original kept) and each vendor whose note was emailed gets one short cancellation email. Toast "December WHT to the NRS reversed · JE-0251 reverses JE-0240 · 2 credit notes cancelled".
- **Elsewhere:** the overview's **Taxes due next**; the bill page's steps *5 WHT remitted* ("To remit by 21 Jan 2027" while not) and *6 Credit note*, and *After payment*'s "Remit to NRS · due 21 Jan 2027" with **Open Taxes**, then "Remitted 15 Jan 2027 · ref …" with **Download**; Month locking's *WHT ready to remit* and *WHT payable* (close checklist items 6 and 8). Archiving a company with WHT to remit, or with a remittance reversal waiting, is refused with words that point to Taxes or Approvals.

### Paystack (slices 11–13, from payments slice 7; Q12)
Built in Finance slice 11 (30 Dec 2026; [plan](../plans/finance-slice-11.md); decisions [0087](../decisions/0087-a-paystack-connection-is-tested-before-approval-and-a-key-change-keeps-its-account.md) and [0088](../decisions/0088-virtual-accounts-are-worked-out-from-open-sales-and-shown-only-while-they-can-receive-money.md)): connecting, the webhook store and virtual accounts. Receipts, fees and settlements are slices 12–13.
- **Connect** per company in *Settings → Integrations → Paystack*: the secret key only (owner Q2, 30 Dec 2026: Vento Real Estate calls Paystack from the server, so the public key isn't asked for), the settlement account (the company's NGN bank accounts), **Test connection** (test or live told by the key's prefix; *as built*, the key is checked with Paystack before anything is stored, and live keys are taken only where `PAYSTACK_LIVE_KEYS` is on, 0087). The key goes encrypted onto a **pending** `paystack_connections` row in the integration-secrets store (decision record 6: envelope crypto under the organization's data key, its own additional-data domain, its own opener, `redact()` coverage, rotation); the approval payload never holds them. **Send for approval** → *Connect Paystack*; the row goes live only in `execute`. Changing keys or the settlement account is the same approval. **Disconnect** stops new virtual accounts and links; webhooks keep being recorded. The paystack skill now says per-company keys (owner, 23 Dec 2026).
- **Webhook address** shown to paste into Paystack: `POST /api/webhooks/paystack/:accountRef` (*as built*, 0087: the Paystack account's lineage, so a key change on the same account keeps the address; every key of the lineage is tried), a Hono route outside oRPC like `/p/` and `/apply/` (0044, 0046): raw body read before parsing, `bodyLimit`, the public rate limiter, the organization from the connection (never input), HMAC-SHA512 with that connection's decrypted secret, timing-safe compare. Devops routes `/api/webhooks/*` in production (0009 names only `/rpc` and `/api/auth`). A route test covers bad signature → 401, nothing stored. Slice 11 stores verified events and processes nothing; slice 12 turns them into receipts.
- **On approval:** the gateway account *Paystack · Victoria Gardens Dev. Ltd*; virtual accounts for buyers with a live subscription in the company (in batches) and for new buyers at their first subscription (*as built*, 0088: every buyer with an `offered` or `active` naira sale in the company, assigned by `finance paystack-sweep` each minute and a first run right after the approval). `paymentInstructions` lists the virtual account first, on **new** letters, reminders and statements only (issued letters are frozen, 0037), and only while it can receive money (active, on the company's live Paystack account, live mode where live keys are on). A brand-new buyer's first letter of offer shows the company's accounts; the virtual account appears from the next document (owner Q3, 30 Dec 2026: the letter is frozen in the sale's own transaction, before Paystack can be asked). The approver confirms buyers were told (owner Q1), and documents carry "Paystack, our payment processor, holds your name, email and phone to run this account." Where Paystack requires BVN validation for the company's category, no virtual accounts: payment links only, and a BVN never enters Vento Real Estate. Creating Paystack customers shares name, email and phone with a processor; the privacy notice says so.
- **Receipts** (slice 12): the webhook stores the event (unique on provider, reference, event), returns 200, and verifies in-process right after (**Verify transaction**: status, amount, currency NGN, reference), with a per-minute sweep as the backstop. A typed `paystack_transactions` row (reference, amount, fee, paid at, settlement) is written; money to a virtual account is allocated across that buyer's live subscriptions in that company, oldest due first, as **one receipt per subscription reached** sharing the reference; beyond every balance, credit on the last one. A **card payment link** (statement, reminder, portal **Pay now**) carries the subscription. *As built* (Finance slice 12, 31 Dec 2026; [plan](../plans/finance-slice-12.md)): settled once per reference ([0089](../decisions/0089-paystack-money-is-settled-once-per-transaction-reference-into-receipts-or-the-queue.md)): the webhook, the pay page's return, the sweep and **Check for a missed transfer** all go through one `paystack_transactions` row; a card payment link per sale ([0090](../decisions/0090-a-card-payment-link-is-a-per-sale-public-page-that-starts-a-paystack-checkout-with-our-own-reference.md)) on new statements, reminders and the sale page (**Copy payment link**), at least ₦100.00 and at most the sale's balance; test-mode money is never receipted where live keys are on (production); the portal's **Pay now** comes with the portal (Q3). The queue is filled and shown read-only; resolving it is slice 13.
- **Into the queue, never guessed:** unknown virtual account, currency not NGN, missing metadata, a subscription that no longer takes receipts, a date in a locked month or on or before the company's start date. It still posts (Dr clearing / Cr suspense) once the books have started.
- **Fees and settlements** (slice 13): the fee posts once per transaction. A daily pull (06:00 Lagos) posts each settlement; one whose transactions don't add up, or that names an unknown one, is flagged on the Paystack card and the checklist. Chargebacks and Paystack refunds are out of scope; a disputed payment is reversed as a normal receipt reversal. *As built (slice 13):* the company's part of the fee, Paystack's fee less what the buyer paid towards it, to 6410 VAT included (decision 0092); the settlement posts what Paystack paid and the difference stays on clearing, never plugged; unknown references are verified first (0092). The pull runs hourly and reads each account once a day from 06:00 Lagos. Foreign-currency Paystack money stays unposted and is closed as *Refunded in Paystack* with a note: Paystack's documented settlement fields carry no rate, so the 30 Dec 2026 choice to post it at Paystack's settlement rate waits until staging shows how Paystack settles non-naira payments (owner, slice 13 plan §13 Q5).
- Duplicate or out-of-order events are no-ops or wait for their pair. Kobo converts with the decimal library only.

### Bank statement import and matching (slice 14, from payments slice 8)
- **Import statement** on a bank account (Finance create): CSV or Excel through the shared import steps as an `import_jobs` kind `bank_statement` (0033); the column map (date, narration, credit, debit or signed amount, balance, reference) remembered per account. Lines already imported (same date, amount, narration and balance) are skipped.
- **Exact-match rules, credits only:** (1) a receipt already in this account for the same amount within 3 days (and the same reference when there is one) → *Already recorded · RCT-0031*, linked, nothing posts; (2) with slice 13, a Paystack settlement for the same amount within 2 days → linked; (3) the narration has a SUB number of this company and the amount equals what's due or overdue on it → *Exact · SUB-0142*, a new receipt on confirm. A SUB number with a different amount is *Check*, confirmed one by one.
- **Confirm all exact matches** (count and total) records or links them, each receipt in its own transaction, emailed as usual.
- **Everything else** goes to **Unmatched money in** (Q13): **Find buyer** → subscription → allocation preview → **Match and issue receipt**; **Not buyer money** → *Record bank item* or *Leave for later*. Debits aren't matched in R1. *As built (slice 13, Paystack rows):* **Match and issue receipt** and **Leave for later** ship; **Not buyer money → Record bank item** moved to slice 14 with statement lines, one design for both (owner, slice 13 plan §13 Q4); until then non-buyer Paystack money is cleared with a manual journal and a note on the row.
- **Balance check** (with slice 4): statement closing balance vs ledger balance that day: "Agrees" or "Differs by ₦45,000.00", with unmatched lines.
- **AI matching** is a later add-on (`ai.payment_matching`, J-AI-02), suggest-only, never confirmed without a person.

### Statements (slice 15, Q3, Q4)
- **Trial balance** (slice 4): per company, as at a date, opening, movement and closing per account, drill-down to each entry's source.
- **Profit and loss**: the plain page behind the overview (Finance view) and the accountant's statement (Accounting view adds codes and drill-down); per company or All companies; month, year to date, last year. In R1: **Income** (deductions kept, interest, charges earned if Q5), **Costs** (overheads, bank and Paystack fees, FX), **Result**, under a panel: "Sales count as income when units are handed over. Until then, buyers' money is held for them and building costs stay in the project." with **Buyer money held** and **Spent on projects so far** from 2200 and 14xx.
- **Balance sheet** (Accounting): per company as at a date; retained earnings worked out.
- **All companies** is a plain sum labelled "Not consolidated: amounts between companies are included." An unlocked month shows "November isn't locked yet. Figures can still change." Exports: Excel, CSV, PDF on the letterhead.

### Construction finance is R3 (J-FIN-07)
Drawdowns wait for Release 3 because their accounting only works on top of what Release 1 builds: interest is capitalised into a project under IAS 23 only while it's actively being built, which needs locked months, a trusted 1420 per project and the accountant's judgement on suspensions; the release plan puts facilities in R3; and pilot developers have few facilities, which can be recorded meanwhile as manual journals on 2410 and 2420 with a memo. The target shape:
- **Facility** per company: lender, limit, rate, day count, tenor, project, security; drawn, available.
- **Record drawdown** (amount, value date, purpose and phase, bank reference): Dr 1100-xx Bank (or Dr 2100 when the bank pays the contractor) / Cr 2410 Construction loans (facility).
- **Monthly interest accrual**, inputs stored: ₦500,000,000 × 24% × 31/365 = ₦10,191,780.82, Dr 1440 Borrowing costs (project, facility) while active; Dr 7010 when suspended or substantially complete / Cr 2420 Interest payable.
- **Repayment**: Dr 2410 (principal) and 2420 (interest) / Cr bank. Arrangement fees: effective interest into 1440 (Q20). Headroom on the overview and the MD's home.

## Statutory rules (versioned data, never constants)
Rows in `statutory_rules` (platform configuration, 0005, 0015), `verified_at` null until the owner's accountant confirms them (Q15); changed only by migration until the Statutory rules screen exists. Codes are appended to `STATUTORY_CODES`; dimensions sit in the code (`wht.building_construction.resident`), which the format check and no-overlap guard accept; `value numeric(18,4)` holds naira limits. New units in `STATUTORY_UNITS` and the `statutory_unit` enum: **`multiplier`, `day_of_month`, `years`**. Jurisdiction stays `NG` (its check is `^[A-Z]{2}$`), so state WHT uses one NG-wide due day. VAT treatment by supply is a new platform list, `vat_supply_treatments`, with the same no-overlap, fixed-value and no-truncate guards. Calculations read the rule on the transaction's own date (bill date for VAT, payment date for WHT). Checked 23 Dec 2026.

| Code | Value | Applies to | From | Source | Status |
|---|---|---|---|---|---|
| `vat.standard_rate` (exists) | 7.5% | Taxable supply before VAT | 1 Jan 2026 | Nigeria Tax Act 2025 (NTA), Ch. 6 | Unverified |
| VAT treatment: land or building, incl. an interest in it | exempt | Sale of plots and units | 1 Jan 2026 | NTA 2025 s.186(1)(l) | High for sales; rent needs confirmation |
| VAT treatment: construction, architects', engineers', valuers' services | standard | Bills for that work | 1 Jan 2026 | NTA 2025, commentary | Medium |
| `vat.input_claim_years` | 5 years | Input VAT on taxable supplies only | 1 Jan 2026 | NTA 2025 s.156; NRS Circular 2026/05 | High |
| `vat.return_due_day` | 21 | Monthly VAT return | 1 Jan 2026 | NTAA 2025 s.22 | **Needs confirmation** |
| `wht.building_construction.resident` / `.non_resident` | 2% / 5% | Buildings, roads, bridges, power plants, before VAT | 1 Jan 2025 | Deduction of Tax at Source (Withholding) Regulations 2024, First Schedule | High |
| `wht.other_construction.*` | 5% / 10% | Other construction and related services | 1 Jan 2025 | same | High |
| `wht.supply_goods.*` | 2% / 5% | Goods not made by the supplier | 1 Jan 2025 | same | High |
| `wht.professional_services.*` | 5% / 10% | Consultancy, technical, management, professional, commission | 1 Jan 2025 | same | High |
| `wht.brokerage.resident` | 5% | Brokerage | 1 Jan 2025 | same | High |
| `wht.directors_fees.*` | 15% / 20% | Directors' fees | 1 Jan 2025 | same | High |
| `wht.rent.resident` | 10% | Rent, hire, lease | 1 Jan 2025 | same | **Needs confirmation** |
| `wht.interest.resident` | 10% | Interest not paid to a Nigerian bank by direct debit | 1 Jan 2025 | same | **Needs confirmation** |
| `wht.no_tin_multiplier` | 2× | Payee without a TIN | 1 Jan 2025 | same | High |
| `wht.small_business_monthly_limit` | ₦2,000,000 | A small paying company's month of payments to one vendor with a TIN (0083; the code keeps its name) | 1 Jan 2025, ends 1 Jan 2027 | same | **Needs confirmation** (0083 reads it as the paying company's; plan §12) |
| `wht.small_business_monthly_limit` | ₦8,000,000 | The same, from the 2026 Regulations | 1 Jan 2027 | Deduction of Tax at Source (Withholding) Regulations 2026 (signed 30 Nov 2026), as announced by the Federal Ministry of Finance | **Unverified**: needs confirmation against the gazette |
| `wht.small_supplier_multiplier` | 1× | WHT on payments to a vendor that declared itself a small company, with a TIN (no such exemption in the 2024 Regulations) | 1 Jan 2025, ends 1 Jan 2027 | 2024 Regulations | **Needs confirmation** |
| `wht.small_supplier_multiplier` | 0× | The same: exempt from the 2026 Regulations | 1 Jan 2027 | 2026 Regulations, Ministry release | **Unverified**: needs confirmation against the gazette and the declaration's form |
| `wht.small_business_turnover_limit` | ₦25,000,000 | A small company's yearly turnover (the accountant decides; Vento Real Estate never works it out, 0083) | 1 Jan 2025 | same (CITA) | **Needs confirmation** (NTA ₦100m?) |
| `wht.remittance_day_federal` | 21 (`day_of_month`) | WHT from companies and non-residents, to the NRS | 1 Jan 2025 | 2024 WHT Regulations (by the 21st of the month after deduction), continued under the NTAA 2025 | **Unverified** (seeded in slice 10): needs the accountant to confirm the 2026 Regulations keep it |
| `wht.remittance_day_state` | 30 (`day_of_month`) | WHT from resident individuals, to state IRSs (one NG-wide day) | 1 Jan 2025 | Spec Q15 | **Unverified** (seeded in slice 10): states may differ, and one reform guide lists the 21st |
| Continuation of the 2024 WHT Regulations under the NTA/NTAA | – | All `wht.*` | 1 Jan 2026 | NTAA savings provisions | **Needs confirmation** |
| The 18 rate rows and `wht.no_tin_multiplier` in 2027 | as above | Run on, open-ended, into the 2026 Regulations (the Minister said building construction by resident contractors stays 2%) | 1 Jan 2027 | 2026 Regulations, Ministry statement | **Unverified** for 2027 (slice 9 plan Q2) |
| `stamp_duty.electronic_transfer` / `_threshold` | ₦50 / ₦10,000 | Each transfer of ₦10,000 or more, borne by the sender | 1 Jan 2026 | NTA 2025 | High; a bank item |
| `stamp_duty.conveyance` | not seeded | Deed of assignment, borne by the buyer | 1 Jan 2026 | NTA 2025 schedule | **Needs confirmation**; a document requirement in R1 |
| `cit.*`, `development_levy.rate` | 30%; ₦100m / ₦250m; 4% | Company tax schedules | 1 Jan 2026 | NTA 2025; NRS Circular 2026/01 | High; R3, not seeded |
| `aml.cash_limit_*` (exist) | ₦5m / ₦10m | Large cash | 12 May 2022 | MLPPA 2022 s.2(1) | As recorded |

State land use charge, consent and registration fees and Lagos levies are bills to land held (1410), not rates. A "development levy" charged to buyers is a payment-plan charge (Q5).

### Sources (checked 23 Dec 2026)
- NTA 2025 s.186 exempt supplies: https://www.lawglobalhub.com/?p=84879
- VAT under NTA 2025 (s.146, s.156, deadlines): https://www.legal500.com/intelligence/nigeria/tax/examination-of-the-value-added-tax-provisions-under-the-nigeria-tax-act-2025
- NRS Information Circular 2026/05 (VAT), KPMG 7 Oct 2026: https://kpmg.com/ng/en/insights/2026/10/nigerias-vat-reset.html
- NRS Information Circular 2026/01 (CIT, development levy): https://kpmg.com/us/en/taxnewsflash/news/2026/10/nigeria-corporate-income-tax-15-percent-minimum-tax.html
- Land, buildings and rent VAT (Oyedele, Feb 2026): https://www.thisdaylive.com/2026/02/16/nigeria-tax-act-2025-setting-the-record-straight-on-housing-vat-and-the-25-tax-claim/
- WHT Regulations 2024 rates: https://www.aluko-oyebode.com/insights/deduction-of-tax-at-source-regulations-2024/ and https://www.pwc.com/ng/en/assets/pdf/highlights-of-the-deduction-at-source-regulations-2024.pdf
- WHT exemptions, small business, deadlines: https://stransact.com/insights/comprehensive-review-deduction-of-tax-at-source-withholding-regulations-2024
- Transitional provisions: https://www.forvismazars.com/ng/en/insights/local-publications/local-insights/nigeria-tax-reforms-2026
- WHT Regulations 2026 (signed 30 Nov 2026, in force 1 Jan 2027; added 29 Dec 2026 with decision 0083, not yet read in the gazette): Federal Ministry of Finance release https://www.finance.gov.ng/post?slug=FEDERAL+GOVERNMENT+APPROVES ; the rest in the [slice 9 plan](../plans/finance-slice-9.md) *Sources*
- Stamp duty on transfers moved to the sender: https://www.channelstv.com/2025/12/31/banks-to-effect-%E2%82%A650-stamp-duty-on-transfers-above-%E2%82%A610k-from-january-1/
- PwC Tax Summaries, other taxes and corporate income (reviewed 29 May 2026): https://taxsummaries.pwc.com/nigeria/corporate/other-taxes and https://taxsummaries.pwc.com/nigeria/corporate/taxes-on-corporate-income
- IFRS 15 (paras 35–37, 60–65, 91–94), IAS 2, IAS 21 (para 23), IAS 23 (paras 6, 12, 20, 22), IFRS 9: standards as issued by the IASB, adopted in Nigeria through the FRC; cited from the standards, not re-fetched.

## Permissions
A new **Accounting** permission module (Q10): `accounting` is added to the `permission_module` enum (shared by `role_permissions` and `approval_rules`), `MODULE_LABELS` and the default-roles tests. A migration gives the Owner, Admin and Finance system roles full Accounting in every organization; custom roles start at none; Viewer none. Accounting above View requires two-step, like Finance. Accounting is **company-level**: a member limited to projects (0030) sees nothing there, since entries, the trial balance and statements are per company. Missing permission answers **FORBIDDEN** with the "Only … can" refusal; **not found** only when the feature isn't available or the record is another company's or organization's.

| Action | Needs | Default roles |
|---|---|---|
| Overview, Buyers who owe, Bills to pay, Profit and loss (plain), Taxes | `finance.view` | Owner, Admin, Finance, Viewer |
| Create a bill, record a bill payment or remittance, import a statement, resolve unmatched money | `finance.create` | Owner, Admin, Finance |
| Edit vendor tax details; void a bill; ask to reverse a bill payment or a WHT remittance; ask to connect Paystack | `finance.edit` | Owner, Admin, Finance |
| Export the WHT schedule | `finance.export` | Owner, Admin, Finance |
| Approve a bill | `finance.approve`, in the rule, not the maker | Owner, Admin, Finance |
| Approve voiding an approved bill (decision 0082) | `finance.approve`, in the rule, not whoever asked | Owner, Admin, Finance |
| See Accounting (journals, chart, trial balance, balance sheet, FX rates, between companies, books settings) | `accounting.view`, company-level | Owner, Admin, Finance |
| Draft a journal, record a bank item, run revaluation, add FX rates | `accounting.create` | Owner, Admin, Finance |
| Edit the chart, books settings and opening draft; lock months | `accounting.edit` | Owner, Admin, Finance |
| Approve journals, opening balances, reopening; post to a control account as maker, with a reason | `accounting.approve`, not the maker | Owner, Admin, Finance |
| Export statements, trial balance, ledgers | `accounting.export` | Owner, Admin, Finance |

## Approvals
Registered with the engine (0024, 0026). All refuse with no rule (money or the books). A migration writes the default rules for existing organizations, as 0017 did.
| Key | Label | Module · feature | Amount | Nobody else can approve (Q18) | Default rule | Slice |
|---|---|---|---|---|---|---|
| `finance.opening_balances.post` | Post opening balances | `accounting` · `finance.ledger` | Total debits, ₦ | `sole_owner` | Owner | 3 |
| `finance.journal.post` | Post a manual journal (and its reversal) | `accounting` · `finance.ledger` | Total debits, ₦ | `refuse` | Finance or Owner | 5 |
| `finance.period.reopen` | Reopen a month | `accounting` · `finance.close` | – | `sole_owner` | Owner | 6 |
| `finance.bill.approve` | Approve a bill | `finance` · `finance.vendor_bills` | Bill total, ₦ | `refuse` | Finance or Owner (owners may add an Owner step above ₦10,000,000) | 8 |
| `finance.bill.void` | Void an approved bill (decision 0082) | `finance` · `finance.vendor_bills` | Bill total, ₦ | `refuse` | Finance or Owner; not whoever asked | 8 (PR 5) |
| `finance.wht_remittance.reverse` | Reverse a WHT remittance (decision 0086) | `finance` · `finance.tax` | Remittance amount, ₦ | `refuse` | Finance or Owner; not whoever asked or recorded it | 10 (PR 4) |
| `finance.paystack.connect` | Connect or change Paystack | `finance` · `finance.paystack` | – | `sole_owner` | Owner | 11 |
- `describe`: the company, lines with accounts and "Balanced"; for a bill, vendor, invoice, lines with PO and GRN quantities, any price or VAT difference, VAT treatment and the WHT that will apply; for a reopen, the months and what posted since the lock; for Paystack, the company, mode and settlement account (never a key). `excluded`: the maker ("You drafted this journal, so someone else approves it."). `execute` re-checks: month open, accounts active, opening lines unchanged (else StaleError), Paystack row still pending.
- Recording a bill payment, a remittance, a bank item and a revaluation are **not** approvals (Q8, Q11).

## Jobs (decision record 9, M7)
No background-job system exists; today's jobs are cron'd CLI commands (`sales sweep`, `payments remind`, `VENTO_CRON=1`). The spec needs: Paystack verify within a minute (in-process after the 200, plus a per-minute `finance paystack-sweep` backstop); the catch-up (batches started from the approval's `afterCommit`, `finance catch-up` to resume); the daily settlement pull (`finance paystack-settlements`, 06:00 Lagos); virtual account assignment (batches, resumable by the sweep). The architect records the mechanism; anything beyond cron'd CLI plus in-process work is a new pattern. Nothing else runs on a clock: bill and tax statuses are worked out on read with Lagos today.

## User flows
**Start a company's books (J-FIN-10, slice 3): 4 clicks plus typing**
Accounting → **Books settings** (1) → start date (pre-filled 30 Nov 2026), VAT on costs → **Opening balances** (2) → **Import trial balance** or type lines; the four worked-out lines are there → "Balanced" → **Send for approval** (3) → Olumide **Approve opening balances** (4). Toast "Books started for Victoria Gardens Dev. Ltd · posting 214 records since 1 Dec 2026".

**See where the money stands (J-FIN-12, slice 1): 0 clicks, 1 to drill in**
Finance opens on the overview → **Owed to you** (1) → Buyers who owe.

**Post a manual journal (J-FIN-11, slice 5): 2 clicks, then the approver's 1**
Accounting → **New journal** (1) → date, description, lines → **Send for approval** (2) → Aisha **Approve ₦1,250,000.00 journal**.

**Pay a contractor bill (J-FIN-06, slices 8–10): 3 clicks for the bill, 2 to pay, 3 to remit**
Bills → **New bill** (1) → vendor, **From PO-0007** (2) → invoice number, date → **Send for approval** (3). Approved: bill → **Record payment** (1) → paid on, account, reference → **Pay ₦20,678,000.00** (2). Taxes → **Record remittance** (1) → reference → **Record ₦892,000.00 remittance** (2) → **Email credit notes** (3).

**Import a statement (J-FIN-03, slice 14): 3 clicks**
Bank accounts → Wema ··6789 ⋯ **Import statement** (1) → file, columns remembered → **Import 42 lines** (2) → **Confirm 31 exact matches · ₦96,400,000.00** (3).

**Close the month (J-FIN-08, slices 6, 7, 15): 3 clicks**
Accounting → **Month locking** → November checklist → **Revalue at 30 Nov** (1) → **Post revaluation** (2) → **Lock November** (3). Statements → **Export**.

## Acceptance criteria
**Overview (slice 1)**
- **Given** Finance view and All companies, **then** Collected shows this month's receipts not reversed at NGN with the count and last month, Owed to you the due-in-7-days and overdue totals; tiles whose slice isn't available are absent.
- **Given** a member limited to Victoria Gardens Dev. Ltd, **then** every figure counts only it; a GBP receipt shows "£12,600.00" beside the NGN total; no receipts → "No money in yet this month." with **Record receipt**.

**Ledger and books (slices 2–4)**
- **Given** opening balances approved with start 30 Nov 2026, **then** every source from 1 Dec posts once in date order, earlier ones are covered, and re-running the catch-up changes nothing; live receipts during it wait for the batch lock and post once.
- **Given** RCT-0031, **then** Dr Wema ··6789 ₦29,750,000.00 / Cr 2200 ₦25,500,000.00 and 2210 ₦4,250,000.00, with SUB-0142 and the project, in the receipt's transaction; if posting fails, the receipt isn't recorded.
- **Given** any path (SQL included) inserting an unbalanced entry, updating or deleting a line, or posting a source and event twice, **then** refused.
- **Given** a Parkview receipt, **then** its entry is only in Parkview's ledger; another organization's entry id answers "not found".
- **Given** a receipt dated 28 Nov reversed on 9 Jan 2027 after the start, **then** a fresh entry (`reversed_covered`) at its original NGN dated 9 Jan, with no `reverses` link, clears SUB-0142's opening 2200.
- **Given** opening balances sent for approval, **when** someone records a receipt or ending dated 29 Nov, **then** refused with the start-date message; **given** a receipt was reversed between sending and approval, **then** the request expires.
- **Given** a sales register import with ₦40,000,000 paid to date after the start, **then** Dr 3200 / Cr 2200 dated the start date in the import's transaction, and 3200 shows on the checklist; **given** December locked, **then** the import and its Undo are refused with the locked message.
- **Given** a refund due on SUB-0098 while the catch-up hasn't reached it, **then** the entry uses `received_ngn` and balances, and the ending succeeds.
- **Given** a company with base currency other than NGN, **then** starting its books is refused.
- **Given** a manual line on 2200 by a maker without Accounting approve, **then** "Buyer money held is posted by Vento Real Estate. Use the receipt or refund instead."
- **Given** the trial balance for any date, **then** debits equal credits and each account opens to its lines and sources.
- **Given** no Accounting view, **then** the Accounting menu is absent and its procedures answer FORBIDDEN ("Only people with Accounting can see the ledger. Ask your organization owner."); **given** `finance.ledger` unavailable, **then** "not found"; **given** a member limited to projects, **then** Accounting is empty for them.
- **Given** a gateway account, **then** it never appears on letters, Record receipt, refund or bill payment account lists; the database refuses one with *Show on letters* on or not NGN.

**Manual journals (slice 5)**
- **Given** an unbalanced draft, **then** **Send for approval** is off with "Debits and credits differ by ₦50,000.00."; with no rule, refused before saving; the maker can't approve; a 1710 line without the other company: "Pick the other company for this line."
- **Given** a bank charge line from a statement, **then** the bank item posts at once and the line shows matched.

**Locking (slice 6)**
- **Given** Victoria Gardens locked through 31 Oct 2026, **when** a receipt, reversal, ending, bill, payment, remittance, journal or bank item is dated 15 Oct, **then** refused with the locked message (service and trigger) and the input stays; **given** an ending approved after the lock with an October date, **then** the request expires with that message.
- **Given** a GRN dated 30 Oct synced on 2 Nov, **then** it posts on 1 Nov with the memo and shows on November's checklist.
- **Given** a reopen to September, **then** September and October reopen on the last approval; **given** a sole owner, **then** they may approve their own reopen and the audit marks it.
- **Given** 3 open checklist items, **then** locking needs a reason.

**FX (slice 7)**
- **Given** ₦1,975 closing on 31 Dec 2026 and £12,600 carried at ₦24,696,000, **then** Dr ₦189,000.00 to the GBP account / Cr 7110, inputs stored; no closing rate → "Add the GBP closing rate for 31 Dec 2026 first."; 2200 isn't revalued.

**Bills and WHT (slices 8–10)**
- **Given** PO-0007 fully received, **then** a bill from it fills ₦19,600,000.00 + VAT ₦1,470,000.00; more than unbilled is refused; a different price shows on the approval.
- **Given** *Add to the cost*, **then** VAT posts to 1420 with project and phase; *Claim back*, to 1320.
- **Given** BUA (TIN, resident company, supply of goods), **then** WHT ₦392,000.00 to 2310 and ₦20,678,000.00 from the bank.
- **Given** Lagos Roofing Co.'s ₦25,000,000 + VAT (building construction), **then** WHT 2% ₦500,000.00; no TIN → 4% ₦1,000,000.00 with the no-TIN line; half settled (₦13,437,500.00) → WHT ₦250,000.00, ₦13,187,500.00 from the bank, `part_paid`.
- **Given** an individual vendor in Ogun, **then** WHT goes to 2315 under state WHT; their TIN shows as last 4 on the credit note and the export.
- **Given** a WHT rate change on 1 Mar, **then** a 28 Feb payment uses the old rule and a 1 Mar one the new; a missing rule: "No WHT rate for building construction on 5 Jan 2027. Ask Vento Real Estate support."
- **Given** a remittance, **then** 2310 for the month is cleared and each credit note shows the reference; the same invoice twice from one vendor is refused naming the earlier bill.
- *(As built, slice 10.)* **Given** BUA's ₦392,000.00 and Lagos Roofing's ₦500,000.00 WHT in December, **then** "WHT to NRS · ₦892,000.00 · due 21 Jan 2027"; **Record ₦892,000.00 remittance** on 15 Jan posts Dr 2310 per vendor / Cr Wema, issues WHT-CN-0001 and WHT-CN-0002 in paid-on order with the reference, and the card reads *Remitted*. **Given** a payment dated 20 Dec recorded after that remittance, **then** it is left to remit and the next remittance covers only it. **Given** a payment reversal waiting on a December payment, **then** remitting December is refused with **See the request**. **Given** a remitted payment, **then** ⋯ **Reverse payment** is off with the remitted words and any raw reversal is refused. **Given** Email credit notes, **then** one email per vendor with their notes, *No email address* for a vendor without one, and a fourth send of one note in a Lagos day refused. **Given** a remittance reversal approved, **then** the mirror posts that day, its credit notes read *Cancelled*, its payments are to remit again, and emailed vendors get a cancellation; the asker and the recorder can't approve, and with no rule it's refused.

**Paystack (slices 11–13)**
- **Given** a connect request, **then** keys sit encrypted on a pending row, never in the approval payload or logs, and nothing is live until the Owner approves.
- **Given** a valid signed `charge.success` to Adaeze's virtual account, **then** within a minute a receipt on SUB-0142, Dr 1180-01 / Cr 2200, the fee entry once, the receipt email; the same event again changes nothing; a bad signature → 401 and nothing stored.
- **Given** two live subscriptions, **then** two receipts with one reference and one fee entry.
- **Given** an unknown virtual account, a lapsed subscription, or a date in a locked month or on or before the start, **then** the money is in the queue with the reason (Dr 1180-01 / Cr 2290 once books started); resolving it posts Dr 2290 / Cr 2200.
- **Given** `finance.paystack` off, **then** webhooks are still verified and recorded; a settlement ₦2,000 short of its transactions is flagged, never plugged.

**Statement import (slice 14)**
- **Given** an overlapping statement, **then** "12 lines already imported"; a credit equal to RCT-0031 two days later is *Already recorded*, linked, no second receipt; "TRF ADAEZE OKONK SUB-0142" ₦2,479,167 with that due is *Exact* and in the bulk confirm, a different amount isn't; closing ₦612,500,000 vs ledger ₦612,455,000 → "Differs by ₦45,000.00".

**Statements (slice 15)**
- **Given** Victoria Gardens with receipts and a deduction kept, **then** the P&L has no sales revenue, the deduction is income, and the panel shows buyer money held and project costs; All companies is labelled not consolidated and equals the sum.

**Everywhere**
- **Given** 375 px, **then** tiles stack, lists become cards, sheets are full screen with a sticky primary action; money is `numeric(14,2)` with its currency and a decimal library, never `number`.

## Behind the scenes
- **Tables** (organization-scoped, composite keys, UUID v7, `createdAt`/`updatedAt`): `ledger_accounts`, `ledger_account_companies`, `ledger_posting_roles`, `books_settings` (start date, VAT on costs, locked through, opening sent at), `journal_entries`, `journal_lines`, `journal_drafts` (+ lines), `posting_links` (source, id, event → entry or covered), `period_reopens`, `fx_rates`, `fx_revaluations` (+ inputs), `vendor_bills`, `vendor_bill_lines`, `bill_payments`, `bill_payment_wht` (line, category, rule id, base, rate, amount), `wht_remittances`, `wht_remittance_items`, `wht_credit_notes`, `wht_remittance_reversals` (slice 10), `paystack_connections` (pending, live, replaced, disconnected or cancelled, secrets in the store; one gateway per Paystack account, 0087), `virtual_accounts`, `provider_events`, `paystack_transactions`, `paystack_settlements`, `bank_statement_lines` (under `import_jobs`), `unmatched_money`. Changes: `collection_accounts.kind` and checks (S1); `vendor_profiles` gains residency, state, small business, and an individual's TIN through `pii/`; `receipts.unmatched_money_id` (nullable); `record_counters` keyed by entity for `JE`, `BILL`, `WHT-CN`; `entities.base_currency` pinned; Q5's income flag frozen on `subscription_charges`.
- **Seams:** `modules/ledger/seam.ts`: `post(tx, { source, id, event })` (reads the self-sufficient row, builds lines from roles, inserts in the caller's transaction) and `assertOpen(tx, companyId, date)`. Payments' `ledger-seam.ts` hands to it; Sales' `applyEnding` and Projects' GRN service call it. `module-boundaries.test.ts` gains the ledger.
- **Audit:** `finance.books.started`, `finance.books_settings.updated`, `finance.opening_balances.requested`, `.posted`; `finance.account.created`, `.renamed`, `.archived`; `finance.journal.drafted`, `.requested`, `.posted`, `.reversed`; `finance.bank_item.recorded`; `finance.period.locked`, `.reopen_requested`, `.reopened`; `finance.fx_rate.added`, `.corrected`; `finance.revaluation.posted`; `finance.vendor_tax.updated`; `finance.bill.created`, `.requested`, `.approved`, `.voided`; `finance.bill_payment.recorded`; `finance.wht.remitted`, `finance.wht.schedule_exported`; `finance.wht_credit_note.issued`, `.emailed`, `.link_issued`, `.cancelled`; `finance.wht_remittance.reversal_requested`, `.reversed`, `.reversal_ended`; `finance.paystack.tested`, `.connect_requested`, `.connected`, `.settlement_changed`, `.disconnected`, `.cancelled`, `.flagged`, `.flag_cleared`, `.event_scrubbed`; `finance.virtual_account.assigned`, `.retired`; `finance.unmatched.resolved`, `.dismissed`; `finance.bank_statement.imported`, `.line_matched`. Each with a label in `audit/labels.ts`. (`finance.statement.*` already means the buyer's statement.) Never a key, TIN or account number as a value.
- **Email:** WHT credit notes to the vendor (company's name, one email per vendor and remittance with the PDFs attached, "Withholding tax credit notes from Victoria Gardens Dev. Ltd · December 2026"); when a remittance is reversed, a short cancellation to each vendor who was emailed a note ("Withholding tax credit note WHT-CN-0001 cancelled · Victoria Gardens Dev. Ltd", no attachment). Built in slice 10; the cron `finance credit-notes-send` drains the queue every 5 minutes.
- **⌘K:** "New bill", "Record bill payment", "Go to Taxes", "Record WHT remittance", "New journal", "Import statement", "Go to Trial balance", "Go to Bills to pay", "Go to Buyers who owe", "Lock month"; bills and journals by number.
- **Setup checklist** (new items in `modules/checklist/items.ts`): "Start your books" per company (Finance with Accounting), "Connect Paystack".
- **No AI.** Payment matching and bill reading are later add-ons, suggest-only, behind their flags and budgets.

## UI copy
| Where | Copy |
|---|---|
| Overview | Title "Finance" · "Victoria Gardens Dev. Ltd" / "All companies" · "Collected this month ₦184m · 23 receipts · last month ₦151m" · "Owed to you ₦42.6m · 9 buyers late · oldest 61–90 days" · "Cash ₦1.27bn · 4 accounts" · "You owe ₦47.9m · 3 bills due this week" · "Spent this month ₦61.2m" · "Taxes due next ₦892,000 · WHT to NRS by 21 Jan 2027" (built in slice 10: overdue in rose "WHT to NRS overdue since 21 Dec 2026", "₦40,000 more due later", empty "Nothing to remit." · "Last remitted 15 Jan 2027") · empty "No money in yet this month." → **Record receipt** |
| Buyers who owe | Title "Buyers who owe" · chips "Overdue", "Due this week", "All" · **Send reminder** · empty "No buyer is late. Everyone who owes is paying on time." |
| Books settings | "Books in Vento Real Estate start after" · "Receipts on or before this date are already in your old books." · "VAT on costs" · "Add to the cost (sells only land or buildings)" · "Claim back (has taxable sales)" · **Save** |
| Opening balances | "Opening balances at 30 Nov 2026" · **Import trial balance** · "Buyer money held · worked out from 214 sales" · "Goods received not billed · worked out from 6 deliveries" · "Balanced" / "Debits and credits differ by ₦50,000.00." · **Send for approval** · "Posting 214 records since 1 Dec 2026…" · toast "Books started for Victoria Gardens Dev. Ltd" · empty "Start this company's books. Add its balances from your old books, and Vento Real Estate posts everything after." |
| Journals | Title "Journals" · **New journal** · "Numbered in the order posted" · source labels "Receipt RCT-0031", "Bill BILL-0012", "Goods received GRN-0003" · chips "All", "Manual", "Waiting for approval" · empty "No entries yet. Entries appear here as receipts, bills and deliveries are recorded." |
| Entry detail | "JE-0214 · 12 Dec 2026" · "From receipt RCT-0031" · "Posted 12 Dec 2026, 10:41 by Aisha Bello" · "Balanced" · ⋯ **Reverse journal** (manual only) · "Reversed by JE-0230 on 9 Jan 2027" |
| Manual journal | "New journal" · "Date", "Description", "Account", "Debit", "Credit", "Company on the other side" · **Add line** · "Balanced" · **Send for approval** · approver **Approve ₦1,250,000.00 journal** |
| Bank item | "Record bank item" · "Bank charges", "Interest received", "WHT deducted by the bank" · **Record ₦2,350.00 bank charges** · toast "Bank charges recorded" |
| Trial balance | "Trial balance · Victoria Gardens Dev. Ltd · as at 31 Dec 2026" · Account · Opening · Debits · Credits · Closing · "Debits equal credits" · **Export** |
| Month locking | "Locked through 31 Oct 2026" · "November 2026 · 7 of 10 done" · **Lock November** · "Lock November 2026 for Victoria Gardens Dev. Ltd?" "Nothing dated 1–30 Nov can be recorded after this. Reports still work." · "Reason to lock with 3 open items" · **Reopen** · "Reopen from" · **Send for approval** |
| Locked / start refusals | "October 2026 is locked for Victoria Gardens Dev. Ltd. Date it in November or ask for October to be reopened." · "Books for Victoria Gardens Dev. Ltd in Vento Real Estate start on 1 Dec 2026. Date it later, or ask your accountant to adjust the opening balances." |
| FX rates | **Add rate** · "Rate (₦ per 1)", "Source" · "CBN official", "Bank", "Manual" · **Revalue at 31 Dec 2026** · "Balance", "Carrying ₦", "Closing rate", "New ₦", "Difference" · **Post revaluation** |
| Bills | **New bill** · "From a purchase order" · "Only 800 bags are received and not billed on PO-0007." · "₦9,900 a bag · PO says ₦9,800" · "VAT on the PO was ₦1,470,000.00" · "WHT category" · **Send for approval** · badges "Draft", "Waiting for approval", "Approved", "Part paid", "Paid", "Void" |
| Bills to pay | chips "To pay", "Waiting for approval", "Paid" · "Due 9 Jan 2027" / "12 days overdue" · empty "Nothing to pay. Approved bills appear here until they're paid." |
| Record payment | "Pay BUA Distributors Ltd" · "Amount of the bill to settle" · "WHT 2% · supply of goods: ₦392,000.00 kept back" · "Pay ₦20,678,000.00 from the bank" · "No TIN: WHT doubled. Add Lagos Roofing Co.'s TIN to withhold 2%." · "Victoria Gardens Dev. Ltd is a small company: no WHT while this month’s payments to BUA Distributors Ltd stay within ₦8,000,000.00 (₦1,200,000.00 so far)." · "BUA Distributors Ltd declared itself a small company: no WHT." · **Pay ₦20,678,000.00** · toast "BILL-0001 paid · ₦392,000.00 WHT kept back for the NRS, due 21 Jan 2027" (the due date with Taxes, built in slice 10) · a remitted payment's ⋯ **Reverse payment** off with "Its ₦392,000.00 WHT was remitted to the NRS on 15 Jan 2027 (ref …) and WHT-CN-0001 was issued, so this payment can’t be reversed. If the remittance is wrong, reverse the remittance first." · bill steps "WHT remitted" ("To remit by 21 Jan 2027"), "Credit note" · *After payment* "Remit to NRS · due 21 Jan 2027" with **Open Taxes**, "Remitted 15 Jan 2027 · ref …" with **Download** · ⋯ **Reverse payment** · "Reversal waiting for approval by Finance or Owner" (built, slice 9) |
| Taxes (built, slice 10) | Title "Taxes" · "WHT kept back from vendors, by tax office and month, and what you’ve remitted." · "Due dates aren’t confirmed by an accountant yet." · *Earlier months to remit* "November 2026 · ₦300,000.00 · overdue" · card "WHT to NRS" · "₦892,000.00" · "2 payments · 2 vendors" · badges "Due 21 Jan 2027", "Due in 5 days", "Due today", "3 days overdue", "Remitted 15 Jan 2027", "Remitted 4 days late", "No due date" · "1 of 4 payments left to remit" · "1 payment recorded after the remittance of 15 Jan 2027" · "A payment reversal is waiting for approval. Decide it before remitting." · **Record remittance** · **Show payments** (chips "All", "Left to remit", "Remitted") · ⋯ **Export schedule** → "WHT schedule exported" · remittance "₦892,000.00 · paid 15 Jan 2027" / "Wema Bank ··6789 · ref NRS-WHT-2027-01-0048817 · JE-0240 · by Aisha Bello" · "WHT-CN-0001 to WHT-CN-0002 · Not emailed yet" / "Sending 2…" / "All 2 emailed" / "1 failed" / "1 vendor has no email address" · **Email credit notes**, **Email again**, **Email the rest** · **Show credit notes** (each: "Emailed 15 Jan 2027", "Sending…", "No email address" with **Add email**, "Couldn’t send", "Not emailed", "Cancelled"; **Download**, **Email**) · toasts "Emailing 2 credit notes · 1 vendor has no email address", "2 credit notes emailed", "1 credit note couldn’t be emailed. Try Email again.", "WHT-CN-0001 was emailed 3 times today. Try again tomorrow." · empty "No WHT kept back in December 2026." with "WHT is kept back when a vendor’s bill is paid." → **Open bills to pay** · error "Taxes couldn’t load. Check your connection and try again." → **Try again** |
| Record remittance (built, slice 10) | Title "Remit WHT to the NRS" · "December 2026 · Victoria Gardens Dev. Ltd" · "₦892,000.00 from 2 payments to 2 vendors" · "Payments up to 15 Jan 2027 · due 21 Jan 2027" · "Paid on", "From account", "NRS receipt reference", "Add a note" · **Record ₦892,000.00 remittance** · toast "December WHT to the NRS recorded · ₦892,000.00 · 2 credit notes ready" with **Email credit notes** · errors "Add the NRS receipt reference.", "Date it on or after 1 Dec 2026: December’s WHT can’t be remitted before December.", "Nothing is left to remit to the NRS for December 2026 on or before 15 Jan 2027.", "A reversal of the 12 Dec 2026 payment on BILL-0002 is waiting for approval. Decide it before remitting December’s WHT." (**See the request**), "December’s WHT to the NRS changed since you opened it: ₦932,000.00 from 3 payments now. Check and record again." · offline "You’re offline. Record it when you’re back online; what you typed stays." |
| Reverse remittance (built, slice 10) | ⋯ **Reverse remittance** · "Reverse the 15 Jan 2027 remittance?" · "Nothing changes until someone else approves." · "Then ₦892,000.00 goes back on WHT owed to the NRS and JE-0240 is reversed that day." · "WHT-CN-0001 to WHT-CN-0002 are cancelled. 2 had been emailed, so their vendors are told." · "Reason" · **Keep** · **Send for approval** · "Reversal waiting for approval by Finance or Owner" · "The remittance and its credit notes stand until the reversal is approved." · **Review reversal** · **Cancel request** · approver **Approve reversal of ₦892,000.00** · "You recorded this remittance, so someone else approves its reversal." · toast "December WHT to the NRS reversed · JE-0251 reverses JE-0240 · 2 credit notes cancelled" · "Reversed 20 Jan 2027 by Olumide Bankole · “Wrong reference” · JE-0251" · "Reversal rejected by Olumide Bankole · “…”", "Reversal request expired", "Reversal request out of date: the remittance changed since it was asked" |
| WHT credit note PDF (built, slice 10) | "Withholding tax credit note · WHT-CN-0001" · "Issued to BUA Distributors Ltd · TIN 20417765-0001" (a person "TIN ••••4821") · "Gross amount (before VAT)", a rate row per category ("2% · supply of goods", "4% · building construction · no TIN, doubled"), "Tax withheld", "Paid to Nigeria Revenue Service · 15 Jan 2027", "Receipt reference", "Period", "This note records tax deducted from the payment above and remitted to the Nigeria Revenue Service. The official credit is in the authority's records under your TIN.", "Prepared by Aisha Bello"; cancelled "Cancelled on 20 Jan 2027 · the remittance was reversed" |
| Credit note emails (built, slice 10) | Subject "Withholding tax credit notes from Victoria Gardens Dev. Ltd · December 2026" · "Keep them with your tax records. The official credit is in the NRS's records under your TIN." · cancellation "Withholding tax credit note WHT-CN-0001 cancelled · Victoria Gardens Dev. Ltd" · "Please don’t use it for your tax records. If the tax is remitted again, you’ll get a new credit note." |
| Paystack | "Card and transfer payments from buyers" · "Secret key", "Public key", "Webhook address", "Settles to" · **Test connection** · **Send for approval** · "Waiting for Olumide Bankole's approval" · "Connected · Live · key ••••a91c" · **Disconnect** · "Settlement on 14 Jan 2027 is ₦2,000.00 short of its payments. Check it in Paystack." |
| Unmatched money in | "From Paystack" / "From Wema ··6789 statement" · "Unknown virtual account", "SUB-0098 was cancelled", "No SUB number found", "October is locked" · **Find buyer** · **Match and issue receipt** · **Not buyer money** · **Leave for later** · empty "Nothing to match. Money that can't be matched for certain waits here." |
| Statement import | "12 lines already imported" · "Already recorded · RCT-0031" · "Exact · SUB-0142" · "Check · amount differs" · **Confirm 31 exact matches · ₦96,400,000.00** · "Agrees with the bank" / "Differs by ₦45,000.00" |
| Profit and loss | panel "Sales count as income when units are handed over. Until then, buyers' money is held for them and building costs stay in the project." · "Buyer money held ₦1,240,000,000" · "Spent on projects so far ₦930,000,000" · "Income", "Costs", "Result" · "Not consolidated: amounts between companies are included." · "December isn't locked yet. Figures can still change." → **Open close checklist** |
| Permission | "Only finance can pay bills. Ask your organization owner." · "Only people with Accounting can see the ledger. Ask your organization owner." · "You drafted this journal, so someone else approves it." · "You made this bill, so someone else approves it." |

## Seed data (golden thread)
- **Chart** for Vento Homes, active in all four companies; posting roles mapped.
- **Books:** each SPV starts on the last day of the month before its first seeded receipt; opening balances approved by Olumide. Victoria Gardens Dev. Ltd: Wema ··6789 ₦150,000,000, land held ₦420,000,000, due to Vento Homes Ltd ₦570,000,000; Vento Homes Ltd mirrors it as due from Victoria Gardens against share capital. Fictional.
- **Postings** from the catch-up over the existing seed: Adaeze's RCT, Chidi's £12,600 at ₦1,960 (Parkview only), Tunde Bakare's receipts and Kelechi's held cash (Lekki Pearl), GRN-0003 and GRN-0004 (₦11,760,000 and ₦7,840,000).
- **Bills:** BILL-0001, BUA Distributors Ltd for PO-0007, BUA-INV-55821, ₦19,600,000 + VAT ₦1,470,000, approved, unpaid, due in 30 days. BILL-0002, Lagos Roofing Co. (this seed adds TIN 31298845-0001 to its contact), roofing works ₦25,000,000 + VAT ₦1,875,000, *building construction*, waiting for Aisha (golden step 16 pays it: WHT ₦500,000.00).
- **FX rate:** GBP ₦1,960, CBN, on Chidi's deposit date. **A manual journal** drafted by Aisha (prepaid site insurance ₦1,250,000, Dr 1240 / Cr Wema), waiting for Olumide.
- **Statement fixture:** a Wema ··6789 CSV with RCT-0031's line, "TRF ADAEZE OKONK SUB-0142" ₦2,479,167, "NIP/ADEBAYO T/PAYMENT" ₦1,500,000, a ₦2,350 charge line. **Paystack** not connected (the e2e uses recorded fixtures). Nothing locked.

## Departures from the approved designs and 0055 (logged in CHANGES, 23 Dec 2026)
| Board / record | Change | Why |
|---|---|---|
| Finance; 0055 | Opens on the overview; no Profit tile in R1; "Buyer money held"; You owe from bills only; Cash with the ledger | Q3; S14 |
| Statements | Per company and an unconsolidated sum; no revenue or cost of sales until R3; no budget compare; no cash flow | Q3, Q4 |
| PeriodClose | Lock per company through a date; computed checklist; reopen by approval (lock needs none) | Q4 |
| FXRates | Rates typed, not fetched; no rate overrides approved by Olumide | Q9 |
| VendorBill | No second approval on payment; WHT per line category; credit note after remittance | Q7, Q8 |
| UnmatchedReceipts | One queue for Paystack and statements; no Split across buyers (R2) | Q13 |
| SetIntegrations | Paystack per company with Owner approval; Settles to picks a company account | Q12 |
| PaymentMatching | Exact-match rules only; AI only with the add-on | Payments spec |

## Screens this spec touches
| Screen | Board | Slice | Change |
|---|---|---|---|
| Finance overview | Finance, FinanceMobile | 1, 4, 8–10 | Changed (row 163) |
| Buyers who owe | – | 1 | Changed (row 164) |
| Accounting sub-menu | – | 2 | Changed (row 167) |
| Chart of accounts | – | 2 | Changed (row 174) |
| Books settings and opening balances | – | 3 | **New** |
| Journal entries list, entry detail, manual journal | Finance (list) | 4, 5 | Changed (row 175) |
| Account ledger | – | 4 | **New** |
| Bank accounts and balances | Finance, FinanceMobile | 4, 14 | Changed (row 177) |
| Record bank item dialog | – | 5 | **New** |
| Intercompany entries (between companies) | Finance (summary) | 5 | Changed (row 176) |
| Period close and lock | PeriodClose | 6 | Changed (row 183) |
| FX rates and revaluation | FXRates | 7 | Changed (row 178) |
| Record receipt (CBN rate pre-filled) | RecordReceipt | 7 | Changed (row 168) |
| Vendor bills and payments | VendorBill | 8, 9 | Changed (row 180) |
| Vendor tax details on the vendor | – | 8 | **New** |
| Bills to pay | – | 8 | Changed (row 165) |
| Taxes page, WHT credit note PDF and email | Finance, WHTCreditNote | 10 | Changed (row 182) |
| Integrations (Paystack) | SetIntegrations | 11, 13 | Changed |
| Unmatched money in | UnmatchedReceipts | 12–14 | Changed (row 173) |
| Bank statement import and matching | PaymentMatching | 14 | Changed (row 172) |
| Financial statements; Profit and loss page | Statements | 4, 15 | Changed (rows 166, 184) |
| Construction facilities and drawdowns; revenue recognition | Finance (summary) | R3 | Unchanged |

## Journeys
- **J-FIN-01** · Receipts post on save; a date in a locked month or on or before the books' start is refused.
- **J-FIN-02** · Rewritten: per-company connection with Owner approval; one receipt per subscription reached; fee once; settlements; the queue with reasons. Test `e2e/finance/paystack-webhook.spec.ts`.
- **J-FIN-03** · Rewritten: exact-match only, already-recorded lines linked, settlements matched, one queue, bank items, balance check. Test `e2e/finance/statement-matching.spec.ts`.
- **J-FIN-04** · CBN rate pre-filled; "Edited" and "differs from CBN" return; GBP bank balances revalue, buyer money doesn't.
- **J-FIN-05** · The reversal posts a mirror on its own day at the original rate (a fresh entry if the receipt was covered).
- **J-FIN-06** · Rewritten: WHT **2%** for building construction, by line category; bill from the PO's received goods; *Approve a bill*; payment records what the bank paid; remittance; credit note. Test `e2e/finance/vendor-bill-wht.spec.ts`; step 4 (remittance and credit notes, built in slice 10) `e2e/finance/taxes.spec.ts` and `e2e/finance/taxes-click.spec.ts`.
- **J-FIN-07** · R3; the target above.
- **J-FIN-08** · Rewritten for R1: computed checklist, revaluation, lock through a date, reopen by approval, trial balance, P&L, balance sheet. Test `e2e/finance/period-lock.spec.ts`.
- **J-FIN-09** · Bank accounts hold every company account; gateway accounts never on letters.
- **J-FIN-10, 11, 12** (new) · Start a company's books (`e2e/finance/books-start.spec.ts`); post a manual journal and record a bank item (`e2e/finance/manual-journal.spec.ts`); see where the money stands (`e2e/finance/finance-overview.spec.ts`).
- **J-ALL-00** · Step 16 pays the roofing bill at 2% WHT; step 17 locks November and prints the trial balance and P&L; the drawdown stays R3.

## Domain changes (`docs/DOMAIN.md`)
Chart of accounts (one per organization, Q2); ledger entry details; ledger start date; opening balances; covered by opening balances; buyer money held; posting role; control account; locked through; close checklist; bank item; bank account kind and gateway account; Paystack clearing, settlement, suspense; Unmatched money in; revaluation; vendor bill; goods received not billed; WHT category, credit note, remittance; VAT on costs; vendor tax details; Accounting permission; new approvable actions; new statutory codes and units; intercompany in R1; revenue recognition default at handover.

## Decision records needed
Written 23 Dec 2026 as [0056](../decisions/0056-the-ledger-is-its-own-module-and-posts-once-per-source-and-event.md)–[0065](../decisions/0065-journals-bills-and-credit-notes-are-numbered-per-company.md), in this order (all accepted; 0064 by the owner on 23 Dec 2026). What each covers:
1. **The ledger:** its own module and seam, tables, guards (balance, append-only, mirror, idempotency, lock and start triggers on source tables), posting by role, the (source, id, event) list, entry date vs posted at, adjust-to-closing revaluation, rounding lines, NGN pinned.
2. **Ledger start and opening balances** (refines 0043, amends 0048): covered sources, the four worked-out lines, the freeze once sent, fresh entries for covered reversals, opening positions after the start posting to 3200, the catch-up.
3. **Off-plan revenue at handover**, no receivable for instalments in R1; refund due from the refund row (0051).
4. **One chart per organization** with per-company activation (Q2).
5. **Accounting permission module:** enum, backfill, two-step, company-level scope, FORBIDDEN vs not found (Q10).
6. **Integration secrets and Paystack per company:** the secrets store (envelope crypto, own domain, opener, redaction, rotation), pending connection rows, gateway accounts and their checks, the webhook route; the paystack skill updated (Q12).
7. **Tax on bills:** VAT on costs, WHT per line at the payment date, rule codes with dimensions, units, `vat_supply_treatments`, NG-only jurisdiction; vendor tax details on `vendor_profiles`; an individual's TIN through `pii/`, and if Q17 says so, an amendment to 0041 for a tax-document reveal.
8. **Locking through a date**, refused at source (endings and approvals included), with the GRN exception (Q4).
9. **Jobs:** the mechanism for Paystack verify, sweeps, the catch-up and the settlement pull (M7).
10. **Counters per company** for `JE`, `BILL`, `WHT-CN` (Q16).

## Out of scope
- Revenue and cost of sales, consolidation, cash flow, CIT and levy schedules, construction facilities (R3); payroll and service charge postings (R4).
- Cross-currency receipts, foreign bills, vendor credit notes, retentions and mobilisation advances, outflow matching, VAT withholding agent, commissions with WHT (R2).
- Paying anyone from Vento Real Estate; a Paystack fee table; filing tax returns; a CBN rate feed; open-banking feeds; budgets in Finance (Projects owns them).
- Editing or deleting any posted entry, ever.

## Owner questions (decided)
The owner accepted every recommendation below on 23 Dec 2026. Q15 still waits on the accountant for the rows marked **Needs confirmation**; until then `finance.vendor_bills` and `finance.tax` stay at `internal`.

1. **Ledger start date.** *Recommend:* each company picks one (default: the last day of the month before its first receipt); receipts on or before it are covered by the opening balances, later ones post; back-dating before it is refused once the opening balances are sent. *Why:* otherwise opening balances and the catch-up count the same money twice.
2. **One chart for the group?** *Recommend:* one per organization, active per company. *Why:* same codes make All companies a sum and consolidation simple.
3. **Revenue and the Profit tile.** *Recommend:* revenue at handover for every project; buyer money held as a liability; no Profit tile until R3; the P&L page explains why. *Why:* refund-on-cancellation terms fail IFRS 15.35(c), and an R1 "profit" would show only overheads.
4. **Locking and statements in Release 1, and which plans.** The release plan puts period close and statements in R3 and Enterprise (line 121). *Recommend:* lock through a date per company with an approved reopen, plus trial balance, P&L and balance sheet, in R1 and in every plan (`finance.close` and `finance.tax` in the new plan versions); full close, consolidation and cash flow stay R3 Enterprise. GRNs dated in a locked month post on the first open day. *Why:* a trial balance handed to the outside accountant must not move; every developer needs it; site staff are never blocked.
5. **Buyer charges.** *Recommend:* held as a liability (2210) by default, with a per-charge setting (frozen on the sale) to treat one as income. *Why:* refunds include charges, and many are passed to lawyers or estate associations.
6. **VAT on costs.** *Recommend:* per-company setting, default *Add to the cost*. *Why:* NTA s.186 exempts land and buildings, so input VAT can't be claimed.
7. **WHT on bills.** *Recommend:* category per bill line; residency and state on the vendor; double without a TIN; small business as a checkbox; J-FIN-06 corrected to 2%; retentions and advances R2. *Why:* the rate depends on what's bought.
8. **Bill approval and payment.** *Recommend:* *Approve a bill* (Finance or Owner; owners add amount steps) is the control; recording the payment needs no second approval. *Why:* the bank already paid; a second approval adds a click and no protection.
9. **FX rates.** *Recommend:* typed per organization in R1, a closing rate required to revalue; a CBN feed later. *Why:* no reliable official feed yet.
10. **Accounting permission and flag.** *Recommend:* a new Accounting permission module (Owner, Admin, Finance full; others none; company-level) and a new flag `finance.ledger` in new plan versions. *Why:* 0055 asks for the accountant's own permission; receipts ship before the ledger.
11. **Bank items without approval.** *Recommend:* charges, interest and WHT deducted by the bank post at once from a statement line; every other manual journal needs approval. *Why:* the statement is the evidence; ₦50 charges shouldn't wait for a second person.
12. **Paystack.** *Recommend:* connecting or changing needs the Owner's approval; a gateway account per company; where Paystack requires BVN validation, payment links only and no BVN in Vento Real Estate. *Why:* a wrong connection redirects buyers' money; we never store BVNs.
13. **One queue for unmatched money.** *Recommend:* yes, Paystack and statements together. *Why:* one place to clear before month end.
14. **Intercompany in R1.** *Recommend:* manual journals tagged with the other company and a pairs check under `finance.intercompany`; mirrored entries R3. *Why:* holding companies fund SPVs from day one.
15. **Statutory values.** *Recommend:* the owner's accountant confirms, before `finance.vendor_bills` and `finance.tax` leave `internal`: WHT rent and interest, the small-business turnover limit, whether the 2024 WHT Regulations continue, the VAT payment day, rent's VAT status, deed stamp duty, and whether one NG-wide state WHT day is acceptable. *Why:* those couldn't be confirmed from gazetted text.
16. **Numbering.** *Recommend:* `JE`, `BILL` and `WHT-CN` per company (receipts, POs and GRNs stay per organization). *Why:* auditors expect gapless journal numbers per set of books; credit notes are issued by the company.
17. **An individual vendor's TIN on tax documents.** *Recommend:* last 4 only in R1 on credit notes and the schedule export, the accountant completing it on the NRS or state portal; an audited reveal (amending 0041) only if pilots ask. *Why:* an individual's TIN is their NIN, which 0041 never returns whole; few vendors are individuals.
18. **Companies with one owner and no second approver.** *Recommend:* *Post opening balances*, *Reopen a month* and *Connect Paystack* allow a sole owner to approve their own (`sole_owner`, audited as such); journals and bills refuse. *Why:* otherwise a one-person company can never start its books; day-to-day money stays maker-checker.
19. **Sales commissions (R2).** *Recommend:* expense them unless material and clearly incremental. *Why:* the one-year expedient doesn't apply; materiality may.
20. **Facility arrangement fees (R3).** *Recommend:* effective interest, capitalised while the project is in development; straight-line only if the auditor accepts it as immaterial.
