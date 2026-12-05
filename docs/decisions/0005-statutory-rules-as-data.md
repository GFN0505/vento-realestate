# 0005 · Statutory rules are data with effective dates

- **Date:** 2026-11-25
- **Status:** accepted

## Context
Nigerian tax and payroll rules change (the 2025 tax reform acts take effect from 2026; FIRS became the Nigeria Revenue Service). AML thresholds and deduction rates change too. Hard-coded rates would make historical recalculation wrong and every change a deploy.

## Decision
Tax rates, payroll deductions, AML thresholds and similar rules live in versioned configuration with effective dates, a source and a "last verified" date. Calculations pick the rule effective on the transaction date. They are checked against current law before any change.

## Consequences
- Past payroll and tax reproduce exactly.
- A *Statutory rules admin* screen is needed, and someone owns verifying the rules.

## Alternatives considered
- Constants in code: simple, but wrong the day the law changes.

## As built (Projects slice 4 PR 2, 6 Dec 2026)
- The rules live in `statutory_rules` (migration 0040): code (`vat.standard_rate`), jurisdiction
  (`NG`), value (`numeric(9,4)`) and unit (`percent` or `naira`), effective from and to (the end
  is exclusive), the source (act or circular and section) and who verified it, when. It is
  platform configuration under decision 0015: no `organization_id`, read-only to customers, and
  changed only by migration until a Statutory rules screen ships (Finance or the console).
- Guards (0041): rules for one code and jurisdiction never overlap in time; a rule's value,
  unit, start and source never change (a new value is a new row from a new date); only its end
  date and its verification may.
- Code reads them through one function, `ruleOn(db, code, onDate)` in
  `apps/api/src/platform/statutory.ts`, with the transaction's own date (a PO's date in Lagos),
  never "now". With no rule for the day it answers CONFLICT `vat_rule_missing`.
- The first rule is `vat.standard_rate`: 7.5% from 1 Jan 2026, source "Nigeria Tax Act 2025,
  Chapter Six (VAT), charging section to be confirmed against the gazetted text". It is
  **unverified** (`verified_at` null) until the owner confirms it against the gazetted Act;
  `projects.procurement` stays `internal` until then (slice 4 plan, question 9).
