# Plan: Finance, slice 9 (bill payments with WHT)

- **Status:** accepted 29 Dec 2026: the owner accepted all four [§13](#13-questions-for-the-owner) recommendations and decisions 0083–0084. The WHT rows marked *needs confirmation* in §3 wait for the owner's accountant (spec Q15). `finance.vendor_bills` stays at `internal` until then.
- **Spec:** [finance.md](../specs/finance.md), approved 23 Dec 2026. The parts this plan uses:
  - *Slices*, row 9 (`finance.vendor_bills`; SCREENS "Vendor bills (payment sheet)")
  - *Bill payments with WHT (slice 9, Q7)*
  - *Sources and events*: `bill_payment` · `paid` · `bill_payments` + per-line WHT · paid on
  - *Postings*: "Bill payment · BUA, WHT 2% supply of goods → Dr 2100 ₦21,070,000 / Cr 1100-xx Bank ₦20,678,000; 2310 WHT payable: NRS ₦392,000. WHT from an individual or enterprise to 2315 (state)."
  - *The overview*: the **Spent** tile ("Paid to contractors and suppliers this month (cash out on bills), last month beside it")
  - *The ledger*: lock and start triggers on source tables (bill payments named); gateway accounts are left out of "the bill payment's *From account*"
  - *Statutory rules* table, *Permissions* ("record a bill payment" is `finance.create`), *Approvals* ("Recording a bill payment … are **not** approvals"), *Acceptance criteria → Bills and WHT*, *UI copy* (Record payment, Overview), *Behind the scenes* (`bill_payments`, `bill_payment_wht`; audit `finance.bill_payment.recorded`; ⌘K "Record bill payment"), *User flows → Pay a contractor bill*
  - Owner questions 7, 8, 15 and 17
- **Also promised to this slice:**
  - [Finance slice 8](finance-slice-8.md) §5: the `trade_payables` check "less payments from slice 9"; §12 tester note: "`approved → paid` in one payment is not [in the flow guard], so slice 9 either adds it or always passes through `part_paid`".
  - Decision [0082](../decisions/0082-voiding-a-posted-bill-is-maker-checker.md) (PR #150, open): "Slice 9 must check `voidWaitingFor` before recording a payment, under the organization lock and the request lock, before the bill"; 0109's `vendor_bills_void_pending` trigger backs it.
  - 0108's comment on `vendor_bills_open`: "an approved bill in a month locked since is still paid".
- **Decisions relied on:** 0005 and 0015 (statutory rules are platform data), 0012 (composite keys), 0024/0026 (approvals; refuse with no rule), 0037 (frozen documents, for slice 10's credit note), 0041 and 0081 (sealed tax IDs; last 4 only), 0043 (guards), 0056 (posts once per source and event), 0057 (start freeze), 0059 (posting roles), **0062** (tax on bills: WHT per line at the payment date), 0063 and 0075 (locks refused at the source), 0072 (reports from lines), 0076 (registered checks), 0079 and 0080 (how a bill posts), **0082** (a void waiting blocks payment).
- **New decisions (accepted 29 Dec 2026):**
  - [0083](../decisions/0083-the-small-company-wht-exemption-belongs-to-the-paying-company-and-a-declared-small-supplier-is-a-dated-rule.md) The small-company WHT exemption belongs to the paying company, and a declared small supplier is a dated rule. Amends 0062.
  - [0084](../decisions/0084-a-bill-payment-is-corrected-only-by-an-approved-reversal.md) A bill payment is corrected only by an approved reversal.
- **Built on:** `main` at 1660ed34 (slice 8 PRs 1–4) plus PR #150 at fa9a9675 (migration 0109, decision 0082). PR 1 rebases on `main` once #150 merges; nothing here needs #150's web.
  - Bills: `modules/finance/bills/` (`approve.ts`, `void.ts` and its lock order, `read.ts`, `list.ts`, `wht-preview.ts`, `seam.ts` with `voidWaitingFor`, `requests.ts`, `scope.ts`, `vendor-tax.ts`), 0107's `vendor_bills`, `vendor_bill_lines` (`amount`, `vat_amount`, `wht_category`), 0108's `vendor_bills_flow` (allows `approved → part_paid → paid` only) and `vendor_bills_open` (skips statuses after `approved`).
  - WHT maths and words: `packages/shared/src/bills/bills-maths.ts` (`whtRuleCode`, `billLineWht`), `bills-words.ts` (`whtRuleMissingMessage`, `smallBusinessRuleText`, `smallBusinessWhtNote`), `catalog.ts` (`WHT_CATEGORY_LABELS`).
  - Statutory: the 20 `wht.*` rows 0108 seeded unverified; `platform/statutory.ts` (`ruleOn`, `findRuleOn`, `wht_rule_missing`); 0041's guards (no overlap; a value never changes; an open row's `effective_to` may be set once).
  - Ledger: `post.ts` (`SOURCES`, `ORIGINAL`, `lockCompany`), `lines.ts` (`line({ bank })`, `mirror`, `present`, `assertBalanced`), `books.ts` (`holdBooks`, `assertOpen`, `closedFor`), `sources/refund-payment.ts` (the nearest model: Dr a payable / Cr a bank account), `close/checklist/payables.ts`, `seam.ts` (`readCashTile`).
  - Chart: 2100 `trade_payables` (control), 2310 `wht_payable_federal`, 2315 `wht_payable_state` (neither control; no required dimension).
  - Bank accounts: `collection_accounts` (`kind` `bank` | `gateway`, `currency`, `unique (organization_id, entity_id, id, currency)`).
  - Refund payments as the pattern for "record what the bank paid": `payments/refunds/refund-payments.service.ts` (`requestKey` idempotency, `request_key_reused`, `account_unavailable`), web `features/finance/refunds/record-refund-sheet.tsx` (its *From account* list and date rules).
  - Approvals: `approvals/engine.ts` (`requestOrRun`), `bills/void-approval.ts` (the model for a request that changes nothing until its last approval), the catalog's `finance.receipt.reverse` (the recorder excluded).
  - Home and overview: `finance/home.service.ts` (Refund due queue, `QUEUE = 5`), `finance/overview.service.ts` (`OVERVIEW_TILES`, `youOweAvailable`), `features/shell/home-queue.tsx`.
- **Design boards:** [VendorBill](../design/claude-design/VendorBill.dc.html) (+ Dark, Mobile, MobileDark): the pay sheet ("Pay BUA Distributors Ltd · Pay ₦23,082,419 · From Zenith · Project ••0031 · ₦184.2m · WHT kept back ₦437,581 · Payment date"), the step strip (4 Paid · 5 WHT remitted · 6 Credit note) and the *After payment* card. [HomeFinance](../design/claude-design/HomeFinance.dc.html) for the queue row pattern. SCREENS rows 186 (Vendor bills and payments, payment todo), 163 (overview, Spent), 46 (role homes), 175 (Books settings), 178 (Vendor tax details).
- **Journeys:** J-FIN-06 step 3 becomes built (step 4 waits for slice 10). J-ALL-00 step 16 pays BILL-0002. §11.
- **Flag:** every new procedure rides `forFeature('finance.vendor_bills')`. The lock and start triggers on `bill_payments` are not behind the flag. The Spent tile and the Home queue rows are left out without it.
- **Branches:** five PRs (§10). Migrations `0110` (generated, hand-written enum header) and `0111` (custom) in PR 1; `0112` (generated) and `0113` (custom) in PR 3.
- **Written:** 29 Dec 2026 by the architect.

## 1. Summary

**The jobs.**
- **Aisha (finance manager) records what the bank paid BUA in two clicks** (J-FIN-06 step 3). On BILL-0001, **Record payment** (1) opens the sheet: *Amount of the bill to settle* ₦21,070,000.00 (all that's left), *Paid on* today, *From account* "Wema ··6789 · ₦612.5m", *Reference*. Under it: "WHT 2% · supply of goods: ₦392,000.00 kept back. Pay ₦20,678,000.00 from the bank." **Pay ₦20,678,000.00** (2). JE-0231 posts in the same transaction: Dr 2100 ₦21,070,000.00 [BUA] / Cr Wema ··6789 ₦20,678,000.00; Cr 2310 WHT payable: NRS ₦392,000.00 [BUA]. The bill reads *Paid*. Toast "BILL-0001 paid · ₦392,000.00 WHT kept back for the NRS".
- **A part payment keeps WHT in proportion.** Lagos Roofing Co.'s BILL-0002 is ₦25,000,000.00 + VAT ₦1,875,000.00. Paying half (₦13,437,500.00) keeps back WHT on half the work (₦250,000.00 at 2%) and sends ₦13,187,500.00. The bill is *Part paid*, "₦13,437,500.00 left". The second payment takes exactly what is left of each line, so the two payments' WHT bases add up to ₦25,000,000.00 to the kobo.
- **Without a TIN the rate doubles and says so.** "No TIN: WHT doubled. Add Lagos Roofing Co.'s TIN to withhold 2%." with a link to the vendor's tax details.
- **A missing rule stops the payment.** "No WHT rate for building construction on 5 Jan 2027. Ask Vento Real Estate support." **Pay** is off. Never 0%.
- **A void waiting stops the payment** (0082): "A void of BILL-0001 is waiting for approval. It can't be paid until the void is rejected or cancelled."
- **Olumide sees what went out.** The overview's **Spent** tile: "Spent this month ₦61.2m · last month ₦48.0m", opening Bills on *Paid*. Aisha's Home queue lists "Pay BILL-0002 · Lagos Roofing Co. · ₦26,875,000.00" by due date with **Pay**.
- **A wrong payment is reversed, never edited** (0084, Q3). ⋯ **Reverse payment** with a reason goes for approval; on approval the mirror posts on that day and the bill is back to *Approved* or *Part paid*.

**Ships:**
- `bill_payments` (one row per payment) and `bill_payment_wht` (one row per bill line per payment, naming the rule, rate, multiplier, base, amount, authority and any exemption). Both append-only.
- The WHT engine (`bills/wht.ts`), one function the payment, its preview and the bill's slice 8 preview all call: per line, on the before-VAT part being settled, at the rule on the payment date, doubled without a tax ID, the two small-company exemptions (0083), the authority.
- **Record payment** sheet on the bill, a live preview from the server, part payments, idempotent on a request key.
- The `bill_payment` ledger source (`paid`; `reversed` in PR 3).
- Payments and their WHT on the bill page, in its history and in the Bills list (*Part paid*, "₦13.4m left").
- The **Spent** tile; Finance Home's *Bills to pay* queue rows; ⌘K "Record bill payment".
- The paying company's *Small company for WHT* setting on Books settings, and the vendor's *Declared a small company* with its date (0083, Q1).
- `trade_payables` nets payments.
- **Reverse payment** with approval (PR 3; Q3).

**Not in this slice:**
- Taxes page, remittance, WHT credit notes, remittance due dates (slice 10). The toast says "kept back for the NRS" without a due date until slice 10 reads `wht.remittance_day_*`.
- The close checklist's item 6 *WHT for the month ready to remit* and a WHT payable control check (slice 10, with remittances; §5).
- Paying several bills in one payment. One payment settles part or all of one bill. A bank transfer covering three BUA bills is three payments with the same reference.
- Foreign-currency payments, payments from a foreign bank account (bills are NGN only; R2, spec).
- Advances, retentions, payments before the bill is booked (R2: mobilisation advances).
- The vendor's bank account and "name confirmed" (the board's *To*). No pay-out from Vento (spec, out of scope).
- Stamp duty on the transfer (₦50, borne by the sender). The bank deducts it; it arrives as a bank item (slice 14).
- VAT withholding by the payer (R2, spec). §12 asks the accountant to confirm no pilot company is an appointed VAT withholding agent.
- Payment numbering (`PAY-0001`). The entry's JE number identifies a payment; slice 10's credit note has its own number.

**Codebase facts that shaped this:**
- 0108's flow guard allows `approved → part_paid → paid` only. A bill paid in one payment would have to pass through `part_paid` in the same transaction, which bumps the version twice and writes two audit-visible states. 0111 replaces the guard's function to allow `approved → paid` (slice 8 §12 left this to slice 9; no question needed). PR 3's 0113 adds the backward moves a reversal needs.
- 0108's `vendor_bills_open` checks the bill date whenever the status changes to `approved`. A reversal taking a bill from `part_paid` back to `approved` in a month locked since would be refused there. 0113 skips that check when the old status is `part_paid` or `paid`.
- The bill row is the lock every bill writer already takes (`void.ts`: organization → the bill's pending requests → the company's posting lock → the bill FOR UPDATE). A payment takes the same order, with one new advisory lock per company and vendor before the bill (§5).
- `wht-preview.ts` already reads every rule through `findRuleOn` and treats a missing one as `missing`, never 0%. Its small-business note reads the vendor's tick, which §13 Q1 reinterprets. PR 1 moves the logic into the shared engine and the preview calls it at Lagos today.
- `collection_accounts` has `unique (organization_id, entity_id, id, currency)`, so a payment's account can be tied to its company and to NGN by a composite foreign key, no trigger needed.
- 2310 and 2315 are not control accounts, so a manual journal can still move them (an accountant clearing WHT before slice 10 ships remittance). Slice 10 decides whether they become control accounts.
- Refund payments have no reversal ("a follow-up"). Bill payments carry a tax liability to a third party and, in slice 10, a credit note, so a wrong one can't wait for a follow-up (Q3).
- Today is 29 Dec 2026. The 2026 WHT Regulations take effect on 1 Jan 2027 (§3, Q2), three days from now.

## 2. Domain model

| Entity | Owned by | Notes |
|---|---|---|
| **Bill payment** (`bill_payments`, new) | company (through its bill) | One bill, its vendor, paid on, from account (an NGN bank account of the company), bank reference, **amount settled** (what comes off the bill), **WHT kept back**, **paid from the bank** (settled − WHT). Frozen with the payee's and payer's facts it used. Append-only. |
| **WHT line** (`bill_payment_wht`, new) | company (through its payment) | Per bill line per payment: category, the rule (id, rate), the no-TIN multiplier (rule id, value), the line's before-VAT amount, this payment's base, the amount, the authority (NRS or a state) or the exemption. Append-only. |
| **Payment reversal** (`bill_payment_reversals`, new in PR 3) | company | The payment, reason, the day it posted, the approval request, who asked, who approved last. |
| **Small company for WHT** (`books_settings.wht_small_company`, new) | company | The paying company is a small company under the Nigeria Tax Act, as its accountant confirms. Copied onto each payment. |
| **Declared a small company** (`vendor_profiles.small_business` + new `small_company_declared_on`) | organization (vendor) | The vendor has declared itself a small company (2026 Regulations). Copied onto each payment. |
| **Outstanding** | read model | Bill total − Σ settled on payments not reversed. |
| **Payment preview** | read model | What `pay` would write, worked out on the server for the sheet. Never stored. |

### Lifecycle
```
Bill:   approved ──Record payment (part)──▶ part_paid ──Record payment (rest)──▶ paid
           │  └──────────Record payment (all)─────────────────────────────────────▲
           │
        (PR 3) a reversal moves it back: paid → part_paid or approved; part_paid → approved
        A bill with a live payment can't be voided ("bill_paid"); once every payment is reversed it can.

Payment: recorded ──Reverse payment (reason)──▶ reversal waiting ──last approval──▶ reversed
                                                      └──rejected, expired, cancelled──▶ recorded
```

### Rules
1. **Only an approved or part-paid bill is paid.** A draft, waiting or void bill: "BILL-0004 isn't approved yet, so it can't be paid." / "BILL-0004 is void." A paid bill has no **Record payment**.
2. **A void waiting refuses** (0082): CONFLICT `void_pending` with the bills seam's words, checked under the request lock; 0109's trigger is the backstop.
3. **Amount settled** (`settle`): above zero, at most what is left ("Only ₦13,437,500.00 is left to pay on BILL-0002."). The sheet starts at all that is left, with **Pay all**. What the bank paid is worked out from it, never typed (spec Q8: the payment records what the bank paid; the sheet shows that figure before **Pay**).
4. **Paid on** is a day in Lagos: not after today, not before the bill date ("Date it on or after 3 Dec 2026, when BILL-0001 was booked."), not in a locked month and not on or before the books' start (the spec's words, service and trigger). An approved bill whose bill date is in a month locked since can still be paid with an open paid-on day (0108).
5. **From account:** an active `bank` account of the bill's company in NGN. Gateways, foreign accounts and other companies' accounts are never offered and are refused (`account_unavailable`, the refund payment's reason and words). The sheet shows each account's ledger balance; a payment above it shows amber "More than the ₦4,200,000.00 the books show in Wema ··6789." and is allowed (the ledger can be behind the bank).
6. **Reference:** optional, 1–60 characters; the bank's transfer reference. Not unique (one transfer can pay several bills).
7. **WHT per line (0062, 0083):** for each bill line whose category isn't *None*:
   - **Base:** the line's before-VAT amount × settled ÷ bill total, rounded half up to the kobo; when this payment settles the rest of the bill, the line's amount less every earlier live payment's base on it (exactly what is left). VAT and the bill's invoice rounding carry no WHT.
   - **Rate:** the rule for the category and the vendor's residency (`wht.<category>.resident` / `.non_resident`) in force on the paid-on day.
   - **No tax ID on file** (a company's TIN on its contact, a person's sealed NIN or Tax ID): × `wht.no_tin_multiplier` on that day, with the words. Read at payment and frozen.
   - **Amount:** round(base × rate × multiplier ÷ 100, 2), half up, once.
   - **A missing rule refuses** the whole payment (CONFLICT `wht_rule_missing`, the existing words). Never 0%.
8. **Exemptions (0083, Q1, Q4)**, checked in this order, each frozen on the WHT lines as the reason their amount is 0:
   - *None* category: no WHT (`none_category`).
   - **Declared small supplier:** the vendor is ticked *Declared a small company* and has a tax ID on file → × `wht.small_supplier_multiplier` on the paid-on day (1 until 31 Dec 2026, 0 from 1 Jan 2027, §3). At 0, every line is exempt (`small_supplier`): "BUA Distributors Ltd declared itself a small company: no WHT."
   - **Small paying company:** the bill's company is ticked *Small company for WHT* and the vendor has a tax ID on file, and this company's payments to this vendor in the paid-on day's calendar month (their WHT bases, payments not reversed, this one included) stay within `wht.small_business_monthly_limit` on the paid-on day → every line exempt (`small_payer`): "Victoria Gardens Dev. Ltd is a small company: no WHT while this month's payments to BUA stay within ₦8,000,000.00 (₦1,200,000.00 so far)." The payment that takes the month over the limit carries WHT in full, and so do later ones that month; earlier ones stay exempt: "This takes payments to BUA past ₦8,000,000.00 this month, so WHT applies from this payment."
9. **Who receives it (0062, 0083):** a resident company → NRS (2310, `wht_payable_federal`); a resident individual → the IRS of their state of residence (2315, `wht_payable_state`, the state frozen on the line); a non-resident, company or person → NRS. A resident individual with WHT to deduct and no state refuses: "Add Ade Okafor's state of residence first. WHT from a person goes to their state's tax office." (`wht_state_missing`).
10. **What the bank paid** = settled − Σ WHT, above zero.
11. **Idempotent:** the sheet sends a request key; the same key again returns the payment already recorded, or `request_key_reused` if it was used for something else.
12. **The bill's version** is sent with the payment. A bill changed since the sheet opened (another payment, a void asked) is `stale`: "BILL-0002 changed since you opened it: ₦13,437,500.00 was paid at 10:41. Check the amount and pay again."
13. **Status follows payments:** none live → `approved`; some → `part_paid`; settled = total → `paid`. The database checks it at commit.
14. **Void after payment:** refused while any payment is live (`bill_paid`, as built). Once all are reversed (PR 3), the bill is `approved` and the void (0082) is available again.
15. **No second approval on a payment** (spec Q8): the bill's approval is the control. A reversal does need approval (0084).

## 3. Database

**`0110_bill_payments`** (generated by drizzle-kit, then a hand-written header, as 0107):
- **Header, before `COMMIT; BEGIN;`:**
  - `ledger_source` ADD VALUE IF NOT EXISTS `bill_payment`.

  No other existing enum gains a value (`paid` and `reversed` are in `ledger_event`, `multiplier` in `statutory_unit`). Postgres refuses to use an enum value in the transaction that adds it, and the migrator runs every pending migration in one transaction (0088's reason). 0111's guards compare `source_type::text`, so they may not need it; the header keeps 0107's `COMMIT; BEGIN;` anyway, so any later statement in 0110–0111 that casts `'bill_payment'` (a default, a partial index predicate) is safe. The builder says in the PR which statement, if any, needed it.
- **New enums:** `wht_authority` (`nrs`, `state`); `wht_exemption` (`none_category`, `small_supplier`, `small_payer`).
- **`books_settings`, new column:** `wht_small_company boolean not null default false` (safe add).
- **`vendor_profiles`, new column:** `small_company_declared_on date` (null). Backfill in 0111 for rows with `small_business = true` (the Lagos day of `updated_at`; internal organizations only today), then the check `small_business = (small_company_declared_on is not null)` added NOT VALID and validated.
- **`bill_payments`:**
  - **Columns:**
    - `id`, `organization_id`, `entity_id`, `bill_id`, `vendor_id`;
    - `paid_on date not null`;
    - `collection_account_id uuid not null`, `currency char(3) not null default 'NGN'`;
    - `bank_reference text` (1–60), `note text` (≤ 300);
    - `settled`, `wht_amount`, `bank_amount` (all `numeric(14,2) not null`);
    - `settles_rest boolean not null` (this payment took the bill to nil);
    - frozen payee facts: `payee_kind contact_kind not null`, `payee_resident boolean not null`, `payee_state text`, `payee_has_tax_id boolean not null`, `payee_tax_id_last4 text`, `payee_small_declared boolean not null`;
    - frozen payer facts: `payer_small_company boolean not null`, `month_before numeric(14,2) not null default 0` (this company's earlier live bases to this vendor in the month), `small_limit_rule_id uuid` (FK `statutory_rules`, restrict);
    - `request_key uuid not null`;
    - `recorded_by_user_id uuid not null`; timestamps.
  - **Keys:**
    - `unique (org, id)`, `unique (org, entity, id)`, `unique (org, bill_id, id)`;
    - `unique (org, request_key)`;
    - FK `(org, entity, bill_id)` → `vendor_bills (organization_id, entity_id, id)`;
    - FK `(org, vendor_id)` → `vendor_profiles (organization_id, contact_id)`;
    - FK `(org, entity, collection_account_id, currency)` → `collection_accounts (organization_id, entity_id, id, currency)` (same company, same currency);
    - FK `recorded_by_user_id` → `users`.
  - **Checks:**
    - `currency = 'NGN'`;
    - `settled > 0`, `wht_amount >= 0`, `bank_amount > 0`, `bank_amount = settled - wht_amount`;
    - `payee_state` null or one of `NIGERIAN_STATES` (the list 0107 generated for `vendor_profiles`);
    - `payee_tax_id_last4 ~ '^[0-9]{4}$'` or null; `payee_has_tax_id or payee_tax_id_last4 is null`;
    - `month_before >= 0`; `(small_limit_rule_id is null) = (not payer_small_company)`;
    - lengths of reference and note.
  - **Indexes:** `(org, entity, paid_on)` (Spent, the month's small-payer sum with vendor); `(org, entity, vendor_id, paid_on)`; `(org, bill_id)`; `(org, collection_account_id, paid_on)`; one per user FK and `small_limit_rule_id`.
- **`bill_payment_wht`:**
  - **Columns:** `id`, `organization_id`, `entity_id`, `payment_id`, `bill_id`, `bill_line_id`, `position smallint not null` (the bill line's), `category wht_category not null`, `rule_id uuid` (FK `statutory_rules`), `rate numeric(7,4)`, `multiplier_rule_id uuid` (FK), `multiplier numeric(7,4) not null default 1`, `line_amount numeric(14,2) not null` (the line's before-VAT amount), `base numeric(14,2) not null`, `amount numeric(14,2) not null`, `authority wht_authority`, `authority_state text`, `exemption wht_exemption`, timestamps.
  - **Keys:** `unique (org, id)`; `unique (payment_id, bill_line_id)`; FK `(org, bill_id, payment_id)` → `bill_payments (org, bill_id, id)`; FK `(org, bill_id, bill_line_id)` → `vendor_bill_lines (organization_id, bill_id, id)`.
  - **Checks:**
    - `base >= 0`, `base <= line_amount`, `amount >= 0`;
    - `category = 'none'` ⇒ `exemption = 'none_category'`, no rule, amount 0;
    - `exemption is not null` ⇒ `amount = 0` and `authority is null`;
    - `exemption is null` ⇒ `rule_id`, `rate` and `authority` set, and `amount = round(base * rate * multiplier / 100, 2)` (Postgres `round(numeric)` rounds half away from zero, which is half up for these non-negative values);
    - `(authority = 'state') = (authority_state is not null)`; `authority_state` in `NIGERIAN_STATES`;
    - `multiplier >= 0`; `(multiplier_rule_id is null) = (multiplier = 1)`.
  - **Indexes:** `(org, entity, authority, authority_state)` (slice 10's schedule); `(org, payment_id)`; `(org, bill_line_id)` (what is left of a line's base).
- **Schema checks moved by hand:** drizzle-kit regenerates `journal_entries_source_event` from `LEDGER_SOURCE_EVENTS`. Move it to 0111, as 0107 did.

**`0111_bill_payments_guards`** (custom SQL, as 0108):
1. **`journal_entries_source_event`** re-added NOT VALID with `('bill_payment','paid')` and `('bill_payment','reversed')`, then validated (ACCESS EXCLUSIVE on `journal_entries` until the migrator commits, as 0108). `journal_entries_mirror_names_original` already lists `reversed`.
2. **`bill_payments_open`** (before insert): `PERFORM ledger_source_open(org, entity, paid_on, 'a payment')`; refuses a company whose books haven't started; refuses `paid_on < bill.bill_date` (`paid_before_bill`).
3. **`bill_payments_append_only`**, **`bill_payment_wht_append_only`** (before update, delete; truncate refused). A reversal is its own row (PR 3).
4. **`bill_payments_payable`** (before insert): the bill is `approved` or `part_paid` and FOR SHARE-read; the account is `kind = 'bank'` and not archived; the payment's `vendor_id` is the bill's.
5. **`bill_payments_balanced`** (deferred constraint trigger, at commit, per payment): `wht_amount = Σ bill_payment_wht.amount`; a WHT line for every bill line of the bill; `settled ≤` the bill's total less every other live payment; with `settles_rest`, each line's Σ live bases equals its `line_amount` and Σ settled equals the total; without it, Σ settled < total.
6. **`vendor_bills_paid_status`** (deferred constraint trigger, at commit, on `vendor_bills` and `bill_payments`): the bill's status is `approved` with no live payment, `part_paid` with some and Σ settled < total, `paid` with Σ settled = total.
7. **`bill_payments_posted`** (deferred constraint trigger, at commit): a `posting_links` row (`bill_payment`, `paid`, `posted`) exists, its entry is in the payment's company, dated `paid_on`, debits `trade_payables` `settled` with `contact_id = vendor_id`, credits the account's own ledger account `bank_amount`.
8. **`vendor_bills_flow`** replaced (`CREATE OR REPLACE FUNCTION`, same trigger): adds `('approved','paid')`. Everything else as 0108.
9. **Statutory rules** (§3 table below), idempotent as 0108, `verified_at` null.
10. **Backfill** `vendor_profiles.small_company_declared_on` and its check (above).

| Change | Code | Value | Unit | From → to | Source | Status |
|---|---|---|---|---|---|---|
| End the 2024 row | `wht.small_business_monthly_limit` | 2,000,000 | naira | 2025-01-01 → ends 2027-01-01 (exclusive) | 2024 Regulations (as seeded by 0108) | High that it ends; Q2 |
| New row | `wht.small_business_monthly_limit` | 8,000,000 | naira | 2027-01-01 → | Deduction of Tax at Source (Withholding) Regulations 2026, signed 30 Nov 2026, in force 1 Jan 2027, as announced by the Federal Ministry of Finance | **Needs confirmation** against the gazette |
| New row | `wht.small_supplier_multiplier` | 1 | multiplier | 2025-01-01 → 2027-01-01 | 2024 Regulations: no exemption for a small supplier found in the text or commentary | **Needs confirmation** |
| New row | `wht.small_supplier_multiplier` | 0 | multiplier | 2027-01-01 → | 2026 Regulations, Ministry release: "Payments to a small company with valid Tax IDs and appropriate self declaration as a small company … will also be exempt" | **Needs confirmation** against the gazette |
| Unchanged | the 18 rate rows, `wht.no_tin_multiplier` | as 0108 | | open-ended | 2024 Regulations; the Minister said building construction by resident contractors stays 2% under the 2026 Regulations | **Needs confirmation** for 2027 (Q2) |

`wht.small_business_monthly_limit` keeps its code (renaming a seeded platform code costs a migration across every reader for no gain). Its meaning is now the paying company's monthly limit per vendor (0083); `STATUTORY_CODES`' comment and the refusal words say so. `wht.small_supplier_multiplier` is appended to `STATUTORY_CODES` with its words ("Vento Real Estate has no small-supplier WHT rule for 5 Jan 2027 yet. Ask Vento Real Estate support.").

**`0112_bill_payment_reversals`** (PR 3, generated):
- **`bill_payment_reversals`:** `id`, `organization_id`, `entity_id`, `payment_id`, `bill_id`, `reason text not null` (3–300), `reversed_on date not null`, `approval_request_id uuid not null`, `asked_by_user_id uuid not null`, `reversed_by_user_id uuid not null`, timestamps. Keys: `unique (org, id)`; `unique (payment_id)` (one reversal per payment); FK `(org, bill_id, payment_id)` → `bill_payments`; FK `(org, approval_request_id)` → `approval_requests`; user FKs. Index `(org, entity, reversed_on)`; `(org, bill_id)`.

**`0113_bill_payment_reversals_guards`** (PR 3, custom):
1. Append-only and no truncate on `bill_payment_reversals`; `reversed_on` open (`ledger_source_open`, 'a reversal').
2. **`bill_payment_reversals_posted`** (deferred): a `reversed` link exists whose entry reverses the payment's `paid` entry, dated `reversed_on`.
3. **"Live"** in 0111's triggers 5–7 becomes "with no reversal row" (they are replaced in 0113, as one migration's functions are re-created in the next).
4. **`vendor_bills_flow`** replaced again: adds `('part_paid','approved')`, `('paid','part_paid')`, `('paid','approved')`. **`vendor_bills_open`** replaced: skips the bill-date check when the old status is `part_paid` or `paid` (a reversal in a month locked since the bill date).
5. **Default approval rule** *Reverse a bill payment* for every organization with an active owner and none yet: any amount, one step, Finance or Owner, all companies (0109's statement, audited the same way).

**Migration safety:**
- 0110: one enum value committed early, two new enums, two empty tables, one defaulted column on `books_settings`, one nullable column on `vendor_profiles`. No backfill in 0110.
- 0111: triggers on new tables; one function replaced on `vendor_bills` (no scan); one check re-added and validated on `journal_entries` (one scan under ACCESS EXCLUSIVE, as 0108); one guarded `UPDATE` and three inserts on `statutory_rules`; a backfill of a handful of `vendor_profiles` rows and a validate (small table).
- 0112–0113: one empty table, function replacements, one approval rule row per organization.
- Pre-deploy queries for the PR descriptions: `select count(*) from journal_entries`; `select count(*) from vendor_profiles where small_business`; `select count(*) from organizations`.

**As built in PR 1 (departures from this section, recorded 29 Dec 2026):**
- **No `kind` on `collection_accounts` yet.** Gateway accounts arrive with slice 11, so today every collection account is a bank account. `bill_payments_payable` checks only that the account is the company's, NGN and not archived, and `accountsOf` (`bills/pay-read.ts`) lists the same. The slice that adds gateways must put `kind = 'bank'` into both `bill_payments_payable` and `accountsOf`, and add the gateway refusal test above.
- **None-category bases count towards the monthly limit.** The month's small-payer sum (`monthBefore`, `bills/pay-facts.ts`) adds every live WHT base to the vendor from the company in the month, including lines whose category is None, and the payment's own bases include its None lines. For the accountant (§12).
- **The `COMMIT; BEGIN;` header.** No statement in 0110 or 0111 needed it: every guard and the source-event check compare `source_type::text`, so nothing casts `'bill_payment'` in the transaction that adds it. It stays, as 0107's, so a later statement that does is safe.
- **One balance check per payment.** `bill_payment_wht_balanced` fires per WHT line; the trigger function skips a payment already checked in the transaction with the same number of WHT lines (append-only, so the same count is the same lines). Without it a 100-line payment checked itself 100 times at commit (1.3 s; 96 ms with it, p95).
- **`bill_payment_wht` points at its payment with the company** (`organization_id, entity_id, bill_id, payment_id` → `bill_payments`' `unique (organization_id, entity_id, bill_id, id)`), so a WHT line's `entity_id` can't differ from its payment's.
- **`bill_payments_posted` checks each authority:** 2310 against the NRS lines' total and 2315 against the state lines' total, each for the vendor, and refuses a WHT line that names another contact.
- **A person is never a declared small company.** Vendor tax details refuse the tick for an individual (BAD_REQUEST `small_company_only`), and the engine ignores a person's declaration; a declaration also counts only for payments dated on or after its day (0083).

## 4. Contract (`packages/shared/src/bills/`, zod)

Pure helpers beside the schemas, in `bill-payment-maths.ts`, used by the API (and the web's tests only; the web never works WHT out itself):
- `outstanding(total, settledLive[])` → money string.
- `lineBases(lines, total, settle, settlesRest, basesBefore)` → per line the base (rule 7: pro rata rounded half up; with `settlesRest`, the exact remainder).
- `whtLine({ base, rate, multiplier })` → `round(base × rate × multiplier ÷ 100, 2)` (wraps `billLineWht`).
- `smallPayerExempt({ monthBefore, bases, limit })` → `{ exempt, monthTotal, crosses }`.
- `whtAuthority({ kind, resident, state })` → `{ authority: 'nrs' | 'state', state | null } | { missing: 'state' }`.
- `paymentTotals(whtLines, settle)` → `{ wht, bank }`, bank > 0.

No rate, multiplier or limit lives here: every one is passed in from `statutory_rules`.

```ts
whtAuthority = z.enum(['nrs', 'state'])
whtExemption = z.enum(['none_category', 'small_supplier', 'small_payer'])

billPayStartInput = z.strictObject({ billId: id })
billPayStart = z.object({ billId: id, number: z.string(), version: z.number().int(),
  vendor: z.object({ id, name: z.string() }), companyName: z.string(),
  total: money, paid: money, outstanding: money, billDate: isoDate, today: isoDate,
  firstOpenDay: isoDate,            // the earliest open day on or after the bill date
  accounts: z.array(z.object({ id, label: z.string() /* "Wema ··6789" */, balance: money.nullable() })).max(50),
  blocked: refusal.nullable() })    // void waiting, not payable, books: words the sheet shows instead of the form
billPayPreviewInput = z.strictObject({ billId: id, version: z.number().int().min(1), settle: money, paidOn: isoDate })
billPayPreview = z.object({ settle: money, settlesRest: z.boolean(), wht: money, bank: money,
  lines: z.array(z.object({ position: z.number().int(), description: z.string(), category: whtCategory,
    base: money, rate: z.string().nullable(), doubled: z.boolean(), amount: money,
    authority: z.object({ kind: whtAuthority, state: nigerianState.nullable(), label: z.string() }).nullable(),
    exemption: whtExemption.nullable() })).max(100),
  notes: z.array(z.string()).max(5),   // the no-TIN, small-supplier, small-payer and crossing words
  verified: z.boolean(),               // false while any rule read is unverified
  refusal: refusal.nullable() })       // e.g. wht_rule_missing with its words; Pay stays off
refusal = z.object({ reason: z.string(), message: z.string() })

payBillInput = z.strictObject({ billId: id, version: z.number().int().min(1), requestKey: id,
  settle: money, paidOn: isoDate, collectionAccountId: id,
  bankReference: z.string().trim().min(1).max(60).optional(), note: z.string().trim().max(300).optional() })
payBillOutput = z.object({ bill, paymentId: id, notice: z.string() })   // "BILL-0001 paid · ₦392,000.00 WHT kept back for the NRS"

billPayment = z.object({ id, paidOn: isoDate, account: z.string(), reference: z.string().nullable(),
  settled: money, wht: money, bank: money, recordedBy: z.string(),
  entry: z.object({ id, number: z.string() }).nullable(),
  whtLines: billPayPreview.shape.lines,   // the same shape, read from bill_payment_wht
  reversal: z.object({ state: z.enum(['waiting','reversed']), reason: z.string(), by: z.string(),
    on: isoDate.nullable(), entry: z.object({ id, number: z.string() }).nullable(), requestId: id.nullable() }).nullable() })

// bill (slice 8) gains:
paid: money, outstanding: money, payments: z.array(billPayment).max(100),
can: { …, pay: z.boolean(), reversePayment: z.boolean() }
// billRow gains: outstanding: money (shown under the total while part paid)

// PR 3
reverseBillPaymentInput = z.strictObject({ paymentId: id, billVersion: z.number().int().min(1),
  reason: z.string().trim().min(3).max(300) })

// books settings (ledger contract) gains whtSmallCompany: z.boolean() on read and update.
// vendorTax (slice 8) gains smallCompanyDeclaredOn: isoDate.nullable(), required when smallBusiness is true
//   ("Add the day BUA declared itself a small company."), not after today.

// overview (finance/overview-schema.ts) gains
spent = z.object({ amountNgn: money, lastMonthNgn: money, count: z.number().int(), whtNgn: money,
  perCompany: z.array(z.object({ entityId: id, name: z.string(), amountNgn: money })) })
// finance home (finance/home-schema.ts) gains billsDue: z.array(billDueRow).max(5), billsDueMore: count
billDueRow = z.object({ billId: id, number: z.string(), vendorName: z.string(), companyName: z.string(),
  dueDate: isoDate, dueWords: z.string(), overdue: z.boolean(), outstanding: money })
```

**Procedures.** On `financeContract.bills`, `forFeature('finance.vendor_bills')`:

| Procedure | In → out | Errors |
|---|---|---|
| `bills.payStart` | `billPayStartInput` → `billPayStart` | NOT_FOUND |
| `bills.payPreview` | `billPayPreviewInput` → `billPayPreview` (refusals as data) | NOT_FOUND. BAD_REQUEST `settle_format` |
| `bills.pay` | `payBillInput` → `payBillOutput` | NOT_FOUND. CONFLICT `bill_not_payable`, `bill_void`, `void_pending`, `stale`, `over_outstanding`, `wht_rule_missing`, `wht_state_missing`, `account_unavailable`, `books_locked`, `before_books`, `request_key_reused`, `bank_not_positive`. BAD_REQUEST `date_in_future`, `paid_before_bill` |
| `bills.reversePayment` (PR 3) | `reverseBillPaymentInput` → `{ bill, notice, emails }` | NOT_FOUND. CONFLICT `stale`, `payment_reversed`, `reversal_pending`, `books_locked` (today), `account_off`, the engine's `no_rule` and `no_approver` |

**Changes to existing schemas and words:**
- `ledger/enums.ts`: `LEDGER_SOURCES` + `bill_payment`; `LEDGER_SOURCE_EVENTS` + `bill_payment: ['paid', 'reversed']`.
- `statutory/codes.ts`: + `wht.small_supplier_multiplier`; the comment on `wht.small_business_monthly_limit` reads "the paying company's monthly limit per vendor (0083)".
- `bills/bills-words.ts`: `smallBusinessRuleText` and `smallBusinessWhtNote` replaced by the payer and supplier words above; payment words (`billPaidNotice`, `billPartPaidNotice`, `overOutstandingMessage`, `paidBeforeBillMessage`, `whtStateMissingMessage`, `noTinWords`, `smallSupplierWords`, `smallPayerWords`, `crossesLimitWords`, `spentTileWords`).
- `approvals/catalog.ts` (PR 3): `finance.bill_payment.reverse` (module `finance`, feature `finance.vendor_bills`, label "Reverse a bill payment", doing "Reversing a bill payment", chip "Bills", `hasAmount: true` (the amount settled), `irreversible: false`, `whenNoApprover: 'refuse'`, `whenNoRule: 'refuse'`, extra condition "Not whoever asked or recorded it", approve label "Approve reversal of ₦13,437,500.00", defaults one step Finance or Owner).
- `common/errors.ts`: the reasons above. `audit/labels.ts`: `finance.bill_payment.recorded` (spec), `.reversal_requested`, `.reversed`, `.reversal_ended`.
- `ledger/books-settings` schema: `whtSmallCompany`.

## 5. Services

**The WHT engine (`modules/finance/bills/wht.ts`).** `whtFor(tx, { bill, lines, payee, payer, settle, settlesRest, basesBefore, paidOn, monthBefore })` → the WHT lines, notes, `verified`, or a refusal. One rule reader per call, each code asked once (as `wht-preview.ts`). Order: bases (rule 7) → per line: category None → exempt; else the rate rule (missing refuses) → the no-TIN multiplier when there's no tax ID (missing refuses) → the small-supplier multiplier when declared with a tax ID (missing refuses; 0 exempts every line) → the small-payer test when the company is ticked and the vendor has a tax ID (missing limit refuses) → the authority (state missing refuses). `wht-preview.ts` (slice 8's bill preview) becomes a call to `whtFor` at Lagos today with `settle = outstanding` and `settlesRest = true`, so the bill page and the sheet never disagree.

**Payee and payer facts (`bills/pay-facts.ts`).** Read under the locks below: `contacts` (`kind`, `tin`), `vendor_profiles` (`tax_resident`, `tax_state`, `small_business`, `tax_id_last4`) FOR SHARE; `books_settings.wht_small_company`. Has a tax ID: a company with `contacts.tin`, or an individual with a sealed tax ID. Last 4: `contacts.tin`'s last four digits for a company, `tax_id_last4` for a person. No tax ID is ever opened or returned whole (0041, 0081).

**Start and preview (`bills/pay-read.ts`).**
- `payStart`: `companyInScope`; the bill; outstanding from live payments; the company's NGN bank accounts (not gateways, not archived) with their ledger balance through `readCashTile`'s per-account read when the books have started; `firstOpenDay` on or after the bill date; `blocked` for a void waiting (`voidWaitingFor` read without locks: the sheet's words only, `pay` checks again under lock), a bill not payable, or a company whose books are locked through today.
- `payPreview`: the same checks without locks, then `whtFor` with this company's month-to-date bases for the vendor. Read-only; rate limit 120 a minute (the sheet debounces 300 ms).

**Record payment (`bills/pay.ts`).** One transaction:
1. The bill's company in scope (Finance create); the request key: a payment with it → return it if its bill and settle match, else `request_key_reused` (before any lock, as refund payments).
2. **Locks, in 0082's order:** `lockOrganization` (FOR NO KEY UPDATE) → the bill's pending approval and void requests FOR UPDATE (`holdRequests`, shared with `void.ts`; a pending void → `void_pending`) → the company's posting lock, shared, and the books row FOR SHARE (`holdBooks`) → **`pg_advisory_xact_lock('bill-pay:<org>:<entity>:<vendor>')`** (new: serialises the month's small-payer sum per company and vendor) → the bill FOR UPDATE → the vendor's contact and profile FOR SHARE → the account FOR KEY SHARE.
3. Re-check: status `approved` or `part_paid`; version; settle ≤ outstanding; dates (rule 4, `assertOpen(paid_on)` with the spec's words); account (rule 5).
4. Facts; month before (Σ bases of this company's live payments to this vendor with `paid_on` in the paid-on month); `whtFor`. A refusal throws its CONFLICT.
5. Insert the payment with its frozen facts and the WHT lines; update the bill: status (rule 13), `version + 1`, `updated_*` (0109's trigger refuses this if a void request appeared, which the request lock already prevents).
6. `post(tx, ctx, { source: 'bill_payment', id, event: 'paid' })`.
7. Audit `finance.bill_payment.recorded` on the bill with the payment id, settled, WHT, bank, the account id, the rule ids, any exemption, never a TIN or its last 4.
8. Return the bill and the notice.

**The source (`ledger/sources/bill-payment.ts`)**, in `post.ts`'s `SOURCES` (table `bill_payments`) and `ORIGINAL` (`bill_payment: 'paid'`):
- `paid`, entry date `paid_on`, description "Payment on BILL-0001 · BUA Distributors Ltd · ref 0045219877":
  - Dr `trade_payables` `settled` [contact = vendor];
  - Cr `{ bank: collection_account_id }` `bank_amount` [collection account], memo the reference;
  - Cr `wht_payable_federal` or `wht_payable_state` for each WHT line with an amount [contact = vendor], memo "WHT 2% · building construction" (with "· Ogun" for a state line; "· no TIN, doubled" when the multiplier isn't 1).
  - `assertBalanced` exactly: settled = bank + Σ WHT by construction, so no rounding line.
- `reversed` (PR 3): the mirror of the `paid` entry, dated the reversal's `reversed_on`, reason the reversal's, naming the request.
- A payment is always dated on or after its bill date, which is after the books' start, so it is never *covered*; `cover.ts` and the catch-up don't list it.

**Reverse payment (PR 3; `bills/reverse-payment.ts`, `bills/payment-reversal-approval.ts`)**, as 0082's void:
- `reversePayment`: the same locks as `pay` plus the payment's pending reversal request; refused when the payment is reversed (`payment_reversed`), a reversal waits (`reversal_pending`), today (Lagos, database clock) is in a locked month, or an account on the entry is archived or switched off (`account_off`, as 0082). Then `requestOrRun` with payload `{ paymentId, billVersion, reason }`; with no rule or nobody else the engine refuses (money). Audit `finance.bill_payment.reversal_requested`. Nothing else changes while it waits; new payments on the bill are still allowed (the waiting reversal isn't counted until it runs).
- Plug-in `finance.bill_payment.reverse`: `permission` `finance.edit`; `subject` the payment; `describe` the company, bill, vendor, paid on, account, reference, settled, WHT per line with authority, bank amount, "You owe BUA: ₦21,070,000.00 goes back on", "₦392,000.00 WHT comes off what is owed to the NRS"; `excluded` the asker (the engine) and whoever recorded the payment ("You recorded this payment, so someone else approves its reversal."); `execute`: the locks, re-check (payment live, bill version, today open, accounts usable, and from slice 10 "its WHT isn't remitted"), insert the reversal (`reversed_on` = Lagos day of the transaction's start), bill status back (rule 13), version + 1, `post(… 'reversed')`, audit `finance.bill_payment.reversed` as the last approver with the asker beside. `released`: `finance.bill_payment.reversal_ended` with how and any comment.

**Bill read and list.**
- `bills.get` gains `paid`, `outstanding`, `payments` (each with its WHT lines from `bill_payment_wht`, its entry, its reversal), `can.pay` (Finance create, in scope, status approved or part paid, no void waiting) and `can.reversePayment` (Finance edit). History gains payments and reversals.
- `bills.list` rows gain `outstanding` (one grouped subquery over the page's ids). The *To pay* chip already includes `part_paid`.

**Overview: Spent (`finance/overview.service.ts`, `spent.ts`).** From the ledger (0072): per company in scope, Σ credits to bank accounts' ledger accounts on entries with `source_type = 'bill_payment'` and `event = 'paid'`, less Σ the debits of `reversed` entries, by `entry_date` in this Lagos month; the same for last month; WHT kept back is Σ credits to the two WHT roles on the same entries, shown beneath. Count of live payments in the month. Left out when `finance.vendor_bills` or `finance.ledger` isn't available, and for members limited to projects (company data, decision 0073). Opens Bills on *Paid*.

**Finance Home: Bills to pay (`finance/home.service.ts`).** For Finance create: approved and part-paid bills in scope due within 7 days of Lagos today or overdue, ordered by due date then outstanding (largest first), up to 5 with `billsDueMore`. Each row: "Pay BILL-0002 · Lagos Roofing Co. · ₦26,875,000.00", the company, "Due 9 Jan 2027" / "12 days overdue", action **Pay** → the bill with `?sheet=pay`. Bills with a void waiting are left out. The web merges these with *Refund due* rows by due date (DESIGN-NOTES: due date, then impact). Same `?entity=` and limits as the rest of Home; left out without `finance.vendor_bills`.

**As built in PR 2 (departures from the two paragraphs above, recorded 29 Dec 2026):**
- **Spent is left out until a company in scope has started its books**, as Cash is: a bill can't be paid before then (`before_books`), so ₦0 would say nothing. Its figures are signed (a month with more reversed than paid reads below zero). `count` leaves out a payment whose `reversed` entry exists in any month. Reversals are read from the ledger already (`event = 'reversed'` bank debits), so PR 3 needs no change to `spent.ts`.
- **`billsDue` and `billsDueMore` are optional**: absent (not empty) without Finance create or the flag, for members limited to projects, and with `?project=` (bills are company data, slice 8 Q13; Cash does the same). Outstanding is total less every payment's `settled`, as *You owe* reads it; PR 3 makes both skip reversed payments.
- **History**: `billEvent` gains the kind `payment_recorded` with `amount` (the settled amount from the audit event); the web shows the title only until PR 4.
- **For PR 3:** the bill history reads an exact list of actions (`HISTORY` in `bills/read.ts`, newest 50), so PR 3 must add its reversal actions there (asked, reversed, ended) and record those audit events against the bill (target `vendor_bill`, the bill's id) with `paymentId` in the metadata; events recorded against the payment alone never show. It must also make *You owe*, `bills-due.ts` and `paidOn` skip reversed payments.
- **For PR 4:** Spent can be negative in a month whose reversals exceed its payments; the tile needs words for that (e.g. "−₦13.4m: more reversed than paid this month"), not a bare minus.

**As built in PR 3 (departures from this section and §3, recorded 29 Dec 2026):**
- **Part paid is read from the amounts alone.** 0111's status check wanted `part_paid` only with no live payment marked `settles_rest`. Reversing the first of two payments leaves the second (which settled the rest when it was made) live on a bill that is part paid again, so 0113's check reads `part_paid` as Σ live settled < total; `paid` still needs a live `settles_rest` payment. Found by the two-reversals race test.
- **A reversal is never dated before its payment** (`bill_payment_reversals_open`, besides the open-month check).
- **Asking takes the same locks as `pay`**, the company-vendor advisory lock included, and so does the approval, so the month's small-payer sum never reads a half-reversed payment. Every reversal path takes the organization lock first; reversal against payment, void and another reversal all serialise on it.
- **A payment or another reversal since the ask expires the request** (the bill's version moved), with "BILL-0001 changed after this reversal was asked. Check the bill and ask again." Two reversals on one bill asked together: the second approval expires and is asked again.
- **0113's `vendor_bills_open` skips the bill-date check only for the way back to approved** (from part paid or paid, bill date unchanged); every other move from a paid status is checked as 0108 checks it. **0113's `vendor_bills_flow` freezes an approved, part-paid or paid bill's void fields** (`voided_at`, `voided_by_user_id`, `void_reason`) except in the void itself.
- **A payment's request key sent again after its reversal** answers "This payment on BILL-0001 was reversed on 29 Dec 2026. Nothing was paid again." and pays nothing.
- **The request reads its payment on its own**, not from the bill page's first 100 payments, so any payment can be reversed.
- **The waiting row is its own kind** (`payment_reversal`, `on` the paid-on day, the bill's id and number), counted with bills in `waitingMoreBills`; the web shows it with `waitingReversalTail`. That and three bill-history titles are the only web changes.
- **`can.reversePayment`** is Finance edit on a part-paid or paid bill; each payment's `reversal` says whether it is already reversed or waiting.
- **Spent needed no change** (it reads `reversed` entries from the ledger). You owe, Bills to pay, the list's `outstanding`, `paidOn`, the bases a later payment takes and the month's small-payer sum skip reversed payments through `isLive` (`bills/scope.ts`); trade payables skips a payment reversed on or before the span's last day.

**Close checklist.**
- `trade_payables` (`close/checklist/payables.ts`): open bills as at the day less Σ `settled` of payments with `paid_on` on or before it and no reversal with `reversed_on` on or before it. Without this the check opens after the first payment.
- No new item. *WHT for the month ready to remit* (spec item 6) needs remittances and lands with slice 10, with a WHT payable control check (2310 and 2315 against payments' WHT less remittances). The count stays "of 11".
- `close/waiting.ts` (PR 3): a payment reversal waiting while the month its payment is dated in is being locked joins the list, as a note, never a blocker. Its mirror posts on the day it's approved, an open day, so the locked month doesn't change: "BILL-0002 · a reversal of its 12 Nov payment is waiting for approval. It posts on the day it's approved, not in November 2026." (Fixed after slice 10: the row first showed only while Lagos today was in the span, which a lock never covers, since only ended months can be locked.)

**Books settings.** `booksSettings.update` takes `whtSmallCompany` (Accounting edit, two-step), audited `finance.books_settings.updated` with before and after. Changeable any time; each payment keeps what it used.

**Vendor tax details.** `vendorTax.update` takes `smallCompanyDeclaredOn` with `smallBusiness` (Finance edit, as built). The audit records the change of tick and date.

**Router (`bills.router.ts`).**
- `payStart`, `payPreview`: `requirePermission('finance', 'create', 'pay bills')` (the spec's refusal "Only finance can pay bills. Ask your organization owner.");
- `pay`: the same;
- `reversePayment`: `requirePermission('finance', 'edit', 'reverse bill payments')`; emails after commit with `sendAll`;
- rate limits: reads 120 a minute; writes 30.

## 6. Permissions

| Procedure | Module × action | Default roles | Limits |
|---|---|---|---|
| `bills.payStart`, `.payPreview`, `.pay` | `finance.create` | Owner, Admin, Finance | The bill's company in scope (company-level, slice 8 Q13: a member limited to projects has no bills); two-step |
| `bills.reversePayment` | `finance.edit` | Owner, Admin, Finance | Company in scope; two-step |
| *Reverse a bill payment* (approve) | `finance.approve`, in the rule, not the asker or the recorder | Owner, Admin, Finance (rule: Finance or Owner) | The payment's company in the approver's scope |
| Books settings *Small company for WHT* | `accounting.edit` | Owner, Admin, Finance | Company-level |
| Spent tile | `finance.view` + `finance.ledger` | Owner, Admin, Finance, Viewer | Members limited to projects: left out |
| Home *Bills to pay* rows | `finance.create` | Owner, Admin, Finance | The member's companies; `?entity=` |

- Missing permission answers FORBIDDEN with the helper's words. Another organization's bill or payment, or a company out of scope: NOT_FOUND.
- The procedure-guard, isolation and permissions-matrix walks gain the four procedures.

## 7. UI

| Screen | SCREENS | Board | Route |
|---|---|---|---|
| **Record payment** sheet | row 186 | [VendorBill](../design/claude-design/VendorBill.dc.html) pay sheet (+ Dark, Mobile, MobileDark) | `/finance/bills/<id>?sheet=pay` |
| Bill page: *Paid* step, *Payments*, *After payment*, history | row 186 | VendorBill | `/finance/bills/<id>` |
| **Reverse payment** sheet (PR 3 API, PR 4 web) | row 186 | none: the void sheet's pattern | `/finance/bills/<id>?sheet=reverse&payment=<id>` |
| Bills list: *Part paid* with what's left | row 165 | list pattern | existing |
| Finance overview: **Spent** | row 163 | Finance | existing |
| Finance Home: *Bills to pay* rows | row 46 | HomeFinance (queue) | existing |
| Books settings: *Small company for WHT* | row 175 | none: existing settings card | existing |
| Vendor tax details: *Declared a small company* with its date | row 178 | none: existing card | existing |

**Reuse.** `SheetFrame`, `MoneyInput`, the date field with Lagos limits, the refund sheet's *From account* select (`record-refund-sheet.tsx`), `use-send-from-address.ts` for the sheet-in-the-address pattern, `void-bill-sheet.tsx` for the reversal sheet, `WaitingForApproval`, `bill-amounts.tsx`, `bill-history.tsx`, `home-queue.tsx` rows, `overview-tiles.tsx`.

**Record payment sheet.**
- Title "Pay BUA Distributors Ltd" · "BILL-0001 · BUA-INV-55821 · Victoria Gardens Dev. Ltd".
- *Amount of the bill to settle* (money input, starts at what's left) with "Left to pay ₦21,070,000.00" and **Pay all**. Over what's left: the refusal under the field as typed.
- *Paid on* (today; earliest the bill date or the first open day after it; latest today). A closed day shows the spec's locked words under the field.
- *From account* ("Wema ··6789 · ₦612.5m"; only the company's NGN bank accounts). More than the balance: amber words, not a block.
- *Reference* (optional) · *Note* (optional, collapsed).
- **WHT** block, from `payPreview` (skeleton while it loads; the last result stays while a new one loads):
  - one line per category and rate: "WHT 2% · supply of goods: ₦392,000.00 kept back", with "to the NRS" or "to Ogun State IRS";
  - the notes (no TIN, declared small supplier, small company, crossing the limit) in amber or neutral as they warn or inform;
  - "Rules aren't confirmed by an accountant yet." while `verified` is false;
  - a refusal replaces the block with its words and turns **Pay** off.
- Footer: "Pay ₦20,678,000.00 from the bank" · primary **Pay ₦20,678,000.00**.
- `blocked` from `payStart` (void waiting, books locked through today, not payable) shows its words and **See the request** where there is one, instead of the form.
- Toasts: "BILL-0001 paid · ₦392,000.00 WHT kept back for the NRS"; "BILL-0002 part paid · ₦13,437,500.00 left".

**Bill page (board VendorBill).**
- Primary by state: approved or part paid **Record payment** (Finance create; off with the reason when a void waits). The step strip gains **Paid** (ticked when paid; "Part paid · ₦13.4m left" when part paid). *WHT remitted* and *Credit note* stay left out until slice 10.
- *Amounts*: the slice 8 rows, then "Paid ₦13,437,500.00", "WHT kept back ₦250,000.00", "Left to pay ₦13,437,500.00". The WHT preview line stays for what is left ("WHT on the rest about ₦250,000.00 · today's rule").
- *Payments* (new card): per payment "12 Dec 2026 · Wema ··6789 · ref 0045219877", settled, WHT per line with its authority, "₦13,187,500.00 from the bank", "JE-0231" link, "by Aisha Bello". ⋯ **Reverse payment** (Finance edit). A reversal waiting: "Reversal waiting for approval by Finance or Owner · asked by Grace Umeh · “Paid twice”" with **See the request** and, for the asker, **Cancel request**. Reversed: struck through with "Reversed 14 Dec by Aisha Bello · “Paid twice” · JE-0240".
- *After payment* (board): "WHT ₦392,000.00 kept back · owed to the NRS by Victoria Gardens Dev. Ltd". The remit line and its due date wait for slice 10.
- *History*: payment recorded, reversal asked, reversed, reversal ended.

**Elsewhere.**
- Bills list: *Part paid* badge; "₦13.4m left" under the total.
- Overview: **Spent** "Spent this month ₦61.2m · last month ₦48.0m", "₦1.2m WHT kept back" beneath; under All companies a line per company on hover and to screen readers; empty "Nothing paid on bills this month." Opens Bills on *Paid*.
- Finance Home queue: *Bills to pay* rows beside *Refund due*, due date then amount; **Pay** opens the sheet over the bill.
- Books settings: "Small company for WHT" switch with "Your accountant confirms each year that this company is a small company under the Nigeria Tax Act. A small company doesn't deduct WHT from a vendor with a TIN while the month's payments to them stay within the limit." The limit's figure is read from the rule, never written in copy.
- Vendor tax details: the *Small business* switch becomes "Declared a small company" with "Declared on" (date) and "From 1 Jan 2027 payments to a small company that has declared it, with a TIN, have no WHT. Keep the declaration with the vendor's certificates." The date in that sentence is the rule's `effective_from`, read, not typed into copy.
- ⌘K: "Record bill payment" (opens Bills on *To pay* with "Pick a bill to pay"), and on a bill page "Record payment".

**Phones (375 px).** The sheet is full screen with a sticky footer (bank figure and **Pay**); the WHT block collapses to its total with **Show lines**; payments as stacked cards; 44 px targets.

**Departures from the boards (CHANGES):**
- VendorBill pay sheet: an *Amount of the bill to settle* field (the board pays in full only); *Reference* and *Note* added; no *To* vendor bank account (logged 28 Dec 2026); no second approval (logged 23 Dec 2026, Q8); the WHT figure comes from the server preview at the paid-on day.
- VendorBill steps and *After payment*: *WHT remitted* and *Credit note* left out, and no remittance due date, until slice 10.
- VendorBill *Payments* card and the reversal sheet: no board; built from the bill page's cards and the void sheet, reviewed by the ui-designer before PR 4 opens.
- HomeFinance: *Bills to pay* rows join the queue (the board shows matching, intercompany and WHT remittance rows; those come with their slices).

**Budgets.** The pay sheet chunk ≤ 15 KB gzip, lazy; the bill page stays ≤ 25 KB; no new dependency.

**As built in PR 4 (recorded 29 Dec 2026):**
- *Reverse payment* opens from the address only for a payment among the bill page's first 100 (`bill.payments`); a link to a later one drops from the address with the same words as a payment that can't be reversed. The request itself reads any payment on its own (PR 3). A bill with more than 100 payments is not expected before slice 10's remittances; if one appears, `bills.get` gains the asked payment.
- *New bill* is its own lazy chunk (≤ 35 KB), so the Bills and bill page chunk keeps room under 25 KB.
- A payment's last unapproved reversal (rejected, expired, out of date) shows under it from `billPayment.reversalEnded`, read from the bill's audit trail; one cancelled by its asker says nothing there (History still has it).

## 8. Files

**packages/shared**
- `src/bills/bill-payment-maths.ts` (+test), `bill-payment-schema.ts` (+test), `bill-payment-words.ts` (+test); `schema.ts` (bill and row additions), `bills-words.ts`, `contract.ts`, `index.ts`.
- `src/ledger/enums.ts`, `src/ledger/books-settings-schema.ts` (or wherever the books settings schema lives); `src/statutory/codes.ts`; `src/approvals/catalog.ts` (PR 3); `src/finance/overview-schema.ts`, `home-schema.ts`; `src/common/errors.ts`; `src/audit/labels.ts`, `actions.ts`.

**apps/api**
- `drizzle/0110_bill_payments.sql` (generated, hand header), `0111_bill_payments_guards.sql` (custom), `0112_bill_payment_reversals.sql`, `0113_bill_payment_reversals_guards.sql` (PR 3), meta.
- `src/db/schema/bills.ts` (enums, `billPayments`, `billPaymentWht`, `billPaymentReversals`); `ledger.ts` (`books_settings` column, the source-event check); `contacts.ts` (`small_company_declared_on`).
- `src/modules/finance/bills/`: `wht.ts`, `pay-facts.ts`, `pay-read.ts`, `pay.ts`, `wht-preview.ts` (now a call to `wht.ts`), `read.ts`, `list.ts`, `void.ts` (`holdRequests` exported for `pay.ts`), `bills.router.ts`, `bills-pay.test-world.ts`; PR 3: `reverse-payment.ts`, `payment-reversal-approval.ts`.
- `src/modules/ledger/sources/bill-payment.ts` (new); `post.ts`.
- `src/modules/ledger/close/checklist/payables.ts`; `close/waiting.ts` (PR 3).
- `src/modules/ledger/books-settings.ts` (the setting).
- `src/modules/finance/spent.ts` (new), `overview.service.ts`, `home.service.ts`.
- `src/modules/finance/bills/vendor-tax.ts` (declared on).
- `src/platform/statutory.ts` (words for the new code).
- `src/approvals/registry.ts` (PR 3); `src/router.ts`.
- `src/test/factories.ts` (`payBill`, `setSmallCompany`); `src/test/e2e-bill-payments.ts` (fixture world); `isolation.test.ts`, `permissions-matrix.test.ts`, `procedure-guard.test.ts` (automatic).

**apps/web**
- `src/features/finance/bills/`: `pay-bill-sheet.tsx` (+test), `pay-bill-lazy.tsx`, `pay-wht-block.tsx`, `use-pay-preview.ts`, `use-pay-bill.ts`, `pay-values.ts` (+test), `bill-payments.tsx` (+test), `reverse-payment-sheet.tsx` (+test), `bill-amounts.tsx`, `bill-header.tsx`, `bill-page.tsx`, `bill-history.tsx`, `bills-table.tsx`, `bills-words.ts`.
- `src/features/finance/overview/overview-tiles.tsx`, `overview-words.ts`; `src/features/shell/home-queue.tsx`, `bill-commands.tsx`; `src/features/finance/accounting/books-settings-*.tsx`; `src/features/vendors/vendor-tax-sheet.tsx`.
- `scripts/bundle-check.mjs`: the sheet's budget.
- `e2e/finance/vendor-bill-wht.spec.ts`, `bill-payments-click.spec.ts` (new).

## 9. Tests

**Shared (Vitest):**
- `lineBases`: BUA paid in full → base ₦19,600,000.00; Lagos Roofing half (₦13,437,500.00 of ₦26,875,000.00) → ₦12,500,000.00; the two-line kobo case (lines ₦1,000,000.00 at 2% and ₦333,333.33 at 5%, VAT 7.5% each, total ₦1,433,333.33): ₦500,000.00 first → bases ₦348,837.21 and ₦116,279.07, WHT ₦6,976.74 and ₦5,813.95, bank ₦487,209.31; the rest ₦933,333.33 → bases ₦651,162.79 and ₦217,054.26 (exact remainders), WHT ₦13,023.26 and ₦10,852.71, bank ₦909,457.36; Σ bases equal the lines.
- `whtLine`: half a kobo rounds up; multiplier 2 doubles (₦25,000,000.00 at 2% × 2 = ₦1,000,000.00); multiplier 0 gives ₦0.00.
- `smallPayerExempt` at the band edges: month before ₦1,999,999.99 + ₦0.01 = exactly the limit → exempt; + ₦0.02 → crosses; a single payment above the limit → not exempt; month before already over → not exempt.
- `whtAuthority`: company → NRS; resident person in Ogun → state Ogun; non-resident person → NRS; resident person with no state → missing.
- `paymentTotals`: bank = settle − WHT; bank 0 → refused.
- No floats (`no-floats.test.ts` covers the new files).

**Service (real Postgres, `withRollback`):**
- **Golden payment (acceptance):** BUA (resident company with TIN, supply of goods) BILL-0001 ₦21,070,000.00 paid in full → WHT ₦392,000.00 to 2310 [BUA], ₦20,678,000.00 from Wema ··6789, Dr 2100 ₦21,070,000.00 [BUA]; one entry dated paid on in the payment's transaction; debits equal credits; bill `paid` in one step (`approved → paid`); the WHT line names the rule id, 2.0000, multiplier 1, base ₦19,600,000.00.
- **Lagos Roofing:** ₦25,000,000.00 + VAT building construction → 2% ₦500,000.00; no TIN → 4% ₦1,000,000.00 with the no-TIN words and the multiplier rule id; half settled → WHT ₦250,000.00, ₦13,187,500.00 from the bank, `part_paid`; the rest → exact remainder base ₦12,500,000.00, `paid`.
- **Individual in Ogun:** WHT to 2315 with `authority_state = 'Ogun'`; the payment stores last 4 only; no state → `wht_state_missing`; non-resident person → 2310.
- **Rule dates:** a rate row ending 1 Mar → a 28 Feb payment uses the old rule, a 1 Mar payment the new (fixture rules in a test-only code range, as slice 8); no rule on the day → "No WHT rate for building construction on 5 Jan 2027. Ask Vento Real Estate support." and nothing written; a missing no-TIN multiplier refuses only for a vendor without a tax ID.
- **Exemptions:**
  - None category → no WHT row amount, `none_category`;
  - declared small supplier with TIN: paid 31 Dec 2026 → WHT (multiplier 1); paid 2 Jan 2027 → none, `small_supplier`; declared without a TIN → doubled, no exemption;
  - small paying company: Dec 2026 limit ₦2,000,000.00: ₦1,500,000.00 base exempt, then ₦600,000.00 → crosses, WHT in full on it, the first stays exempt; Jan 2027 limit ₦8,000,000.00; a reversed payment no longer counts in the month; vendor without a TIN → never exempt; a payment to another vendor or from another company doesn't count;
  - `month_before` and `small_limit_rule_id` frozen on the payment.
- **Refusals:** a draft, waiting or void bill; a void waiting (`void_pending`, and the raw status update refused by 0109's trigger); settle above outstanding with the words; settle 0; paid on after today (Lagos clock), before the bill date, in a locked month (service and trigger), on or before the start; a gateway, a foreign, an archived or another company's account (`account_unavailable`, and the composite key refuses a raw insert); a stale version; the same request key twice returns the same payment; a reused key with another amount refused.
- **Bill reads:** `paid`, `outstanding`, payments with WHT lines and entry; `can.pay` false with a void waiting; history rows; list rows' `outstanding`; *To pay* includes part paid.
- **Checklist:** `trade_payables` done after a full and a part payment; opens when a raw journal moves 2100 for BUA; a payment dated after the span's last day isn't subtracted; a reversal dated after it still is (PR 3).
- **Overview and Home:** Spent this month and last month per company and All companies from the ledger; a reversed payment comes off in the reversal's month; WHT beneath; left out without the flag, without the ledger flag, for a project-limited member. Home *Bills to pay*: due within 7 days and overdue, ordered by due date then outstanding, 5 and more, void waiting left out, `?entity=` and limits respected, absent without Finance create.
- **Slice 8 preview parity:** the bill page's WHT preview equals `payPreview` for all that's left on the same day.
- **Settings:** *Small company for WHT* needs Accounting edit and is audited; *Declared a small company* needs a date, not after today.
- **Reversal (PR 3):** no rule → refused, nothing changes; the asker and the recorder can't approve; while it waits the bill stays `paid` and another payment can't over-settle; the last approval inserts the reversal, posts the mirror on its day with `reverses`, moves `paid → approved` or `→ part_paid`; a bill dated in a month locked since goes back to `approved` (0113's `vendor_bills_open` change); today locked → refused to ask, and an approval landing after a lock expires with the locked words; the bill can be voided once every payment is reversed; a reversed payment's WHT leaves the month's small-payer sum.

**Database (`bills/bill-payments.guards.test.ts`, raw SQL):**
- update or delete of a payment, WHT line or reversal refused; truncate refused;
- a payment on a draft, waiting or void bill refused; `paid_on` before the bill date, in a locked month, before the start refused;
- `bank_amount ≠ settled − wht_amount` refused; header WHT ≠ Σ lines refused at commit; a WHT amount that isn't round(base × rate × multiplier ÷ 100, 2) refused; an exempt line with an amount refused; a state line without a state refused;
- over-settling across two payments refused at commit; `settles_rest` with bases not equal to the lines refused;
- a status not matching live payments refused at commit (`part_paid` with nothing paid, `paid` with something left);
- a payment with no `paid` link, or whose entry credits the bank a different amount, refused at commit;
- `approved → paid` allowed; `paid → approved` refused until 0113, then allowed only with a reversal row;
- `journal_entries_source_event` accepts the two new pairs;
- 0111's statutory changes: the ₦2,000,000 row ends on 1 Jan 2027 (exclusive), the ₦8,000,000 row starts then, no overlap, the small-supplier rows meet; `ruleOn` on 31 Dec 2026 and 1 Jan 2027 returns each; running 0111 twice changes nothing; the migrator test runs 0110–0111 together.

**Races (`bills/bill-payments.races.test.ts`, committed world as `bills.races.test.ts`):**
- Two payments on one bill at once for all that's left: serialised on the bill; the second is `stale` (or `over_outstanding` with a fresh version); never over-settled.
- Two payments to one vendor from one company on two bills at once, with the company small and the month near the limit: serialised on the company-vendor lock; the second sees the first's base and carries WHT if it crosses.
- A void asked while a payment records: one waits on the request lock; either the void is asked and the payment is `void_pending`, or the payment wins and the void is `bill_paid`.
- A payment while the month is being locked: serialised on the books row; the loser is `lock_changed` (lock) or `books_locked` (payment).
- Vendor tax details changed while a payment records: serialised on the profile; the payment uses one state or the other, never half.
- A reversal's approval and a new payment at once (PR 3): serialised on the bill; status and totals agree at commit.
- Lock order (organization → requests → books → company-vendor → bill → profile → account) checked against `void.ts`, bill approval and the engine's decide under the slice 7 harness: no deadlock.

**Isolation and permissions:**
- Another organization's bill or payment → NOT_FOUND on `payStart`, `payPreview`, `pay`, `reversePayment`; another organization's bank account id → `account_unavailable` (never a hint it exists).
- A member limited to Victoria Gardens: pays there only; Parkview's bill NOT_FOUND; a project-limited member has none.
- Viewer can read payments on a bill, not pay; Sales FORBIDDEN; two-step required.
- `finance.vendor_bills` off: NOT_FOUND on the four procedures; Spent and Home rows left out; the triggers still refuse raw writes.

**Perf (`bills/bill-payments.perf.test.ts`, `PERF=1`):** `payPreview` on a 100-line bill ≤ 100 ms; `pay` on a 100-line bill ≤ 300 ms; the month's small-payer sum with 5,000 payments to one vendor ≤ 20 ms (index `(org, entity, vendor_id, paid_on)`); Spent inside the overview's budget with 10,000 payments; Home inside its budget.

**Web (Testing Library):**
- Pay sheet: starts at what's left; **Pay all**; over what's left refused under the field; the date limits; the account list without gateways; the amber balance words; the WHT block from a mocked preview (lines, authority, each note, unverified words); a refusal turns **Pay** off; `blocked` shows its words; the footer and button text follow the bank figure; idempotent resubmit keeps one request key.
- Bill page: the Paid step; *Payments* with WHT lines and entry; reversal waiting, cancelled and reversed states; **Record payment** off with a void waiting.
- Overview Spent tile; Home queue rows merged by due date; Books settings switch; vendor *Declared on*.
- 375 px layouts.

**Playwright `e2e/finance/vendor-bill-wht.spec.ts`** (J-FIN-06 step 3) on the `e2e-bill-payments` world:
- **The world:** organization "Harbour Close Homes" (slice 8's), one company with books from 31 Oct 2026; Coastline Cement Ltd (company, TIN) with an approved bill CC-INV-0091 ₦9,500,000.00 + VAT ₦712,500.00 (supply of goods); Ridge Roofing Ltd (no TIN) with an approved project-cost bill ₦4,000,000.00 + VAT ₦300,000.00 (building construction); Tolu Adebayo, a person resident in Oyo with an NIN, with an approved professional-services bill ₦500,000.00; a Wema-like NGN account and a gateway. All fictional.
- **Steps:**
  1. Grace opens Coastline's bill → **Record payment** → the sheet reads "WHT 2% · supply of goods: ₦190,000.00 kept back. Pay ₦10,022,500.00 from the bank." → **Pay ₦10,022,500.00** → toast; the bill is *Paid*; the entry reads Dr 2100 / Cr bank / Cr 2310.
  2. Ridge Roofing: pays half (₦2,150,000.00) → "No TIN: WHT doubled." 4% on ₦2,000,000.00 = ₦80,000.00; *Part paid* "₦2,150,000.00 left"; Bills *To pay* shows it with what's left.
  3. Tolu Adebayo: "WHT 5% · professional services: ₦25,000.00 kept back · to Oyo State IRS"; the bill shows NIN ••••last 4 only.
  4. A date in a locked month is refused with the words; the gateway isn't in *From account*.
  5. The overview's Spent shows the month's bank figure; Aisha's Home lists Ridge Roofing's bill under the queue with **Pay**.
  6. (PR 3 in place) Grace asks to reverse Coastline's payment; she can't approve it; Aisha approves; the bill is *Approved* again and the mirror entry shows.
  7. 375 px, dark mode, axe on the sheet and the bill page.

`bill-payments-click.spec.ts` clicks every control: **Pay all**, each field, the account select, **Show lines** at 375 px, the preview's link to the vendor's tax details, **Pay**, the toast's link, each payment's entry link, ⋯ **Reverse payment**, **Cancel request**, **See the request**, Home's **Pay**, ⌘K "Record bill payment", the Books settings switch, the vendor's *Declared on*; **Try again** with `payPreview` failing once.

**As built in PR 4–5 (recorded 29 Dec 2026):**
- **No `e2e-bill-payments` world.** Both specs run on slice 8's `bills` fixture (`apps/api/src/test/e2e-bills.ts`): Victoria Gardens Dev. Ltd with BUA's approved ₦2,107,000.00 bill, Ikeja Piling's overdue one, Lagos Roofing Co.'s waiting roofing bill and two NGN accounts. PR 4's `bill-payments.spec.ts` is renamed `vendor-bill-wht.spec.ts` (the journey's name); `bill-payments-click.spec.ts` keeps its name.
- **Golden step 16** is the first test in `vendor-bill-wht.spec.ts`: Aisha approves the roofing bill from the inbox; the fixture's roofer has no TIN, so the sheet first reads "No TIN: WHT doubled" at ₦1,000,000.00; Olumide adds TIN 31298845-0001 in Edit vendor (as the seed does); then WHT 2% · building construction ₦500,000.00 to the NRS, **Pay ₦26,375,000.00**, *Paid*, and the entry's 2100, 2310 and bank lines.
- **Not in e2e:** the individual vendor resident in Oyo (state IRS, last 4); a paid-on day in a locked month (every fixture bill is booked today, so an earlier day is refused as before the bill date first); the gateway (none exists before slice 11, PR 1's note). The service, guard and web tests cover them. `payPreview` failing once with **Try again** is in `bill-payments-click.spec.ts`.
- **Help:** three articles, not a section of `bills.md` (§11): Ask reads an article's first 2,400 characters.

**Seed.** No payment is seeded: the spec's seed keeps BILL-0001 approved and unpaid, and golden step 16 pays BILL-0002 live (2%, ₦500,000.00). `seed-bills.test.ts` gains: the seed sets no small-company flags; both bills are payable after BILL-0002's approval.

## 10. PRs and build order

| PR | Branch | Builder | Contents | Size (non-test / with tests) |
|---|---|---|---|---|
| 1 | `feat/bill-payments-api` | finance | Shared schemas, maths, words, contract, codes, reasons and labels (shared commit pushed first); 0110 and 0111 with the statutory changes; the WHT engine and the slice 8 preview moved onto it; payer and payee facts; the books setting and the vendor's declared date; `payStart`, `payPreview`, `pay`; the `bill_payment` source (`paid`); bill read and list additions; `trade_payables`; maths, guard, golden, exemption, refusal, isolation, permissions and race tests | ~1,100 / ~2,800 |
| 2 | `feat/bill-payment-views-api` (on 1) | finance | Spent tile (`spent.ts`), Finance Home *Bills to pay*, bill history rows; their tests and perf | ~350 / ~900 |
| 3 | `feat/bill-payment-reversal-api` (on 1) | finance | 0112 and 0113; the catalog entry; `reversePayment`, the plug-in, the `reversed` event; the waiting-in-lock row; reversal, guard and race tests. Only if Q3 is accepted | ~600 / ~1,700 |
| 4 | `feat/bill-payments-web` (on 1's shared commit) | frontend | Pay sheet, bill page additions, reversal sheet, Bills list, Spent tile, Home rows, Books settings switch, vendor declared date, ⌘K; web tests; budget | ~1,200 / ~2,200 |
| 5 | `feat/bill-payments-e2e` (on 4, after 2 and 3) | frontend | The e2e world, both specs, docs (§11) | ~450 + docs |

**Parallel:**
- PR 1 pushes `packages/shared` first. PR 4 builds against it while PR 1 is reviewed.
- PRs 2 and 3 start in their own worktrees and test databases once PR 1's schema commit lands; they touch different files (overview and home vs approvals).
- PR 5 waits for PRs 2–4.
- One fix pass per PR by the same builder. The ui-designer reviews the pay sheet, the *Payments* card and the reversal sheet before PR 4 opens.
- If #150 hasn't merged when PR 1 starts, PR 1 starts from its branch and rebases; migration numbers move if anything else takes 0110–0113 first.

## 11. Docs at ship (PR 5)

- **SCREENS:** row 186 "Vendor bills and payments": payment with WHT built (sheet, *Payments*, reversal); row 163 Spent; row 165 part paid with what's left; row 46 Finance Home *Bills to pay*; row 175 *Small company for WHT*; row 178 *Declared a small company*.
- **CHANGES:** the board departures in §7 (PR 4), and the Spent tile row (PR 5: the WHT line beneath, the below-zero words, opening Bills on **All**).
- **DOMAIN.md:**
  - *Bill payment*: amount settled, WHT kept back, paid from the bank; one bill per payment; append-only; reversed by approval (0084);
  - *WHT line*: base pro rata on the before-VAT part, the last payment takes the rest; the rule, rate and multiplier named; the authority;
  - *Small company for WHT* (the paying company, 0083) and *Declared a small company* (the vendor, from 1 Jan 2027);
  - *WHT authority*: NRS for companies and non-residents, the state of residence for resident individuals;
  - *Vendor bill*: `approved → paid` in one payment; void after every payment is reversed;
  - *Spent*: cash out on bills from the ledger;
  - *Approvable action*: *Reverse a bill payment*.
- **Spec:** *Bill payments with WHT* and the statutory table's small-business rows amended per 0083 (and Q2's 2027 rows); the toast copy without the due date until slice 10.
- **Decisions:** 0083 and 0084 accepted with README rows; 0062 gains "Amended by 0083 (the small-company exemption and a non-resident's authority)".
- **Journeys:** J-FIN-06 step 3 built with `e2e/finance/vendor-bill-wht.spec.ts` (and `bill-payments-click.spec.ts`); its *Watch for* line reads "a small paying company under the month's limit, or a vendor that declared itself a small company (from 1 Jan 2027)"; status "partly built: remittance and credit notes in slice 10"; the journeys README row follows. J-ALL-00 step 16: "Aisha pays BILL-0002: WHT 2% ₦500,000.00, ₦26,375,000.00 from the bank." (as shipped)
- **Help (as shipped):** split so Ask's 2,400-character excerpt carries each answer, as `reverse-a-receipt.md` is: `finance/pay-a-bill.md` (before you start, recording a payment, what kept back means, paying in parts), `finance/wht-on-bill-payments.md` (no TIN, the two small-company exemptions and who decides, *Small company for WHT* on Books settings, who receives it, when the sheet won't pay, dates and locked months) and `finance/reverse-a-bill-payment.md`; `bills.md` gains a short *Paying a bill* linking to them; `start-your-books.md` a one-line *Small company for WHT* in its first section; `see-where-the-money-stands.md` *Spent this month*; `month-locking.md` the trade payables check net of payments. Each new article has a `docs/help/README.md` row and a `HELP_CATALOG` entry (`finance.vendor_bills`, Finance overview), with `help.test.ts` cases that the key sentence is in the best match's excerpt for paying, the exemptions and reversing.
- **CHANGELOG (as shipped):** "Bill payments (early access): record what the bank paid a vendor, in full or in part. WHT is worked out per line at the payment date, doubled without a TIN, and kept back for the NRS or the vendor's state. Spent this month is on the Finance overview." followed by where to find **Record payment**, *Small company for WHT*, *Declared a small company* and reversal by approval.

## 12. Risks

- **The 2026 WHT Regulations start on 1 Jan 2027 and their text isn't in hand** (Q2). Payments from that day use the 2024 rates (the Minister's statement keeps building construction at 2%) and the new ₦8,000,000 and small-supplier rows. If the gazette changes a rate, the correction is a migration that ends the row on 31 Dec 2026 and adds the new one; payments already recorded keep the rule they used and the accountant reverses and records again any that are wrong (PR 3). `finance.vendor_bills` stays `internal`, so no customer pays a bill before the accountant confirms.
- **The organization lock.** `pay` takes `lockOrganization` (0082's order), so payments, voids and approval decisions in one organization queue on one row. Pilot volumes are a few payments a day; perf checks a 100-line payment at ≤ 300 ms.
- **Lock order.** Organization → the bill's pending requests → books (shared) → company-vendor (advisory) → bill → vendor profile and contact (share) → account (key share) → inside `post` the company lock (already shared) and the key. `vendor-tax.ts` takes only the profile FOR UPDATE; bill approval takes the bill then projects, POs and deliveries and never a profile or a company-vendor lock. The race tests prove it.
- **Pro rata kobo across part payments.** Each payment rounds its own WHT, so three part payments can keep back a kobo more or less than one payment would. That is what the law asks (WHT per payment at its day's rule, 0062); the WHT lines show every base and rate, and the bases add up exactly.
- **WHT payable has no control check until slice 10.** 2310 and 2315 aren't control accounts, so a manual journal can move them. Slice 10 adds the check with remittances and decides whether they become control accounts.
- **The authority's state is frozen at payment.** A vendor who moves state keeps their earlier WHT with the old state, which is the law's position (residence at the time of payment). Slice 10's schedule reads it from the WHT lines, the amounts from the ledger.
- **Reversals aren't blocked by remittance yet.** Until slice 10 there is nothing to remit; slice 10 adds "its WHT isn't remitted" to the reversal's checks.
- **Reading the declared-supplier exemption as a dated multiplier** (`wht.small_supplier_multiplier`, 0 or 1) is a slight stretch of a rate table, chosen so the exemption follows the same dated, sourced, verified path as every rate. A true flag unit can replace it later with a migration.

### For the accountant to confirm
- **The 2026 Regulations' text:** the rates from 1 Jan 2027 (the Ministry names only aircraft and ship leases at 2% and a 5% final rate for non-residents serving labelled startups; the Minister said building construction stays 2%); whether the no-TIN doubling, the ₦8,000,000 payer limit and the declared-small-supplier exemption read as the release says; whether the declaration has a set form.
- **The small-company exemption under the 2024 Regulations** (until 31 Dec 2026): that it is the paying company that must be small (Legal500/Mondaq's reading of the Regulations, EY), with turnover of ₦25,000,000 or less, and that there was no supplier-side exemption.
- **"Transactions in a month"**: whether the ₦2,000,000 / ₦8,000,000 counts payments (Vento) or invoices, before VAT (Vento) or with it, and whether crossing the limit puts WHT on the whole payment that crosses (Vento) or only the excess.
- **Who counts as a small company now:** the NTA 2025 definition (turnover ₦100,000,000 or less and fixed assets ₦250,000,000 or less, not a professional services firm, in secondary sources); Vento never computes it.
- **No-TIN doubling:** whether it applies to every category (Vento, per the spec) or only to services and non-passive income (Legal500's reading of the 2024 Regulations; PwC's cap at 20%).
- **Authority:** non-resident individuals' WHT to the NRS; FCT residents to the FCT IRS (treated as a state); and that directors' fees to a resident director go to the director's state.
- **Timing for related parties:** the 2024 Regulations deduct at the earlier of payment or recognition for related parties; Vento deducts at payment only. Confirm no pilot pays related-party vendors through bills (intercompany costs go through journals today).
- **VAT withholding:** that no pilot company is appointed a VAT withholding agent (the NRS's withheld-VAT guidance); R2 otherwise.
- **None lines and the limit:** whether a payment's before-VAT amount on lines with no WHT category (None) counts towards the ₦2,000,000 / ₦8,000,000 a month (Vento counts it: the limit reads "transactions", not WHT-able ones), or only the WHT-able part.
- The rows still marked in slice 8 §12 (rent and interest 10%, supply of goods to a non-resident, *Other services*) stand.

## 13. Questions for the owner

**Answered 29 Dec 2026:** the owner accepted all four recommendations below, and decisions 0083 and 0084. The WHT values stay unverified for the accountant (§3).

Each question says whether it is a **real decision** or **applies an earlier choice**. Only real ones are listed.

1. **Who the small-company WHT exemption is for.** *Real decision* (amends spec Q7 and 0062; decision 0083).
   - **Recommend:** follow the Regulations. (a) A per-company setting on Books settings, *Small company for WHT*, ticked by the accountant: a small paying company deducts no WHT from a vendor with a TIN while the month's payments to that vendor stay within `wht.small_business_monthly_limit` (₦2,000,000 to 31 Dec 2026; ₦8,000,000 from 1 Jan 2027). (b) The vendor's *Small business* tick becomes *Declared a small company*, with the date: from 1 Jan 2027 a declared small supplier with a TIN has no WHT, through a dated rule. Keep the declaration with the vendor's certificates (no new upload).
   - **Why:** the spec ties the exemption to the vendor, but the 2024 Regulations exempt the *paying* small company, and the 2026 Regulations add the declared small supplier on top. Developers' SPVs often have little turnover before handover, so the payer exemption may apply to many contractor payments. Built the spec's way, Vento would deduct WHT the law doesn't ask for, or skip WHT the law does.
2. **The 2026 WHT Regulations from 1 Jan 2027.** *Real decision* (statutory data).
   - **Recommend:** in 0111, end the ₦2,000,000 limit on 31 Dec 2026 and seed ₦8,000,000 and the small-supplier exemption from 1 Jan 2027, unverified, from the Ministry of Finance's release. Leave the rate rows running into 2027 until the accountant reads the gazette, and keep `finance.vendor_bills` at `internal` until then.
   - **Why:** the Ministry's own release states the threshold and the exemption; the rate table isn't published in what we can find, and the Minister kept building construction at 2%. Ending every rate on 31 Dec 2026 would stop all payments from 1 Jan until the gazette is read, for a flag only internal organizations use.
3. **Reversing a bill payment.** *Real decision* (scope: not in the spec's slice 9 row; decision 0084).
   - **Recommend:** add ⋯ **Reverse payment** with a reason, through a new approval *Reverse a bill payment* (Finance or Owner; not whoever asked or recorded it; refused with no rule). On approval the mirror posts that day and the bill goes back to *Approved* or *Part paid*. PR 3, which can be dropped without touching the rest.
   - **Why:** a payment typed against the wrong bill, or for the wrong amount, otherwise has no way out: entries are never edited, a manual journal on 2100 would leave the bill showing *Paid*, and slice 10 would remit its WHT and send the vendor a credit note for tax never withheld. Refund payments left reversal as a follow-up because they carry no tax; bill payments do. Approval matches receipt reversals and 0082's void: money leaving the books on one person's word is what non-negotiable 12 forbids.
4. **What counts towards the small paying company's monthly limit.** *Real decision* (small; the accountant may overrule).
   - **Recommend:** this company's payments to that vendor with a paid-on day in the same calendar month, at their WHT base (before VAT), reversed ones left out. The payment that takes the month over the limit carries WHT in full, and so do later ones that month; earlier exempt payments stay as they were, with the sheet saying so.
   - **Why:** WHT is deducted at payment, so the payment month is when the test can be applied with certainty; the spec's "the month's bills" would make a December bill paid in January depend on December. Going back over earlier payments would mean deducting from money already sent.

## Sources and policies relied on

Checked 29 Dec 2026. Everything statutory below is unverified until the owner's accountant confirms it (spec Q15).

- **2026 WHT Regulations** (signed 30 Nov 2026, in force 1 Jan 2027):
  - Federal Ministry of Finance, "Federal Government approves tax regulations…" (official release): payer threshold ₦2m → ₦8m monthly; payments to a declared small company with a valid Tax ID exempt; aircraft and ship leases 10% → 2%; 5% final rate for non-residents serving labelled startups; exemptions (manufacturers' goods, telephone and internet, airline tickets, petroleum products and gas, insurance premiums to resident insurers, stablecoins, short-term interbank placements); recipients keep the credit whether or not the payer remits: https://www.finance.gov.ng/post?slug=FEDERAL+GOVERNMENT+APPROVES
  - Channels TV, 30 Nov 2026 (signing; effective 1 Jan 2027): https://www.channelstv.com/2026/11/30/oyedele-signs-vat-two-other-tax-laws-as-implementation-begins-jan-1-2027/
  - allAfrica, 24 Dec 2026 (₦8m threshold; credit protection; e-invoicing for medium taxpayers from early 2027): https://allafrica.com/stories/202612240127.html
  - MSME Africa (₦8m per supplier per month; the declaration's form to be confirmed): https://msmeafricaonline.com/8-million-withholding-tax-threshold-nigeria/
  - Reported, not read in full: TheCable (building construction by resident contractors stays 2%): https://www.thecable.ng/fg-signs-tax-orders-to-cut-transport-food-costs-protect-small-businesses/ ; Tribune: https://tribuneonlineng.com/suppliers-to-retain-withholding-tax-credit-despite-companies-failure-to-remit-new-rules-say/
- **2024 WHT Regulations** (gazetted 2 Oct 2024, effective 1 Jan 2025):
  - Legal500 / Mondaq, "What you need to know": the small company (turnover ₦25m or less) is the payer; the supplier must have a TIN; ₦2m in the calendar month; no-TIN doubling "only applicable in cases of rendering of services"; deduction at payment, related parties at the earlier of payment or recognition; remittance by the 21st: https://www.legal500.com/intelligence/nigeria/tax/deduction-of-tax-at-source-withholding-regulations-2024-what-you-need-to-know
  - EY, 11 Jul 2024 (the payer must still monitor; withhold if either condition fails): https://globaltaxnews.ey.com/news/2024-1347
  - PwC tax alert on the FIRS circular (effective 1 Jan 2025; the ₦2m test): https://www.pwc.com/ng/en/assets/pdf/tax-alert-firs-circular-wht-regulations.pdf
  - Slice 8's sources for the rate table stand: see [finance-slice-8.md](finance-slice-8.md) *Sources*.
- **Secondary 2026 guides** (disagree with each other; not relied on for any value): TaxSpire https://blog.taxspire.com.ng/wht-rates-nigeria-2026/ , NRS Portal Guide https://nrsportal.ng/withholding-tax-nigeria-2026-rates-exemptions/ , Keepam https://keepam.ng/withholding-tax-nigeria , Owoode https://owoode.com/guides/nigeria-tax-rates-2026 , Lint https://www.lint.finance/blog/6956-withholding-tax-nigeria-guide .
- **Accounting policies** (standards as issued by the IASB, adopted in Nigeria through the FRC; cited from the standards, not re-fetched): IFRS 9.3.3.1 (a trade payable is derecognised when the obligation is discharged: the amount settled, cash and WHT together, since WHT withheld is paid on the vendor's behalf); IAS 37.11 and IFRS 9 (WHT withheld is a liability to the authority until remitted, not the company's expense); IAS 1.32 (no offsetting: the payment shows the full settlement, not the net cash). Corrections by reversing entries, never edits (the ledger's guards, 0056).
- **Product rules, not statutory:** pro rata by line with the exact remainder on the last payment; the paid-on day not before the bill date; one bill per payment; the 7-day Home window (as *You owe*). Each is named once in shared.
