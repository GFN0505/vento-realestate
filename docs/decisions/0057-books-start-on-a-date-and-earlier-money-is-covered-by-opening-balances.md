# 0057 · Books start on a date; earlier money is covered by the opening balances

- **Date:** 2026-12-23
- **Status:** accepted (owner, 23 Dec 2026: approved the [Finance spec](../specs/finance.md), owner questions 1 and 18, as recommended). Refines 0043; amends 0048.

## Context
Under 0043, the ledger posts every earlier receipt once when it ships. Each company, though, brings a trial balance from its old books, and receipts dated before that trial balance are already inside it. Posting them as well would count buyer money and bank balances twice. Under 0048, imported opening positions never post. That leaves money imported after the books have started in no ledger at all, and the 2200 control check would fail for good.

## Decision
- **Ledger start date per company,** in `books_settings`. It is the last day before the books in Vento Real Estate begin. The default is the last day of the month before the company's first receipt with `kind = 'receipt'`. It is set in Books settings (Accounting edit) and fixed once the opening balances are sent for approval.
- **Opening balances** are one journal dated the start date, typed or imported. Four of its lines are worked out from Vento's records and can't be typed:
  - 2200 buyer money held, per subscription: openings plus receipts dated on or before the start, net of reversals and refunds, each at its own NGN.
  - 2210 buyer charges held, worked out the same way.
  - 2220 refunds still due.
  - 2120 goods received not billed, per vendor and project.

  1420 per project is typed. The journal must balance, and any balance left on 3200 *Opening balance equity* shows on the close checklist. **Send for approval** raises `finance.opening_balances.post` (module `accounting`, feature `finance.ledger`). It refuses with no rule, its default is Owner, and `whenNoApprover: 'sole_owner'` applies.
- **The freeze.** Once the opening balances are sent, receipts, reversals, GRNs and endings dated on or before the start date are refused (service and trigger, 0063), so the worked-out lines can't drift. `execute` works them out again. If they differ, it throws `StaleError` with "The opening balances changed since they were sent. Check them and send again."
- **Covered sources.** On approval the books start. Every source dated on or before the start date gets a `posting_links` row marked *covered by opening balances*. Every source dated after it posts. Both are keyed by 0056's (source, id, event), so the catch-up is idempotent. This refines 0043: "posts every earlier receipt" now means every source dated after the company's start date.
- **The catch-up** posts in entry-date order, in resumable batches (0064). A per-company `pg_advisory_xact_lock` makes live postings for that company, such as a receipt or a `refund_due` inside an ending, wait for each batch.
- **Reversing a covered source** (a receipt or GRN dated on or before the start, reversed after it) has no entry to mirror. It posts a fresh entry built from the source row at its original NGN, with event `reversed_covered`, dated its own day and with no `reverses` link. That entry clears the subscription's or vendor's opening balance.
- **Opening positions imported after the start** (amends 0048). A sales register import for a company whose books have started posts source `opening_position`, event `imported`, dated the start date: Dr 3200 / Cr 2200 (and 2210 for charges) per subscription, in the import's transaction. Undo posts the mirror (`undone`). Both are refused once any month after the start is locked. Openings imported before the books start still never post; they are inside the opening 2200.
- **Adjusting openings** means another opening journal on the start date, with approval again. It is allowed only while no month after the start is locked.

## Consequences
- No money is counted twice, and replaying the catch-up changes nothing. Both are tested.
- 0048's line "never posted" now reads "never posted before the books start".
- A sole owner can start their own books. The audit trail marks it.
- Until a company's books start, posting calls do nothing for it, so receipts ship without waiting on the ledger.

## Alternatives considered
- Post everything since the first receipt and tell the accountant to leave it out of the opening balances: the result depends on what the accountant typed, and nothing would prove it.
- Refuse sales register imports once the books start: pilots import late sales, and the money would have to be re-keyed as receipts.
- Mirror a covered reversal against a synthetic entry: invents history the ledger never held.
