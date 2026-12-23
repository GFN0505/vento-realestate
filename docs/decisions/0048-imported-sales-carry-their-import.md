# 0048 · Imported sales carry their import; Undo deletes them inside the undoing transaction only

- **Date:** 2026-12-14
- **Status:** accepted (owner, 14 Dec 2026; Sales slice 5 plan, question 10). Built: migrations 0071 and 0072 and the opening positions (slice 5 PR 1). Amended by [0057](0057-books-start-on-a-date-and-earlier-money-is-covered-by-opening-balances.md): an opening imported after the company's books start posts to opening balance equity.

## Context
Decision 0033 promises that Undo removes exactly what an import added for 7 days. The sales register import creates units, contacts, buyer profiles and KYC, subscriptions, schedules and opening receipts, and every one of those tables refuses deletes by trigger (0047, 0050, 0057, 0062): history is ended, voided or reversed, never removed. Imported sales also have no approved price list and often fit no current plan template, while subscriptions required both.

## Decision
- Every record an import creates carries `import_job_id` (units, contacts, buyer profiles, subscriptions, opening receipts). Children (schedule rows, KYC, allocations) are reached through their parent. The stamp is written only while its sales register job is still `staged` (the commit transaction, before the job is set `imported`), every job starts `staged` or `discarded`, and the stamp never changes.
- The never-deleted guards allow a delete only when the record's job is `undone` with `undone_at = now()`, which is true only inside the transaction that undoes it; the database refuses any other `undone_at`, and an undo after `undo_until`. Units and subscriptions point at their job on the same project. KYC is deleted only while `not_collected` with no documents. Saved KYC, numbered receipts, letters and reservations are never deleted, so Undo is refused once any of them depends on the import.
- An imported subscription has no price list (its list price is its contract price) and has a plan template only when one fits. The database allows a null in either only with an import stamp.
- Paid to date is one `opening` receipt per subscription: no number, method, account, PDF, email or ledger posting.

## Consequences
- Undo is exact and proven by the database. A later transaction can't use the exception.
- Reads must handle a missing price list or template ("Imported").
- SUB numbers taken by an undone import leave gaps.
- Unit types an import created stay after Undo, as BoQ materials do.
- Refunds, credit computations and the ledger brick's backfill must exclude `kind = 'opening'`: an opening is money received before Vento Real Estate and its books, so it is never refunded from here, never makes credit, and is never posted. An opening never changes status (no reversal or hold).
- An imported sale is active without the KYC activation gate, so the import is a trusted step (owner decision, 14 Dec 2026): only Owners and Admins may run it and Undo it (middleware and service), and only sales dated before the import day (the Lagos date the job was started) are accepted. Sales made today or later go through Reserve or Subscribe, where the gate applies.
- A matched buyer whose KYC is flagged can't take an imported sale (`buyer_kyc_flagged`, checked again at Import). Residual risk, accepted: an Owner or Admin can still backdate a sale to skip the KYC gate and a land caveat, since the import trusts the date in the file. Follow-up, not built (Home bundle budget): a compliance queue of imported sales whose buyer's KYC isn't verified.

## Alternatives considered
- Undo by ending or voiding (subscriptions cancelled, units archived): leaves records behind and breaks "removes exactly".
- A hidden "Imported prices" price list per project: fakes an approval and pollutes price history.
- A session variable to switch the guards off: any code in the transaction could set it, so it is weaker than tying the exception to the job's own undo stamp.
- Separate opening-position tables: the money read, allocation and statements already treat `receipts.kind = 'opening'` as designed in payments slice 2.
