# 0072 · Ledger reports read lines in one order and roll the year on read

- **Date:** 2026-12-25
- **Status:** accepted 25 Dec 2026

## Context
Finance slice 4 builds the first reads of the ledger: journals, account ledgers with running balances, and the trial balance. The spec says reports are worked out from lines, never stored totals, and that year end posts nothing (retained earnings are worked out in the report). Lines carry an entry date but not the JE number; JE numbers follow posting order (0065), and the catch-up and original-first reversals post old dates late. Balances on a big account (buyer money held) can run to a million lines, and lists are server-paginated, so a running balance must be right on any page. Organizations already have a financial year start month.

## Decision
- **Ledger order** for every read, export and drill-down is (entry date, JE number, line position), ascending.
- **Balances are summed from lines on each read**, through one covering index on `journal_lines (organization_id, entity_id, account_id, entry_date) include (debit, credit, currency_amount)`. Nothing stores a total or a snapshot.
- **Running balances** are computed by the server: the balance before a page's first line is a seek sum (lines dated earlier, plus that day's earlier lines in ledger order), then each line adds its amount. Pages past the middle are read in reverse. The result is the same for any page size.
- **The financial year** is the organization's `financial_year_start_month`. Income and expense accounts open at zero at each year start; their result from earlier years is added to the opening of the account mapped to the `retained_earnings` posting role. No closing entry is ever posted.
- A trial balance's period (year to date or month) starts on the period's first day, or on the day after the books' start when that is later, so the opening balances entry sits in *Opening*.
- The financial year start can't change once any company's books have started.

## Consequences
- Reports can't drift from the entries; a reversal or late posting shows at once.
- Every later report (P&L, balance sheet, exports, the close checklist's control totals) uses this order and this year roll.
- Read cost grows with lines. Around 3M lines in a company the trial balance nears a second; month-end totals for locked months (slice 6) are the planned remedy, under a new record.
- One year end for the whole group. A company with a different year end needs a per-company setting and a new record.

## Alternatives considered
- Order by posted time or JE number only: breaks date order that accountants read by, or splits a day's entries.
- A window function over the whole period: cost grows with the period, slow on the last page of a busy account.
- Year-end closing entries: post something nobody asked for, must be undone on reopen, and conflict with "year end posts nothing".
- Stored running balances or monthly balances now: drift risk while months are still open; worth it only once months lock.
- A per-company year end now: no column exists, no pilot needs it, and the group's companies share a year in practice.
