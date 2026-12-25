# 0070 · AI is a permission module whose only action is View

- **Date:** 2026-12-24
- **Status:** accepted by the owner, 25 Dec 2026 (Ask brick 1 plan, §10). Builds on 0010, 0016, 0024, 0060 and 0069.

## Context
Ask ([spec](../specs/ask-vento.md), decision 0069) must be given to some people and kept from others: owners, admins, project managers and finance by default, never sales agents. The `ai.ask` feature decides whether an organization has Ask (Vento switches it on); it can't say who in the organization may use it. Roles are made of modules and actions (`view`, `create`, `edit`, `delete`, `export`, `approve`), stored in the `permission_module` Postgres enum shared by `role_permissions` and `approval_rules`. Ask only reads, so creating, editing, exporting or approving "AI" means nothing.

## Decision
- **`ai` is added** to the `permission_module` enum before `settings`, in its own committed migration (as 0088 did for Accounting), to `PERMISSION_MODULES` and to `MODULE_LABELS` ("AI").
- **Its only action is View**, shown on the role page as **Ask**. `MODULE_ACTIONS` (shared) lists the actions a module offers; for `ai` it is `['view']`. The role page shows only that cell, and the server refuses any other action in it ("AI only has Ask.") when a role is saved.
- **Defaults:** Owner, Admin, Project manager and Finance have AI View; Sales, Land & legal, HR, Facility and Viewer don't. Existing organizations get it by a backfill that bumps each changed role's version and writes a `role.updated` audit row by System.
- AI View needs no two-step (it reads only, and every read is the page's own read with its own permission).
- Later AI features that need their own say add actions or modules in a new decision; until then AI View is "may use Ask".

## Consequences
- Who may ask is part of the role, with the usual audit, approval rules on role changes and grant ceiling.
- Every `Record<PermissionModule, …>` gains an `ai` entry (labels, role grid lines), and the sidebar registry treats `ai` as Accounting: not an area of its own.
- A module with fewer actions is now possible; the role grid and any role-editing path must read `MODULE_ACTIONS`.

## Alternatives considered
- Reuse `analytics` View: Finance-only by default and conflates reports with AI.
- An `ask` action on every module: an empty column everywhere and a seventh action for one feature.
- The feature flag alone: can't keep Ask from agents in an organization that has it.
