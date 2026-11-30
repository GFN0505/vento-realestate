# 0030 · Project limits narrow company limits; the project filter is a view filter

- **Date:** 2026-11-30
- **Status:** accepted (owner, 30 Nov 2026: Projects & site slice 1 plan, spec question 7). Slice 1 routes every Projects query through `projectScope`. Built in Projects & site slice 2: one kind of limit at a time on screen and in the API; effective limits in `access/effective-limits.ts`; project-limited members can't create projects.

## Context
Members can be limited to companies (entities); every module scopes by `entityScope`. Site
engineers work on one project inside a company that runs several (Halima: Victoria Gardens
Phase 2 only), so a company limit is too wide. The Projects brick also adds a project filter in
the top bar. Both touch access, and decision 0014 already says the company filter never grants
anything. We must fix how a project limit combines with company limits before the first
project-scoped data (the site diary) ships, so every Projects query is written once.

## Decision
- A member may be limited to chosen projects, beside or instead of companies. Empty = all.
  Stored like entity limits: `member_project_limits` and `invitation_project_limits`
  (organization-scoped, composite keys to `members`/`invitations` and `projects`).
- `loadMembership` reads both. When a project limit is set, the member's effective company
  limit becomes the companies of those projects, intersected with any explicit company limit:
  `entityIds = (E or all) ∩ companies(P)`. `MemberContext` gains `projectIds: string[] | null`.
  Nothing is cached; a change applies on the next request.
- In Projects, every query goes through one helper, `projectScope(ctx)` = organization ∧
  company scope ∧ (`projectIds` null or id ∈ `projectIds`). Rows outside are NOT_FOUND.
- Outside Projects, the project limit acts only through the derived company limit
  (`entityScope` unchanged): Halima sees Victoria Gardens Dev. Ltd's parcels if her role can
  view Land & title. Modules whose records belong to a project (Sales' units, later) may also
  apply `projectScope`; their specs decide.
- Organization-wide project data (vendors, material rates) is visible, with figures only from
  projects in scope.
- Granting: a granter can give only projects within their own `projectScope`, and a granter
  with a project limit can't give a company-only (wider) access. Archived projects can't be
  granted; a limit keeps an archived project id, which reads read-only.
- A member with any project limit is not "all companies" (`requireAllEntities` refuses).
- The project filter (`?project=<id>`, top bar) is a view filter like decision 0014: in the
  address, remembered per organization on the device, intersected with `projectScope` on the
  server, never an access input. With exactly one project in scope it is a fixed label.

## Consequences
- Every Projects procedure must use `projectScope`; the isolation and scope tests walk them.
- One more join in `loadMembership` (indexed), only for members with project limits.
- Team's access sheet and invitation get a project picker; Team's "Access" column names projects.
- Moving a project to another company (allowed before its first PO) can drop it from a limited
  member's effective companies; the intersection makes that safe (they lose it, never gain one).

## Alternatives considered
- Project limits checked only in Projects, company limits unchanged: Halima would see every
  company's parcels and, later, units of other projects in other modules.
- Projects as a kind of entity: breaks the rule that entities are registered companies (0003,
  0018) and the ledgers that belong to them.
- Project filter in the session or a header: the reasons in 0014.
