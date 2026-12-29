# 0083 · The small-company WHT exemption belongs to the paying company, and a declared small supplier is a dated rule

- **Date:** 2026-12-29
- **Status:** accepted 29 Dec 2026, owner accepted all §13 recommendations ([Finance slice 9 plan](../plans/finance-slice-9.md) §13 Q1, Q2 and Q4). Amends [0062](0062-tax-on-bills-vat-on-costs-and-wht-per-line-at-payment.md) (its small-business bullet and who receives a non-resident's WHT). Values unverified until the owner's accountant confirms them (spec Q15).

## Context
0062 and the spec model the WHT small-business exemption as a tick on the vendor: "none for a ticked small business whose bills that month are within `wht.small_business_monthly_limit`". The Deduction of Tax at Source (Withholding) Regulations 2024 read the other way: a *small company paying* (turnover ₦25m or less) need not deduct from a supplier with a valid TIN while its transactions with that supplier stay within ₦2,000,000 in the calendar month. The Deduction of Tax at Source (Withholding) Regulations 2026, signed on 30 Nov 2026 and in force from 1 Jan 2027, raise that limit to ₦8,000,000 and add a second exemption: payments *to* a small company with a valid Tax ID that has declared itself a small company. A developer's SPVs often have little turnover before handover, so the payer's exemption may cover many contractor payments. 0062 also sends every individual's WHT to a state IRS, but a non-resident's tax is the NRS's.

## Decision
- **The paying company's status is a setting:** `books_settings.wht_small_company`, *Small company for WHT*, ticked by the accountant (Accounting edit). Vento never works out turnover or fixed assets. Each payment copies it.
- **The payer exemption:** when the company is ticked and the vendor has a tax ID on file, a payment has no WHT while the company's payments to that vendor with a paid-on day in the same calendar month (at their WHT base, before VAT; reversed payments left out; this one included) stay within `wht.small_business_monthly_limit` on the paid-on day. The payment that crosses the limit carries WHT in full, and so do later ones that month. Earlier exempt payments stay as they were. The code keeps its name; its meaning is the paying company's limit per vendor. Seeded: ₦2,000,000 to 31 Dec 2026, ₦8,000,000 from 1 Jan 2027.
- **The supplier exemption is a dated rule:** the vendor's tick becomes *Declared a small company* with the date (`vendor_profiles.small_company_declared_on`). When declared and with a tax ID on file, every WHT line is multiplied by `wht.small_supplier_multiplier` on the paid-on day: 1 until 31 Dec 2026 (no such exemption found in the 2024 Regulations), 0 from 1 Jan 2027. A missing row refuses, as every WHT rule does.
- **No tax ID, no exemption:** both exemptions need a TIN or tax ID on file; without one the no-TIN multiplier applies.
- **Frozen on the payment:** the payer tick, the vendor's declaration, the month's earlier total, the limit's rule id, and on each WHT line the exemption that zeroed it (`none_category`, `small_supplier` or `small_payer`).
- **Who receives it, refined:** a resident company → NRS (2310); a resident individual → their state of residence's IRS (2315), the state frozen on the line; a non-resident, company or person → NRS.

## Consequences
- Vento deducts what the Regulations ask, on both sides, and an auditor can see why any payment had no WHT and under which rule.
- The accountant must tick each company's status and keep each vendor's declaration (with the vendor's certificates). A wrong tick is corrected for later payments by changing it; payments already recorded keep what they used and are reversed (0084) if they must change.
- The paying company's monthly sum must be serialised per company and vendor (an advisory lock in `pay`).
- The spec's statutory table and *Bill payments with WHT* text, J-FIN-06's *Watch for* line and the vendor tax card's words change.
- Only a company can be declared a small company (it is a small *company* exemption): vendor tax details refuse the tick for an individual (`small_company_only`), and the engine ignores a person's declaration should one exist (added 29 Dec 2026, PR 1 review). A declaration counts only for payments dated on or after its day.
- A 0-or-1 multiplier stands in for a yes/no rule, so the exemption is dated, sourced and verified like every rate. A flag unit can replace it with a migration.

## Alternatives considered
- Keep the spec's vendor-side reading: deducts WHT a small paying company needn't, and misses the 2027 supplier exemption's declaration.
- Compute a company's turnover from the ledger: revenue is recognised at handover (0058), so the ledger can't say what the Act counts; the accountant decides.
- Count the month's bills rather than payments: a December bill paid in January would depend on December's bills, and WHT is deducted at payment.
- Put WHT only on the excess over the limit: not what the Regulations' wording suggests; left for the accountant to confirm.
- Model the supplier exemption as a vendor flag with no rule: it would apply before 1 Jan 2027, when the law didn't grant it.
