# 0068 · Opening balances are counted once, when sent; adjustments are typed lines only

- **Date:** 2026-12-24
- **Status:** accepted by the owner, 24 Dec 2026 (Finance slice 3 plan, [finance-slice-3.md](../plans/finance-slice-3.md)). Refines 0057; builds on 0056, 0063 and slice 2's owner question 4.

## Context
0057 says four lines of a company's opening balances are worked out from Vento Real Estate's records (buyer money held, buyer charges held, refunds payable, goods received not billed), that the request expires if they change while it waits, and that sources dated on or before the start are covered while later ones post. Two things make "dated on or before the start" not enough on its own:
- Goods received are never refused (0063), so a delivery dated before the start can sync after the opening balances were sent. Slice 2's owner question 4 decided it posts on the day after the start and doesn't expire the approval. Nothing on the delivery records whether the opening balances counted it.
- An adjustment ("another opening journal on the start date") could re-work the four lines, but by then later events (reversals of covered receipts, refund payments, late deliveries) already post against the first figures, so re-working them would count the same money twice.

The opening entry is in an append-only ledger, and which records are covered decides what posts for ever. Getting this wrong can't be patched in place.

## Decision
- **The worked-out lines are counted as at the start date, with the posting builders' own rules**, so the control accounts later clear to exactly zero. Buyer money held and charges held per sale (foreign sales per receipt at its own rate) from receipts dated on or before the start and every imported opening, whatever its as-at day (all are covered on approval, so all are counted; send warns about any dated after the start), less reversals dated on or before it, leaving out sales ended with a refund on or before it; refunds payable per refund still due at the start; goods received not billed per vendor and project from the **counted set**.
- **The counted set of deliveries is fixed at send**: the ids of deliveries received on or before the start, not reversed on or before it, and recorded before the send. They are stored on the opening balances round. A delivery recorded later is never counted and posts on the day after the start. Approval covers exactly the counted set.
- **Send stores a fingerprint** of the worked-out lines. `execute` works them out again (with the stored counted set) and expires the request if the fingerprint differs.
- **Covered on approval**, in the approving transaction: every source of the company dated on or before the start (and the counted deliveries) gets a `covered` posting link. Everything else is a catch-up candidate, found by having no link.
- **Adjustments are typed lines only.** A later round of opening balances never contains worked-out lines and never touches a control account. It is allowed while no month is locked and needs the same approval.

## Consequences
- The opening balances, the covered links and the later postings agree by construction; a property test ties the worked-out queries to the builders.
- A late-synced delivery never expires the MD's approval, and is visibly posted the day after the start.
- A mistake in the four worked-out lines after approval is fixed through the sources (a reversal, an ending, an import's Undo), never by re-counting.
- The round row carries a small id array that is read only by the approval and the cover step.

## Alternatives considered
- Decide coverage by `created_at` against the send time: a delivery's transaction can start before the send and commit after it, so the boundary is racy.
- Write `covered` links at send: links are append-only, and a rejected or expired request would leave them behind.
- Mark deliveries on the source table: a new column on a hot table for a one-time fact.
- Let adjustments re-work the four lines: double counts whatever posted since the start.
