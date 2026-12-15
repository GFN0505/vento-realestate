# 0051 · Ending a sale is a record, and its refund is worked out once

- **Date:** 2026-12-15
- **Status:** accepted 15 Dec 2026 (Sales slice 7 plan, question 12). Built in Sales slice 7 PR 5: `subscription_endings` (0084, guards 0085), `sales.subscriptions.endQuote` and `.end`, the `sales.subscription.end` approval.

## Context
Slice 7 ends subscriptions (cancel or default). The status values and moves have existed since 0056, but nothing recorded who ended a sale, why, from what date or on whose approval. Ending crosses Sales (status, unit, letters, allocation), Payments (schedule, refund) and Finance (ledger). A refund worked out from today's money can change between asking and approving, and the schedule guard (0074) refuses live rows that don't add up to the contract total.

## Decision
- An ending is a row in `subscription_endings`: kind, reason, note, the date it takes effect, the status it ended from, who asked, the approval request and its approvers in step order, and what was received. There is one per subscription and it is never changed or deleted. At commit the database checks both ways that a sale is `cancelled` or `defaulted` exactly when an ending of that kind exists. It also checks that an ending with money received has its refund.
- With nothing received, the ending runs at once (Sales edit, behind a confirm step, with no Undo). With money received, it runs only through `sales.subscription.end` (Finance, then Owner, by default). It is refused when no rule exists or nobody else can approve. The person who asked can never approve. The amount on the request is the received amount in naira, at each receipt's own rate.
- Cancel works from `offered` or `active`. Default works only from `active` with something overdue, however few days. A fully paid sale can't end.
- The refund quote is worked out on the server when the ending is asked for: what was received, the project's % and clause, the amount kept (rounded half up to the cent), the refund due, and any changed deduction with its reason. The quote is stored on the request, and approvers see a changed deduction beside the terms' figure. On the last approval the stored quote, never client input, becomes the `refunds` row. Each refund names its ending through a composite key (`ending_id` is NOT NULL). If money moved since the request was made (a payment landed or a reversal went through), the request expires.
- Ending voids every live schedule row, as a lapse does, and paid amounts stay on their rows. It voids the offer and allocation letters, ends any allocation (0049, `ended_reason` = the kind), frees the unit and records the refund due. Recording the refund calls the ledger seam (`refund_due`). All of this runs in one transaction. The lock order is project, then the buyer (FOR KEY SHARE), then the subscription, then the unit, the order receipts and activation already use. Locking the unit before the subscription could deadlock with a receipt that activates an offer.
- Being paid in full blocks ending whatever the status (an offer can be fully paid while KYC is pending). Cash held for AML review, a receipt reversal waiting for approval, or an ending already waiting each block a new ending. A reversal can't be asked for while an ending waits. The database refuses an ending with cash held, and accepts an ending with a request only from that request's last approval, asked by the person the ending names, for the kind, date and amount it records. A refund's deduction must equal the quote on that request. Once a sale has ended, none of its receipts can be reversed: the service refuses (`sale_ended`) and so does the database (`receipts_sale_not_ended`). A refund payment can't be dated before the later of the day the ending took effect and the day it was recorded.
- An imported sale that has ended can't be undone with its import. Reminders and calls stop. Overdue buyers and Home drop the sale. The statement of account shows the ending and its refund.

## Consequences
- Reports read endings and refunds without parsing audit events. The ledger can post the liability and the kept amount from one row.
- Every new effect of ending (commission clawback in R2, handover in R4) is added to `applyEnding` and its tests.
- "Unpaid instalments voided" in the specs reads as "every row voided, paid amounts kept on them".
- A sale whose unit was handed over can't be ended: `applyEnding` frees only a reserved, subscribed or allocated unit, and anything else is CONFLICT `not_endable`. When Estates adds handover (R4), it decides what ending a handed-over sale means and adds it to `applyEnding`.
- A cancellation with nothing received leaves no approval trail, only the ending row and its audit event. This is deliberate: no money is involved.

## Alternatives considered
- Ended columns on `subscriptions`: this widens its frozen-columns guard and mixes refund facts into the sale.
- Recompute the refund at approval: approvers could approve a figure they never saw.
- Void only unpaid rows: this breaks the schedule-balance invariant and makes ended sales read as fully paid.
- Lock the unit before the subscription (the plan's first draft): this deadlocks with receipt activation, which locks the subscription and then the unit.
