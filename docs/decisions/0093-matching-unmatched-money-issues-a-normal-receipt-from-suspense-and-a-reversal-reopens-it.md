# 0093 · Matching unmatched money issues a normal receipt from suspense, and reversing it reopens the row

- **Date:** 2026-12-31
- **Status:** accepted 31 Dec 2026 ([Finance slice 13 plan](../plans/finance-slice-13.md), owner §13 Q1, Q4 and the reversal answers of 31 Dec 2026); built in Finance slice 13. Builds on 0042, 0043, 0057, 0063, 0089.

## Context
Unmatched money in holds Paystack money Vento Real Estate couldn't place, posted Dr clearing / Cr
suspense (or covered when paid on or before the books' start). Finance must place it on a sale and
the buyer must get a receipt, with suspense nil at close. Matches can be wrong and must be
undoable. Receipts can't be dated in a locked month or on or before the start.

## Decision
- **Match and issue receipt** writes one ordinary receipt on one sale, allocated oldest due first,
  credit beyond the balance on that sale. It goes into the row's gateway, names the row's Paystack
  transaction and the row (`receipts.unmatched_money_id`, with a composite key to the same
  transaction), and its recorder is the person who matched it. `finance.create`, no approval.
- **Dating:** the receipt is dated the first open day on or after the latest of the day Paystack
  was paid, the sale's `subscribed_on`, and the latest reversal of a receipt on that row. When
  that isn't the day Paystack was paid, the receipt says so ("Paid 28 Nov 2026 through Paystack")
  on its page, its PDF and the buyer's email, from the snapshot's `paidThroughPaystackOn`. It debits suspense when the row posted,
  or opening balance equity (3200) when the row was covered by the opening balances (owner Q1), and
  credits buyer money held as any receipt. It is posted by the receipt source.
- **Which reversals go back in the queue** (owner, 31 Dec 2026): only *Wrong subscription*,
  *Wrong amount* and *Other*. Reversing a matched receipt for one of them is the normal approved
  reversal: its mirror (`reversed`) puts the money back in suspense (or 3200) and the row returns to
  open in the same transaction. For *Payment recalled by the bank*, *Recorded twice* or *AML
  review* it posts `reversed_to_gateway`: the mirror with the suspense (or 3200) credit moved to
  the gateway, so suspense stays nil and the row stays matched. *AML review* never requeues, so
  nobody can quietly match again what a checker reversed.
- Reversing a receipt Paystack made, for one of the three reasons, posts `reversed_to_suspense`
  (the recorded entry's lines turned round, the gateway's credit moved to suspense: Dr buyer money
  held / Cr suspense; Paystack clearing untouched) and queues a new row, reason
  `receipt_reversed`, naming the receipt (one row per reversed receipt). For the other reasons it
  reverses out of Paystack clearing as before.
- Both new events are posted fresh (not mirrors) and are shown on the entry page with the receipt;
  the four reversal events are one list, and each receipt has at most one reversal.
- The same submit again (the person who matched it, the same sale, the same allocation digest,
  the receipt not reversed) answers the receipt it made and sends nothing. Anything else on a
  resolved row is refused, naming who matched it.
- A row is matched at most once at a time (row lock, a trigger on unreversed receipts; the lock
  order is the receipt, its Paystack transaction, then the row). **Leave for later** only adds a
  note. Only foreign-currency rows, which posted nothing, can be closed without a receipt
  (*Refunded in Paystack*, with a note; owner Q5). **Not buyer money** comes with slice 14 (owner
  Q4); until then the accountant clears it with a manual journal and leaves a note on the row.

## Consequences
- Every downstream rule for receipts (allocation, statements, refunds, reversal, AML) applies unchanged.
- Covered rows leave a balance on opening balance equity, which the checklist shows until the accountant moves it.
- Receipt readers learn a third origin: by a person, by Paystack, matched from the queue. Who matched it ("Matched from Unmatched money in by Aisha Bello") is shown in the app only; the buyer's PDF carries the usual "Recorded by" line (the person who matched it) and the email names no one.
- The *Unmatched money in* checklist item counts a row from the day it was last queued, so suspense agrees with the open rows every day.

## Alternatives considered
- A separate "resolution" posting keyed on the row: a second match after a reversal would need a second key, and reversal would need its own source.
- Date the receipt the match day: the buyer's money would look later than it was.
- Debit suspense for covered rows: suspense was never credited for them and would go negative.
- Approval for each match: the money is already confirmed and the reversal is the control (owner, spec).
- Requeue every reversal of a Paystack receipt: money recalled by the bank or recorded twice isn't at Paystack to match again.
