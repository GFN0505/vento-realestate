# 0043 · Receipts carry what the ledger needs; the ledger posts earlier receipts once when it ships

- **Date:** 2026-12-08
- **Status:** accepted (owner, 8 Dec 2026; payments slices 1–2 plan, question 2; payments question 12); built in Sales slice 3 PR 4 (`ledgerPost` is a no-op called in every receipt and reversal transaction) Refined by [0057](0057-books-start-on-a-date-and-earlier-money-is-covered-by-opening-balances.md): only sources dated after a company's ledger start date post; earlier ones are covered by its opening balances.

## Context
Receipts ship in Release 1 with Sales slice 3; the general ledger is Finance's own later spec.
Collections can't wait for the ledger, but every receipt and reversal must end up as balanced,
append-only journal entries per company (decision 0004), with the right bank account, date,
currency and NGN equivalent, without anyone re-keying them.

## Decision
- **Each receipt row is self-sufficient for posting:** company (`entity_id`), collection account,
  received on, amount, currency, FX rate with source and date, NGN equivalent (rounded half up to
  the kobo, pinned by a check constraint), method, subscription and buyer. A reversal has its own
  append-only row with its date and approvers.
- **Receipts are never edited or deleted** (guards); a mistake is a reversal plus a new receipt.
- **A ledger seam is called in the same transaction** as each receipt and reversal:
  `ledgerPost(tx, { source, id })` in `modules/payments/ledger-seam.ts`. It does nothing until the
  ledger ships.
- **When the ledger ships, it posts every receipt and reversal without a journal entry once,**
  keyed uniquely by `(source, id)` on its own table, so the catch-up is idempotent and later calls
  post as they happen. Opening positions (imports) are never posted (opening balances are the
  ledger's own).

## Consequences
- Finance can record, reverse and report on receipts from day one; the ledger brick has an exact,
  replayable backlog.
- Receipt columns are frozen; adding a posting field later means a nullable column filled for new
  receipts and derived for old ones.
- Until the ledger ships, bank balances and the cash book live outside Vento Real Estate.

## Alternatives considered
- Hold receipts until the ledger exists: blocks Release 1's core job.
- Write provisional journal entries now: the chart of accounts and posting rules aren't designed,
  and append-only entries can't be fixed later.
- A posted flag on receipts: an update on an append-only row, and a second source of truth beside
  the ledger's own link.
