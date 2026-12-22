# 0034 · Phase budgets are stored sums of the BoQ; budgets weight progress; the original budget is kept once

- **Date:** 2026-12-01
- **Status:** accepted (owner, 1 Dec 2026: Projects & site slice 3 plan, questions 5–8; spec questions 3 and 9). Built in slice 3 PR 1. Amended by [0035](0035-original-budget-kept-by-owner-or-admin.md): **Keep as original budget** is an Owner or Admin act, and only a real Start construction keeps it automatically.

## Context
The BoQ sets each phase's budget. Progress, the projects list, Home and (later) IFRS 15's input
method all read phase budgets, often across many projects in one query. Slice 1 stores the
project % and weights it by default weights, with a TS function and its SQL twin. Banks and MDs
ask "what was the budget when we started?", and the spec keeps the original budget at
construction start with no approval for revisions.

## Decision
- **Stored sums.** `project_phases.budget` is the sum of the phase's BoQ items, written by the
  service in the same transaction as every item change and checked at commit by a deferred
  constraint trigger (`phase_budget_matches`). The project budget is the sum of its phases.
  Nobody types a budget.
- **Budgets weight progress** once a project's BoQ total is above zero; a phase without items
  weighs zero. `phaseWeights()` and the SQL `weightOf()` change together, kept equal by the
  parity test. A BoQ change refreshes the stored project % without bumping `plan_version`.
- **The MD's completion** is budget-weighted across projects; a project without a BoQ weighs as
  the average budget of those with one.
- **Original budget, once.** Saved per phase in the same transaction as Start construction when
  the BoQ total is above zero, or later by **Keep as original budget** for projects that started
  before their BoQ. Never overwritten (`phase_original_budget_fixed`): status moves back and forth
  keep it. A phase added after the baseline gets an original of zero, and a phase with an
  original above zero can't be removed. Re-baselining (with an approval if banks ask) is a later
  decision.
- **Costs through one seam.** Committed and actual per phase are read only through
  `phaseCosts()`. Slice 3 returns zero; slice 4 sums PO lines and goods received (SQL, never
  stored); Finance later adds costs billed without a PO behind the same seam.

## Consequences
- Lists and Home read budgets from a column (an indexed read over the phases), not a sum over
  items.
- Every BoQ write locks the project row and refreshes the phase budgets and the project %.
- Importing a BoQ visibly moves a project's %, and the MD tile changes when any BoQ lands.
- The budget weights stay if `projects.costs` is switched off after a BoQ exists: the flag hides
  screens, not the data's effect.
- IFRS 15 (R3) can use budget and actual from the same seam without reshaping.

## Alternatives considered
- Sum items on every read: no drift risk, but every list, Home and progress query sums up to
  10,000 rows per project.
- Budgets typed per phase, BoQ optional: quicker to start, but two numbers that disagree.
- Weight by budget only when every phase has one: QS BoQs rarely price Handover, so budget
  weights would almost never apply.
- Store committed and actual: drifts from POs and receipts; the sums are cheap.
