# 0063 · Books are locked through a date per company, refused at the source

- **Date:** 2026-12-23
- **Status:** accepted (owner, 23 Dec 2026: approved the [Finance spec](../specs/finance.md), owner questions 4 and 18, as recommended). Builds on 0024, 0031, 0051 and 0056.
- **Amended by** [0075](0075-month-locks-move-only-through-recorded-locks-and-approved-reopens.md) (27 Dec 2026): `period_reopens` became `period_locks`, one history of locks and reopens, and the database refuses moving the lock date without one.

## Context
The trial balance handed to the outside accountant must not move after it has been signed off. Postings come from many paths: receipts, reversals, endings run inside an approval's `execute`, refund payments, bills, payments, remittances, journals, bank items, imports, Paystack webhooks, the catch-up and GRNs that site staff saved offline days earlier (0031). A check in one service is easy to miss. Moving a posting silently into the next month would also change the books without anyone deciding it.

## Decision
- **One date per company.** `books_settings.locked_through` (a `date`, null when nothing is locked) is always a month-end on or after the ledger start date. **Lock through** needs Accounting edit and no approval, because locking only restricts. With open close-checklist items it asks for a reason. From All companies, **Lock November** locks each company the member may lock.
- **Reopen by approval.** A `period_reopens` row back to a chosen month-end (later months reopen with it), with a reason, goes through `finance.period.reopen` (Owner, refuses with no rule, `sole_owner`, the maker excluded unless sole owner). On the last approval `locked_through` moves to the month-end before it.
- **Refused at the source, twice:**
  - The service calls `ledger.assertOpen(tx, entityId, date)` before writing. It refuses a date on or before `locked_through`, or on or before the start date once the opening balances are sent (0057; openings excepted).
  - The ledger's guards migration puts the same check as a trigger on each source table: receipts, receipt reversals, refunds, refund payments, vendor bills, bill payments, remittances, bank items and journal lines.
  - Copy for both: "October 2026 is locked for Victoria Gardens Dev. Ltd. Date it in November or ask for October to be reopened." What the person typed stays in the form.
- **No race with the lock.** The trigger reads `books_settings` `FOR SHARE`, and locking updates the row. A lock waits for postings already in flight, and every posting after it sees the new date.
- **Approvals that would post into a locked month expire.** Sales' `applyEnding` asserts on `ended_on`. Any `execute` (an ending, a journal, a reopen that a later lock overtook) throws `StaleError` with the locked message, so the request expires and nothing is half-done.
- **Other paths:**
  - A Paystack payment dated in a locked month, or on or before the start, goes to *Unmatched money in* with that reason and posts to suspense.
  - A sales register import and its Undo are refused once any month after the start is locked (0057).
- **Goods received are the one exception.** `goods_receipts` has no lock trigger. A GRN dated in a locked month posts with entry date = the first open day, memo "Received 30 Nov · posted 1 Dec because November is locked", and shows on that month's checklist. Site staff are never blocked by the books.
- **Reversals are dated their own day,** so reversing something from a locked month never needs a reopen. **Year end posts nothing.** Retained earnings are worked out in the report.

## Consequences
- Every new source table (R3 drawdowns, R4 payroll) gets the trigger in its own guards migration, and its service calls `assertOpen`. The plan's checklist says so.
- A locked month can still be read, reported and exported. Its figures stop showing "can still change".
- The close checklist is computed and never blocks a lock. The reason is audited.

## Alternatives considered
- Period rows (`open | soft_closed | closed`) per month: more states and rows, and the same result as one date.
- Check only in services: SQL, seeds and a missed call site could post into a signed-off month.
- Move every late posting to the first open day: silently re-dates receipts and bills. It is kept only for GRNs, where blocking would stop site work.
- Locking by approval: adds a click and protects nothing, since locking can only restrict.
