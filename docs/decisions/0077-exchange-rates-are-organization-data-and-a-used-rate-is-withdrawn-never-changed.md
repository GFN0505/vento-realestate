# 0077 · Exchange rates are organization data, and a used rate is withdrawn, never changed

- **Date:** 2026-12-28
- **Status:** accepted 28 Dec 2026 (Finance slice 7 plan). Builds on 0004, 0012, 0056 and the finance spec's Q9.

## Context
Since payments slice 2, every foreign receipt has stored its own rate, source and date, typed by the person or carried over from the last receipt. Nothing held "the CBN rate for 8 January", so Record receipt could not pre-fill it, could not say a typed rate was edited, and month-end revaluation had no closing rate to read. The spec's Q9 says rates are typed per organization in Release 1 (no feed), that a rate can be corrected until a posting or revaluation used it, and that Record receipt pre-fills the CBN rate for the received-on date or the last one before it.

Four questions were left open. Who owns a rate when Accounting is limited by company (0060)? What does "used" mean, when receipts copy the rate's value instead of pointing at a row? How is a wrong rate fixed once something used it? And when a day has no rate (CBN doesn't publish on weekends or holidays) or more than one (CBN and the bank's), which one counts?

The CBN publishes one official NFEM rate a day for the US dollar (a volume-weighted average, which it calls the official rate for the day, next to a separate closing rate), and reference rates for other currencies, sterling and the euro among them. Nothing is published on weekends.

## Decision
- **One rate list per organization**, in `fx_rates`: currency (USD, GBP or EUR), rate date, naira per unit as `numeric(18,6)`, source (the existing `fx_rate_source` enum: `cbn_official`, `bank`, `manual`), an optional note, who entered it and when. Rates belong to the organization, not to a company. The rate on a day doesn't depend on which SPV asks, and receipts, sales and revaluation in every company read the same list. Each posting still copies the rate's value, source and date onto its own row and lines (0056), so a ledger figure never depends on the list.
- **One live rate per currency, day and source:** a partial unique index on (organization, currency, rate date, source) where the rate isn't withdrawn. A rate can't be dated after today in Lagos.
- **A rate is used** once a stored record cites it: a receipt, refund payment, sale, opening balance line or journal draft line with the same currency, date, source and value, or a revaluation input that points at it by key. Until then it can be corrected (new value, version bump, audited before and after) or removed. Once used, both are refused, by the service for the copied uses and by the database for revaluation inputs (a trigger and a restricting foreign key).
- **A wrong used rate is withdrawn, never changed.** **Withdraw** keeps the row, struck through and visible, with who withdrew it, when and why. Withdrawal fields are written once and never cleared. Then the right rate is added under the same source and date. Postings that used the old value keep it; pre-fill and revaluation never offer a withdrawn rate. A revaluation that used it is put right by running that month-end again (0078).
- **Which rate a day has.** For a date D, Vento offers the latest live rate dated on or before D and no more than 7 days before it (the lookback window), choosing CBN official, then bank, then manual, and always shows its source and date ("CBN · Fri 8 Jan 2027"). Record receipt pre-fills that rate. A revaluation pre-selects it and lets the accountant pick another live rate inside the window, and stores the choice. Older than the window counts as no rate. The window is a product rule, kept in `packages/shared` beside the other rate helpers. It is not a statutory value.
- **Edited rates are shown, not approved.** When the rate on a receipt differs from the CBN rate offered for its day, the sheet says "Edited" and "differs from CBN by 2.1%" (the absolute difference as a percentage of the CBN rate, one decimal, rounded half up). The server works out the same comparison from the list, never from the request, and writes it to the receipt's audit event. Why? stays optional and goes into the note, as built. There is no override approval (CHANGES, 23 Dec 2026).
- **Permissions.** Seeing rates needs Accounting view. Adding a rate needs Accounting create in at least one company, because a new rate changes nothing already recorded. Correcting, removing or withdrawing one needs Accounting edit and access to every company, because it changes what every company's people are offered. Record receipt's rate lookup is part of recording a receipt (Finance create) and reads only the offered rate.

## Consequences
- Receipts, sales and refunds keep their own copies, so nothing built before this record changes or needs a backfill.
- "Used" means the same value, not only the same source and date. A receipt that typed a different value for the same day doesn't freeze the list's rate. That is the case where a correction is wanted.
- A withdrawn rate stays on the page forever as evidence. The list can have two rows for one source and day, one of them struck through.
- The 7-day window means a month-end that falls on a weekend uses the Friday rate, labelled with its date. A rate that is 8 days old must be added again for the day.
- Which CBN figure counts as "CBN official" for each currency is the accountant's call (plan Q1). The list only stores what was typed, with its source.
- A later CBN feed (Q9, out of scope) writes rows with source `cbn_official` into the same table, through the same rules.

## Alternatives considered
- Rates per company: the same CBN rate typed four times, and four companies that can disagree about the naira on one day.
- Correcting a used rate in place: postings that cite "CBN 31 Dec" would show a value the list no longer has, and the auditor can't see what was typed.
- No correction at all once used: a typo would be offered to every later receipt on that day, with no way out.
- A foreign key from receipts to `fx_rates`: changes an append-only payments table, and breaks for typed rates that were never on the list.
- One rate per currency and day whatever the source: a bank's settlement rate and the CBN rate are both real, and IAS 21.26 asks for the rate the balance would settle at, which the accountant may prove with either.
- Refusing a typed rate that differs from CBN, or sending it for approval: Q9 decided no override approvals in Release 1. A bank's actual rate is a legitimate reason to differ.
