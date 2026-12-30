# 0084 · A bill payment is corrected only by an approved reversal

- **Date:** 2026-12-29
- **Status:** accepted 29 Dec 2026, owner accepted all §13 recommendations ([Finance slice 9 plan](../plans/finance-slice-9.md) §13 Q3). Follows 0024, 0026, 0056 and [0082](0082-voiding-a-posted-bill-is-maker-checker.md). Built in Finance slice 9.
- **Amended by** [0085](0085-wht-is-remitted-per-company-authority-and-month-and-a-remitted-payment-is-never-reversed.md) (29 Dec 2026, built in Finance slice 10): a remitted payment is never reversed. The last consequence below is settled that way; a wrong remittance is reversed first ([0086](0086-a-wht-remittance-is-corrected-only-by-an-approved-reversal-that-cancels-its-credit-notes.md)).

## Context
A bill payment records what the bank already paid (spec Q8) and posts Dr trade payables / Cr bank / Cr WHT payable. Payments are append-only and entries are never edited. People will still record a payment against the wrong bill, for the wrong amount or on the wrong day. A manual journal on 2100 (a control account) can't fix it: the bill would still read *Paid*, the WHT line would still say tax was withheld, and slice 10 would remit it and issue the vendor a credit note for tax never withheld. Refund payments left reversal as a follow-up, but they carry no tax.

## Decision
- **⋯ Reverse payment** on a live payment, with a reason (Finance edit), makes a request under *Reverse a bill payment* (`finance.bill_payment.reverse`): any amount, one step, Finance or Owner by default, editable in Approval rules. Refused with no rule and with nobody else to approve (money, 0026). Neither the asker nor whoever recorded the payment may approve it.
- **Nothing changes while it waits.** The payment stays live. Asking is refused when today is in a locked month or an account on the entry is archived or switched off (the mirror posts today, to the same accounts).
- **On the last approval**, in one transaction, as the asker: re-check the payment is live, the bill unchanged since asking, today open, the accounts usable (and from slice 10, that its WHT isn't remitted); insert a `bill_payment_reversals` row dated the Lagos day of the approval; post the mirror of the payment's entry (`bill_payment` · `reversed`); move the bill back to *Approved* or *Part paid*. A failed check expires the request with words the asker can act on.
- **The payment and its WHT lines are never edited or deleted.** "Live" means "with no reversal row" everywhere: outstanding, status, the month's small-company sum, Spent, the checklist and slice 10's schedule.
- **A bill with a live payment can't be voided.** Once every payment is reversed, 0082's void applies.

## Consequences
- Every correction leaves the original payment, its reversal, who asked, who approved and why, and two balanced entries.
- The bill's status can move backwards (`paid → part_paid → approved`), so 0108's flow guard and its bill-date check change (migration 0113).
- Recording again after a reversal is a new payment at that day's rule, which is the law's position.
- Slice 10 must refuse to reverse a payment whose WHT is remitted or on an issued credit note, or define a credit note's cancellation first.

## Alternatives considered
- No reversal in slice 9 (as refund payments): a wrong payment would sit on the bill and the WHT schedule with no clean way out.
- Reverse at once without approval: one person could put a paid debt back on the books or remove tax owed to the NRS, against non-negotiable 12.
- Edit the payment: posted entries are never edited (0056).
- A manual journal on 2100 and 2310: leaves the bill, its WHT lines and the future credit note wrong.
