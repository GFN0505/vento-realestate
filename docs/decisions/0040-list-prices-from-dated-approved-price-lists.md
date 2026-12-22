# 0040 · List prices are worked out from dated, approved price lists

- **Date:** 2026-12-07
- **Status:** accepted (owner, 7 Dec 2026: Sales & CRM slice 1 plan, question 13); built (Sales slice 1 PR 1: `modules/sales/price-sql.ts`, its parity test, and the 0047 guards).

## Context
Sales quotes a unit's price on the grid, the unit sheet, Home tiles, the letter of offer and,
later, payments' schedules, analytics and the buyer portal. Prices change by phase, often on a
future date agreed weeks ahead, and every change needs Finance's approval (spec question 7).
Storing a price on each unit would need a job or trigger to move hundreds of rows on the
effective day, and a missed run would quote a stale price.

## Decision
- A unit's **list price** is never stored on the unit. It is the unit's own price on the
  project's current price list, else its type's price on that list, else none ("No price").
- **Current** = the approved list with the latest `effective_from` on or before today in
  Africa/Lagos; later approved lists are scheduled, earlier ones superseded. Worked out on read in
  one SQL fragment (`modules/sales/price-sql.ts`, today passed in from `lagosTodayIso()`, never
  `current_date`) with a TS twin in `packages/shared/src/sales/prices.ts`, kept equal by a
  parity test.
- Price lists are `draft` or `approved`. A draft goes to *Change a price list* through the
  approvals engine; "waiting" is the pending request, as for purchase orders. A list is approved
  only by its approved request or, when no rule applies, at once (trigger). Two approved lists of
  a project never share a date (partial unique index). A list approved after its date takes the
  approval day.
- Approved lists, their prices and charges never change (trigger). The next phase is a new list.
- Anything signed (a subscription, from slice 3) copies the prices it used and never reads the
  list again.

## Consequences
- A new phase takes effect at Lagos midnight with nothing to run; quotes can't go stale.
- Every reader of "list price" (grid, Home, letters, analytics) must use the shared fragment.
- Reads cost one lateral join per project, served by a partial index on approved lists.
- Correcting an approved price means a new list from today; the old one stays in history.

## Alternatives considered
- Store `list_price` on units, refreshed by a job: stale between runs, and hundreds of writes per
  phase.
- A stored `current` flag on lists: a second source of truth that dates already give.
- Editable approved lists with versions: a quote and a later edit could disagree with no record.
