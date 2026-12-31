# 0092 · A Paystack settlement posts what Paystack paid and is checked against its transactions, never plugged

- **Date:** 2026-12-31
- **Status:** accepted 31 Dec 2026 ([Finance slice 13 plan](../plans/finance-slice-13.md), owner §13 Q1–Q3 and Q5); built in Finance slice 13. Builds on 0056, 0057, 0063, 0064, 0087, 0089, 0091.

## Context
Paystack holds buyers' money and pays it out days later, less its fee, sometimes less refunds or
chargebacks. Each receipt debited Paystack clearing with what the buyer was credited, so clearing
only agrees with Paystack once fees and payouts post. A payout can include payments Vento Real
Estate hasn't heard of, or not add up. The spec says flag it, never plug it, and post the fee once
per transaction, never from a fee table.

## Decision
- The fee posts once per Paystack transaction (receipted or queued), in the transaction that
  settles it or, when verify gave no fee, when its settlement fills it: the company's part, which
  is Paystack's fee less what the buyer paid towards it (charged − credited). Dr 6410 Payment
  processing fees (VAT included) / Cr the gateway's clearing child, dated the day paid; the other
  way round when negative.
- The pull runs **hourly** (`0 * * * *` UTC). The first run at or after 06:00 Lagos reads each
  `own` Paystack account once that day; later runs pick only accounts not yet read without an
  error that day, or whose wait after a failure has passed. A run loops until its 5-minute budget
  runs out, and the next run carries on. A test-mode connection is never read where live keys are
  on. **Read settlements now** (Finance create) reads one company again, once every 10 minutes.
- Each read lists successful settlements from 7 days before the last one stored (the first read:
  back to the account's first payment) and every page of each new one's transactions, keeping
  references and amounts only. A reference Vento Real Estate doesn't know goes through
  settleReference first. A settlement with a reference still unplaced is read again next run, and
  stored flagged (`unknown`) after three days. One unreadable settlement is skipped and retried
  next run instead of blocking the account.
- A stored settlement keeps every reference it listed, with its line's fee
  (`paystack_settlement_references`), so a payment confirmed after its settlement was stored is
  linked, and its fee posted, when it settles. Verify's fee wins over the line's.
- A stored settlement is append-only (only **Mark explained** writes to it later), posted once at
  what Paystack paid (Dr the *Settles to* bank / Cr clearing), and checked against its own
  transactions: `agrees`, `differs`, `deducted`, `unknown` or `not_naira` (stored, not posted:
  Paystack gives no rate for it, owner Q5). `difference` is what reached the bank less what was
  expected; a settlement is `differs` when its figures don't add up, even with no deduction.
- No entry ever posts the difference. It stays on clearing, shown on the Paystack card and the
  *Paystack clearing* checklist item, until a person journals it or a reversal fixes it. **Mark
  explained** with a note clears only the card.
- Paystack's unsettled balance at the books' start is typed on the gateway's clearing child in the
  opening balances (owner Q1). The opening balances accept a control account only when it is the
  clearing child of a `gateway` collection account of the same company (migration 0129). This supersedes
  slice 4's "Paystack clearing is never typed" (its Q5) for the gateway child only.
- The pull, the postings and the clearing check are never gated by a feature flag (0064); the
  check's link to the settlements stays behind `finance.paystack`.

## Consequences
- Clearing equals unsettled payments whenever Paystack's records agree with Vento Real Estate's,
  and shows the exact difference when they don't.
- A refund or chargeback Paystack deducts is visible on clearing, not hidden in fees.
- Paystack transactions gain one write after insert (the settlement link, and the fee when it was
  unknown), held by a trigger.
- The settlement's bank account is the connection's *Settles to* at read time: a change made only
  in Paystack's dashboard posts to the wrong bank account (Paystack seems to offer no endpoint to read it, *unverified*) until slice 14's statement match catches
  it, so the help says to change both together.
- No `vento` connections exist yet (three ways to get paid, V6). When they're added, the pull's `lineagesDue` must leave them out until they have their own proof before a settlement is kept; today it reads every live connection, all of them `own`.

## Alternatives considered
- Post the settlement as the sum of its transactions and the difference to an expense: plugs it, against the spec.
- Skip the settlement until it agrees: the bank has the money, and the ledger would say it doesn't.
- Fees from a rate table: the spec forbids it, and Paystack's fees change.
- Put unknown references straight into the settlement as unknown: money Paystack can confirm would sit unplaced.
- A once-a-day cron at 06:00 only: one missed run or a deploy would skip a whole day's read.
