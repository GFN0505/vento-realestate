# 0054 · A part-paid row is split by moving its allocation

- **Date:** 2026-12-20
- **Status:** accepted (owner, 20 Dec 2026; [reschedule spec](../specs/reschedule-a-payment-plan.md), question 1). Changes the receipt-allocation guards of migration 0062 and the charge rule of the schedule guard (0074). Built in Sales slice 8 PR 2–3: `schedule_reschedules` (0086, guards 0087), `schedule_rows.split_from_row_id` marks the part row, `notMovedSql` and `allocation-readers.test.ts`. **Reader list corrected when built:** only per-receipt reads needed the skip (receipt detail, the reversal request, the repeat-receipt check and the fit trigger); per-row reads (the money read, the Finance home) were already right, because a moved allocation and the one it replaced point at different rows and only the live one counts. The fit trigger sums the allocations with `moved_from_allocation_id is null` (the originals) rather than a `not exists` (same total, much faster on a large import; see the plan's PR 2 notes). When the ledger is built (0043), a moved allocation is no money movement and posts nothing.

## Context
A reschedule spreads the unpaid balance, including the unpaid rest of a part-paid row. The payments spec said to void the part-paid row and leave its paid part on the void row. That can't be built: the live rows would fall short of the contract total, so the guard refuses it, and the money read would show the paid part as credit. The paid part needs a live row to count against. Allocations can't be updated or deleted, and `receipt_allocations_fit` counts every allocation a receipt has, so simply adding a second allocation for the same money is refused.

## Decision
- A part-paid row is split. Its paid part becomes a new live, fully paid row on the old due date with the same label (marked "part" on the card). Its unpaid rest joins the balance being rescheduled, and the old row is voided (`rescheduled`).
- The money moves by an insert-only allocation to the new row. `receipt_allocations` gains `moved_from_allocation_id` (unique, same organization), pointing at the allocation it replaces. With several receipts on the row, there is one moved allocation for each.
- The receipt fit check, and every per-receipt sum or "Applied to" read, skip allocations that have been moved: receipt detail, receipt reversal, the repeat-receipt check, the Finance home, import statistics and opening positions. Receipt amounts never change, and because the label is kept, neither does any "Applied to" line.
- A part-paid charge splits the same way. The schedule guard's charge rule changes from "one live row per charge for its full amount" to "a charge's live rows add up to its amount".
- Reversing a receipt whose allocation was moved stops the moved allocation counting, as on any paid row. The part row is unpaid again and overdue from its old date, and the schedule still adds up.

## Consequences
- Every new reader of allocations must skip moved ones. A test in the review checklist's money section should find any reader that doesn't.
- A split part row is a new row id, so after a reversal it can be reminded again at a stage the old row already had (accepted, 0052).
- Receipt PDFs are snapshots (0037) and never change.

## Alternatives considered
- Leave the paid part on the void row (the payments spec's text): it breaks the balance guard and shows paid money as credit.
- Update the allocation's row id: allocations are append-only for audit, and changing them would undo 0043's guarantees.
- Fold the paid part into the first new row: it moves a paid naira to a new date and changes the "Applied to" lines, which a buyer would query.
- Block a reschedule while any row is part paid: most buyers who ask for more time have paid part of an instalment.
