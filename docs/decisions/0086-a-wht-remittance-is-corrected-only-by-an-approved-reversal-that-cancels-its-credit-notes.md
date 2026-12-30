# 0086 · A WHT remittance is corrected only by an approved reversal, which cancels its credit notes

- **Date:** 2026-12-29
- **Status:** accepted 29 Dec 2026 by the owner ([Finance slice 10 plan](../plans/finance-slice-10.md) §13 Q3). Follows 0024, 0026, 0056, 0084 and [0085](0085-wht-is-remitted-per-company-authority-and-month-and-a-remitted-payment-is-never-reversed.md). Built in Finance slice 10 (30 Dec 2026; migrations 0116–0117).

## Context
A remittance records what the company paid the NRS or a state IRS and issues a credit note for each payment it covers. People will still record one with the wrong reference, day, account or company. Entries are never edited, a manual journal on 2310 would leave the credit notes and the Taxes page saying the tax was remitted, and a payment on a live remittance can't be reversed (0085). Recording a remittance needs no approval (spec Q8: it records what the bank already paid), but undoing one moves a tax liability and cancels documents vendors may already hold.

## Decision
- **⋯ Reverse remittance** with a reason (Finance edit) makes a request under *Reverse a WHT remittance* (`finance.wht_remittance.reverse`): any amount, one step, Finance or Owner by default, editable in Approval rules. Refused with no rule and with nobody else to approve (0026). Neither the asker nor whoever recorded the remittance may approve it.
- **Nothing changes while it waits.** Asking is refused when today is in a locked month or an account on its entry is archived or switched off.
- **On the last approval**, in one transaction, as the asker: re-check the remittance is live, today open and the accounts usable; insert a `wht_remittance_reversals` row dated the Lagos day of the approval; post the mirror of its entry (`wht_remittance` · `reversed`). Its items stop counting, so its payments are to remit again (and can be reversed), and its credit notes are cancelled: each re-renders once with "Cancelled on …", the original kept.
- **After commit**, vendors whose note was emailed get one short cancellation email each, through `sendAll`; a failure is logged and never undoes the reversal.
- **Re-recording** is a new remittance with new credit note numbers. The remittance, its items and its credit notes are never edited or deleted.

## Consequences
- Every correction leaves the original remittance, its credit notes, the reversal, who asked, who approved and why, and two balanced entries.
- "Live" for a remittance means "with no reversal row" everywhere: the Taxes figures, the coverage guards, the checklist and the payment-reversal refusal.
- A vendor may still hold a cancelled PDF downloaded before; the cancellation email and the re-render are the record that it was withdrawn.

## Alternatives considered
- Edit the reference or date: posted entries and issued documents are never edited (0037, 0056).
- Reverse at once without approval: one person could put paid tax back on the books and withdraw vendors' credit notes, against non-negotiable 12.
- A manual journal on 2310: leaves the remittance, its items and the credit notes wrong.
- No correction in Release 1: a wrong remittance would block every payment it covers from ever being corrected (0085).
