# 0089 · Paystack money is settled once per transaction reference, into receipts or the queue

- **Date:** 2026-12-30
- **Status:** accepted 30 Dec 2026 by the owner ([Finance slice 12 plan](../plans/finance-slice-12.md)). Builds on 0042, 0043, 0056, 0064, 0087, 0088.
- **Refined by [0091](0091-buyers-pay-into-the-companys-bank-account-first-and-paystack-is-its-own-or-ventos.md)** (bank account first; Paystack connections of kind `own` or `vento`).

## Context
A Paystack payment reaches Vento Real Estate in up to four ways: the webhook, the buyer returning
from checkout, the per-minute sweep, and a person asking Paystack to requery a virtual account.
Any of them can run at the same time as another, and Paystack retries webhooks for 72 hours. The
signed webhook proves who sent it, not that the payment still stands, so the spec asks to verify
each transaction. A transfer can cover several of a buyer's sales. Some money can't be placed for
certain: an unknown account, a closed sale, a locked month, a foreign currency. Receipts until now
were always recorded by a person, with an idempotency key from the browser.

## Decision
- The unit of work is the transaction reference within a Paystack account (lineage) and mode.
  `settleReference` verifies it with Paystack outside any transaction, then, in one transaction
  that first takes an advisory lock on the reference, inserts a `paystack_transactions` row
  (unique on organization, company, lineage, mode and reference) and writes either the receipts
  or one `unmatched_money` row. A second caller finds the row and returns what the first made.
- Every caller (webhook follow-up, checkout callback, sweeps, Requery) goes through it. Events and
  checkouts are only bookkeeping of the attempt (the record is the queue, 0064).
- Money to a virtual account is allocated across the buyer's open naira sales in that company,
  oldest due first; each sale reached gets one receipt sharing the reference; what's left is
  credit on the last sale reached. A card checkout pays its own sale.
- Anything not certain goes to Unmatched money in with a reason, never guessed: posted Dr the
  gateway's clearing account / Cr suspense once the books have started, dated the first open day.
- Paystack's receipts have no recorder: `recorded_by_user_id` is null only when the receipt names
  its Paystack transaction, they go only into that transaction's gateway (composite key), audited
  by the system actor, and shown as "Recorded by Paystack".
- Test-mode money never becomes a receipt or a queue row where live keys are on (production).
- Lock order: the reference lock, the company posting lock, projects, the buyer, the sales,
  books settings, the chart. No network call inside a transaction.

## Consequences
- Duplicates and races cost a lock wait and a read, never a second receipt.
- A Paystack receipt reads and reverses like any receipt; reversing one is the normal approval.
- Slice 13 posts fees and links settlements from `paystack_transactions`, and resolves the queue.
- Readers of `receipts.recorded_by_user_id` must left-join.

## Alternatives considered
- Key on the event: a callback and a webhook for one payment have different events and would both receipt.
- Go through `recordReceipt`: it is built for a person (request key, allocation digest, duplicate prompt) and refuses card.
- Trust the signed webhook without verifying: a replayed or later-reversed payment would receipt.
- Put uncertain money on the buyer's credit: guesses with buyers' money, against the spec.
- A system user row as recorder: a fake person in every "recorded by" and every exclusion rule.
