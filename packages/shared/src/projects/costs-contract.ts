import { z } from 'zod'
import { forFeature } from '../common/errors'
import { id, paginated } from '../common/schemas'
import {
  addBoqItemInput,
  addRateInput,
  baselineBudgetInput,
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
   */
  addItem: costs.input(addBoqItemInput).output(boqWriteOutput),
  /** projects.edit. As addItem, plus CONFLICT `stale` (changedByName). */
  updateItem: costs.input(updateBoqItemInput).output(boqWriteOutput),
  /** projects.edit. `removed` is what Undo sends back to addItem. CONFLICT `stale`. */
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
}
