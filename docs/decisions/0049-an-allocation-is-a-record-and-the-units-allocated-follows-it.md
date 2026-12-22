# 0049 · An allocation is a record, and the unit's `allocated` follows it

- **Date:** 2026-12-15
- **Status:** accepted 15 Dec 2026 (Sales slice 6 plan, question 10). Built: migrations 0076 and 0077, Issue allocation letter and Reissue (slice 6 PR 2).

## Context
The unit status `allocated` has existed since 0046, and the guard lets any write move a sold unit there. Slice 6 issues allocation letters, slice 7 must undo allocations when a sale ends, and the sales register import must record allocations made before Vento Real Estate, which have no letter. We need to know who allocated, when, at what % paid and under which threshold. Whether a sale is *ready* depends on receipts, reversals, held cash, KYC, overdue rows, land blocks and a setting, all owned by different modules.

## Decision
- An allocation is a row in `unit_allocations`: subscription, unit, company, date, source (`letter` with its `AL` document, or `import` with its import job), the % paid and threshold at issue, and who did it. One current row per unit and per subscription. Slice 7 ends it (`ended_at`, reason); it is never deleted, except an import's own during that import's Undo (0048).
- The database ties the unit to it: `subscribed → allocated` only with a current allocation, and `allocated → available` only once it has ended.
- Readiness is worked out on read, never stored. Payments gives a SQL fragment for "cleared % paid at least n" (held cash left out) beside `subscriptionMoney`, and Sales combines it with KYC, overdue, land and terms in one shared rule with a SQL twin. Both are tested for parity.
- An allocation never moves back on its own. A receipt reversed afterwards shows a warning; only ending the sale withdraws it.

## Consequences
- Slice 7 ends allocations and voids their letters in its ending transaction, with no migration.
- Every reader that needs "ready" uses the shared rule (Home, the list chip, the detail). A new condition is added in one place, with its SQL twin.
- Imports can record historical allocations without inventing letters.

## Alternatives considered
- Allocation columns on `subscriptions`: no history if a unit is reallocated after an ending, and it widens the frozen-columns guard.
- Derive "allocated" from an issued allocation letter: imports have no letter, and voiding a letter would silently free a unit.
- A stored "ready" flag kept by `onMoneyChanged`, KYC and settings: three writers in two modules drift; the spec says readiness is worked out on read.
