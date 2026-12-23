# 0055 · Finance opens on an overview; accounting sits one level down

- **Date:** 2026-12-14
- **Status:** accepted (owner, 14 Dec 2026: "Yes, record it", adopting the shape already agreed for Vento Hotels). Amended by [0058](0058-off-plan-revenue-waits-for-handover.md): no Profit tile in Release 1, Cash from the ledger, You owe from bills.

## Context
Finance has two audiences. The owner, MD and finance manager want to know where the money stands: what came in, what's in the bank, who owes us, what we owe and which taxes are due. The accountant works in journals, the chart of accounts, the trial balance and closed months. Opening Finance on the ledger puts the accountant's tools in front of people who can't use them. Today `/finance` opens on Receipts, and no ledger exists yet, so the shape can be set before anything has to move.

## Decision
- **`/finance` opens on an overview** for the selected company (SPV) or all companies, in plain words:
  - **This month:** collected from buyers, spent and profit, each with last month beside it. Profit arrives with the ledger.
  - **Cash:** what's in each company's bank and collection accounts.
  - **Owed to you:** buyers' instalments due and overdue, with how many buyers are late (payments' ageing).
  - **You owe:** contractor and supplier bills and purchase orders due this week or overdue (Projects).
  - **Taxes due next:** VAT, WHT and PAYE, once the Finance brick builds tax.
  - Each figure opens a plain page behind it: **Buyers who owe**, **Bills to pay** and **Profit and loss**.
- **Daily money work stays beside the overview:** Receipts and Bank accounts (collection accounts) keep their own pages under Finance.
- **Accounting is a sub-menu** for people with the accountant's permissions: journals and the ledger, chart of accounts, trial balance, locking months, and later bank reconciliation, intercompany entries and FX rates. Nothing built there is ever removed; it lives one level down.
- **The overview can ship before the ledger.** Cash, Owed to you and You owe come from data that exists (collection accounts, payments' schedules and ageing, Projects' purchase orders). Tiles whose source isn't built yet are left out, not shown empty.
- Every figure follows the existing rules: per company, in each currency with NGN totals, and only what the member's company and project limits allow.

## Consequences
- The Finance spec starts from this shape; SCREENS lists the overview, its three plain pages and the Accounting sub-menu.
- Until the overview exists, `/finance` keeps opening on Receipts.
- Accounting screens need their own permission (the accountant's), separate from reading the overview.
- Reports keeps dashboards and board packs; the Finance overview is the working view, not a report.

## Alternatives considered
- **Open on the ledger** (the usual accounting-package layout): right for the accountant, wrong for the owner and MD, who open Finance most.
- **Put the overview only on Home:** Home already shows a few numbers per role, but Finance needs its own landing with the pages behind each figure.
