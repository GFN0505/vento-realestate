# 0065 · Journals, bills and WHT credit notes are numbered per company

- **Date:** 2026-12-23
- **Status:** accepted (owner, 23 Dec 2026: approved the [Finance spec](../specs/finance.md), owner question 16, as recommended). The counter table is the architect's choice.

## Context
`record_counters` is keyed by (organization, kind): parcels, POs, GRNs, subscriptions, letters, receipts and applications are numbered across the whole group, in one upsert inside the record's transaction (`lib/counters.ts`). Auditors expect a company's journal numbers to run without gaps within its own books, and a WHT credit note is issued by the company. Bills belong to one company's payables. The table's primary key can't take a nullable entity column.

## Decision
- **A sibling table,** `entity_record_counters` (organization, entity, kind, last value), with primary key (organization, entity, kind) and a composite foreign key to `entities (organization_id, id)`. It is bumped by `nextEntityNumber(tx, organizationId, entityId, kind)` in `lib/counters.ts`, which uses the same single upsert, with `raiseEntityCounter` for seeds. `EntityCounterKind` is `journal_entry | vendor_bill | wht_credit_note`.
- **References:**
  - `JE-0001` is given when an entry posts. A manual journal draft has no number until its approval posts it.
  - `BILL-0001` is given when the bill is created. A voided bill keeps its number.
  - `WHT-CN-0001` is given when a payment with WHT is recorded.

  Each table has `unique (organization_id, entity_id, number)`.
- **No gaps.** The number is taken inside the posting transaction, so a rollback gives it back. JE numbers follow the order entries were posted, not their dates (0056).
- **Everything else stays per organization:** receipts, POs, GRNs, SUB and letters.
- Screens always show a per-company number with its company, because two companies each have a JE-0001.

## Consequences
- Every posting in a company waits on that company's counter row until its transaction commits. That is fine at Release 1 volumes. Catch-up batches stay small so live receipts don't wait long, and the advisory lock (0057) already orders them.
- Search by number needs the company, or it returns one row per company.
- Existing counters don't change.

## Alternatives considered
- Add `entity_id` to `record_counters`: the primary key can't hold a null, and a sentinel UUID for group-wide kinds would be a fake reference.
- Postgres sequences per company: not transactional, so a rollback leaves a gap, and a sequence per company is schema per customer.
- Number journals per organization: one gapless run across companies isn't what an auditor of one company's books checks.
- `max(number) + 1`: races without a lock, and is slower than the upsert.
