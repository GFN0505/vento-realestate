# 0085 · WHT is remitted per company, authority and month; credit notes are issued at remittance; a remitted payment is never reversed

- **Date:** 2026-12-29
- **Status:** accepted 29 Dec 2026 by the owner ([Finance slice 10 plan](../plans/finance-slice-10.md) §13 Q1 and Q2). Builds on 0062, 0065 and 0083; amends [0084](0084-a-bill-payment-is-corrected-only-by-an-approved-reversal.md)'s consequence for slice 10. Built in Finance slice 10 (30 Dec 2026; migrations 0114–0115).

## Context
Bill payments keep WHT back per line and credit it to 2310 (NRS) or 2315 (the payee's state IRS), naming the vendor. The company then pays the authority, usually by the 21st of the next month, and the vendor needs a credit note. Payments and their WHT lines are append-only, so "remitted" can't be a column on them. Payments are often recorded days after the bank paid, so a month can gain payments after its WHT was remitted. 0084 left open what happens to a payment found wrong after its WHT is remitted, and said slice 10 must refuse that reversal or define a credit note's cancellation first. The spec says both that credit notes are per payment and that they "become ready" at remittance.

## Decision
- **A WHT period** is a company, an authority (the NRS, or one state's IRS) and the calendar month of the payments' paid-on day. Its due date is read from `wht.remittance_day_federal` or `wht.remittance_day_state` in force on the first day of the next month; never a constant.
- **A remittance belongs to one period** and covers every live payment in it with WHT, not covered by another live remittance, and paid on or before the remittance's paid-on day, as they stand when it is recorded. The covered payments are written as `wht_remittance_items`, frozen. The amount is their sum, never typed; there are no part amounts. Usually a period has one remittance. A payment recorded later in a remitted month is left to remit, and the next remittance for that period covers it.
- **Recording** takes the organization lock first, as payments and payment reversals do, so the set can't change underneath it. It is refused while a reversal of any payment it would cover is waiting for approval. It posts Dr the authority's WHT payable per vendor / Cr the bank account, dated its paid-on day, which must be open and after the books' start. The period's own month may be locked.
- **Credit notes are issued at remittance:** in the remittance's transaction, one per covered payment, numbered `WHT-CN-0001` per company (0065), from a snapshot frozen at issue (0037) that already holds the authority, the remittance date and the reference. A person's TIN is the last 4 (0062, 0081). There is never a credit note for tax not yet remitted.
- **A payment on a live remittance can't be reversed.** `bills.reversePayment` refuses, the reversal's execute re-checks, and a trigger on `bill_payment_reversals` backs both. The remitted amount, its credit note and the Taxes figures stay as they are. If the remittance itself is wrong, it is reversed first (0086), and then the payment can be.
- **2310 and 2315 stay non-control.** `is_control` never changes once set (0090), and WHT owed from the old books has to be typed at the start. The close checklist's *WHT payable* item compares their movements since the start, per vendor, with payments' WHT less remittances.

## Consequences
- Every remitted naira is traceable to its payments and credit notes, and each period's figures are worked out from payments and items, not stored.
- A wrong payment found after its WHT was remitted has no in-app fix in Release 1 other than reversing the remittance, if that is also wrong, or the accountant's manual journal. Handling tax remitted in excess (a receivable from the authority, a cancelled credit note, an offset) is a later record.
- "Left to remit" is an anti-join over every payment with WHT, so the reads lean on a partial index (`bill_payments … where wht_amount > 0`).
- A remittance reversal (0086) must free its items and cancel its credit notes.

## Alternatives considered
- Strictly one remittance per period: a payment recorded after the month was remitted would have no way to be remitted in Vento.
- Typed or part amounts: a credit note per payment needs that payment's whole tax remitted; a part amount says nothing about which deductions were paid.
- Credit notes at payment: a document claiming a credit before the tax is paid, which would have to be re-issued once remitted (0037 freezes it).
- Allowing the reversal and putting the remitted tax back on 2310: it would show tax owed that was already paid and leave the vendor holding a credit note for tax the books say was never withheld.
- Making 2310 and 2315 control accounts: refused by the frozen flag, and it would block the old books' WHT in the opening balances.
