import { z } from 'zod'
import { forFeature } from '../common/errors'
import { id, paginated } from '../common/schemas'
import {
  addBoqItemInput,
  addRateInput,
  baselineBudgetInput,
  boqAddOutput,
  boqItemRow,
  boqListOutput,
  boqRemoveOutput,
  boqWriteOutput,
  budgetInput,
  budgetView,
  createMaterialInput,
  listBoqInput,
  listMaterialsInput,
  listRatesInput,
  materialDetail,
  materialOption,
  materialOptionsInput,
  materialRow,
  rateRow,
  removeBoqItemInput,
  supersedeBudgetInput,
  updateBoqItemInput,
  updateMaterialInput,
  withdrawRateInput,
} from './costs-schema'

// Material rates, the BoQ and budget vs actual (plan §5, slice 3). Every procedure is gated on
// `projects.costs` (unavailable → NOT_FOUND). Materials and rates are organization-wide; figures
// from projects (BoQ rate, effect) come only from projects in the viewer's scope. The BoQ and
// budget go through projectScope: an item or project outside it is NOT_FOUND.
const costs = forFeature('projects.costs')
const byId = z.strictObject({ id })

export const projectMaterialsContract = {
  /** projects.view. Archived only with `archived: true`. */
  list: costs.input(listMaterialsInput).output(paginated(materialRow)),
  /** projects.view. */
  get: costs.input(byId).output(materialDetail),
  /** projects.view. Non-archived, by name; `unit` narrows to one unit (the item sheet). */
  options: costs.input(materialOptionsInput).output(paginated(materialOption)),
  /** projects.create. CONFLICT `name_taken`. */
  create: costs.input(createMaterialInput).output(materialDetail),
  /** projects.edit. CONFLICT `stale`, `name_taken`, `unit_in_use`, `material_archived`. */
  update: costs.input(updateMaterialInput).output(materialDetail),
  /** projects.delete. Idempotent (Undo). */
  archive: costs.input(byId).output(materialDetail),
  /** projects.delete. Idempotent. CONFLICT `name_taken`. */
  restore: costs.input(byId).output(materialDetail),
}

export const projectRatesContract = {
  /** projects.view. Newest first, withdrawn ones included. */
  list: costs.input(listRatesInput).output(paginated(rateRow)),
  /**
   * projects.create. A quote with a supplier, else "Entered". CONFLICT `material_archived`;
   * BAD_REQUEST `future_date`, `rate_positive`.
   */
  add: costs.input(addRateInput).output(rateRow),
  /** projects.edit. Idempotent. CONFLICT `rate_from_po` (slice 4). */
  withdraw: costs.input(withdrawRateInput).output(rateRow),
  /** projects.edit. Idempotent (Undo). */
  restore: costs.input(byId).output(rateRow),
}

export const projectBoqContract = {
  /** projects.view. A page of items (phase order, then position) with the whole BoQ's summary. */
  list: costs.input(listBoqInput).output(boqListOutput),
  /** projects.view. One item by id, on any page or phase (a shared link, Check the latest). */
  getItem: costs.input(byId).output(boqItemRow),
  /**
   * projects.create. NOT_FOUND for a phase, area or material outside the project; CONFLICT
   * `project_archived`, `entity_archived`, `unit_mismatch`, `material_archived`,
   * `too_many_items`; BAD_REQUEST `amount_too_large`.
   *
   * Decision 0038: on a project whose original budget is kept, adds, removals and edits of
   * quantity, unit, rate or phase go through `projects.boq.change`. When a rule applies, nothing
   * changes yet and `waiting` says who decides (BAD_REQUEST `reason_required` without a reason;
   * CONFLICT `approval_pending` for a retried `changeId` still waiting, `no_approver`,
   * `too_many_waiting` at 50 of the caller's changes waiting on the project). A retried
   * `changeId` that already ran answers with its item. Wording-only edits and projects without
   * one run at once (`waiting: null`). TOO_MANY_REQUESTS past 30 BoQ changes a minute.
   */
  addItem: costs.input(addBoqItemInput).output(boqAddOutput),
  /**
   * projects.edit. As addItem, plus CONFLICT `stale` (changedByName) and
   * `waiting_for_approval` (a change to this item already waits; any edit is refused; its
   * `requestId` only for the request's maker).
   */
  updateItem: costs.input(updateBoqItemInput).output(boqWriteOutput),
  /**
   * projects.edit. `removed` is what Undo sends back to addItem (null while it waits). CONFLICT
   * `stale`, `waiting_for_approval`.
   */
  removeItem: costs.input(removeBoqItemInput).output(boqRemoveOutput),
}

export const projectBudgetContract = {
  /** projects.view. Budget, original, committed, actual and remaining per phase and in total. */
  get: costs.input(budgetInput).output(budgetView),
  /**
   * projects.edit. Keep as original budget. CONFLICT `already_baselined`, `not_started`,
   * `empty_boq`, `stale` (the total moved since the page loaded), `project_archived`.
   */
  baseline: costs.input(baselineBudgetInput).output(budgetView),
  /**
   * projects.edit and an owner (decision 0038). The BoQ as it is now becomes a new version of
   * the original budget, with the reason; the old one stays in `baselines`, and every other
   * active owner is emailed. CONFLICT `not_baselined`, `stale` (the total or any phase's budget
   * moved since the dialog opened: send `expectedPhases` as shown), `nothing_to_supersede`
   * (every phase equals its original), `empty_boq`, `project_archived`; FORBIDDEN `owner_only`.
   */
  supersede: costs.input(supersedeBudgetInput).output(budgetView),
}
