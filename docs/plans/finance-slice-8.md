# Plan: Finance, slice 8 (bills and their approval)

- **Status:** accepted, 28 Dec 2026. The owner accepted every recommendation in [§13](#13-questions-for-the-owner-all-answered-28-dec-2026-every-recommendation-accepted) and decisions 0079–0081. The WHT rows marked *needs confirmation* in §3 wait for the owner's accountant, as the spec's Q15 already says. `finance.vendor_bills` stays at `internal` until then.
- **Spec:** [finance.md](../specs/finance.md), approved 23 Dec 2026. The parts this plan uses:
  - *Slices*, row 8 (`finance.vendor_bills`; SCREENS "Vendor bills · Bills to pay · Vendor tax details")
  - *Bills (slice 8, Q6–Q8)*
  - *Sources and events*: `vendor_bill` · `recorded` / `voided` · bill date / void day
  - *Postings*: "Bill · BUA for PO-0007, ₦19,600,000 + VAT ₦1,470,000 → Dr 2120 ₦19,600,000; 1420 ₦1,470,000 / Cr 2100 ₦21,070,000"; *Claim back*: 1320; free lines debit their own account; void posts the mirror
  - *Chart template*: 2100 trade payables (control), 2110 accrued expenses, 2120 goods received not billed (control, contact and project), 1320 input VAT recoverable, 1420 property under development: construction (project)
  - *The ledger*: lock and start triggers on source tables (bills named); *Month locking*: checklist items (5) goods received over 60 days with no bill and (8) 2100 against open bills
  - *Statutory rules*, *Permissions*, *Approvals* (`finance.bill.approve`), *Acceptance criteria → Bills and WHT (slices 8–10)*, *UI copy* (Bills, Bills to pay), *Behind the scenes* (`vendor_bills`, `vendor_bill_lines`; `vendor_profiles` changes; audit `finance.vendor_tax.updated`, `finance.bill.*`), *User flows → Pay a contractor bill*
  - Owner questions 6, 7, 8, 15, 16 and 17
- **Also promised to this slice:**
  - [Finance slice 3](finance-slice-3.md) §12–§13 Q5: supplier invoices unpaid at the start sit on 2110 *Accrued expenses* per vendor; "slice 8 decides how old invoices become bills". Q6: VAT on costs can change after the books start, applies to bills after the change, and each bill line keeps the treatment it was posted with.
  - [Finance slice 6](finance-slice-6.md) §1 *Not in this slice*: "goods received over 60 days with no bill" and "2100 against open bills" land with this slice as registered checks (0076).
  - Projects: `modules/projects/goods-billing.ts` `isBilled` ("Always false until vendor bills exist"); `reverseGoods` already refuses with `goods_billed`. The PO page's *Billed* tile reads "With Finance" until now.
- **Decisions relied on:** 0005 and 0015 (statutory rules are platform data), 0012 (composite keys), 0024/0026 (approvals; refuse with no rule), 0036 (contacts; no TIN for a person in plain text), 0037 (frozen documents), 0041 (encrypted personal IDs), 0043 (guards), 0045 (goods received), 0055 (Finance overview), 0056 (posts once per source and event), 0057 (start freeze and catch-up), 0059 (posting roles), **0062** (tax on bills), 0063 and 0075 (locks refused at the source), **0065** (BILL numbered per company), 0072 (reports from lines), 0076 (registered checks).
- **New decisions (accepted 28 Dec 2026):**
  - [0079](../decisions/0079-a-bill-clears-goods-received-line-by-line-at-their-received-value.md) A bill clears goods received line by line at their received value; any price difference goes to the project's cost.
  - [0080](../decisions/0080-a-bill-is-booked-on-an-open-day-after-the-books-start-and-keeps-the-vendors-invoice-date.md) A bill is booked on an open day after the books start, keeps the vendor's invoice date, and old invoices clear accrued expenses.
  - [0081](../decisions/0081-an-individual-vendors-tax-id-is-sealed-whichever-form-it-takes.md) An individual vendor's tax ID is sealed whichever form it takes. Refines 0062.
- **Built on (branch `docs/finance-slice-8-plan` at 18a2a4cc, all of slice 7):**
  - Ledger: `modules/ledger/post.ts` (`SOURCES`, `ORIGINAL`, `SAME_KEY`, `lockCompany`), `lines.ts` (`line`, `ngnLine`, `mirror`, `present`), `roles.ts` (role map; `trade_payables`, `grni`, `input_vat`, `wip_construction`, `wip_professional_fees`, `wip_infrastructure`, `rounding` are mapped in template v2), `books.ts` (`readBooks`, `assertOpen`, `booksClosedError`, `firstOpenDay`), `seam.ts`, `sources/grn.ts` (Dr 1420 per phase / Cr 2120 per vendor and project, at each receipt line's stored `value`).
  - Close: `close/checklist/registry.ts`, `checks.ts` (`goods_not_billed` compares 2120 per `vendor:project` with `held.ts` `controlRecords`; `construction_cost` counts only `source_type = 'grn'` on 1420), `held.ts` (`deliveries`, `onGrniAt`), `close/waiting.ts` (journals waiting in a month being locked).
  - Books settings: `books_settings.vat_on_costs` (`add_to_cost` default, `claim_back`), changeable any time (`books-settings.ts`).
  - Counters: `lib/counters.ts` `nextEntityNumber` with `EntityCounterKind` already including `vendor_bill` (0065).
  - Statutory: `statutory_rules` (0040, 0041 guards: no overlap, fixed value, no truncate), `platform/statutory.ts` (`ruleOn`, `findRuleOn`, `rulesFrom`, the `MISSING` words per code), `STATUTORY_CODES` and `STATUTORY_UNITS` (`percent`, `naira`) in `packages/shared/src/statutory/codes.ts`; `vat.standard_rate` 7.5% from 1 Jan 2026 (0041).
  - Purchasing: `purchase_orders` (one company, NGN, `vat_rule_id`, `vat_rate`, `vat_amount` at the PO date), `purchase_order_lines` (`kind` `goods` | `work`, `phase_id`, `rate`, `amount`), `goods_receipts` (`vendor_id`, `entity_id`, `reversed_at`), `goods_receipt_lines` (`quantity_accepted`, `rate`, `value = round(accepted × rate, 2)`); `goods.service.ts` `reverseGoods`.
  - Vendors and contacts: `contacts` (`kind` `company` | `individual`, `tin` with `contacts_tin_company_only`, `vat_registered`, `roles` incl. `vendor`, `contractor`), `vendor_profiles` (`trades` incl. `plant_hire`, `payment_terms`, `version`), `vendors.service.ts`, web `features/vendors/vendor-page.tsx`.
  - PII: `pii/id-numbers.ts`, `pii/sealed-values.ts` (`sealValueWith`, AAD per organization, row and field), `pii/keyring.ts`, `redact()`.
  - Approvals: `approvals/plugin.ts` (`describe`, `excluded`, `execute`, `released`), `engine.ts` (`requestOrRun`, `StaleError`), `registry.ts`; `modules/projects/po.approvals.ts` and `ledger/manual/approvals.ts` as models.
  - Web: `features/procurement/po-form-page.tsx` (form pattern), `po-tiles.tsx` (Billed tile), `po-steps.tsx`; `features/finance/overview/*` (tiles), `features/finance/finance-layout.tsx` (tabs), `features/approvals/send/*`, `features/shell/finance-commands.tsx`.
- **Design boards:** [VendorBill](../design/claude-design/VendorBill.dc.html) (+ Dark, Mobile, MobileDark), SCREENS row 186 ("Vendor bills and payments", todo). It shows one approved bill with steps, amounts, a 3-way match, the vendor and a pay sheet. There is no board for **New bill**, **Bills to pay** (row 165) or **Vendor tax details** (row 178); they follow the POCreate, list and vendor page patterns (§7).
- **Journeys:** J-FIN-06 steps 1–2 become built (steps 3–4 wait for slices 9–10). J-ALL-00 step 16 gets a note. §11.
- **Flag:** every new procedure rides `forFeature('finance.vendor_bills')` (in the catalog, "Vendor bills", requires `finance.ledger`, stage `internal`). The two new checklist items ride it too. The lock and start triggers on `vendor_bills` are not behind the flag.
- **Branches:** four PRs (§10). Migrations `0107` (generated, with a hand-written enum header) and `0108` (custom).
- **Written:** 28 Dec 2026 by the architect.

## 1. Summary

**The jobs.**
- **Grace (finance officer) records BUA's cement invoice in three clicks** (J-FIN-06 step 1). Finance → **Bills** → **New bill** (1) → vendor BUA Distributors Ltd → **From PO-0007** (2). The lines fill with what is received and not billed: "Cement 42.5R · 2,000 bags × ₦9,800 · ₦19,600,000.00 · VAT 7.5% ₦1,470,000.00 · Supply of goods". She types the invoice number BUA-INV-55821, the invoice date and the invoice total from the paper, attaches the scan, and the footer reads "Matches the invoice · ₦21,070,000.00". **Send for approval** (3). The bill is BILL-0001 for Victoria Gardens Dev. Ltd, waiting for Aisha.
- **Aisha (finance manager) approves it from her inbox.** The request shows the vendor, the invoice, each line against the PO and the deliveries behind it ("2,000 of 2,000 bags received · GRN-0003, GRN-0004"), VAT "added to the project's cost", and "WHT about ₦392,000.00 · 2% supply of goods at today's rule. Worked out again on the payment date." **Approve ₦21,070,000.00 bill**. JE-0215 posts in the same transaction: Dr 2120 ₦19,600,000.00 and Dr 1420 ₦1,470,000.00 / Cr 2100 ₦21,070,000.00, every line naming BUA and the project.
- **A price that differs from the PO is never hidden.** If BUA bills ₦9,900 a bag, the line shows in amber "₦9,900 a bag · PO says ₦9,800", the approval repeats it, and the ₦80,000.00 difference on 800 bags posts to the project's cost beside the goods received.
- **Olumide sees what the group owes.** The Finance overview's **You owe** tile reads "You owe ₦47.9m · 3 bills due this week", and opens **Bills** on *To pay*.
- **Tunde (accountant) can trust 2100 and 2120 at month-end.** The close checklist gains "Trade payables agree with open bills" and "No goods received over 60 days without a bill". 2120 empties as bills clear it.

**Ships:**
- Vendor tax details on the vendor page: resident in Nigeria, state of residence, small business, and an individual's tax ID sealed through `pii/` (0081).
- Bills: `vendor_bills`, `vendor_bill_lines`, and `vendor_bill_receipt_lines` (what each line takes from each delivery, 0079). Numbered `BILL-0001` per company at creation (0065).
- New bill from a PO's received goods, with free lines (project cost, an expense or asset account, or an invoice from the old books, 0080). VAT per line from the rule on the bill date; the typed invoice total checked against the lines, with any kobo difference on its own rounding line.
- *Approve a bill* through the approval engine, with the default rule (Finance or Owner) written for every organization. The bill posts on its last approval, dated its bill date. Void posts the mirror.
- WHT category per line, pre-filled; a WHT *preview* at today's rule. The rules are seeded unverified, so slice 9 deducts with them.
- Bills page (To pay, Waiting for approval, Drafts, Paid, All), the bill page, the **You owe** tile, the PO page's *Billed* tile and **Record bill**, ⌘K, two checklist items, `isBilled` filled.

**Not in this slice:**
- Recording payments, WHT deduction, part payments, the **Spent** tile (slice 9). Statuses `part_paid` and `paid` exist in the enum but nothing sets them.
- Taxes page, remittance, WHT credit notes (slice 10).
- Vendor credit notes, retentions, mobilisation advances, foreign-currency bills (R2, spec).
- Vendor bank accounts and "name confirmed" (the board's *Pay to*). No pay-out from Vento (spec, out of scope).
- `vat_supply_treatments` (0062's platform list). Nothing in this slice reads it (Q11).
- The NRS e-invoice reference (IRN) on a bill. Recorded as an accountant question (§12); a small follow-up if a *Claim back* company pilots.
- Bills counting in Projects' actual cost and budgets (Q12).
- Reading bills with AI (a later add-on, spec).
- Bills against several POs at once. A bill takes at most one PO, plus free lines.

**Codebase facts that shaped this:**
- `goods_receipt_lines.value` is rounded per delivery line (`round(accepted × rate, 2)`), and the GRN builder posts those values to 2120. A bill that clears `round(billed qty × rate, 2)` would leave kobo on 2120 whenever a delivery is billed in parts. That is why 0079 clears per delivery line, with the last part taking the exact remainder.
- `isBilled(receiptId)` is already called by `reverseGoods`, so filling it closes the loop with no Projects change beyond the seam.
- `2100` has no required dimension in the template, but the control check compares it per vendor, so every bill line on it carries the vendor (`contact_id`). `2120` already requires contact and project.
- `statutory_unit` has only `percent` and `naira`. The migrator runs every pending migration in one transaction, and Postgres refuses a new enum value inside the transaction that adds it. 0088 solved this with `COMMIT; BEGIN;` after the enum additions; 0107 does the same.
- `contacts_tin_company_only` refuses a person's TIN on the plain column. 0062 keeps it and stores an individual's tax ID sealed. The research in §12 shows an individual's tax ID may be the NIN or a separate 13-digit Tax ID found by NIN, so 0081 seals either.
- `books_settings.vat_on_costs` holds only the current choice. Slice 3 Q6 promised "applies to bills after the change" and "each line keeps its treatment". The bill copies the setting when it posts and keeps it (Q7).
- The close checklist's `construction_cost` check counts only GRN entries on 1420, so bill lines on 1420 don't disturb it.
- Today is 28 Dec 2026. Seeded books start 30 Nov 2026, so seeded bills can be dated in December.

## 2. Domain model

| Entity | Owned by | Notes |
|---|---|---|
| **Vendor tax details** (`vendor_profiles`, new columns) | organization (vendor) | Resident (default yes), state of residence, small business, and for an individual the sealed tax ID with its last 4 and form (NIN or Tax ID). A company's TIN stays on `contacts.tin`. |
| **Bill** (`vendor_bills`, new) | company | Vendor, at most one PO, invoice number, invoice date, bill date, due date, typed invoice total, VAT rule, the attached invoice, status. `BILL-0001` per company. |
| **Bill line** (`vendor_bill_lines`, new) | company (through its bill) | Kind `po` (a PO line: quantity × rate), `project` (project, phase and cost role), `account` (an allowed account), or `old_books` (clears 2110). Amount, VAT, WHT category, description. |
| **Delivery taken** (`vendor_bill_receipt_lines`, new) | company (through its bill) | For a `po` line: which goods-received line it takes, how much, and on approval the 2120 value it clears (0079). |
| **Unbilled goods** | read model | Per PO line: accepted on live deliveries, less what non-void bills take. |
| **WHT preview** | read model | Per line: the rule for the category and the vendor's residency in force today, doubled without a TIN. Shown, never stored. |

### Lifecycle
```
Bill:  draft ──Send for approval──▶ waiting ──last approval──▶ approved ──(slice 9)──▶ part_paid ─▶ paid
         ▲                            │                            │
         └───rejected, expired, ──────┘                            └──Void (reason, no payment)──▶ void
             cancelled (released)                                        (posts the mirror)
       draft or waiting ──Void (reason)──▶ void (nothing posted)
```

### Rules
1. **Books first (Q1).** A bill can be created only for a company whose books have started (opening balances approved). Before that: "Start Victoria Gardens Dev. Ltd's books first. Bills post to the ledger, so they wait for its opening balances." with **Open Books settings**.
2. **Dates (0080).** *Invoice date* is the vendor's date as printed (any day, not after today in Lagos). *Bill date* is the day it is booked: on or after the invoice date, after the books' start, not in a locked month, not after today. It defaults to the invoice date, or to the first open day when the invoice date is closed ("October is locked, so this bill is booked on 1 Nov 2026. The invoice date stays 28 Oct."). *Due date* defaults to the invoice date + 30 days, on or after the invoice date.
3. **Invoice number** is unique per vendor in the company among bills that aren't void, compared without case, spaces or dashes: "BUA-INV-55821 from BUA Distributors Ltd is already recorded as BILL-0012."
4. **One company, one vendor, at most one PO.** The PO must be the vendor's and the company's, approved or later, not cancelled. Free lines' projects must be in the bill's company.
5. **From a PO (0079):** a `po` line takes up to the PO line's unbilled quantity at the PO rate by default. The rate can change; a different rate shows in amber and on the approval. More than unbilled is refused: "Only 800 bags are received and not billed on PO-0007." The line's quantity is taken from live deliveries oldest first. Draft and waiting bills hold what they take (Q5).
6. **Free lines:**
   - *Project cost*: project, phase and what it is (construction, the default; professional fees; infrastructure), amount.
   - *Account*: an active, non-control account switched on in the company: expense accounts, prepayments, land held (1410), fixed assets, and the property-under-development accounts with a project. Banks, clearing, tax, control and equity accounts are refused.
   - *Invoice from the old books* (0080): only 2110 *Accrued expenses*, VAT none (it was in the old figure), memo "Unpaid at the start". Offered while the company's 2110 balance, over every contact (the openings and manual journals carry none), less what draft and waiting old-books lines hold, is above zero. Lines above that remainder are refused: "Only ₦1,500,000.00 from the old books is left to bill on Accrued expenses." (or "Nothing from the old books is left…"), CONFLICT `old_books_over` with `left`. Approved lines have already debited 2110, so they are inside the balance and never subtracted again.
7. **VAT (Q7):** per line, `round(amount × rate / 100, 2)` with the `vat.standard_rate` rule on the bill date when the vendor is VAT registered, or none. Nothing else can be typed. A VAT-registered vendor's line set to none needs a reason shown on the approval ("Exempt supply"). On a bill from a PO, when the bill's VAT on the PO lines differs from the PO's VAT on the same quantities at the PO rate, it shows: "VAT on the PO was ₦1,470,000.00".
8. **Invoice total (Q6):** typed from the paper. The lines' total (amounts + VAT) must agree within ₦1.00; any difference under that is the bill's *rounding* and posts to the `rounding` role (7900) on its own line. ₦1.00 or more is refused: "The lines come to ₦21,070,000.00 and the invoice says ₦21,070,500.00. Check the lines or the invoice total."
9. **The invoice is attached** before **Send for approval**: "Attach the invoice before sending this bill for approval." A draft can save without it.
10. **WHT category** per line, from the list (Q9, Q10): Building construction, Other construction, Supply of goods, Professional services, Rent or hire, Interest, Brokerage, Directors' fees, Other services, None. Pre-filled: a PO `goods` line → Supply of goods; a PO `work` line → Building construction; a free line → Building construction for a contractor, Rent or hire for a `plant_hire` trade, Supply of goods for a vendor; an old-books line → the vendor's usual one or none until picked. The picker says under Supply of goods: "Goods bought from a dealer. Goods the vendor makes itself have no WHT: pick None."
11. **Approval:** *Approve a bill* (`finance.bill.approve`). The maker and anyone who changed the draft can't approve: "You made this bill, so someone else approves it." No rule refuses (money).
12. **Posting** on the last approval, in the approving transaction, dated the bill date (§5). The VAT on costs setting is copied onto the bill then and never changes (Q7).
13. **Void** (Finance edit, reason 3–300 characters) on a draft, waiting or approved bill with no payment. Waiting: the request is cancelled first. Approved: the mirror posts on the Lagos day of the void (since PR 5, decision 0082: the void of an approved bill goes for approval, and the mirror posts on the day it's approved; §5 addendum). The number stays used; the deliveries it took are free again.
14. **Editing:** only drafts, by Finance create, with the version. A waiting bill is changed by cancelling its request. Approved bills never change.
15. **Statuses on read:** due and overdue are worked out with Lagos today: "Due 9 Jan 2027", "12 days overdue".

## 3. Database

**`0107_vendor_bills`** (generated by drizzle-kit, then a hand-written header, as 0088):
- **Header, before `COMMIT; BEGIN;`:**
  - `ledger_source` ADD VALUE IF NOT EXISTS `vendor_bill`;
  - `ledger_event` ADD VALUE IF NOT EXISTS `voided`;
  - `statutory_unit` ADD VALUE IF NOT EXISTS `multiplier`;
  - `file_purpose` ADD VALUE IF NOT EXISTS `vendor_invoice`;
  - `ledger_posting_role` ADD VALUE IF NOT EXISTS `accrued_expenses` (2110, for old-books lines; code posts to roles, never to codes, 0059).

  0088's comment explains why: 0108 inserts rows using `multiplier` and `accrued_expenses`, and the migrator runs every pending migration in one transaction.
- **New enums:** `vendor_bill_status` (`draft`, `waiting`, `approved`, `part_paid`, `paid`, `void`); `vendor_bill_line_kind` (`po`, `project`, `account`, `old_books`); `wht_category` (`building_construction`, `other_construction`, `supply_goods`, `professional_services`, `rent`, `interest`, `brokerage`, `directors_fees`, `other_services`, `none`); `vendor_tax_id_form` (`nin`, `tax_id`).
- **`vendor_profiles`, new columns** (all safe adds):
  - `tax_resident boolean not null default true`;
  - `tax_state text` (null, or one of `NIGERIAN_STATES`; checked against the list in a constraint generated from the shared list);
  - `small_business boolean not null default false`;
  - `tax_id_ciphertext bytea`, `tax_id_key_id uuid`, `tax_id_hash bytea`, `tax_id_last4 text`, `tax_id_form vendor_tax_id_form` (all set or all null);
  - checks: `tax_id_last4 ~ '^[0-9]{4}$'`; `octet_length(tax_id_hash) = 32`.
  - FK `(organization_id, tax_id_key_id)` → `organization_data_keys (organization_id, id)`.
- **`vendor_bills`:**
  - **Columns:**
    - `id`, `organization_id`, `entity_id`;
    - `number text not null` (`^BILL-[0-9]{4,}$`);
    - `vendor_id uuid not null`;
    - `purchase_order_id uuid`;
    - `invoice_number text not null` (1–40), `invoice_key text generated always as (upper(regexp_replace(invoice_number, '[\s\-/.]', '', 'g'))) stored`;
    - `invoice_date date not null`, `bill_date date not null`, `due_date date not null`;
    - `currency char(3) not null default 'NGN'`;
    - `subtotal`, `vat_amount`, `rounding_amount`, `total`, `invoice_total` (all `numeric(14,2) not null`);
    - `vat_rule_id uuid` (FK `statutory_rules`, restrict), `vat_rate numeric(7,4)` (both or neither);
    - `vat_on_costs vat_on_costs` (null until approved);
    - `invoice_file_id uuid`;
    - `note text`;
    - `status vendor_bill_status not null default 'draft'`, `version integer not null default 1`;
    - `approval_request_id uuid`, `approved_at timestamptz`, `approved_by_user_id`;
    - `voided_at timestamptz`, `voided_by_user_id`, `void_reason text`;
    - `created_by_user_id not null`, `updated_by_user_id`; timestamps.
  - **Keys:**
    - `unique (org, id)`, `unique (org, entity, id)` (lines and allocations key through it);
    - `unique (org, entity, number)`;
    - partial unique `(org, entity, vendor_id, invoice_key) where status <> 'void'`;
    - FK `(org, entity)` → `books_settings (organization_id, entity_id)` (a bill needs books);
    - FK `(org, vendor_id)` → `vendor_profiles (organization_id, contact_id)`;
    - FK `(org, purchase_order_id)` → `purchase_orders (organization_id, id)`;
    - FK `(org, invoice_file_id)` → `files (organization_id, id)`, and `unique (invoice_file_id)`;
    - FK `(org, approval_request_id)` → `approval_requests`.
  - **Checks:**
    - `currency = 'NGN'` (foreign bills are R2);
    - `bill_date >= invoice_date`; `due_date >= invoice_date`;
    - `subtotal >= 0`, `vat_amount >= 0`, `total > 0`, `invoice_total > 0`;
    - `total = subtotal + vat_amount + rounding_amount`; `rounding_amount = invoice_total - (subtotal + vat_amount)`; `abs(rounding_amount) < 1.00` (the product tolerance, Q6);
    - `(vat_rule_id is null) = (vat_rate is null)`;
    - approved fields: `(approved_at is null) = (approved_by_user_id is null)`, set exactly when status is `approved`, `part_paid` or `paid`, or `void` after approval; `vat_on_costs` set exactly when `approved_at` is;
    - void fields all set or all null, set exactly when `status = 'void'`, reason 3–300;
    - `status in ('draft', 'void') or invoice_file_id is not null`;
    - `invoice_number`, `note` lengths; `version >= 1`.
  - **Indexes:**
    - `(org, entity, status, due_date)` (To pay and You owe);
    - `(org, status, due_date) where status in ('approved','part_paid')` (the overview across companies);
    - `(org, entity, created_at desc)` (All);
    - `(org, vendor_id, status)` (the vendor's bills, the control check);
    - `(org, purchase_order_id) where purchase_order_id is not null`;
    - one per user FK and `approval_request_id`, `vat_rule_id`.
- **`vendor_bill_lines`:**
  - **Columns:**
    - `id`, `organization_id`, `entity_id`, `bill_id`, `position smallint not null`;
    - `kind vendor_bill_line_kind not null`;
    - `purchase_order_line_id uuid`, `project_id uuid`, `phase_id uuid`;
    - `cost_role ledger_posting_role` (`project` kind: `wip_construction`, `wip_professional_fees` or `wip_infrastructure`);
    - `account_id uuid` (`account` and `old_books` kinds);
    - `description text not null`, `unit text`;
    - `quantity numeric(14,3)`, `rate numeric(14,2)`, `po_rate numeric(14,2)` (`po` kind);
    - `amount numeric(14,2) not null`;
    - `vat_amount numeric(14,2) not null default 0`, `no_vat_reason text`;
    - `wht_category wht_category not null`;
    - `cleared_ngn numeric(14,2)` (`po` kind: the 2120 it clears; set at approval);
    - timestamps.
  - **Keys:** `unique (org, id)`; `unique (org, bill_id, id)`; `unique (bill_id, position)`; FK `(org, entity, bill_id)` → `vendor_bills (org, entity, id)`; FK `(org, purchase_order_line_id)` → `purchase_order_lines`; FK `(org, project_id, phase_id)` → `project_phases (organization_id, project_id, id)`; FK `(org, project_id)` → `projects`; FK `(org, account_id)` → `ledger_accounts`.
  - **Checks:**
    - by kind: `po` has a PO line, project, phase, quantity > 0, rate > 0, `po_rate`, `amount = round(quantity * rate, 2)`, no account or cost role; `project` has project, phase and cost role in the three, no PO line or account; `account` has an account, no PO line or cost role (a project optional, required by the trigger when the account needs one); `old_books` has an account, no project, VAT 0;
    - `amount > 0`; `vat_amount >= 0`;
    - `no_vat_reason` 3–120 characters or null;
    - `cleared_ngn` only on `po` lines, `>= 0`;
    - `position between 1 and 100`; description 2–500; unit 1–16.
  - **Indexes:** `(org, bill_id, position)`; `(org, purchase_order_line_id) where kind = 'po'`; `(org, project_id) where project_id is not null`; `(org, account_id) where account_id is not null`.
- **`vendor_bill_receipt_lines`** (what each `po` line takes from each delivery, 0079):
  - **Columns:** `id`, `organization_id`, `entity_id`, `bill_id`, `bill_line_id`, `goods_receipt_id`, `goods_receipt_line_id`, `purchase_order_line_id`, `quantity numeric(14,3) not null`, `cleared_ngn numeric(14,2)` (null until approval), timestamps.
  - **Keys:** `unique (org, id)`; `unique (bill_line_id, goods_receipt_line_id)`; FK `(org, bill_id, bill_line_id)` → `vendor_bill_lines (org, bill_id, id)`; FK `(org, entity, bill_id)` → `vendor_bills`; FK `(org, goods_receipt_line_id)` → `goods_receipt_lines (organization_id, id)`; FK `(org, purchase_order_id, goods_receipt_id)` through the receipt (add `unique (org, id, purchase_order_line_id)` on `goods_receipt_lines` if drizzle needs the key; else checked by trigger).
  - **Checks:** `quantity > 0`; `cleared_ngn is null or cleared_ngn >= 0`.
  - **Indexes:** `(org, goods_receipt_line_id)` (what's left on a delivery line, `isBilled`, the guards); `(org, goods_receipt_id)`; `(org, bill_id)`.
- **Schema checks moved by hand:** drizzle-kit regenerates `journal_entries_source_event` and `journal_entries_mirror_names_original` from `LEDGER_SOURCE_EVENTS` and `MIRROR_EVENTS`. Move both to 0108, as slice 7 moved its pair to 0105.

**`0108_vendor_bills_guards`** (custom SQL, as 0100, 0103 and 0105):
1. **`journal_entries_source_event`** re-added NOT VALID with `('vendor_bill','recorded')` and `('vendor_bill','voided')`, then validated; **`journal_entries_mirror_names_original`** the same with `voided` among the mirror events. Both hold ACCESS EXCLUSIVE on `journal_entries` until the migrator commits (as 0105).
2. **`vendor_bills_open`** (before insert, and before update of `bill_date` or `status`): `PERFORM ledger_source_open(org, entity, bill_date, 'a bill')` while the row isn't `void`, so locks and the start refuse it with 0103's hint. Also refuses any bill whose books haven't started (`books_not_started`, Q1).
3. **`vendor_bills_flow`** (before update, delete; truncate refused):
   - delete refused always (the number is used);
   - `organization_id`, `entity_id`, `number`, `vendor_id`, `created_by_user_id`, `created_at` never change;
   - status moves only: `draft → waiting`, `waiting → draft`, `waiting → approved`, `draft|waiting|approved → void`, and later slices' `approved → part_paid → paid`;
   - in `approved` and after, nothing but status, the void fields and `updated_*` changes;
   - `version` rises by one on every change.
4. **`vendor_bill_lines_draft_only`**, **`vendor_bill_receipt_lines_draft_only`** (before insert, update, delete): only while the bill is `draft`, except setting `cleared_ngn` (null → value, once) in the approving transaction, when the bill is moving to `approved`. Truncate refused.
5. **`vendor_bill_lines_check`** (before insert or update):
   - `po`: the PO line is on the bill's PO; its project and phase equal the line's; `po_rate` equals the PO line's rate;
   - `project`, `account` with a project: the project is in the bill's company (`projects.entity_id`);
   - `account`: the account is live, switched on in the company, not control, not of subtypes `bank`, `cash`, `clearing`, `tax_receivable`, `tax_payable`, `payable`, `goods_not_billed`, `contract_liability`, `refund_liability`, `suspense`, `payroll_payable`, `loan`, `intercompany_*`, equity, income; an account that requires `project` has one;
   - `old_books`: the account is the one mapped to the `accrued_expenses` role in the organization (`ledger_posting_roles`), live and switched on in the company.
6. **`vendor_bill_receipt_lines_check`** (before insert or update; at commit, a deferred constraint trigger per goods-received line touched):
   - the delivery is the bill's vendor's, in the bill's company, on the bill line's PO line, and not reversed;
   - Σ quantity over bills not `void`, per goods-received line, ≤ its `quantity_accepted`;
   - at commit, per goods-received line: Σ `cleared_ngn` over approved (non-void) bills ≤ its `value`, and equal to it when Σ quantity equals `quantity_accepted`.
7. **`goods_receipts_not_billed`** (before update of `reversed_at` on `goods_receipts`): refused while any non-void bill takes one of its lines, with `goods_billed` (the service already says "GRN-0003 is billed on BILL-0001. Void the bill first."). Belt and braces for `isBilled`.
8. **`vendor_bills_totals`** (deferred constraint trigger, at commit, on bills and lines): `subtotal = Σ amount`, `vat_amount = Σ vat_amount`; each line's VAT is 0 or `round(amount * vat_rate / 100, 2)`; VAT is 0 on every line when `vat_rate` is null; `old_books` lines have VAT 0.
9. **`vendor_bills_posted`** (deferred constraint trigger, at commit, on `vendor_bills`): once `approved_at` is set, a `posting_links` row (`vendor_bill`, `recorded`, `posted`) exists, its entry is in the bill's company, dated `bill_date`, and credits the `trade_payables` account `total` with `contact_id = vendor_id` (a negative rounding still nets inside the total). Once voided after approval, a `voided` link exists whose entry reverses it.
10. **`vendor_profiles_tax_id`** (before insert or update): sealed tax ID only when the contact is an `individual`; changing a contact with a sealed tax ID to `company` is refused ("Remove Ade Okafor's NIN before making them a company."). Lives on `contacts` too (before update of `kind`).
11. **Statutory rules**, idempotent inserts as 0041 and 0062, `verified_at` null (§12 for sources and status):

| Code | Value | Unit | From | Status |
|---|---|---|---|---|
| `wht.building_construction.resident` / `.non_resident` | 2 / 5 | percent | 2025-01-01 | High |
| `wht.other_construction.resident` / `.non_resident` | 5 / 10 | percent | 2025-01-01 | High |
| `wht.supply_goods.resident` / `.non_resident` | 2 / 5 | percent | 2025-01-01 | Resident high; **non-resident needs confirmation** (PwC lists none) |
| `wht.professional_services.resident` / `.non_resident` | 5 / 10 | percent | 2025-01-01 | High |
| `wht.rent.resident` / `.non_resident` | 10 / 10 | percent | 2025-01-01 | **Needs confirmation** |
| `wht.interest.resident` / `.non_resident` | 10 / 10 | percent | 2025-01-01 | **Needs confirmation** |
| `wht.brokerage.resident` / `.non_resident` | 5 / 10 | percent | 2025-01-01 | High |
| `wht.directors_fees.resident` / `.non_resident` | 15 / 20 | percent | 2025-01-01 | High |
| `wht.other_services.resident` / `.non_resident` | 2 / 5 | percent | 2025-01-01 | Medium (Q10) |
| `wht.no_tin_multiplier` | 2 | multiplier | 2025-01-01 | High that it doubles; **cap and passive-income exclusion need confirmation** |
| `wht.small_business_monthly_limit` | 2,000,000 | naira | 2025-01-01 | High |

   Each row's `source` reads "Deduction of Tax at Source (Withholding) Regulations 2024, First Schedule (gazetted 2 Oct 2024, effective 1 Jan 2025); continued under the Nigeria Tax Administration Act 2025 from 1 Jan 2026: continuation to be confirmed by the accountant." **Not seeded** (Q11): `wht.small_business_turnover_limit` (₦25m, ₦50m or ₦100m in different sources; Vento never computes a vendor's turnover), the remittance days and `vat.return_due_day` (slice 10), `vat.input_claim_years` (no reader yet).
12. **Posting role** `accrued_expenses` mapped to each existing chart's 2110 (`insert … select` from `ledger_accounts` where `code = '2110'`, skipping organizations that already map the role or renamed the code away; those are listed in the PR description for the accountant to map by hand on the chart page). The chart template becomes version 3 with 2110 carrying the role, so new charts get it when copied.
13. **Default approval rule** *Approve a bill* for every organization with an active owner and no rule for the action yet: any amount, one step, Finance or Owner, all companies (as 0103 did for reopen).

**Migration safety:**
- 0107: four enum values (committed early, as 0088), four new enums, three empty tables, seven nullable or defaulted columns on `vendor_profiles` (small table). No backfill.
- 0108: triggers on the new tables; one trigger on `goods_receipts` (before update of `reversed_at`, no scan); two checks on `journal_entries` re-added and validated under ACCESS EXCLUSIVE (one scan); about 20 rows in `statutory_rules`; one role row and one approval rule row per organization.
- Pre-deploy queries for the PR description: `select count(*) from journal_entries` (the validate's scan) and from `organizations` (rule rows).

## 4. Contract (`packages/shared/src/bills/`, zod)

Pure helpers beside the schemas, used by the API and the web:
- `lineAmount(quantity, rate)` → `round(q × r, 2)`; `lineVat(amount, ratePercent)` → `round(amount × rate / 100, 2)`; half up once, decimal.js.
- `billTotals(lines, invoiceTotal)` → `{ subtotal, vat, rounding, total, agrees }` with `INVOICE_ROUNDING_LIMIT = '1.00'` (product rule, Q6).
- `takeFromDeliveries(quantity, deliveries)` → allocations oldest received first (0079).
- `clearedValue(allocation, deliveryLine, alreadyCleared)` → the exact remainder when the allocation finishes the delivery line, else `round(qty × rate, 2)` (0079).
- `whtPrefill(line, vendor)` (rule 10); `invoiceKey(text)` (the database's generated key, twin-tested).
- `billDueWords(dueDate, today)` → "Due 9 Jan 2027" / "Due today" / "12 days overdue".
- `GOODS_UNBILLED_DAYS = 60` (the spec's checklist item; a product rule).

These are product rules, not statutory values. WHT rates, the multiplier and the VAT rate are only ever read from `statutory_rules`.

```ts
billStatus = z.enum(['draft','waiting','approved','part_paid','paid','void'])
billLineKind = z.enum(['po','project','account','old_books'])
whtCategory = z.enum(['building_construction','other_construction','supply_goods','professional_services',
  'rent','interest','brokerage','directors_fees','other_services','none'])
projectCostRole = z.enum(['wip_construction','wip_professional_fees','wip_infrastructure'])

billLineInput = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('po'), purchaseOrderLineId: id, quantity: quantity3, rate: money,
    vat: z.enum(['standard','none']), noVatReason: z.string().trim().min(3).max(120).optional(), whtCategory }),
  z.strictObject({ kind: z.literal('project'), projectId: id, phaseId: id, costRole: projectCostRole,
    description, amount: money, vat, noVatReason, whtCategory }),
  z.strictObject({ kind: z.literal('account'), accountId: id, projectId: id.optional(), description,
    amount: money, vat, noVatReason, whtCategory }),
  z.strictObject({ kind: z.literal('old_books'), description, amount: money, whtCategory }),
])
billInput = z.strictObject({ entityId: id, vendorId: id, purchaseOrderId: id.nullable(),
  invoiceNumber: z.string().trim().min(1).max(40), invoiceDate: isoDate, billDate: isoDate,
  dueDate: isoDate, invoiceTotal: money, invoiceFileId: id.nullable(), note: z.string().trim().max(300).optional(),
  lines: z.array(billLineInput).min(1).max(100) })
updateBillInput = billInput.omit({ entityId: true }).extend({ id, version: z.number().int().min(1) })

billRow = z.object({ id, number: z.string(), entityId: id, companyName: z.string(), vendor: z.object({ id, name: z.string() }),
  invoiceNumber: z.string(), invoiceDate: isoDate, billDate: isoDate, dueDate: isoDate, dueWords: z.string(),
  overdue: z.boolean(), total: money, status: billStatus, purchaseOrder: z.string().nullable(), waitingFor: z.string().nullable() })
listBillsInput = paginationInput.extend({ entityId: id.optional(),
  chip: z.enum(['to_pay','waiting','drafts','paid','all']).default('to_pay'),
  vendorId: id.optional(), projectId: id.optional(), search: z.string().trim().max(40).optional() })
bill = billRow.extend({ lines: z.array(billLine).max(100), totals, vatOnCosts: vatOnCostsSchema.nullable(),
  vatRule: z.object({ rate: z.string(), source: z.string(), verified: z.boolean() }).nullable(),
  match: poMatch.nullable(), vatOnPo: money.nullable(), whtPreview: whtPreview, vendorTax: vendorTaxSummary,
  invoiceFile: fileRef.nullable(), entry: z.object({ id, number: z.string() }).nullable(),
  voidEntry: z.object({ id, number: z.string() }).nullable(), history: z.array(billEvent).max(50),
  approval: approvalState.nullable(), can: z.object({ edit: z.boolean(), send: z.boolean(), void: z.boolean() }) })
poMatch = z.object({ purchaseOrder: z.object({ id, reference: z.string() }), lines: z.array(z.object({
  purchaseOrderLineId: id, description: z.string(), unit: z.string(), ordered: quantity3, received: quantity3,
  billedBefore: quantity3, heldByOthers: quantity3, thisBill: quantity3, poRate: money, billRate: money,
  deliveries: z.array(z.object({ reference: z.string(), receivedOn: isoDate, quantity: quantity3 })).max(50),
  result: z.enum(['matches','rate_differs','over_unbilled']) })).max(100) })
whtPreview = z.object({ asOf: isoDate, lines: z.array(z.object({ position: z.number(), category: whtCategory,
  rate: z.string().nullable(), doubled: z.boolean(), amount: money.nullable(), missing: z.boolean() })),
  total: money, note: z.string() })            // "Worked out again on the payment date."
unbilledInput = z.strictObject({ purchaseOrderId: id, excludeBillId: id.optional() })
unbilled = z.object({ purchaseOrder, lines: z.array(z.object({ purchaseOrderLineId: id, kind: poLineKind,
  description: z.string(), unit: z.string(), phase: z.string(), rate: money, ordered: quantity3,
  received: quantity3, billed: quantity3, held: quantity3, available: quantity3 })), vatOnPoRate: z.string().nullable() })
billDraft = z.object({ entityId: id, companyName: z.string(), books: booksViewState, vendor: vendorTaxSummary.nullable(),
  purchaseOrder: unbilled.nullable(), vatRule: ..., billDate: isoDate, dueDate: isoDate, firstOpenDay: isoDate,
  oldBooksBalance: money /* the company's 2110 left to bill from the old books (0080), not the vendor's */ })
sendBillInput = z.strictObject({ id, version: z.number().int().min(1), reason: z.string().trim().max(300).optional() })
voidBillInput = z.strictObject({ id, version: z.number().int().min(1), reason: z.string().trim().min(3).max(300) })

vendorTaxDetails = z.object({ vendorId: id, kind: contactKind, resident: z.boolean(), state: nigerianState.nullable(),
  smallBusiness: z.boolean(), smallBusinessRule: z.string().nullable(),   // "₦2,000,000.00 a month, with a TIN"
  taxId: z.object({ form: z.enum(['nin','tax_id','company_tin']), last4: z.string() }).nullable(),
  vatRegistered: z.boolean(), version: z.number().int() })
updateVendorTaxInput = z.strictObject({ vendorId: id, version: z.number().int().min(1), resident: z.boolean(),
  state: nigerianState.nullable(), smallBusiness: z.boolean(),
  taxId: z.discriminatedUnion('action', [z.strictObject({ action: z.literal('keep') }),
    z.strictObject({ action: z.literal('remove') }),
    z.strictObject({ action: z.literal('set'), form: z.enum(['nin','tax_id']), number: z.string() })]) })
```

The tax ID number travels only in the POST body of `vendorTax.update` (0041), is validated with words that never echo it ("A NIN has 11 digits. This one has 9." / "A Tax ID has 13 digits. This one has 12."), and is never returned.

**Procedures.** `financeContract.bills` and `financeContract.vendorTax` on `forFeature('finance.vendor_bills')`:

| Procedure | In → out | Errors |
|---|---|---|
| `bills.list` | `listBillsInput` → `paginated(billRow)`; To pay by due date, others newest first | – |
| `bills.get` | `{ id }` → `bill` | NOT_FOUND |
| `bills.draft` | `{ entityId?, vendorId?, purchaseOrderId?, billDate? }` → `billDraft` (its `vatRule` is the rule on `billDate`, today without one) | NOT_FOUND (PO or vendor elsewhere) |
| `bills.unbilled` | `unbilledInput` → `unbilled` | NOT_FOUND |
| `bills.create` | `billInput` → `bill` | CONFLICT `books_not_started`, `books_locked`, `before_books`, `invoice_exists` (data `{ billId, number }`), `over_unbilled`, `invoice_total_differs`, `vat_rule_missing`, `vendor_archived`, `po_not_billable` ("PO-0007 is cancelled, so it can't be billed."), `account_not_allowed`. BAD_REQUEST `date_in_future`, `bill_before_invoice`, `due_before_invoice`, `project_other_company`, `po_other_vendor`. |
| `bills.update` | `updateBillInput` → `bill` | as create, plus NOT_FOUND, CONFLICT `stale`, `bill_not_draft` |
| `bills.send` | `sendBillInput` → `{ bill, notice }` (the engine's result; emails after commit) | CONFLICT `stale`, `bill_not_draft`, `invoice_missing`, `no_rule` (the engine's words), `books_locked` |
| `bills.void` | `voidBillInput` → `bill` | NOT_FOUND. CONFLICT `stale`, `bill_void`, `bill_paid` (slice 9), `books_locked` (void day) |
| `vendorTax.get` | `{ vendorId }` → `vendorTaxDetails` | NOT_FOUND |
| `vendorTax.update` | `updateVendorTaxInput` → `vendorTaxDetails` | NOT_FOUND. CONFLICT `stale`. BAD_REQUEST `tax_id_format`, `tax_id_not_for_company` ("A company's TIN is on its contact details."), `state_required` (resident individual with a tax ID and no state) |

The request's **Cancel request** uses the engine's own procedure, as every plug-in does.

**Changes to existing schemas and words:**
- `ledger/enums.ts`: `LEDGER_SOURCES` + `vendor_bill`; `LEDGER_EVENTS` + `voided`; `LEDGER_SOURCE_EVENTS` + `vendor_bill: ['recorded','voided']`; `MIRROR_EVENTS` + `voided`; `POSTING_ROLE_LABELS` + `accrued_expenses`. `chart-template.ts` version 3.
- `ledger/month-lock.ts`: `CLOSE_CHECK_KEYS` + `trade_payables`, `goods_unbilled` (appended); `checkLink` + `{ kind: 'bills', entityId, chip }` and `{ kind: 'goods_unbilled', entityId, through }`.
- `statutory/codes.ts`: the codes in §3 appended to `STATUTORY_CODES`; `multiplier` appended to `STATUTORY_UNITS`. `platform/statutory.ts` gains each code's refusal words ("No WHT rate for building construction on 5 Jan 2027. Ask Vento Real Estate support.", the spec's copy) and reason `wht_rule_missing`.
- `approvals/catalog.ts`: `finance.bill.approve` (module `finance`, feature `finance.vendor_bills`, label "Approve a bill", doing "Approving a bill", chip "Bills", `hasAmount: true`, `irreversible: false`, `whenNoApprover: 'refuse'`, `whenNoRule: 'refuse'`, extra condition "Not whoever made or changed it", approve label "Approve ₦21,070,000.00 bill", defaults one step Finance or Owner).
- `finance/overview-schema.ts`: the `youOwe` tile (`total`, `count`, `dueThisWeek`, `overdue`, per company).
- `projects` PO schema: `billed` (quantity and amount, approved bills only) on the PO page read.
- `files/purposes.ts`: `vendor_invoice` (feature `finance.vendor_bills`, module `finance`, action `create`, 25 MiB, PDF or photo).
- `common/errors.ts`: the reasons above. `audit/labels.ts`: `finance.vendor_tax.updated`, `finance.bill.created`, `.updated`, `.requested`, `.approved`, `.sent_back`, `.voided`.

## 5. Services

**Vendor tax details (`modules/finance/bills/vendor-tax.ts`).**
- Read: the profile and contact by `organization_id` from context; `taxId.form = 'company_tin'` with the last 4 of `contacts.tin` for a company, the sealed last 4 for an individual. `smallBusinessRule` from `wht.small_business_monthly_limit` today.
- Update in one transaction: `vendor_profiles … for update`; version check; a set tax ID is normalised (digits only), validated by form (NIN 11 digits, Tax ID 13 digits), sealed under the active data key with the AAD 0062 names, `vento:pii:v1|<org>|<contact>|tin` (`pii/id-numbers.ts` gains a field parameter; `id_number` stays the default), hashed with the id-number keyed hash (`idHashWith`, input `nin:NG:<number>` or `tax_id:NG:<number>`), last 4 kept; remove nulls all five; audit `finance.vendor_tax.updated` with which fields changed (`taxId: 'added' | 'removed' | 'replaced'`), never a value or the last 4.
- `redact()` already drops `ciphertext`; add `taxId`, `tax_id` and `number` under `taxId` to its key list, and the planted-number test (0041) covers `vendorTax.update`.

**Old books left (`bills/old-books.ts`).** The company's 2110 balance (credit less debit, every contact) less Σ old-books line amounts on draft and waiting bills, `excludeBillId` left out. Drafts hold their old-books amounts as PO lines hold goods (Q5): create and update check the lines against it after the PO lock, under a transaction-scoped advisory lock per company, so two drafts can't both claim the same balance; approval checks again under the same lock (a journal may have moved 2110 since sending) and refuses with `StaleError` and the same words.

**Unbilled goods (`bills/unbilled.ts`).** One query per PO: per PO line, accepted on live deliveries; Σ quantity of allocations on bills not `void` (split into approved and held by draft or waiting); available = accepted − all of it. `excludeBillId` leaves the draft being edited out. Deliveries listed oldest first with what each still has.

**Create and update a draft (`bills/draft.ts`).** One transaction:
1. `companyInScope` (Finance create, the bill's company); books started (Q1); `assertOpen(bill_date)` with the spec's words; dates (rule 2).
2. **Every project the bill names `for key share`, in id order** (the PO's project, read unlocked, and each free line's), then the vendor live; the PO the vendor's and the company's, not cancelled; **PO `for update`**, then its live deliveries' lines `for share`, in id order. This is goods received's own order (books → project `for update` → PO → receipt), so a reversal and a bill queue on the project, then the PO row. The project share must come before the PO: the line insert's foreign key takes it anyway, and taken after the PO it deadlocks against a delivery holding the project and waiting for the PO (found by the PR 1 race test). `approveBill` follows the same order.
3. Invoice key unique (the partial index is the backstop).
4. Each `po` line: take its quantity from deliveries oldest first (`takeFromDeliveries`); more than available → `over_unbilled` with the unit words.
5. VAT: `ruleOn('vat.standard_rate', bill_date)` when the vendor is VAT registered; line VAT standard or none.
6. Totals and the invoice total (rule 8).
7. Create: `nextEntityNumber(tx, org, entity, 'vendor_bill')`, insert bill, lines, allocations; audit `finance.bill.created`. Update: version check, delete and re-insert lines and allocations (draft only), audit `.updated` with before and after.

**Send (`bills/send.ts`).** Version, draft, invoice attached, books still open on the bill date, then `requestOrRun(tx, ctx, billApprovalPlugin, { payload: { billId, version }, reason })`. The bill moves to `waiting` with the request id. With no rule the engine refuses before anything is saved.

**Approval plug-in (`bills/approvals.ts`).**
- `permission`: `finance.create` (the maker's, checked again at the last approval).
- `subject`: the bill. `describe`: company, vendor, invoice number and dates, each line (PO line with ordered, received and billed, the deliveries taken; free lines with their target in plain words), "₦9,900 a bag · PO says ₦9,800", "VAT on the PO was …", VAT treatment ("added to the project's cost" or "claimed back"), any no-VAT reason, the WHT preview, the rounding line if any, and the amount (bill total, NGN).
- `excluded`: `created_by_user_id` and every user who wrote a `finance.bill.updated` event: "You made this bill, so someone else approves it." / "You changed this bill, so someone else approves it."
- `execute` → `approveBill(tx, ctx, payload, meta)`:
  1. bill `for update`; version and `waiting` (else `StaleError` "This bill changed after it was sent. Check it and send again.");
  2. the bill's projects `for key share` in id order, then the PO `for update` and its deliveries' lines `for share` (same order as draft, §5 step 2);
  3. re-check: books started; `assertOpen(bill_date)` (a lock since sending expires the request with the locked words); vendor live; each allocation's delivery still live; accounts still usable. Approval does **not** check catch-up. That is safe: a bill is always dated after the start (rule 1), so catch-up never covers it, and its clearing of 2120 is its own entry. If catch-up stopped before posting the deliveries, 2120 shows a debit after approval and goes to nil once catch-up posts them, and `goods_not_billed` stays done throughout because the records side counts the same deliveries and clearings (PR 2's tester proved this in `bills.posting-edges.test.ts`, "an approval while catch-up is stopped");
  4. work out each allocation's `cleared_ngn` with `clearedValue` against approved bills only, and each `po` line's `cleared_ngn` as their sum;
  5. compare `books_settings.vat_on_costs` with the treatment the request recorded at sending (`vatOnCosts` in the payload, the one the approver read). If it differs, `StaleError` "VAT on costs changed since this was sent. Send it again." and nothing posts. Otherwise copy it onto the bill; status `approved`, approver, `approved_at = now()` (sql`now()`, never a JavaScript date: 0108's `vendor_bill_lines_draft_only` lets the cleared values be written only when `approved_at` is the transaction's start), then the cleared values;
  6. `post(tx, ctx, { source: 'vendor_bill', id, event: 'recorded' })`;
  7. audit `finance.bill.approved` with `approvalMetadata(meta)`, the entry number, the VAT treatment.
- `released`: a `waiting` bill whose request was rejected, expired or cancelled goes back to `draft` (audit `finance.bill.sent_back` with the reason when rejected). The PO page's pattern shows "Rejected by Aisha Bello on 28 Dec 2026 · “Wrong invoice date”" and **Send again**.

**The source (`ledger/sources/vendor-bill.ts`)**, registered in `post.ts`'s `SOURCES` (table `vendor_bills`) and `ORIGINAL` (`vendor_bill: 'recorded'`):
- `recorded`, entry date `bill_date`, description "Bill BILL-0001 · BUA Distributors Ltd · BUA-INV-55821". Lines in bill line order, every one with `contact_id = vendor`:
  - `po` line: Dr `grni` [project] `cleared_ngn`; the difference `amount − cleared_ngn` to `wip_construction` [project, phase] (debit if positive, credit if negative, none if 0; memo "₦9,900 a bag · PO says ₦9,800");
  - `project` line: Dr its `cost_role` [project, phase] `amount`;
  - `account` line: Dr the account [project if given] `amount`;
  - `old_books` line: Dr `accrued_expenses` (2110) `amount`, memo "Unpaid at the start";
  - each line's VAT: *Add to the cost* → the same target as the line's cost (a `po` line's VAT to `wip_construction` [project, phase]); *Claim back* → `input_vat`;
  - rounding: `rounding` role, debit if the invoice is above the lines, credit if below;
  - Cr `trade_payables` `total`.
- `assertBalanced` exactly (it always is: the total is the sum).
- `voided`: mirror of the recorded entry, dated the Lagos day of `voided_at` (refused in a locked month, which can't be today), reason the void reason.
- A bill can't be dated on or before the start (rule 1, trigger), so it is never *covered*; `cover.ts` and the catch-up don't list bills.

**Void (`bills/void.ts`).** Bill `for update`, version; `waiting` → cancel its request through the engine first; status `void` with who, when and why; an approved bill posts `voided`. Audit `finance.bill.voided`.

**Void of an approved bill: addendum (PR 5, decision 0082, owner 29 Dec 2026).** Rule 13 changes for approved bills only; drafts and waiting bills keep the direct void above.
- `bills.void` on an approved bill makes a request under *Void an approved bill* (`finance.bill.void`, its own catalog entry and rule: any amount, Finance or Owner by default; refused with no rule or nobody else to approve) and changes nothing on the bill. It is refused while a void already waits (`void_pending`), when today (Lagos, on the database clock) is in a locked month, and when an account on the bill's entry is archived or switched off for the company (`account_off`: the mirror posts to the same accounts). Audited `finance.bill.void_requested`. Lock order unchanged: organization, the bill's pending requests (approval and void), the company's posting lock, the bill.
- The plug-in (`bills/void-approval.ts`): payload `{ billId, version, reason }`; `describe` shows the company, vendor, invoice, bill date, total, the entry it reverses, "You owe {vendor}: ₦X comes off" and, with a PO line, the goods freed (the reason is the request's own); the engine keeps the asker from approving; `execute` takes the company's posting lock and the bill `for update`, re-checks it is still approved at that version, unpaid, in the asker's scope ("You no longer have {company}, so this void can't run. Ask someone who does."), that Lagos today (database clock) is open and that the entry's accounts are still usable (each refusal a stale note, never a 500), then voids it with the asked reason by the last approver, posts `voided` (dated the Lagos day of `voided_at`, the approving transaction's start, naming the request) and audits `finance.bill.voided` as the last approver with the asker beside. `released` writes `finance.bill.void_ended` with how it ended (rejected, cancelled, expired) and any comment; `bills.get` returns the last rejected or expired void as `voidEnded` (a cancelled one says nothing), and `bills.list` rows carry `voidWaiting`. 0109's guard refuses approved → part_paid and approved → paid while a void waits.
- Slice 9: payment calls `voidWaitingFor` (bills seam) and refuses with `void_pending`; 0109's `vendor_bills_void_pending` trigger backs it. 0109 also adds the default rule to existing organizations.
- The bill reads `voidWaiting` (request, who asked, reason, who decides) and `voided.askedBy`; `can.void` is off while a void waits. Tests: `bills-void.approvals.test.ts`, `bills-void.races.test.ts`, e2e `bills-void.spec.ts`.

**`isBilled` (`projects/goods-billing.ts`).** True when any allocation on a non-void bill takes one of the delivery's lines. Projects reads `vendor_bill_receipt_lines` through a new read in `modules/finance/bills/seam.ts`, the only file Projects may import from bills (`module-boundaries.test.ts`).

**Lists and the overview.**
- `bills.list`: filtered by `organization_id`, `entityScope(member, entity_id)` and the location filter (decision 0014: `entityId` intersected with the member's limits); chips map to statuses (`to_pay` = approved, part paid; `paid`; `waiting`; `drafts`; `all`). Due words with Lagos today. `pageOffset` / `toPage`.
- **You owe** (`finance/overview.service.ts`): approved and part-paid bills due within 7 days of Lagos today or overdue, per company, NGN, with `dueLater` (`{ amountNgn, count }`, null when none) for the same bills due after the week, shown as "₦3.7m more due later" (same scope); left out when `finance.vendor_bills` isn't available. The tile reads bill records, as the spec says, and the `trade_payables` check proves the ledger agrees.
- PO page (`projects/po-read.ts`): *Billed* = Σ approved bills' `po` line quantity and amount for the PO, through the bills seam; Projects view is enough (no bill detail). "With Finance" stays when the organization doesn't have `finance.vendor_bills`.

**Close checklist** (two registered checks, 0076):
- `trade_payables` (`close/checklist/payables.ts`), after `refunds_payable` and before `goods_not_billed` (spec item 8 lists 2200, 2220, 2100, 2120): 2100 per vendor as at the span's last day (`heldBy` by `contact_id`) against open bills as at that day (approved on or before it, not voided on or before it, less payments from slice 9). Words: done "Trade payables agree with open bills"; open "2 vendors differ · ₦80,000.00" with rows. `feature: 'finance.vendor_bills'`.
- `goods_unbilled` (`close/checklist/unbilled.ts`), after `suspense` and before `revaluation` (spec item 5): live deliveries received 60 days or more before the span's last day with value not cleared by approved bills. Words: done "No goods received over 60 days without a bill"; open "3 deliveries over 60 days without a bill · ₦19,600,000.00", rows "GRN-0003 · BUA Distributors Ltd · 62 days · ₦11,760,000.00" (with "on BILL-0004, waiting for approval" when a waiting bill takes it). Link to Bills or the PO. `feature: 'finance.vendor_bills'`.
- **2120's records side** (`held.ts` `controlRecords`): each delivery's value less the `cleared_ngn` of approved bills whose entry is dated on or before the day, plus back what a void dated on or before it released. Without this the `goods_not_billed` check would open after the first bill. The openings' worked-out 2120 is unchanged (no bill can be dated on or before the start).
- **Waiting in a month being locked** (`close/waiting.ts`): bills waiting for approval with a bill date in the month join the journals already listed: "BILL-0004 is waiting for approval and dated 28 Nov. If it's approved after the lock, its request expires and the bill goes back to draft."
  - **Wording for PR 4:** PR 2's API lists the bill with `kind: 'bill'` and the description "Bill BILL-0004 · BUA Distributors Ltd", and today's web `WaitingList` shows it under the journals waiting with only the day. PR 4 words a bill row as the line above (waiting for approval, its bill date, that if it's approved after the lock its request expires and the bill goes back to draft; locking itself touches no request, and a month reopened first lets it post as normal) and links it to the bill as well as the request.

**Router (`modules/finance/bills/bills.router.ts`).**
- view: `requirePermission('finance', 'view', 'see bills')`;
- create, update, send: `requirePermission('finance', 'create', 'record bills')`;
- void and vendor tax update: `requirePermission('finance', 'edit', 'change bills and vendor tax details')`;
- emails from `send` and `void` (a cancelled request) after commit with `sendAll`;
- rate limits: reads 120 a minute; writes 30.

## 6. Permissions

| Procedure | Module × action | Default roles | Limits |
|---|---|---|---|
| `bills.list`, `.get`, `.draft`, `.unbilled` | `finance.view` | Owner, Admin, Finance, Viewer | Company-level (Q13): the member's companies; a member limited to projects sees none |
| `bills.create`, `.update`, `.send` | `finance.create` | Owner, Admin, Finance | The bill's company in scope; two-step |
| `bills.void` | `finance.edit` | Owner, Admin, Finance | Company in scope; two-step |
| *Approve a bill* | `finance.approve`, in the rule, not the maker or a changer | Owner, Admin, Finance (rule: Finance or Owner) | The bill's company in the approver's scope |
| `vendorTax.get` | `finance.view` | Owner, Admin, Finance, Viewer | Organization data (vendors aren't company-owned) |
| `vendorTax.update` | `finance.edit` | Owner, Admin, Finance | Two-step |
| PO page *Billed* | `projects.view` | as today | Totals only |

- Missing permission answers FORBIDDEN in the helper's words ("Only finance can record bills. Ask your organization owner."). Another organization's bill or vendor, or a company out of scope: NOT_FOUND.
- The procedure-guard, isolation and permissions-matrix walks gain the ten procedures.

## 7. UI

| Screen | SCREENS | Board | Route |
|---|---|---|---|
| **Bills** (list; the page behind You owe) | row 165 | none: list pattern | `/finance/bills?chip=&entity=&vendor=&project=&q=&page=` |
| **Bill** page | row 186 | [VendorBill](../design/claude-design/VendorBill.dc.html) + Dark, Mobile, MobileDark | `/finance/bills/<id>` |
| **New bill** / edit draft | row 186 | none: POCreate form pattern | `/finance/bills/new?entity=&vendor=&po=` and `/finance/bills/<id>?edit=1` |
| **Vendor tax details** card and sheet | row 178 | none: vendor page card pattern | on `/vendors/<id>` |
| Finance overview: **You owe** | row 163 | Finance | existing |
| PO page: *Billed* tile, **Record bill** | row 103 | PODetail | existing |
| Month locking: two items | row 188 | PeriodClose | existing |

**Reuse.** `PageHeader`, `DataTable` with shared pagination (add-list-page recipe), `SheetFrame`, `LoadError`, `EmptyState`, `MoneyInput`, `@vento/ui` Badge and tokens; `features/procurement/po-lines-editor.tsx` and `po-totals.tsx` patterns; `vendor-picker.tsx`; file upload from `features/files`; `features/approvals/send/*` (`SendForApprovalSheet`, `WaitingForApproval`); `accounting/books-notice.tsx`; `close/check-row.tsx`.

**Bills page.**
- `PageHeader` "Bills" · company from the switcher (All companies shows the company column) · primary **New bill** (Finance create).
- Chips *To pay* (default), *Waiting for approval*, *Drafts*, *Paid*, *All* (void struck through in All). Search by bill or invoice number; vendor and project filters.
- Columns: Bill (BILL-0012 · company) · Vendor · Invoice · Due ("Due 9 Jan 2027" / "12 days overdue" in danger with words) · Total · Status badge ("Draft", "Waiting for approval", "Approved", "Part paid", "Paid", "Void"). Rows open the bill.
- Empty To pay: "Nothing to pay. Approved bills appear here until they're paid." (spec). Empty Drafts: "No drafts. Bills you start and don't send stay here."

**New bill.**
- Steps strip as the PO form: *Vendor* (picker; a vendor without a TIN shows amber "No TIN"; an individual shows "Person · NIN ••••3921" or "No tax ID") → *From a purchase order* (the vendor's approved POs with something unbilled, "PO-0007 · 800 of 2,000 bags not billed") or **Add lines without a PO**.
- *Lines*: one block per line. A PO line shows description, phase, "Received 2,000 · billed 1,200 · available 800", quantity (max available, refused above with the spec's words), rate (PO rate; amber "₦9,900 a bag · PO says ₦9,800" when changed), amount, VAT ("VAT 7.5%" or "No VAT" with a reason), WHT category. **Add line** offers *Project cost*, *Account*, and, while the company has 2110 left to bill from the old books (`oldBooksBalance` > 0, over every contact), *Invoice from the old books*. A draft being edited holds its own old-books lines inside that figure, so the form adds them back.
- *Invoice*: number, invoice date, bill date (follows the invoice date; when it is closed the bill date moves to the first open day with the line under it), due date (+30 days), invoice total, **Attach invoice** (PDF or photo).
- Footer: "Lines ₦21,070,000.00 · Invoice ₦21,070,000.00 · Matches" (or "Differs by ₦0.40 · posted as rounding", or "Differs by ₦500.00" in danger with the refusal under the field). **Save draft** · **Send for approval** (off with the reason when the invoice isn't attached).
- `BooksNotice` and no form when the company's books haven't started (Q1).

**Bill page (board VendorBill).**
- Header "BILL-0001 · BUA-INV-55821" with the status badge and "BUA Distributors Ltd · PO-0007 · Victoria Gardens Dev. Ltd". Primary by state: draft **Edit** and **Send for approval**; waiting `WaitingForApproval` with **Cancel request**; sent back the rose note and **Send again**; approved none yet (slice 9 adds **Record payment**). ⋯ **Void bill**.
- Steps (board): Bill received ✓ · Matched ✓ · Approved. Paid, WHT remitted and Credit note are left out until their slices ship (a step whose source isn't built is left out, as the overview's tiles).
- *Amounts*: Goods ₦19,600,000.00 · VAT 7.5% ₦1,470,000.00 (with "added to the project's cost" or "claimed back") · Rounding (when any) · Bill total ₦21,070,000.00 · "WHT about ₦392,000.00 · 2% supply of goods · today's rule" · "To pay after WHT about ₦20,678,000.00" · note "WHT is on the amount before VAT and is worked out again on the payment date. Rules aren't confirmed by an accountant yet." (while unverified).
- *Match* (the board's 3-way match): per PO line, Ordered · Received · Billed before · This bill, quantity and rate, with the deliveries taken ("GRN-0003 · 3 Dec · 1,200 bags"), and a result "Matches" or "₦100 a bag above the PO". Free lines listed with their target in plain words ("Project cost · Victoria Gardens · Roof").
- *Vendor*: TIN ("20417765-0001 · on file"; an individual "NIN ••••3921"), VAT "Registered", residency and state, small business with its rule, **Edit tax details** (Finance edit).
- *In the books* (approved): "JE-0215 · 3 Dec 2026" link; void: "Voided 4 Dec by Aisha Bello · “Duplicate” · JE-0219".
- *History*: created, changed, sent, sent back, approved, voided.
- The invoice opens in the file viewer.

**Vendor tax details (vendor page card).** "Tax details" · Resident in Nigeria (switch) · State of residence (select; asked for a person) · Small business (switch, with the rule "No WHT on up to ₦2,000,000.00 a month from a small business with a TIN. Your accountant decides who counts.") · for a person, Tax ID ("NIN ••••3921 · **Replace** · **Remove**", or **Add NIN or Tax ID** with a form switch: "NIN (11 digits)" / "Tax ID (13 digits)"). A company's TIN shows read-only from its contact with "Change it in the vendor's details." **Save** (Finance edit). The number field is `autocomplete="off"`, never echoed back, cleared after save.

**Elsewhere.**
- Overview: **You owe** "You owe ₦47.9m · 3 bills due this week" (spec copy), the overdue count beneath, opening Bills on *To pay*.
- PO page: *Billed* "1,200 of 2,000 bags · ₦11,760,000.00" from approved bills; **Record bill** (Finance create, org has bills) in ⋯, opening New bill with the PO.
- Finance tabs gain **Bills** after Receipts. ⌘K: "New bill", "Go to Bills to pay", and bills by number ("BILL-0012 · Victoria Gardens").
- Month locking: the two new rows use `check-row.tsx`; counts read "of 11".

**Phones (375 px).** Bills as cards (vendor and number, total large, due words, badge); New bill as one column with a sticky footer showing the match and the primary; line blocks stacked; the bill page as the mobile board (total first, VAT, WHT preview, match summary "PO-0007, 2 deliveries and this bill agree", then details); 44 px targets.

**Departures from the boards (CHANGES):**
- VendorBill:
  - VAT is added to the goods (₦19,600,000 + ₦1,470,000), not taken out of a VAT-inclusive total;
  - the title is the bill number with the invoice number beside it (two companies can each have the same invoice number from different vendors);
  - steps after Approved, *Record payment*, the pay sheet and *After payment* are left out until slices 9–10;
  - "TIN · verified" reads "on file" (Vento can't check a TIN with the NRS);
  - no *Pay to* bank account (vendor bank accounts aren't in the spec);
  - no second approval on the pay sheet (already logged 23 Dec 2026, Q8);
  - the WHT line is a preview ("about", today's rule).
- Bills to pay: one page "Bills" with Drafts and All chips beside the spec's three; the overview opens it on To pay.
- New bill and Vendor tax details: no boards; built from POCreate and the vendor page, reviewed by the ui-designer before PR 3 opens.
- PeriodClose: 11 items with goods over 60 days and trade payables added.

**Budgets.** Bills route ≤ 25 KB gzip; New bill ≤ 35 KB (the PO form is 31 KB); the bill page ≤ 25 KB; sheets lazy. No new dependency.

## 8. Files

**packages/shared**
- `src/bills/schema.ts` (+test), `bills-words.ts` (+test), `bills-maths.ts` (+test: `lineAmount`, `lineVat`, `billTotals`, `takeFromDeliveries`, `clearedValue`, `whtPrefill`, `invoiceKey`, `billDueWords`), `vendor-tax.ts` (+test: tax ID forms and words), `contract.ts`, `index.ts` (new).
- `src/ledger/enums.ts` (+ `accrued_expenses` in `POSTING_ROLE_LABELS`: "supplier invoices still unpaid at the start"), `chart-template.ts` (version 3: 2110 carries the role), `month-lock.ts`, `close-words.ts`; `src/statutory/codes.ts`; `src/approvals/catalog.ts`; `src/finance/overview-schema.ts`; `src/projects/po-schema.ts` (billed); `src/files/purposes.ts`; `src/common/errors.ts`; `src/audit/labels.ts`; `src/contract.ts`.

**apps/api**
- `drizzle/0107_vendor_bills.sql` (generated, hand header), `drizzle/0108_vendor_bills_guards.sql` (custom), meta.
- `src/db/schema/bills.ts` (new: enums, `vendorBills`, `vendorBillLines`, `vendorBillReceiptLines`); `contacts.ts` (`vendor_profiles` columns); `ledger.ts` (enums, the two checks); `statutory.ts` (unit enum via shared).
- `src/modules/finance/bills/` (new): `vendor-tax.ts`, `unbilled.ts`, `draft.ts`, `send.ts`, `approvals.ts`, `approve.ts`, `void.ts`, `read.ts`, `list.ts`, `wht-preview.ts`, `seam.ts`, `bills.router.ts`, `bills.test-world.ts`.
- `src/modules/ledger/sources/vendor-bill.ts` (new); `post.ts` (`SOURCES`, `ORIGINAL`).
- `src/modules/ledger/close/checklist/payables.ts`, `unbilled.ts` (new); `registry.ts`; `held.ts` (2120 less cleared); `close/waiting.ts`.
- `src/modules/finance/overview.service.ts` (You owe); `src/modules/projects/goods-billing.ts`, `po-read.ts`.
- `src/platform/statutory.ts` (words per new code); `src/lib/redact.ts` (keys); `src/pii/id-numbers.ts` (field parameter), `src/pii/rotation.ts` (re-seals `vendor_profiles.tax_id_*`).
- `src/approvals/registry.ts`; `src/router.ts`.
- `src/db/seed-bills.ts` (new, idempotent) and the seed runner; `src/ai/ask/help/catalog.ts` (`finance/bills.md` under `finance.vendor_bills`).
- `src/test/factories.ts` (`createBill`, `approveBill`, `setVendorTax`); `src/test/e2e-bills.ts` (fixture world); `isolation.test.ts`, `permissions-matrix.test.ts`, `module-boundaries.test.ts`, `procedure-guard.test.ts` (automatic).

**apps/web**
- `src/features/finance/bills/` (new): `bills-page.tsx`, `bills-table.tsx`, `bill-cards.tsx`, `bills-search.ts` (+test), `bill-page.tsx`, `bill-amounts.tsx`, `bill-match.tsx`, `bill-vendor.tsx`, `bill-history.tsx`, `bill-steps.tsx`, `void-bill-sheet.tsx`, `bill-form-page.tsx`, `bill-lines-editor.tsx`, `bill-line-block.tsx`, `add-line-menu.tsx`, `bill-invoice-fields.tsx`, `bill-footer.tsx`, `bill-values.ts` (+test), `bills-queries.ts`, `bills-words.ts` (+test), `bill-commands.tsx`.
- `src/features/vendors/vendor-tax-card.tsx`, `vendor-tax-sheet.tsx` (+test) (new); `vendor-page.tsx`.
- `src/routes/_app/_shell/finance/bills.{-$billId}.tsx`, `bills.new.tsx` (new).
- `src/features/finance/finance-layout.tsx`; `overview/overview-tiles.tsx`, `overview-words.ts`; `features/procurement/po-tiles.tsx`, `po-header.tsx` (Record bill); `accounting/close/check-row.tsx`, `check-words.ts`; `features/shell/finance-commands.tsx`.
- `scripts/bundle-check.mjs`: the three routes' budgets.
- `e2e/finance/vendor-bill.spec.ts`, `vendor-bill-click.spec.ts` (new).

## 9. Tests

**Shared (Vitest):**
- `lineAmount` and `lineVat` at band edges: 2,000 × ₦9,800 = ₦19,600,000.00, VAT ₦1,470,000.00; half a kobo rounds up (₦0.005 → ₦0.01); a 3-decimal quantity; values near `numeric(14,2)`'s limit throw `RangeError`.
- `billTotals`: agrees; ₦0.40 above → rounding +0.40; ₦0.40 below → −0.40; exactly ₦1.00 → refused; ₦0.99 → rounding.
- `takeFromDeliveries`: oldest first; across two deliveries; a reversed one skipped; exactly the available quantity; one kobo-sized remainder.
- `clearedValue`: 3 bags at ₦3,333.33 (₦9,999.99) billed 1.5 + 1.5 → ₦5,000.00 then ₦4,999.99; a single full bill clears the stored value even when `round(qty × rate)` differs.
- `whtPrefill` for each rule-10 case; `invoiceKey` twin with the generated column (`BUA-INV-55821`, `bua inv 55821`, `BUA/INV/55821` equal).
- Vendor tax: NIN 11 digits, Tax ID 13 digits, words never contain the number.
- No floats (`no-floats.test.ts` covers the new files).

**Service (real Postgres, `withRollback`):**
- **Golden bill (acceptance):** PO-0007 fully received (GRN-0003 1,200 bags ₦11,760,000.00, GRN-0004 800 bags ₦7,840,000.00) → a bill from it fills ₦19,600,000.00 + VAT ₦1,470,000.00; approved → one entry Dr 2120 ₦19,600,000.00 [BUA, project], Dr 1420 ₦1,470,000.00 [project, phase, BUA], Cr 2100 ₦21,070,000.00 [BUA], dated the bill date, in the approving transaction; debits equal credits; allocations cleared ₦11,760,000.00 and ₦7,840,000.00; 2120 for BUA and the project is nil.
- **Claim back:** the same bill with *Claim back* posts VAT to 1320; the bill keeps `claim_back` after the setting changes back.
- **Price difference:** 800 bags at ₦9,900 → amount ₦7,920,000.00, cleared ₦7,840,000.00, Dr 1420 ₦80,000.00, VAT ₦594,000.00, total ₦8,514,000.00; the approval's `describe` names the difference. A lower price posts a credit to 1420.
- **Partial billing:** 1,000 then 1,000 bags → the first clears ₦9,800,000.00 from GRN-0003; the second ₦1,960,000.00 (GRN-0003's remainder) and ₦7,840,000.00; 2120 nil; the kobo case (₦3,333.33) ends nil, with ₦0.01 to 1420 on the second bill.
- **Over unbilled:** 801 bags when 800 are left → "Only 800 bags are received and not billed on PO-0007."; a draft holding 800 makes a second bill's 1 refused; voiding the draft frees it.
- **Free lines:** roofing works ₦25,000,000.00 + VAT ₦1,875,000.00 as a project cost → Dr 1420 [project, phase, Lagos Roofing] ₦26,875,000.00 in two lines / Cr 2100 ₦26,875,000.00; an expense account line; a refused account (2200, a bank child, 2310) with `account_not_allowed`; a project in another company refused.
- **Old books (0080):** ₦3,500,000.00 from the old books → Dr 2110 [vendor] / Cr 2100, VAT 0; the database refuses VAT on it.
- **Rounding:** invoice ₦21,070,000.40 → Dr 7900 ₦0.40 and Cr 2100 ₦21,070,000.40; invoice ₦21,069,999.60 → Cr 7900 ₦0.40; ₦1.00 off refused.
- **VAT:** non-registered vendor → no VAT and no rule; VAT none with a reason shows on the approval; the PO's VAT shown when it differs; no VAT rule on the bill date → the existing `vat_rule_missing` words.
- **Invoice number:** the same number twice from one vendor in the company refused naming the earlier bill; allowed from another vendor, in another company, or after the first is void; case, spaces and dashes ignored.
- **Dates and books (0080, Q1):** books not started → `books_not_started`; bill date in a locked month → the locked words (service and trigger); invoice date in October with October locked → bill date 1 Nov allowed; bill date on or before the start → the start words; bill before invoice and due before invoice refused; future dates refused on the Lagos clock.
- **Approval:** no rule → refused before saving; the maker and a changer can't approve; the last approval posts; a lock of the bill's month while waiting expires the request with the locked words and the bill returns to draft; a rejected request returns it to draft with the reason; a changed bill (version) expires; a delivery reversed while waiting can't happen (refused, below).
- **Void:** draft and waiting void post nothing and free the quantity; approved void posts the mirror on its day with `reverses`; a void bill's number isn't reused; void refused when already void.
- **Goods received:** reversing a billed delivery → `goods_billed` (service via `isBilled`, and the raw update via the trigger); after the bill is voided it reverses.
- **Vendor tax:** set, replace and remove an individual's NIN and Tax ID; a company refused (`tax_id_not_for_company`); the ciphertext opens only for that contact and field; the audit row has no number and no last 4; the planted-number search (0041) over audit, logs, errors, outputs and the audit CSV finds nothing; changing the contact to a company with a sealed ID refused.
- **WHT preview:** BUA (resident company with TIN, supply of goods) → 2% ₦392,000.00; Lagos Roofing (building construction) → 2% ₦500,000.00; no TIN → 4% ₦1,000,000.00 with `doubled`; a non-resident vendor reads the `.non_resident` rule; a category with no rule shows `missing` (never 0%); None → no line; preview uses today's rule, not the bill date's.
- **Checklist:** `trade_payables` done after the golden bill; opens when a raw journal moves 2100 for BUA; `goods_unbilled` open for a 62-day-old delivery, done after its bill is approved, open again after a void, and shows "waiting for approval" for a waiting bill; `goods_not_billed` stays done after billing (the records side subtracts cleared values); `construction_cost` unchanged by bill lines on 1420; the items' order; lock snapshots store the new keys; a waiting bill dated in the month is listed before locking.
- **Overview and PO page:** You owe totals per company and All companies, due this week and overdue with Lagos today; left out without the flag; the PO's *Billed* counts approved bills only.

**Database (`bills/bills.guards.test.ts`, raw SQL):**
- update or delete of an approved bill's fields, lines or allocations refused; delete of any bill refused; truncate refused;
- status jumps (`draft → approved`, `void → draft`) refused;
- allocations over a delivery line's accepted quantity, on a reversed delivery, another vendor's or another company's delivery refused;
- cleared values that don't add up to a fully billed delivery line's value refused at commit;
- header totals not equal to the lines refused at commit; VAT on a line not 0 or the rule's figure refused;
- an approved bill with no `recorded` link, or whose entry credits 2100 a different amount or vendor, refused at commit;
- `vendor_bills_open` refuses a locked month and a not-started company; `journal_entries_source_event` accepts the two new pairs; `voided` without `reverses` refused.
- 0108 maps `accrued_expenses` to 2110 for an existing chart once, skips a chart that already maps it, and the migrator test runs 0107–0108 together (the early COMMIT).

**Races (`bills/bills.races.test.ts`, committed world as `close.races.test.ts`):**
- Two drafts taking the last 800 bags at once: serialised on the PO row; the second gets `over_unbilled`.
- A goods reversal and a bill taking that delivery at once: one waits on the PO row; either the reversal wins and the bill can't take it, or the bill wins and the reversal is `goods_billed`. Never both.
- Approving while December is being locked: serialised on the books row; the loser is `lock_changed` (lock) or the request expires (bill).
- Approving two bills on the same delivery line: serialised on the PO row; cleared values add up exactly.
- Lock order (bill → PO → delivery lines → books) checked against `reverseGoods` and an ending (project → sale → books): no deadlock under the slice 7 harness.

**Isolation and permissions:**
- Another organization's bill, vendor, PO or file → NOT_FOUND on every id-taking procedure; lists show only this organization's.
- A member limited to Victoria Gardens: lists and creates there only; Parkview's bill NOT_FOUND; a project-limited member sees no bills (Q13); location filter intersections tested.
- Viewer can list and read, not create; Sales, Facility FORBIDDEN; Finance without approve can't be in the rule; two-step required for writes.
- `finance.vendor_bills` off: NOT_FOUND on every `bills.*` and `vendorTax.*`; You owe left out; the PO tile reads "With Finance"; the lock triggers still refuse.

**Perf (`bills/bills.perf.test.ts`, `PERF=1`):** 10,000 bills in a company: `bills.list` p95 ≤ 200 ms on each chip; `bills.unbilled` for a 100-line PO with 200 deliveries ≤ 150 ms; approving a 100-line bill ≤ 300 ms (it holds the PO and the books row); the checklist with eleven items inside slice 6's 400 ms; You owe inside the overview's budget.

**Web (Testing Library):**
- Bill form: PO lines fill with available quantities; over-available refused under the field; rate change shows amber; VAT standard/none with reason; add each free line kind; the invoice-total footer states; Send off without an attachment; the closed-invoice-date bill date move.
- Bill page by state; the match table; the WHT preview words and the unverified note; Void sheet.
- Vendor tax sheet: forms, never echoes the number, company read-only TIN.
- Overview tile; PO Billed tile; 375 px layouts.

**Playwright `e2e/finance/vendor-bill.spec.ts`** (J-FIN-06 steps 1–2) on the `e2e-bills` world:
- **The world:** organization "Harbour Close Homes", one company with books from 31 Oct 2026; vendor "Coastline Cement Ltd" (company, TIN, VAT registered) with PO-0001 for 1,000 bags at ₦9,500 received in two deliveries (600 and 400); a contractor "Ridge Roofing Ltd" with no TIN; Grace and Aisha equivalents. All fictional.
- **Steps:**
  1. Grace: Bills → **New bill** → Coastline → **From PO-0001**: 1,000 bags, ₦9,500,000.00, VAT ₦712,500.00. She tries 1,001: refused with the words. Invoice CC-INV-0091, total ₦10,212,500.00 → "Matches". Attach a PDF. **Send for approval**.
  2. Grace can't approve it. Aisha approves from the inbox; the request shows the deliveries and "WHT about ₦190,000.00 · 2% supply of goods".
  3. The bill page shows the entry; Accounting → the entry reads Dr 2120 / Dr 1420 / Cr 2100.
  4. The same invoice number again is refused naming the bill.
  5. Ridge Roofing: free project line ₦4,000,000.00, building construction, "No TIN" amber; preview "WHT about ₦160,000.00 · 4%, doubled without a TIN".
  6. Bills → To pay shows the first bill; the overview's You owe shows it when due within 7 days.
  7. Void the second (waiting) bill: nothing posts; it shows struck in All.
  8. 375 px, dark mode, axe on Bills, New bill and the bill page.

`vendor-bill-click.spec.ts` clicks every button: chips, search, filters, pagination; New bill from the list, ⌘K and the PO page; each Add line kind; VAT none and reason; Attach and remove; Save draft; Edit draft; Send; Cancel request; Send again after a rejection; Void on each state; the bill page links (PO, deliveries, entry, invoice file); Edit tax details (add NIN, replace, remove, company read-only); Try again with the route failing once; both new checklist links.

**Seed.** `seed-bills.ts` (idempotent): Olumide (finance) records both bills and Aisha approves BILL-0001, so the maker is never the approver. Lagos Roofing Co.'s TIN 31298845-0001 on its contact (spec seed line); BILL-0001, BUA Distributors Ltd for PO-0007, BUA-INV-55821, ₦19,600,000 + VAT ₦1,470,000, approved by Aisha (the seed runs the approval through the engine as the seed's actors), unpaid, due 30 days after its bill date; BILL-0002, Lagos Roofing Co., roofing works ₦25,000,000 + VAT ₦1,875,000, project cost on Victoria Gardens' roof phase, building construction, waiting for Aisha. Bill dates in December 2026 (after the 30 Nov start). `seed-bills.test.ts`: two seeds give one of each; BILL-0001's entry exists once; 2120 for BUA and the project is nil; the checklist's two items are done for December.

## 10. PRs and build order

| PR | Branch | Builder | Contents | Size (non-test) |
|---|---|---|---|---|
| 1 | `feat/bills-api` | finance | All shared schemas, maths, words, contract, catalog entries, codes, error reasons and labels (shared commit pushed first); 0107 and 0108 with the statutory rows and the default rule; vendor tax details (sealed tax ID, redaction); unbilled, draft create and update, list, get; `isBilled`; router `bills.list/get/draft/unbilled/create/update`, `vendorTax.*`; maths, guard (tables part), vendor tax, draft, isolation and permissions tests | ~950 |
| 2 | `feat/bills-approval-api` (on 1) | finance | Send, the approval plug-in and `approveBill`, void, the `vendor-bill` source, the WHT preview, the two checklist checks and the 2120 records change, waiting-in-lock, You owe, the PO *Billed* read, the seed; golden, partial, kobo, approval, void, checklist, guard (posting part), race and perf tests | ~850 |
| 3 | `feat/bills-web` (on PR 1's shared commit) | frontend | Bills route, New bill and edit, bill page, Void sheet, vendor tax card and sheet, overview tile, PO tile and Record bill, Finance tab, ⌘K; web tests; budgets | ~1,150 |
| 4 | `feat/bills-e2e` (on 3, after 2) | frontend | The e2e world, both e2e specs, the checklist rows' links, docs (§11) | ~400 + docs |

**Parallel:**
- PR 1 pushes `packages/shared` first. PR 3 builds against it while PRs 1 and 2 are reviewed.
- PR 2 starts in its own worktree and test database once PR 1's schema commit lands.
- PR 4 waits for PR 2's approval and seed.
- One fix pass per PR by the same builder. The ui-designer reviews New bill, the bill page and the vendor tax card before PR 3 opens.

## 11. Docs at ship (PR 4)

- **SCREENS:** row 165 "Bills to pay" built as the Bills page; row 186 "Vendor bills and payments": the bill page and New bill built, payment still todo (slice 9); row 178 "Vendor tax details" built; row 163 You owe; row 103 the PO's Billed tile and Record bill; row 188 eleven items.
- **CHANGES:** the board departures in §7.
- **DOMAIN.md:**
  - *Bill*: statuses, numbered per company, invoice date and bill date, one PO at most;
  - *Bill line* kinds; *Invoice from the old books*;
  - *Goods received not billed*: cleared line by line at the received value (0079);
  - *Price difference*: to the project's cost;
  - *VAT on costs*: copied onto each bill when it posts;
  - *WHT category* (with Other services); *WHT preview*;
  - *Vendor tax details*; *Tax ID* (NIN or 13-digit Tax ID for a person, sealed; a company's TIN on its contact);
  - *Close checklist*: eleven items.
- **Journeys:** J-FIN-06 steps 1–2 built with the test `e2e/finance/vendor-bill.spec.ts` (status "partly built: payment, remittance and credit notes in slices 9–10"); the starts-from line "Finance → Bills"; J-ALL-00 step 16: "the roofing bill was approved by Aisha (BILL-0002); paying it waits for slice 9".
- **Help:** `docs/help/finance/bills.md`: recording a bill from a PO and without one; what "received and not billed" means; a price different from the PO; VAT on costs and what *Claim back* changes; the invoice total and rounding; invoices from the old books; approval and sending back; voiding; the WHT category and why the preview can change at payment; vendor tax details and how a person's tax ID is kept. `month-locking.md` for the two new items. Both in `docs/help/README.md` and the Ask help catalog.
- **CHANGELOG:** "Bills (early access): record supplier and contractor invoices from purchase orders or free lines, approve them, and see what you owe on the Finance overview. Goods received not billed clears as bills are approved."
- **Decisions:** 0079–0081 accepted, README rows; 0062 gains "Refined by 0081 (the tax ID's forms)".

## 12. Risks

- **Bills hold the PO row.** Drafts, approvals and goods reversals on one PO queue on it. Pilot POs see a few writes a day; perf checks a 100-line approval at ≤ 300 ms.
- **Lock order.** Books (shared) → bill → projects (KEY SHARE, id order) → PO → delivery lines → books (inside `post`). Goods received takes books → project (for update) → PO → receipt, and an ending project → sale → books. A bill never takes a project or a sale row for update. PR 1's race test found the deadlock this section foresaw (the line insert's KEY SHARE after the PO), so the bill now takes the projects FOR KEY SHARE before the PO, as revaluation did (slice 7 §12).
- **Price differences and free project lines are in 1420 but not in Projects' actual cost** (Q12). Budget against actual on the project page stays at the PO rate until a follow-up. The ledger's 1420 per project is right; the `construction_cost` check counts GRN entries only and stays done.
- **WHT rules are unverified.** The preview says so. Slice 9 refuses to deduct with a missing rule, and the flag stays `internal` until the accountant confirms §3's marked rows.
- **Copied VAT treatment** (Q7). A company that switches to *Claim back* mid-month sees bills approved after the switch claim VAT, whatever their bill date. Approvers see the treatment on the request, and the request records it: a bill waiting at the switch is refused at approval ("VAT on costs changed since this was sent. Send it again.") and goes back to draft, so a bill never posts a treatment its approver didn't read.
- **Old-books lines draw on the company's 2110, not a vendor's.** The openings and manual journals put 2110 on no contact, so bills can't tell which vendor an old invoice belongs to; they can only stop the company's bills clearing more than 2110 holds. Nothing checks that 2110 goes to nil (it isn't a control account), and a 2110 balance from other accrued expenses can be billed too. The help article tells the accountant to keep 2110 to suppliers' unpaid invoices at the start, and the line shows what is left.
- **The invoice total tolerance (₦1.00)** is a product rule in a database check. Changing it is a migration; it is named once in shared and in 0108.
- **Sealed tax IDs widen 0041's reach.** Same crypto, a new field name, the planted-number test extended. Key rotation (`pnpm pii rotate-data-key`) must re-seal `vendor_profiles.tax_id_*`; PR 1 adds it to `pii/rotation.ts` with a test.
- **Statutory seeds in a migration.** Changing a seeded value means a new dated row (the fixed-value guard). If the accountant corrects a rate before any payment exists, the correction is a migration that ends the old row the day before and adds the right one, as 0062 describes.

- **Tester notes for PR 2** (from PR 1's test pass; not built in PR 1):
  - the invoice file's download link on the bill page (`vendor_invoice` is attachment-only: always a download, never inline);
  - `approved → part_paid → paid` is in the flow guard for slice 9; `approved → paid` in one payment is not, so slice 9 either adds it or always passes through `part_paid`;
  - the match wording on a void bill (what it took is released, so its match lines must not read as "matches");
  - `vatOnPo` when the PO had no VAT (null, not "VAT on the PO was ₦0.00");
  - `released` (waiting → draft) with its audit and the PO page's *Rejected by …* words;
  - a waiting bill now keeps its PO, invoice, dates and file (0108's flow guard), so `bills.update` on a waiting bill stays refused before it reaches the table.
- **A replaced invoice file stays attached.** The files guards (0019, decision 0025) never let an attached file go, so `bills.update` records the file it superseded in the `finance.bill.updated` audit row instead of detaching it.

### For the accountant to confirm
- **WHT (slice 9 deducts with these):** that the 2024 Regulations' rates continue under the NTAA 2025 from 1 Jan 2026 (secondary sources say yes; no gazetted savings text was found); rent and interest at 10%; supply of goods to a non-resident (5% per Aluko & Oyebode, "N/A" per PwC); whether the no-TIN doubling is capped at 20% and excludes rent, interest and dividends (PwC says so; the spec doubles everything); the *Other services* category at 2% / 5% (Q10); the small-business turnover test (₦25m under the Regulations' CITA reference, ₦50m in EY's reading of the NTA as signed, ₦100m and ₦250m fixed assets in later commentary, professional services excluded).
- **Supply of goods by a manufacturer** has no WHT under the Regulations. Vento leaves it to the category picker (None); confirm that a hint is enough.
- **The Tax ID for a person** (0081): whether to record the NIN or the 13-digit Tax ID the NRS and JRB issue against it, and which one belongs on a credit note.
- **Input VAT and e-invoicing:** for a *Claim back* company, whether NRS e-invoicing (the MBS, mandatory for large taxpayers from 31 Jul 2026; medium taxpayers later) means input VAT is claimable only on invoices with a valid IRN. If so, a follow-up adds an optional IRN field to the bill.
- **Price differences into 1420** (0079): IAS 2.10–11 puts the purchase price in the cost of inventories; property under development is inventory for a developer. Confirm the accountant agrees that a vendor's higher price is cost, not an expense.
- **Old invoices through 2110** (0080): that clearing the accrued expense into trade payables when the bill is recorded, with no VAT line, matches how the opening balances were typed.
- **VAT added to cost** (*Add to the cost*): IAS 2.11 includes non-recoverable taxes in cost. Unchanged from slice 3.

## 13. Questions for the owner (all answered 28 Dec 2026: every recommendation accepted)

Each question says whether it is a **real decision** (something not settled before) or **applies an earlier choice** (the spec, a decision record or an earlier slice already points the way, and the plan only fills in how).

1. **Bills before a company's books start.** *Real decision.*
   - **Recommend:** New bill needs the company's books started. Until then the page says "Start Victoria Gardens Dev. Ltd's books first. Bills post to the ledger, so they wait for its opening balances."
   - **Why:** a bill dated on or before the start would be "covered by the opening balances", but 2100 can't be typed into the openings (slice 3 Q5), so its debt would be nowhere in the books and slice 9's payment would make 2100 wrong. Pilots start their books first (J-FIN-10). Invoices from before the start go through Q3.
2. **An invoice dated in a locked month.** *Real decision* (the spec has one date).
   - **Recommend:** keep the vendor's *invoice date* as printed, and book the bill on a *bill date* that must be open. When the invoice date is closed, the bill date moves to the first open day with a line saying so. VAT reads the bill date's rule (0062) and the due date counts from the invoice date.
   - **Why:** paper invoices arrive late. Refusing them, or asking for October to be reopened for each one, would block Grace for a month or move a locked month. The spec's refusal still stands for the booking date, and the vendor's date stays on the record.
3. **Invoices still unpaid at the start (slice 3's promise).** *Real decision* (slice 3 deferred it).
   - **Recommend:** a bill line kind *Invoice from the old books* that debits 2110 *Accrued expenses* with the vendor, no VAT, booked after the start. It moves the debt from accrued expenses to trade payables, so slice 9 can pay it with WHT.
   - **Why:** slice 3 put these invoices on 2110 per vendor. Without a bill, paying them would need a manual journal with no WHT, and credit notes for them would be missing.
4. **How a bill clears goods received.** *Real decision* (accounting policy, decision 0079).
   - **Recommend:** each PO line on a bill takes its quantity from the PO's deliveries oldest first. It clears 2120 at each delivery's received value; the last part of a delivery clears the exact remainder. A different price posts the difference to the project's cost (1420, with project and phase).
   - **Why:** 2120 must reach exactly nil when everything received is billed, or the close checklist shows kobo forever. The price paid is the cost of the goods (IAS 2). Linking deliveries also lets a billed delivery refuse reversal, which Projects already expects.
5. **Do drafts hold the quantity they bill?** *Real decision* (small).
   - **Recommend:** yes. Draft and waiting bills hold what they take; a void or a removed line frees it. The PO line shows "held by BILL-0004 (draft)".
   - **Why:** otherwise two people can bill the same 800 bags and only learn at approval. Holding at the draft is one rule the database can check.
6. **Check the bill against the invoice total.** *Real decision.*
   - **Recommend:** Grace types the invoice's total. The lines must agree within ₦1.00; a smaller difference posts as a named rounding line (7900); ₦1.00 or more is refused.
   - **Why:** vendors work VAT on their total while Vento works it per line, so kobo differ. The bill must equal what is owed, and the difference must be visible, never absorbed. ₦1.00 catches typing errors without bothering anyone over kobo.
7. **VAT on the bill.** *Applies earlier choices* (spec "editable to 0"; slice 3 Q6).
   - **Recommend:** each line is "VAT 7.5%" (from the rule on the bill date) or "No VAT" with a short reason; no other figure. The company's *VAT on costs* is copied onto the bill when it is approved and never changes.
   - **Why:** one figure per line keeps the totals checkable, and the invoice-total check covers rounding. Copying at approval is what "each bill keeps the treatment it was posted with" needs without a dated history of the setting.
8. **Attach the invoice before approval.** *Real decision* (small).
   - **Recommend:** required to send for approval; a draft can save without it.
   - **Why:** the approver and the auditor need the vendor's document. Photos from a phone are accepted.
9. **WHT category pre-fill when a vendor is both a vendor and a contractor.** *Applies an earlier choice* (spec rule 7's list).
   - **Recommend:** a PO line follows its kind: goods → *Supply of goods*, work → *Building construction*. Free lines follow the vendor: contractor → *Building construction*, `plant_hire` → *Rent or hire*, vendor → *Supply of goods*. Always changeable.
   - **Why:** Lagos Roofing Co. is both; its roofing sheets and its roofing works carry different rates. The PO already says which a line is.
10. **Add an *Other services* WHT category.** *Real decision* (changes the spec's list).
    - **Recommend:** yes, at 2% resident and 5% non-resident, seeded unverified.
    - **Why:** haulage, security, cleaning and similar services fit none of the spec's categories, and PwC's summary lists "services not specifically listed" separately. Without it Grace would pick a wrong one or None.
11. **What this slice seeds.** *Applies an earlier choice* (0062's codes, the spec's table).
    - **Recommend:** seed the WHT rates for every category and residency, the no-TIN multiplier and the ₦2,000,000 monthly limit now, unverified, so the bill can preview WHT and slice 9 can deduct with them. Don't seed the small-business turnover limit (sources disagree and Vento never computes a vendor's turnover). Leave remittance days and the VAT return day to slice 10. Build `vat_supply_treatments` with its first reader (output VAT), not now.
    - **Why:** each rule arrives with the slice that reads it. The preview needs the rates; nothing in slice 8 reads supply treatments.
12. **Bills in Projects' actual cost.** *Real decision* (follow-up scope).
    - **Recommend:** not in this slice. Projects' actual cost stays at goods received at the PO rate; the ledger's 1420 per project includes bills' price differences and free project lines. A follow-up adds them to the project's cost view once pilots use bills.
    - **Why:** keeps the slice in the spec. Changing actual cost moves budget alerts and approvals, which the owner should see change on purpose.
13. **Who sees bills.** *Real decision.*
    - **Recommend:** bills are company-level, like Accounting: a member limited to projects sees none. The PO page shows *Billed* totals to anyone who can see the PO.
    - **Why:** a bill can mix projects and overheads, and a partial view would show some of a vendor's debt and not the rest. Project managers still see what is billed on their POs.
14. **An individual vendor's tax ID** (0081). *Real decision* (refines 0062).
    - **Recommend:** accept either the person's NIN (11 digits) or the 13-digit Tax ID the NRS and JRB issue, sealed the same way, shown as the last 4 everywhere, with which one it is. A company's TIN stays on its contact as today.
    - **Why:** the FIRS said in December 2025 that a person's NIN serves as their Tax ID, while later reporting says the Tax ID is a separate 13-digit number found with the NIN. Vendors will give either. Both identify a person, so both are sealed under 0041.

## Sources and policies relied on

Checked 28 Dec 2026. Everything statutory below is unverified until the owner's accountant confirms it (spec Q15).

- **WHT rates and rules.** Deduction of Tax at Source (Withholding) Regulations 2024, First Schedule:
  - Aluko & Oyebode, rate table, small business (₦25m turnover, valid TIN, ₦2m a month), no-TIN doubling, remittance (21st federal, 30th state); gives 1 Jul 2024 as the start, where other sources give 1 Jan 2025: https://aluko-oyebode.com/insights/deduction-of-tax-at-source-regulations-2024/
  - PwC Tax Summaries, withholding taxes (reviewed 29 May 2026): rent, interest 10%; supply of goods non-resident N/A; "other services" 2% / 5%; no-TIN doubling capped at 20% and not on passive income; related-party deduction at the earlier of payment or recognition: https://taxsummaries.pwc.com/nigeria/corporate/withholding-taxes
  - Taxspire (secondary), 2026 table, gazetted 2 Oct 2024, effective 1 Jan 2025, continued under the NTAA 2025; small company ₦100m / ₦250m with professional services excluded: https://blog.taxspire.com/wht-rates-nigeria-2026/
  - Search summaries on the NTAA's continuation, all secondary: https://www.zawya.com/en/economy/africa/reviewing-the-wht-2024-as-nigeria-tax-act-2025-goes-into-effect-january-1-ej2ijz7c, https://www.mondaq.com/nigeria/withholding-tax/1568456/the-withholding-tax-framework-in-nigeria-the-unclear-and-the-reformed
- **VAT.** 7.5% unchanged under the Nigeria Tax Act 2025 from 1 Jan 2026 (seeded in 0041, unverified); input VAT on services and fixed assets recoverable only for taxable supplies, within five years:
  - PwC Tax Summaries, other taxes (reviewed 29 May 2026): https://taxsummaries.pwc.com/nigeria/corporate/other-taxes
  - EY, NTA 2025 signed (30 Jun 2025): commencement 1 Jan 2026; input VAT including fixed assets; small company ₦50m turnover in its reading: https://www.ey.com/en_gl/technical/tax-alerts/nigeria-tax-act-2025-has-been-signed-highlights
  - BDO, VAT changes: https://www.bdo.global/en-gb/insights/tax/indirect-tax/nigeria-new-legislation-includes-important-changes-to-vat-rules
  - The spec's earlier sources (NTA s.186 land and buildings exempt; NRS Circular 2026/05) stand: see [finance.md](../specs/finance.md) *Sources*.
- **E-invoicing and input VAT** (secondary, for the accountant): large taxpayers on the NRS MBS from 31 Jul 2026; buyers' input VAT tied to a valid IRN: https://sharedserviceslink.com/news/nigeria-s-large-taxpayer-e-invoicing-deadline-arrives, https://beancount.io/blog/2026/09/26/nigeria-e-invoicing-medium-taxpayers-nrs-mbs-guide
- **Tax ID for individuals and companies** (NTAA 2025 ss.4, 7, 8 as reported):
  - TheRadar, 25 Nov 2026: the Tax ID is a 13-digit number issued by the NRS and JRB, retrieved with a person's NIN or a company's CAC number; the NIN isn't in the Act's registration sections: https://theradar.ng/business/how-to-get-a-tax-id-in-2026-your-nin-unlocks-it-but-the-13-digit-number-is-not-your-nin
  - FIRS statement as reported, Dec 2025: "For individuals, your NIN automatically serves as your Tax ID, while for registered companies, your CAC RC number is used.": https://theatlanticbell.com/nin-now-official-tax-id-for-individuals-cac-number-for-firms-firs/
- **Accounting policies** (standards as issued by the IASB, adopted in Nigeria through the FRC; cited from the standards, not re-fetched): IAS 2.10–11 (cost of purchase includes the purchase price and non-recoverable taxes, so VAT *added to the cost* and price differences belong in property under development); IAS 2.6 (property held for sale in the ordinary course is inventory); IAS 37.11 (goods received not billed is an accrual, a liability); IFRS 9.5.1.1 and 3.3.1 (a trade payable at its transaction amount, derecognised when paid or voided because it was never owed).
- **Product rules, not statutory:** the ₦1.00 invoice tolerance, 30 days to due, 60 days for the checklist item, oldest delivery first. Each is named once in shared and listed in §4.
