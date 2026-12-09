import { z } from 'zod'
import { forFeature } from '../common/errors'
import { id, paginated } from '../common/schemas'
import { planTemplatesContract, schedulesContract } from '../payments/contract'
import {
  buyerList,
  buyerRow,
  contactActivityInput,
  contactDetail,
  contactRow,
  createBuyerInput,
  createBuyerOutput,
  listBuyersInput,
  listContactsInput,
  matchContactsInput,
  matchContactsOutput,
  updateBuyerInput,
} from './buyers-schema'
import {
  flagKycInput,
  kycByContact,
  kycDetail,
  kycFileLinkInput,
  kycFileLinkOutput,
  saveKycInput,
  verifyKycInput,
} from './kyc-schema'
import {
  combinedSheetInput,
  combinedSheetView,
  priceSheetHtml,
  priceSheetInput,
  priceSheetLinkInput,
  priceSheetLinkOutput,
  priceSheetView,
  restorePriceSheetLinkInput,
} from './price-sheet-schema'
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

// Slice 2 (plan §4–§5): contacts, buyers and KYC. Contacts and buyers are organization-wide
// (decision 0036); company limits reach buyers through their sales from slice 3 (buyerScope).
// KYC needs Compliance too: view for the masked details, edit to record, verify, flag and open
// scans (owner answer 2).

export const salesContactsContract = {
  /** sales.view. Everyone whose roles the viewer may see; a hidden role gives an empty list. */
  list: sales.input(listContactsInput).output(paginated(contactRow)),
  /** sales.view. NOT_FOUND also for a contact with no role the viewer may see. */
  get: sales.input(byId).output(contactDetail),
  /** sales.view. Its buyer (and visible vendor) events; KYC ones need compliance.view. */
  activity: sales.input(contactActivityInput).output(paginated(salesTimelineEvent)),
  /**
   * sales.create. The duplicate check across every contact, up to 5. TOO_MANY_REQUESTS past 60
   * a minute per person.
   */
  match: sales.input(matchContactsInput).output(matchContactsOutput),
}

export const salesBuyersContract = {
  /**
   * sales.view. Live buyers (or archived); ⌘K uses it with pageSize 5. BAD_REQUEST
   * `kyc_not_visible` for the KYC filter without compliance.view.
   */
  list: sales.input(listBuyersInput).output(buyerList),
  /**
   * sales.create. A new contact, or the buyer role on an existing one (blanks filled only).
   * CONFLICT `possible_duplicate` (with `matches`), `already_buyer`, `rc_number_taken`,
   * `name_taken`; BAD_REQUEST `time_zone_needed`, `phone_invalid`, `country_needed`.
   */
  create: sales.input(createBuyerInput).output(createBuyerOutput),
  /**
   * sales.edit. CONFLICT `stale` (changedByName), `shared_fields_locked`, `possible_duplicate`,
   * `buyer_archived`, `rc_number_taken`, `name_taken`; BAD_REQUEST `time_zone_needed`.
   */
  update: sales.input(updateBuyerInput).output(contactDetail),
  /** sales.delete. Idempotent (Undo). The KYC record stays. */
  archive: sales.input(byId).output(buyerRow),
  /** sales.delete. Idempotent. */
  restore: sales.input(byId).output(buyerRow),
}

export const salesKycContract = {
  /** sales.view + compliance.view. The masked details, documents and latest reviews. */
  get: sales.input(kycByContact).output(kycDetail),
  /**
   * sales.view + compliance.edit. Partial saves allowed. CONFLICT `stale`, `id_number_taken`,
   * `buyer_archived`, `shared_fields_locked`; BAD_REQUEST `id_number_invalid`,
   * `file_unavailable`, `id_number_needed`.
   */
  save: sales.input(saveKycInput).output(kycDetail),
  /**
   * sales.view + compliance.edit, not the maker or the sale's agent unless nobody else can.
   * CONFLICT `stale`, `kyc_incomplete`, `id_expired`, `source_of_funds_needed`,
   * `already_verified`; BAD_REQUEST `note_required`; FORBIDDEN `verifier_is_agent`,
   * `verifier_is_maker`.
   */
  verify: sales.input(verifyKycInput).output(kycDetail),
  /** sales.view + compliance.edit. CONFLICT `stale`, `kyc_not_collected`. */
  flag: sales.input(flagKycInput).output(kycDetail),
  /** sales.view + compliance.edit (owner answer 2). A 5-minute link, audited. NOT_FOUND. */
  fileLink: sales.input(kycFileLinkInput).output(kycFileLinkOutput),
}

// Slice 3 (plan §5): the availability and price sheet and its share link (decision 0044). Every
// procedure reaches scope through the project (projectScope): one outside it is NOT_FOUND.
export const salesPriceSheetContract = {
  /** sales.view. The summary, what was left out, and the live link. NOT_FOUND (project). */
  get: sales.input(priceSheetInput).output(priceSheetView),
  /** sales.view. The sheet as HTML for a sandboxed `srcdoc` preview. NOT_FOUND. */
  html: sales.input(priceSheetInput).output(priceSheetHtml),
  /**
   * sales.view. The PDF, drawn now and not stored; audited `sales.price_sheet.issued`. CONFLICT
   * `no_current_list`, `none_available`, `pdf_failed`.
   */
  pdf: sales.input(priceSheetInput).output(z.file()),
  /** sales.edit. CONFLICT `no_current_list`, `link_exists`, `project_archived`, `entity_archived`. */
  createLink: sales.input(priceSheetLinkInput).output(priceSheetLinkOutput),
  /** sales.edit. Turns off the live link at once. NOT_FOUND when there is none. */
  turnOffLink: sales.input(priceSheetLinkInput).output(priceSheetLinkOutput),
  /** sales.edit. Undo within 15 minutes, while no newer link exists. CONFLICT `undo_too_late`. */
  restoreLink: sales.input(restorePriceSheetLinkInput).output(priceSheetLinkOutput),
  /**
   * sales.view. The combined sheet's projects and those left out (no current list, nothing to sell). Only the
   * company's projects the member can see. NOT_FOUND (company, or a chosen project).
   */
  combined: sales.input(combinedSheetInput).output(combinedSheetView),
  /**
   * sales.view. The combined PDF (portrait, projects stacked), drawn now and not stored; one project left is the
   * single-project sheet. Audited. CONFLICT `no_current_list` (none left), `pdf_failed`.
   */
  combinedPdf: sales.input(combinedSheetInput).output(z.file()),
}

export const salesContract = {
  contacts: salesContactsContract,
  buyers: salesBuyersContract,
  kyc: salesKycContract,
  unitTypes: salesUnitTypesContract,
  units: salesUnitsContract,
  priceLists: salesPriceListsContract,
  settings: salesSettingsContract,
  /** Payments slice 1: payment plan templates (Settings → Payment plans). */
  planTemplates: planTemplatesContract,
  /** Payments slice 1: the schedule a plan gives, worked out on the server too. */
  schedules: schedulesContract,
  /** Slice 3: the availability and price sheet. */
  priceSheet: salesPriceSheetContract,
  /** sales.view. The *Units available* tile and *Availability* panel; scope-limited. */
  home: sales.input(salesHomeInput).output(salesHome),
}
