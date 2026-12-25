# 0073 · Bank balances and Cash are Finance figures read from the ledger

- **Date:** 2026-12-25
- **Status:** accepted 25 Dec 2026

## Context
Decision 0060 puts the ledger behind the Accounting permission, company-level. The Finance overview's Cash tile (0055, spec slice 4) and the balances on Bank accounts are Finance pages, read by the MD and Viewers who have no Accounting. Collection accounts hold no balance of their own; each has its own ledger account (0059). Slice 14's balance check compares a statement with the ledger on a day. FX rates and revaluation arrive in slice 7.

## Decision
- A **bank balance** is the ledger balance of the bank account's own ledger account as at a day: naira at the rates it was booked at, plus the amount in the account's currency.
- Balances and Cash need **Finance view**, not Accounting, for the companies in the member's scope, and only for companies whose books have started. Members limited to projects see none (a company's cash isn't project data). The lines behind a balance (account ledger, journals) still need Accounting view.
- Other modules read them only through the ledger seam (`bankBalances`, `ledgerBalanceOn`); slice 14's balance check uses `ledgerBalanceOn`.
- Foreign balances are labelled "at booked rates" until revaluation (slice 7) adjusts them.
- Companies whose books haven't started are named and left out of totals, never shown as ₦0.

## Consequences
- The MD sees cash without being given the ledger; the accountant's lines stay behind Accounting.
- Cash includes everything that posts to bank accounts (receipts, refunds, bills, Paystack, bank items) as later slices arrive, with no change here.
- Two permission paths read the same numbers; tests must keep Finance-view figures equal to the account ledger's closing.

## Alternatives considered
- Accounting view only: the MD and Viewers lose cash, the overview's main figure.
- Work balances out from receipts per collection account: misses refunds, bills and bank items, and would disagree with the books.
- Value foreign balances at today's rate: there are no rates until slice 7, and it would differ from the trial balance.
