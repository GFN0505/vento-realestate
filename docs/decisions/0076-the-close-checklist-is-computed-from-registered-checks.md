# 0076 · The close checklist is computed on read from registered checks

- **Date:** 2026-12-27
- **Status:** accepted 27 Dec 2026 (Finance slice 6 plan). Builds on 0063, 0068, 0072 and 0075.

## Context
The finance spec lists ten close checklist items, each worked out from the records and linking to where it is fixed, and says items without a built source are left out. Only some sources exist at slice 6: receipts and AML holds, refunds, goods received, the ledger itself and Between companies. Bills, WHT, revaluation, Paystack and bank statements arrive in later slices, each of which must add its item without reworking the checklist. Some items compare a control account with its sub-ledger (buyer money held, refunds payable, goods received not billed, construction cost), which the opening balances already work out as at the start date (0068). The design board shows a ticked, assigned checklist for the whole group.

## Decision
- **Checks are code, registered once.** `close/checklist/registry.ts` lists each check with its key, the feature it needs and a function that answers done, open or unchecked for a company and a span of months, with a count, an amount, up to five rows and a link. A check whose feature the organization doesn't have is left out. A later slice adds one file and one registry line.
- **Nothing is ticked or stored.** The checklist is worked out on every read from the records, as at the span's last day. People fix the source; the item turns done by itself. Open items never block a lock: locking with them needs a reason.
- **A lock stores what it saw.** The lock event (0075) keeps each item's key, state, count and amount at the moment of locking, never names, sale numbers or memos.
- **Sub-ledger checks use the posting rules.** The sub-ledger side reuses the opening balances' worked-out queries with an as-at day and every delivery, rounding as the builders do. Deliveries count on their entry date, so a delivery moved past a locked month never shows as a difference.
- **Notes are not items.** Deliveries posted late because their month was locked, and journals waiting for approval dated in the span, are shown beside the checklist and don't count towards done.
- **Per company.** Each company has its own checklist; All companies shows each company's count and never adds them up.

## Consequences
- The checklist can't drift from the books, and shows the same answer to everyone.
- Each later slice must register its check (the slice plan's checklist says so); until then the item simply isn't there, and the count reads "of 8", not "of 10".
- Reading the checklist costs a few aggregate queries per company. If very large ledgers make it slow, month-end totals for locked months (0072) are the remedy, under a new record.
- A difference on a control account means real drift (a manual line with its reason, or a data fix), which the item names down to the sale, refund, vendor or project.

## Alternatives considered
- A stored checklist with ticks and assignees, as on the board: people tick what they believe, and the figures go stale.
- Show every spec item and mark unbuilt ones "not available": clutters the page with work nobody can do yet; the spec says leave them out.
- Compare control accounts in total only: hides which sale or vendor is wrong.
- A separate sub-ledger calculation for the checklist: two versions of the same rules would disagree.
