# 0078 · Revaluation is worked out from the ledger per foreign balance, and corrected by running again

- **Date:** 2026-12-28
- **Status:** accepted 28 Dec 2026 (Finance slice 7 plan). Refines 0056 (adjust-to-closing revaluation). Builds on 0057, 0063, 0068, 0075, 0076 and 0077.

## Context
0056 settled the shape: revaluation adjusts each *revalues* account to the closing rate, posts one entry per run with every input stored, writes lines with a currency amount of 0, and never touches 2200 *Buyer money held*. The spec adds two rules: a second run for the same date posts only what changed, and realised FX is posted only on settlement (foreign refunds in Release 1, already built by the refund and refund payment builders).

Several things were still open:
- What is one "balance": an account, or an account split by currency and by sale?
- Where do inputs live, so the entry can be rebuilt from them?
- What happens to naira left on a balance whose currency amount is zero: the kobo after part payments of a foreign refund (Finance slice 2 §12), or an earlier revaluation once the refund has been paid?
- How is the opening 2220, carried at each refund's rate (Finance slice 3 §12), brought to the closing rate at the start?
- How does a revaluation sit beside month locks (0075) and the close checklist (0076), whose *Refunds payable* control check compares the ledger with each refund in naira?
- How is a revaluation corrected, given that the spec offers no reversal for system entries except through their source?

## Decision
- **A revaluation unit** is one revalues account, one currency and, where the account is reconciled per sale (2220), one sale. A foreign bank account's own ledger account (under 1150) is one unit. 2220 is one unit per sale and currency. Naira lines on a revalues account aren't in any unit. A company's units come from its own lines only.
- **The figures, from lines only.** For a unit as at D: the currency balance is the sum of the signed currency amounts of its lines dated on or before D, and the carrying naira is the sum of debit less credit of the same lines (earlier revaluation lines included, since they carry currency amount 0). The new naira is the currency balance × the closing rate, rounded once, half up (away from zero) to the kobo. The difference is new less carrying. A positive difference debits the account, a negative one credits it, and the other side goes to 7110 *FX gains and losses: unrealised*, one net line per currency. The entry balances exactly, with no rounding line.
- **Runs are records.** `fx_revaluations` holds one row per run (company, kind `month_end` or `start`, date, who). `fx_revaluation_lines` holds one row per unit examined, unchanged units included: account, currency, sale dimensions, currency balance, carrying naira, the rate's key with its value, source and date copied, new naira and difference. Checks pin new naira = round(balance × rate, 2) and difference = new − carrying. Both tables are append-only. The ledger source `fx_revaluation`, event `posted`, builds the entry from the run's input rows alone (0056: posting reads the source row), in the run's transaction. A deferred trigger checks at commit that every run has its entry and that the entry's lines are exactly the changed inputs plus the net offsets.
- **Running again posts only what changed.** Because the carrying naira includes earlier revaluation lines, a second run for the same date (after a late receipt, or with another rate picked under 0077) posts only the remaining difference. A run that would post nothing writes nothing and says so.
- **Settled balances are cleared by the next run.** A unit with currency balance 0 and carrying naira other than 0 revalues to 0. The difference goes to 7110 too, because it reverses unrealised amounts posted earlier, and the realised amount was already posted to 7100 at settlement against the refund's rate. Over the life of a refund, 7110 nets to nil and 7100 holds the whole realised difference. The kobo left by part payments goes the same way.
- **The start can be revalued once more to the start's closing rate.** For a company whose opening balances hold foreign amounts on revalues accounts, a run of kind `start` dated the books' start date brings them to the closing rate on that date. Its other side goes to 3200 *Opening balance equity*, not to the profit and loss account, because the difference belongs to the old books. The new ledger source `opening_revaluation` is an opening source (0057): it is dated exactly the start date and is refused once any month after the start is locked, as adjusting the openings is. Foreign bank openings typed at the start's closing rate need nothing; 2220 openings at each refund's rate do.
- **Locks and the catch-up.** A month-end run is refused in a locked month (service and trigger, in 0063's words for a date that can't move) and while the company's catch-up is unfinished. The run holds the company's books row for update while it works out and posts, so the balances it reads are the ones it posts against.
- **Close checklist.** A registered check `revaluation` (spec item 7) is worked out with the same unit rule as at the span's last day. It is done when no unit would move at the rate the latest run on that day used for each currency (or the default rate, if none ran). It is open when a unit would move, or when a currency with a balance has no rate in the window. It links to the run page.
- **Control checks ignore revaluation.** The *Refunds payable* check compares each refund with the 2220 ledger lines that aren't revaluation entries (sources `fx_revaluation` and `opening_revaluation`), so the check stays a naira comparison at the refund's rate. The revaluation check owns the rest.
- **No reversal.** A revaluation isn't reversed. A run with a wrong rate is corrected by withdrawing the rate, adding the right one and running that date again (0077), which posts the difference with both runs kept. A run in a locked month can't be corrected without a reopen.

## Consequences
- Every revaluation entry can be rebuilt from its stored inputs, and every input from the lines dated on or before its date. Nothing is cached.
- 2220 per sale no longer equals the refund's naira after a revaluation. Only the revaluation check and the refunds check together explain the account, and the help article says so.
- A month-end run for an earlier date after a later one has posted is allowed. The later date's checklist then shows the difference, and a second run there clears it.
- Revaluing a span of months only at its last month-end puts the whole span's unrealised movement in that month. The checklist checks the last day only.
- Bank balances and Cash stop reading "at booked rates" for an account once it has been revalued. They read "at the 31 Dec 2026 rate" (or "revalued 31 Dec 2026, later money at booked rates").
- Two new `ledger_source` values (`fx_revaluation`, `opening_revaluation`) and the source–event check rewritten, NOT VALID then validated, as 0093 did.

## Alternatives considered
- Reverse-and-repost each month: rejected in 0056. Twice the entries, and a reversal dated in a month that may be locked.
- One unit per account: 2220 per sale would be wrong in every control row, and a GBP and a USD refund would share a rate.
- Clearing settled balances to 7100 *realised*: 7110 would keep the earlier unrealised amount for a refund long paid, so the split would be wrong forever.
- Revaluing the opening 2220 by changing the worked-out opening line: opening balances are counted once, when sent (0068). Changing the rule would expire every sent round and break the fingerprint tests.
- Revaluing the start in the first month-end run instead: the old books' FX would land in the first month's profit and loss.
- A **Reverse revaluation** action: more moving parts than running again, and its mirror would need its own lock and checklist rules.
- Comparing 2220 in currency amounts in the control check: naira drift at the refund's rate (a wrong manual line) would no longer show.
