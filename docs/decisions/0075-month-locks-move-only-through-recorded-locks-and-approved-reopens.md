# 0075 · Month locks move only through recorded locks and approved reopens

- **Date:** 2026-12-27
- **Status:** accepted 27 Dec 2026 (Finance slice 6 plan). Amends 0063. Builds on 0024, 0026, 0057, 0060 and 0064.

## Context
0063 put the lock in one place, `books_settings.locked_through`, and made every posting path refuse a date on or before it, in the service and by trigger. Finance slice 6 is the first code that sets that date. Until now the date could be changed by any SQL statement with no record of who did it or why, and 0063 named a `period_reopens` table only for reopens, so a lock itself, and what the close checklist showed when it was taken, would live only in the audit trail. Four edge cases were also left open: locking a month that hasn't ended, locking through the start date's own month, locking while the catch-up is still posting, and a reopen approved after someone has locked again.

## Decision
- **One history, `period_locks`.** Every lock and every reopen writes one append-only row: kind (`locked` or `reopened`), the days it covers, the lock date before and after, the reason, the maker, and for a lock the open count and what each checklist item showed (keys, states, counts and amounts only); for a reopen the approval request, or the sole-owner mark. It replaces 0063's `period_reopens`.
- **The database guards every move.** A trigger on `books_settings` refuses any change to `locked_through` unless a `period_locks` row of the matching kind, with the same before and after dates, was written in the same transaction. A raw update can't lock or reopen the books without a record.
- **Which months can be locked.** Only month-ends after the books' start date (the check becomes strictly after), for months that have ended in Lagos time, once the books have started and the catch-up has finished. Locking a later month locks every unlocked month before it, as one span the person sees.
- **Locks are optimistic and short.** The lock input carries the lock date and open count the person saw; a changed lock, or more open items than they saw, is refused. The checklist is worked out before the write transaction; the write takes the company's posting lock shared and the books row `FOR UPDATE`, so it waits only for postings already in flight, and every later posting sees the new date. All companies locks each company in its own transaction.
- **Reopens land only on the lock they asked about.** *Reopen a month* (`finance.period.reopen`, Owner by default, refused with no rule, `sole_owner`) stores the lock date seen. Its execute expires the request if that date changed. Reopening from month F sets the lock to the month-end before F, or to nothing when that is on or before the start. While a reopen waits, the company can't be locked.
- **Waiting approvals are left alone.** A lock doesn't cancel other requests. Anything approved while its date is locked expires with the lock words (0063); if the month was reopened first, it runs.

## Consequences
- An auditor can see who locked each month, with which open items and why, and who reopened it and who approved, from one table, and the database guarantees the list is complete.
- Tests can no longer set `locked_through` with plain SQL. They use a helper that writes the event with the date.
- The first month a company can lock is the month after its start month. On the golden thread (start 30 Nov 2026) nothing can be locked before 1 Jan 2027.
- Every later source (bills, payments, remittances, bank items, Paystack, R3 and R4 postings) still needs its own service check and trigger (0063). This record adds nothing to them.
- Locking can never move a posting silently: GRNs remain the only source dated forward, as 0063 says.

## Alternatives considered
- Keep only `period_reopens` and the audit trail: locks and what they saw would be reconstructed from audit JSON, and nothing would stop an unrecorded change.
- Period rows per month with a status: rejected in 0063; one date stays.
- Allow locking the current month: reversals and goods received are dated today and would be refused or pushed past it.
- Cancel waiting approvals when a month is locked: reaches into Sales and Payments from the lock button; expiry on decision already explains itself.
- Take the company's posting lock exclusively while locking: correct, but it would also wait for postings that haven't read the books yet, for no gain.
