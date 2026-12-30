# 0062 · Tax on bills: VAT on costs per company, WHT per line at the payment date

- **Date:** 2026-12-23
- **Status:** accepted (owner, 23 Dec 2026: approved the [Finance spec](../specs/finance.md), owner questions 6, 7, 8, 15 and 17, as recommended). Builds on 0005, 0015, 0036 and 0041. Refined by [0081](0081-an-individual-vendors-tax-id-is-sealed-whichever-form-it-takes.md) (the tax ID's forms: an NIN or a 13-digit Tax ID for a person, sealed either way). Amended by [0083](0083-the-small-company-wht-exemption-belongs-to-the-paying-company-and-a-declared-small-supplier-is-a-dated-rule.md) (the small-company exemption and a non-resident's authority). Built in Finance slice 9 (bill payments, 29 Dec 2026).

## Context
Developers mostly sell land and buildings, which are VAT-exempt (NTA 2025 s.186(1)(l)), so VAT on their costs usually can't be claimed back. The WHT rate depends on what is bought (building work is 2%, other construction 5%, supply of goods 2%) and on whether the payee is resident, has a TIN and counts as a small business. Who receives the WHT depends on whether the payee is a company (the NRS) or a person (the state IRS). For an individual, the TIN is the NIN (NTAA 2025), which 0036 refuses to store in plain text. The `statutory_rules` table stores dimensions only in its codes, has two units, and its jurisdiction is checked as `^[A-Z]{2}$`.

## Decision
- **VAT on costs is a per-company setting** in `books_settings`: *Add to the cost* (the default; VAT on a bill line debits the line's 14xx or expense account) or *Claim back* (1320). VAT on a line is the `vat.standard_rate` rule in force on the **bill date** when the vendor is VAT registered, and it can be edited to 0. A bill from a PO shows any difference from the VAT on the PO.
- **VAT treatment by supply** goes in a new platform list, `vat_supply_treatments` (0015: no organization, dated, sourced, `verified_at`). It has the same guards as `statutory_rules`: no overlap, a fixed value, no truncate.
- **WHT is set per bill line category** (building construction, other construction, supply of goods, professional services, rent or hire, interest, brokerage, directors' fees, none), pre-filled from the vendor's role and trade. It is worked out **at payment**, on the before-VAT part being settled (pro rata), using the rule for the category and residency in force on the **payment date**:
  - doubled without a TIN (`wht.no_tin_multiplier`);
  - none for a ticked small business whose bills that month are within `wht.small_business_monthly_limit`.

  A missing rule refuses with CONFLICT; WHT never falls back to 0%. Each payment stores its rule ids, bases, rates and amounts in `bill_payment_wht`, so history reproduces exactly.
- **Who receives it.** `contacts.kind = 'company'` → NRS (2310). `individual` (a business name is an individual with a trading name) → the state IRS of the vendor's state (2315).
- **Rule codes carry their dimensions,** for example `wht.building_construction.resident`, and are appended to `STATUTORY_CODES` with their refusal text. New units `multiplier`, `day_of_month` and `years` are added to `STATUTORY_UNITS` and the `statutory_unit` enum (safe adds). **Jurisdiction stays `NG`.** State WHT uses one NG-wide due day (`wht.remittance_day_state`). Per-state rules need ISO 3166-2 and a new record. Rules change only by migration until the Statutory rules screen exists.
- **Vendor tax details** are new columns on `vendor_profiles`: resident (default yes), state of residence, small business. There is no second "payee kind".
- **An individual's TIN** is stored through `apps/api/src/pii/` as 0041 foresaw: ciphertext, keyed hash and last 4, under `vento:pii:v1|<org>|<contact>|tin`. `contacts_tin_company_only` stays for the plain column, and 0036's refusal is lifted only for the sealed one. Screens, the WHT credit note and the schedule export show the last 4 only (Q17). The accountant completes the full TIN on the NRS or state portal. 0041 is unchanged; an audited reveal needs a new record. The TIN is erasable personal data once the tax retention period ends.
- **Approval and payment.** *Approve a bill* (`finance.bill.approve`: Finance or Owner, refuses with no rule, the maker excluded) is the control. Recording the payment and the remittance needs no second approval, because the bank has already paid.
- **Verification.** Every new rule is unverified until the owner's accountant confirms it. `finance.vendor_bills` and `finance.tax` stay `internal` until the rows marked *Needs confirmation* in the spec are verified.

## Consequences
- A rate change is a new dated row, so a payment on 28 Feb and one on 1 Mar each use their own day's rule.
- The credit note is a frozen document (0037) that holds only the last 4 of an individual's TIN. Vento records the official credit; it doesn't issue it.
- Mixed-supply companies (some taxable sales) need VAT apportionment. That is out of scope until a pilot has one.

## Alternatives considered
- One WHT rate per vendor: wrong whenever a contractor also supplies goods.
- WHT at bill approval: the rate on the payment date is what the law applies, and part payments need pro rata.
- New columns (category, residency) on `statutory_rules`: would rework the no-overlap guard for no gain over coded dimensions.
- Print an individual's full TIN on credit notes: needs a runtime reveal of a NIN that 0041 forbids, for few vendors.
