import { z } from 'zod'
import { forFeature } from '../common/errors'
import { id, paginated } from '../common/schemas'
import {
  createPriceListInput,
  createUnitTypeInput,
  listPriceListsInput,
  listUnitsInput,
  listUnitTypesInput,
  priceListDetail,
  priceListRow,
  priceListSendOutput,
  priceOverview,
  salesHome,
  salesHomeInput,
  salesSettings,
  salesTimelineEvent,
  sendPriceListInput,
  setReleasedInput,
  setReleasedOutput,
  unitActivityInput,
  unitDetail,
  unitGrid,
  unitGridInput,
  unitList,
  unitRow,
  unitRunCreated,
  unitRunInput,
  unitRunPreview,
  unitType,
  updatePriceListInput,
  updateSalesSettingsInput,
  updateUnitInput,
  updateUnitTypeInput,
} from './schema'

// Sales & CRM, slice 1 (plan §4–§5). Every procedure is gated on `sales` (unavailable →
// NOT_FOUND), then checks its permission. Units, types and lists reach scope through their
// project (projectScope, decision 0030): one outside it is NOT_FOUND, whatever the id.
const sales = forFeature('sales')
const byId = z.strictObject({ id })

export const salesUnitTypesContract = {
  /** sales.view. A project's types A–Z with their live unit counts. NOT_FOUND (project). */
  list: sales.input(listUnitTypesInput).output(paginated(unitType)),
  /**
   * sales.create. CONFLICT `type_name_taken`, `project_archived`, `entity_archived`;
   * BAD_REQUEST `too_many_types`.
   */
  create: sales.input(createUnitTypeInput).output(unitType),
  /** sales.edit. A new size doesn't change existing units. CONFLICT `type_name_taken`. */
  update: sales.input(updateUnitTypeInput).output(unitType),
  /** sales.edit. Only while no unit and no price uses it. CONFLICT `type_in_use`. */
  remove: sales.input(byId).output(z.void()),
}

export const salesUnitsContract = {
  /**
   * sales.create. What a run would add, nothing written. BAD_REQUEST `range_invalid`,
   * `too_many_units`, `duplicate_in_run`; CONFLICT `type_name_taken`.
   */
  preview: sales.input(unitRunInput).output(unitRunPreview),
  /**
   * sales.create. One transaction: new types, new blocks (a project change) and the units as
   * `available`; numbers that exist are skipped. As preview, plus CONFLICT `project_archived`,
   * `entity_archived`, BAD_REQUEST `too_many_areas`, `too_many_types`.
   */
  bulkCreate: sales.input(unitRunInput).output(unitRunCreated),
  /** sales.view. One project's units by block, with its types, counts, block and current list. */
  grid: sales.input(unitGridInput).output(unitGrid),
  /** sales.view. Units in view (⌘K searches it too); ids outside scope give an empty list. */
  list: sales.input(listUnitsInput).output(unitList),
  /** sales.view. */
  get: sales.input(byId).output(unitDetail),
  /**
   * sales.edit. Notes always; number, block, type and size only while unsold. CONFLICT `stale`,
   * `number_taken`, `has_sale`, `project_archived`, `entity_archived`.
   */
  update: sales.input(updateUnitInput).output(unitDetail),
  /**
   * sales.edit. Release for sale / Hold back (Undo is the inverse call), units of one project.
   * NOT_FOUND when any id is outside scope (nothing changes); BAD_REQUEST `mixed_projects`.
   */
  setReleased: sales.input(setReleasedInput).output(setReleasedOutput),
  /** sales.delete. Idempotent. CONFLICT `has_sale`. */
  archive: sales.input(byId).output(unitRow),
  /** sales.delete. Idempotent. CONFLICT `number_taken`. */
  restore: sales.input(byId).output(unitRow),
  /** sales.view. The unit's audit events, newest first. */
  activity: sales.input(unitActivityInput).output(paginated(salesTimelineEvent)),
}

export const salesPriceListsContract = {
  /** sales.view. Drafts first, then by effective date, newest first. NOT_FOUND (project). */
  list: sales.input(listPriceListsInput).output(paginated(priceListRow)),
  /** sales.view. The price matrix: types × lists. NOT_FOUND (project). */
  overview: sales.input(z.strictObject({ projectId: id })).output(priceOverview),
  /** sales.view. */
  get: sales.input(byId).output(priceListDetail),
  /**
   * sales.edit. A draft. CONFLICT `draft_exists`, `date_taken`, `project_archived`,
   * `entity_archived`; BAD_REQUEST `past_date`.
   */
  create: sales.input(createPriceListInput).output(priceListDetail),
  /**
   * sales.edit. A draft not waiting, replaced whole. CONFLICT `stale`, `waiting_for_approval`,
   * `prices_locked`, `date_taken`; BAD_REQUEST `past_date`.
   */
  update: sales.input(updatePriceListInput).output(priceListDetail),
  /** sales.edit. A draft not waiting. CONFLICT `waiting_for_approval`, `prices_locked`. */
  remove: sales.input(byId).output(z.void()),
  /**
   * sales.edit. Approves it at once, or sends it for approval (`sales.price_list.approve`).
   * CONFLICT `stale`, `waiting_for_approval`, `date_taken`, `prices_locked` and the engine's
   * `no_approver`; BAD_REQUEST `past_date`, `no_prices`, `reason_required`.
   */
  send: sales.input(sendPriceListInput).output(priceListSendOutput),
}

export const salesSettingsContract = {
  /** sales.view. The defaults until someone saves. */
  get: sales.input(z.strictObject({})).output(salesSettings),
  /** settings.edit with every company. CONFLICT `stale`. */
  update: sales.input(updateSalesSettingsInput).output(salesSettings),
}

export const salesContract = {
  unitTypes: salesUnitTypesContract,
  units: salesUnitsContract,
  priceLists: salesPriceListsContract,
  settings: salesSettingsContract,
  /** sales.view. The *Units available* tile and *Availability* panel; scope-limited. */
  home: sales.input(salesHomeInput).output(salesHome),
}
