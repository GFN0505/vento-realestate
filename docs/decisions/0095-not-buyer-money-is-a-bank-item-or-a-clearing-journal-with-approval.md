# 0095 · Not buyer money is a bank item from a statement line, or a clearing journal with approval

- **Date:** 2026-12-31
- **Status:** accepted 31 Dec 2026 ([Finance slice 14 plan](../plans/finance-slice-14.md), owner §13 Q1); built in Finance slice 14 (1 Jan 2027). Builds on 0024, 0057, 0063, 0093, 0094.

## Context
Some money in Unmatched money in, and some statement lines, aren't from buyers: bank charges,
interest, WHT the bank deducted, a vendor's refund, a loan, a transfer between companies. The spec
lets three bank-item templates post with no approval because the statement is the evidence; every
other manual journal needs approval. Paystack rows already sit in suspense.

## Decision
- **Record bank item** (Accounting create, with `finance.ledger`) exists only on a statement line,
  by direction: interest received on a credit (Dr bank / Cr 4300); bank charges (Dr 6400 / Cr
  bank) and WHT deducted by the bank (Dr 1310 / Cr bank) on a debit. It posts the line's amount at
  once (source `bank_item`, event `recorded`), dated the first open day on or after the line's
  date, and the line is matched for good. A line on or before the books' start is refused (it's in
  the opening balances). A foreign account's item takes the rate given (dated no later than the
  bank's day) or the one offered for that day.
- Everything else, Paystack rows included, is **Clear with a journal**: a manual journal draft
  whose first line is fixed by the server and clears the row or line (Dr suspense, or opening
  balance equity for a covered Paystack row; Dr the bank for money in, Cr the bank for money out on
  a statement line) for its amount. The target is set on the first save and never changes. It goes
  through the normal *Post a manual journal* approval, which checks again under the row's or
  line's lock that it is still open and that the fixed line is unchanged; when it posts, the row is
  `cleared` or the line matched, in the same transaction. One live clearing journal (draft or
  waiting) per row or line; a waiting one stops a bank item on that line.
- A clearing journal can't be dated before the money came in.
- Reversing the clearing journal reopens the row (`open`) or line (back to Check with "JE-…, which
  cleared this line, was reversed. Match it again."; a debit back to Debits), audited.

## Consequences
- Suspense reaches nil without unapproved free-form entries.
- Manual journals learn an optional target; their save, execute and reversal check it.
- A wrong bank item is corrected with a manual journal (no Reverse bank item in Release 1).
- Release 1 posts the VAT inside a bank charge with it to 6400, and WHT the bank deducts to 1310 as
  recoverable; the accountant confirms both under the Nigeria Tax Act 2025 and moves VAT to 1320
  with a manual journal where it is recoverable.

## Alternatives considered
- More no-approval templates (vendor refund, loan): free choice of account without a second person.
- Close Paystack rows as "not buyer money" with a note and a separate journal: suspense and the
  queue could disagree.
