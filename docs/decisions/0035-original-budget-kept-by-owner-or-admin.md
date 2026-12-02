# 0035 · The original budget is kept by an Owner or Admin; approvals for post-baseline BoQ changes come before purchasing or Finance read budgets

- **Date:** 2026-12-01
- **Status:** accepted (owner, 1 Dec 2026: Projects & site slice 3, PR 1 security review). Amends decision 0034's "Keep as original budget (projects.edit)". Built in slice 3 PR 1.

## Context
Decision 0034 keeps each phase's original budget once: automatically at Start construction when
a BoQ exists, or by a person with **Keep as original budget** for projects that started before
their BoQ. In the plan, that person needed only Projects edit, which the default Project manager
role holds (Approve included). The same project manager edits the BoQ freely, so one person could
shape the BoQ and then freeze it as the number the bank and the MD measure against, with nobody
else involved. The security review flagged this as the kind of sensitive action CLAUDE.md
non-negotiable 12 says must not run on one person's say-so: the original budget is what every
"Revised from …", variance and (later) IFRS 15 input-method figure is measured from, and it can't
be changed afterwards (`phase_original_budget_fixed`).

Slice 3 has no approval flow for budgets (spec question 9) and no re-baselining, so a full
maker-checker plug-in now would have nothing to approve against and no correction path.

## Decision
- **Keep as original budget is an Owner or Admin act.** It needs Projects edit **and** Settings
  edit. Among the default roles only Owner and Admin hold Settings edit; the Project manager holds
  Projects full (Approve included), so no Projects action draws the line. A permission check, not
  a role-key check, keeps it working for custom roles and per-company limits: an admin limited to
  Parkview can keep Parkview's original budget, and no one else's.
- **The automatic baseline at Start construction stays as it is.** Starting construction is
  already a Projects edit move that the owner sees on Home and in Activity, and the BoQ at that
  moment is the budget the project was approved to build to. Only a real start counts (from
  planning or approved); going back to construction from completed keeps nothing.
- **Project managers keep editing the BoQ freely.** Every change is audited before → after; the
  original stays beside the current budget ("Revised from …").
- **Before slice 4 (purchasing) or Finance reads budgets**, two things are built, in this order:
  1. **Approvals for BoQ changes after the baseline**: a catalog entry and plug-in in the approvals
     engine (decision 0024), so a change to a baselined project's budget runs only once approved.
  2. **An owner-only correction path**: a superseding baseline (the old one kept, the new one
     marked as replacing it, with a reason), for the case where the original was kept wrongly.
     Until then a wrong original budget stays; it can't be edited (decision 0034).

## Consequences
- `projects.budget.baseline` is `requirePermission('projects', 'edit')` then
  `requirePermission('settings', 'edit', 'keep the original budget')`; `budgetView.canBaseline`
  says the same. The permissions matrix checks both.
- A project manager sees the *Keep as original budget* banner without the button, and asks an
  owner or admin (the refusal names one).
- Slice 4's plan must schedule the two items above ahead of PO approval and Finance's budget reads.

## Alternatives considered
- Projects Approve: the Project manager holds it by default, so it wouldn't change who can do it.
- A role-key check (owner or admin): breaks for custom roles and isn't how the server authorizes.
- A maker-checker plug-in now: nothing to correct a wrong keep with, and spec question 9 deferred
  budget approvals; the two pieces come together before budgets drive money.
- Leave it with Projects edit: one person shapes and freezes the baseline (the security finding).

## As built (Projects slice 4 PR 1, 2 Dec 2026)
Both follow-ups are built, in the order this record asked, ahead of purchasing. Decision 0038 has the details: the `projects.boq.change` approvals plug-in, and the owner-only superseding baseline in `budget_baselines`.
