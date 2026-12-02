# 0038 · Budget changes after the baseline wait for approval; an owner can supersede the baseline

- **Date:** 2026-12-02
- **Status:** accepted (owner, 2 Dec 2026: Projects & site slice 4 plan, questions 1–4 as recommended). Builds decision 0035's two follow-ups. Built in Projects slice 4 PR 1.

## Context
Decision 0035 requires two things before purchasing or Finance read budgets: approvals for BoQ
changes after the baseline, and an owner-only correction for a wrong baseline. Slice 4's PO
approval shows approvers "Substructure: ₦18,400,000 left after this PO". If a budget moved quietly
before a PO, that line would mislead them. Project managers change quantities often, and most of
their edits are wording.

## Decision
- **New catalog action `projects.boq.change`** ("Change the BoQ after the original budget is kept"):
  - module Projects, feature `projects.costs`;
  - the amount is the money the change moves (for a phase move, the larger of the old and new
    amounts; for an import's Undo, the sum of its items as they are now);
  - `whenNoRule: run`, so owners can narrow or remove the rule;
  - `whenNoApprover: sole_owner`, so a developer with one owner can still work;
  - the maker can't approve their own change;
  - approvers must cover the project, not only its company: the request stores its project, and
    the engine's eligibility (inbox, count, detail, decide, emails, "waiting on") checks decision
    0030's project limits too. An admin limited to one project never sees or decides another's.

  The default rule is any amount, step 1 Owner or Admin. Migration 0039 adds it to every
  organization, audited by "System".
- **Only changes that move money on a baselined project wait:** adding or removing an item, a new
  quantity, unit, rate or phase, an import, and an import's Undo. A new unit counts because the
  same number then means a different amount of work. Wording-only edits (description,
  specification, item ref, section, area, material link) run at once, and so does any change on a
  project without a baseline. An edit that mixes wording and money waits as a whole, and the
  approver sees every field it changes.
- **What the approver sees of an import:** its item count and amount per phase and its five
  largest lines, and they may read the waiting job's rows (read-only), found from the request's
  `summary.subjectRef` (the job and project). The request stores a hash
  of the ready rows (row, phase, unit, quantity, rate); approval refuses it as stale if the rows
  or the total differ, or if the organization no longer has Excel import.
- **Limits:** BoQ changes share a limit of 30 a minute per person; a person may have at most 50
  changes waiting on one project (CONFLICT `too_many_waiting`, checked under the project's lock);
  the pending strip lists 50 with the total beside it. Waiting imports count toward their maker's
  3 imports but not the organization's 20 staged.
- **One pending change per item.** The request's subject is the item. A new item has no id yet,
  so its subject is a change id made on the phone, stored on the item it makes (unique per
  organization), so a retried add after it ran returns that item. An import's subject is its
  job. A waiting import is a `waiting` job: its staged rows are frozen, the cleanup sweep skips
  it, and it goes back to `staged` when the request is rejected, expires or is cancelled,
  keeping that request (`last_approval_request_id`) so its maker sees why.
- **Undo's window:** an Undo is possible for 7 days after the import, and its request can also
  wait 7 days. Rather than refuse late requests, the request shows "Undo available until …";
  approved after that it is refused as stale.
- **Superseding the baseline** is for owners only and needs a reason; nobody else approves it, so
  every other active owner is emailed (owner decision, 2 Dec 2026) and the audit event records
  how many were told. It's refused (`nothing_to_supersede`) when every phase already equals its
  original, and as stale if the total or any phase's budget differs from what the dialog showed.
  - `budget_baselines` keeps every version, append-only. v1 is backfilled from the existing
    columns.
  - The project's pointer to its current version only moves forward.
  - `project_phases.original_budget` can be rewritten only in the transaction that inserts the
    superseding version, and only to the values that version records.
  - "Revised from" reads the current version, and the history lists every version.

## Consequences
- By default, every money-moving BoQ edit after the baseline needs a second person. The item's
  waiting state and the pending strip make that visible.
- An import on a baselined project waits as one request, for the import's total.
- Decision 0034's "the original budget is kept once" now means "kept, and only an owner
  supersedes it, with the old one kept".
- The approvals engine gains an optional `released` hook. It runs whenever a request ends without
  running. The daily expiry ends each request in its own savepoint, so one hook that fails is
  logged and retried next time without holding up the rest.
- Approval requests gain an optional `project_id`; approval audit events carry it in metadata.
  They don't show in the project's Activity yet (their target is the item or import, not the
  project).
- A threshold rule ("over ₦5,000,000") applies to each change on its own, so several smaller
  changes each run at once. The help article says so; organizations that care keep "any amount".

## Alternatives considered
- **Approve every BoQ edit:** wording fixes would queue for the MD.
- **Flag changes after the fact instead of making them wait:** this doesn't meet 0035 or
  non-negotiable 12.
- **Let owners edit `original_budget` directly:** the figure the bank was shown would be lost.
