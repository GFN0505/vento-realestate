# 0058 · Off-plan revenue waits for handover; buyers' money is held until then

- **Date:** 2026-12-23
- **Status:** accepted (owner, 23 Dec 2026: approved the [Finance spec](../specs/finance.md), owner questions 3 and 5, as recommended). Amends 0055 for the overview's money tiles.

## Context
Off-plan buyers pay deposits and instalments for years before handover. Under the refund terms of 0051, a cancelling buyer gets back everything except 10–15%. So the developer has no enforceable right to payment for work done to date (IFRS 15.35(c), 15.37), and revenue can't be recognised over time. If the books treated receipts as income, they would tell the MD the company is making money when it is really holding buyers' money.

## Decision
- **Revenue at a point in time, at handover,** for every project. Release 1 posts no sales revenue and no cost of sales. R3 posts Dr 2200 / Cr 4010 (4020 for land) and Dr 5010 / Cr 14xx at handover. Recognising revenue over time for a project needs a legal opinion and a new record.
- **Buyer money is a contract liability.** Deposits, instalments and any credit beyond the balance post to 2200 *Buyer money held* per subscription. 2200 is non-monetary (IAS 21.23), so it is never revalued.
- **Buyer charges** post to 2210 *Buyer charges held* by default. A per-charge setting can make a charge income (4110). That setting is frozen on `subscription_charges` when the sale is made, so a later change never moves money already posted.
- **No receivable for instalments in Release 1.** Booking receivables as instalments fall due would gross up both sides of the books without changing equity, and on a cancellable contract the right to payment isn't unconditional. *Buyers who owe* stays a payments report built from schedules, and it reconciles to nothing in the ledger by design.
- **Refund due posts from the refund row,** never from the ledger balance. The debit is `refunds.received_ngn`, split between 2200 and 2210 by allocation kind. `due_ngn` is credited to 2220 *Refunds payable*, `kept_ngn` to 4100 *Deductions kept*, and on a foreign plan the difference to 7100 *FX realised*. An ending therefore can't fail because of drift, such as a catch-up still running. Any drift shows on the close checklist's control check.
- **The kept deduction is income** (4100), as compensation for cancellation. It is not revenue from the contract.
- **Amends 0055:**
  - The overview has no **Profit** tile in Release 1. The Profit and loss page carries the panel "Sales count as income when units are handed over…", with **Buyer money held** and **Spent on projects so far**.
  - **Cash** comes from the ledger, because collection accounts hold no balance.
  - **You owe** reads approved bills only. A purchase order isn't owed until goods arrive and a bill follows.

## Consequences
- Release 1's profit and loss shows only overheads, fees, FX and deductions kept, and it says why.
- R3's handover posting needs each unit's share of 14xx cost, which is one more reason 1420 has to be trusted per project from the start (0057, 0063).
- A significant financing component on long plans (IFRS 15.60–65) is an accountant question for R3, not modelled now.
- The departures from 0055 are logged in `design/CHANGES.md`.

## Alternatives considered
- Over time by input method: fails 15.35(c) under these refund terms, and an auditor would reverse it.
- Book receivables per instalment: no effect on equity, twice the postings, and a receivable that cancellation can wipe out.
- Debit the refund from the subscription's ledger balance: breaks 0043/0051's one-row rule and can block an ending.
- A Profit tile in R1: it would show only overheads and mislead the MD.
