# 0082 · Voiding a posted bill is maker-checker

- **Date:** 2026-12-29
- **Status:** accepted 29 Dec 2026 (owner, Finance slice 8 PR 5). Follows 0024 and 0026; amends Finance slice 8 plan §2 rule 13 for approved bills.

## Context
Slice 8 shipped bills with a direct **Void bill** on any state before payment. A draft or a waiting bill posts nothing, so voiding one changes no figure. An approved bill is in the books: voiding it posts the mirror of its entry, takes the amount off trade payables and puts the goods back on goods received not billed. One person with Finance edit could do that alone, which non-negotiable 12 (sensitive actions are maker-checker) doesn't allow, and it would let someone undo an approval someone else gave. The owner decided on 29 Dec that an approved bill's void needs a second person's approval.

## Decision
- **Drafts and waiting bills keep the direct void.** They post nothing (a waiting bill's request is cancelled first, as today).
- **An approved bill's void is a request** under its own action, *Void an approved bill* (`finance.bill.void`): any amount, one step, Finance or Owner by default, editable in Approval rules like other actions. It is refused with no rule and with nobody else to approve (money, 0026). The person who asks can't approve it. Approvers need Finance approve and must cover the bill's company; it is company-level, so members limited to projects never see it.
- **Nothing changes while it waits.** The bill stays approved and in the books. A second void is refused (`void_pending`). A payment (slice 9) must be refused too: it reads `voidWaitingFor` in the bills seam, and 0109's `vendor_bills_void_pending` trigger refuses approved → part paid while a void waits.
- **On the last approval**, in one transaction, as the asker: the bill is re-checked (still approved at the version asked, not paid, its company still in the asker's scope, today in an open month); then it is void with the asked reason, by the last approver, and the mirror posts dated the Lagos day of the approval and names the request. It is audited `finance.bill.voided` as the last approver, with the asker beside, as bill approval is. If a check fails, the request expires with words the asker can act on ("BILL-0001 changed after this void was asked…", a payment since, or the month's lock).
- **Asking** is refused when today is in a locked month (the mirror would post today). The asker can cancel while it waits; a cancelled, rejected or expired void leaves the bill approved and writes `finance.bill.void_ended` to its history.

## Consequences
- An approved bill can only leave the books on two people's word, the same as it entered them.
- Voiding an approved bill takes longer: it waits for an approver, and a month locked meanwhile stops it until the month is reopened or the asker asks again in the next open month.
- The bill page shows "Void waiting for approval" with who asked and why, **See the request**, and **Cancel request** for the asker.
- Slice 9 must check `voidWaitingFor` before recording a payment, under the organization lock and the request lock, before the bill (the order bills.void and the engine use).

## Alternatives considered
- Keep the direct void for every state: one person could undo a posted bill, against non-negotiable 12.
- Use *Approve a bill*'s rule for the void too (`rulesFrom`): owners couldn't set a different chain for undoing a bill, and the inbox couldn't tell an approval from a void.
- Also exclude whoever made or approved the bill: the owner asked only that the asker can't approve; the bill's maker approving its void doesn't let one person act alone.
- Void through a reversing journal instead: the bill would stay approved with its goods still taken, and the books and the bill would disagree.
