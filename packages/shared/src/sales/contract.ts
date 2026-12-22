import { z } from 'zod'
import { forFeature } from '../common/errors'
import { id, paginated } from '../common/schemas'
import {
  planTemplatesContract,
  schedulesContract,
  subscriptionReceiptsContract,
} from '../payments/contract'
import { subscriptionActivityEvent, subscriptionActivityInput } from './activity-schema'
import {
  addContractInput,
  allocateInput,
  contractLinkInput,
  contractVersion,
  listContractsInput,
  reissueAllocationInput,
  removeContractInput,
} from './allocation-schema'
import {
  applicationForm,
  applicationFormInput,
  applicationFormPdfInput,
  applicationFormPreview,
  previewApplicationFormInput,
  saveApplicationFormInput,
} from './application-form-schema'
import {
  acceptApplicationInput,
  acceptApplicationOutput,
  applicationById,
  applicationDetail,
  applicationList,
  applicationRow,
  applicationScanLink,
  applicationScanLinkInput,
  applicationsForBuyer,
  applicationsForBuyerInput,
  applicationsToReviewCount,
  applicationsToReviewCountInput,
  blankApplicationPdfInput,
  declineApplicationInput,
  listApplicationsInput,
  sendApplicationInput,
  sendApplicationOutput,
} from './applications-schema'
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
  contactHistory,
  contactHistoryInput,
  logCallInput,
  removeCallNoteInput,
  salesCall,
} from './calls-schema'
import { endQuote, endQuoteInput, endSubscriptionInput } from './ending-schema'
import {
  flagKycInput,
  kycByContact,
  kycDetail,
  kycFileLinkInput,
  kycFileLinkOutput,
  saveKycInput,
  verifyKycInput,
} from './kyc-schema'
import { listOverdueInput, overdueList } from './overdue-schema'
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
import { salesRegisterImportContract } from './register-import-contract'
import {
  previewRemindersInput,
  reminderPreview,
  sendRemindersInput,
  sendRemindersOutput,
} from './reminders-schema'
import {
  requestRescheduleInput,
  rescheduleHistory,
  rescheduleHistoryInput,
  rescheduleRequestView,
  rescheduleRequestViewInput,
  rescheduleStart,
  startRescheduleInput,
} from './reschedule-schema'
import {
  createReservationInput,
  extendReservationInput,
  reservationById,
  reservationView,
} from './reservations-schema'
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
import {
  allocateOutput,
  createSubscriptionInput,
  createSubscriptionOutput,
  emailLetterInput,
  emailLetterOutput,
  endSubscriptionOutput,
  extendOfferInput,
  letterLinkInput,
  letterLinkOutput,
  letterTerms,
  letterTermsInput,
  listSubscriptionsInput,
  requestRescheduleOutput,
  saveLetterTermsInput,
  subscriptionDetail,
  subscriptionDraft,
  subscriptionDraftInput,
  subscriptionList,
} from './subscriptions-schema'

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

// Slice 3 (plan §5): reserve and subscribe. Reservations and subscriptions reach scope through
// the unit's project (projectScope) and, for subscriptions, their company (entityScope): one
// outside it is NOT_FOUND. The unit row is the serialisation point: two agents at once get
// `unit_taken` for the second.
export const salesReservationsContract = {
  /**
   * sales.create. Holds the unit for the buyer for the organization's hold. CONFLICT `unit_taken`,
   * `unit_reserved`, `already_sold`, `sales_blocked`, `no_land_linked`, `no_price`,
   * `project_closed`, `buyer_archived`, `possible_duplicate` (quick-add).
   */
  create: sales.input(createReservationInput).output(reservationView),
  /** sales.edit. Once, by up to one hold. CONFLICT `already_extended`, `reservation_ended`, `stale`. */
  extend: sales.input(extendReservationInput).output(reservationView),
  /** sales.edit. Idempotent; Undo is undoRelease. CONFLICT `reservation_ended`. */
  release: sales.input(reservationById).output(reservationView),
  /** sales.edit. Within 15 minutes, before its end time, while the unit is free. CONFLICT `undo_too_late`. */
  undoRelease: sales.input(reservationById).output(reservationView),
}

export const salesSubscriptionsContract = {
  /** sales.create. One read for the New subscription flow (price, charges, plans, buyer, rates). */
  draft: sales.input(subscriptionDraftInput).output(subscriptionDraft),
  /**
   * sales.create. Within the discount limit: created at once (offered, schedule, letter); above
   * it: a request waits and the unit is held. CONFLICT `unit_taken`, `unit_reserved`,
   * `prices_changed` (with `newListPrice`), `plan_changed`, `template_retired`, `sales_blocked`,
   * `no_land_linked`, `project_closed`, `buyer_archived`, `discount_pending`, `already_sold`;
   * BAD_REQUEST `schedule_invalid`, `fx_needed`, `discount_above_list`, `reason_required`.
   */
  create: sales.input(createSubscriptionInput).output(createSubscriptionOutput),
  /** sales.view. Company and project limits apply; `entityId` narrows within them. */
  list: sales.input(listSubscriptionsInput).output(subscriptionList),
  /** sales.view. */
  get: sales.input(byId).output(subscriptionDetail),
  /**
   * sales.edit. Moves the offer and the deposit's due date (payments) and issues the letter's next
   * version. CONFLICT `not_offered`, `extend_past_first_instalment`, `stale`; BAD_REQUEST
   * `extend_too_far`, `date_in_past`.
   */
  extendOffer: sales.input(extendOfferInput).output(subscriptionDetail),
  /**
   * sales.view. A 5-minute link to the letter of `kind` (the current version unless asked).
   * NOT_FOUND for a kind the sale doesn't have; CONFLICT `pdf_failed`, `terms_placeholder` (share).
   */
  letterLink: sales.input(letterLinkInput).output(letterLinkOutput),
  /**
   * sales.create. Emails the current letter of `kind` to the buyer only. CONFLICT `no_email`,
   * `letter_void`, `terms_placeholder`.
   */
  emailLetter: sales.input(emailLetterInput).output(emailLetterOutput),
  /**
   * Slice 6, sales.edit. One transaction: allocation letter AL-0001 v1, the allocation and the
   * unit `allocated`; emailed after commit. CONFLICT `stale`, `not_sold`, `already_allocated`,
   * `below_threshold`, `held_cash`, `kyc_not_satisfied`, `overdue`, `sales_blocked`,
   * `terms_placeholder`, `project_archived`.
   */
  allocate: sales.input(allocateInput).output(allocateOutput),
  /**
   * Slice 6, sales.edit. The allocation letter's next version (same AL number, today's figures);
   * the allocation is unchanged. CONFLICT `stale`, `not_allocated`, `import_allocation`,
   * `terms_placeholder`, `letter_void`.
   */
  reissueAllocation: sales.input(reissueAllocationInput).output(allocateOutput),
  /**
   * Slice 7, sales.view. What ending as `kind` would do: received, the refund quote, blockers
   * (`not_endable`, `fully_paid`, `not_overdue`, `cash_held`, `reversal_waiting`, `end_waiting`) and the
   * effects. BAD_REQUEST `effective_on`.
   */
  endQuote: sales.input(endQuoteInput).output(endQuote),
  /**
   * Slice 7, sales.edit. Nothing received: ends at once. Money received: through
   * `sales.subscription.end` (Finance, then Owner). CONFLICT `stale`, `not_endable`, `fully_paid`,
   * `not_overdue`, `cash_held`, `reversal_waiting`, `end_waiting`, `money_received`, `no_rule`,
   * `no_approver`; BAD_REQUEST `effective_on`, `kept_over_received`.
   */
  end: sales.input(endSubscriptionInput).output(endSubscriptionOutput),
  /**
   * Slice 8, sales.view. The sale's audit events, newest first (requests asked and approved for an
   * ending or a reschedule fold into the module's own lines). NOT_FOUND outside scope.
   */
  activity: sales.input(subscriptionActivityInput).output(paginated(subscriptionActivityEvent)),
  /** Payments slice 2: the subscription's receipts and a link to each PDF (sales.view). */
  ...subscriptionReceiptsContract,
}

export const salesLetterTermsContract = {
  /** sales.view. The project's terms, or the placeholder. NOT_FOUND (project). */
  get: sales.input(letterTermsInput).output(letterTerms),
  /** sales.view + documents.edit. CONFLICT `stale`, `project_archived`, `entity_archived`. */
  save: sales.input(saveLetterTermsInput).output(letterTerms),
}

// Slice 4 (plan §5): the buyer application form, on its own flag (spec question 17): every
// procedure answers NOT_FOUND while `sales.applications` isn't available. Applications belong to
// the project's company and reach scope through it and the project (entity and project limits);
// one outside it is NOT_FOUND. The public form (`/apply/<token>`) is the API's own route, not here.
const applications = forFeature('sales.applications')

export const salesApplicationsContract = {
  /**
   * sales.create. A single-use link for 14 days, returned once. CONFLICT `project_archived`,
   * `entity_archived`, `too_many_open_links` (500 open in the organization, or 100 sent by this
   * person); BAD_REQUEST `interest_invalid`. NOT_FOUND (project, unit, type, or a plan not
   * offered on this project).
   */
  send: applications.input(sendApplicationInput).output(sendApplicationOutput),
  /**
   * sales.create. A new link with the same details, from a live, expired or withdrawn link (a
   * live one is withdrawn as `replaced`). CONFLICT `not_sent` once it's been used, replaced,
   * locked after 10 refused submits or erased; `project_archived`, `entity_archived`,
   * `too_many_open_links`.
   */
  resend: applications.input(applicationById).output(sendApplicationOutput),
  /** sales.create. The link stops working at once. CONFLICT `not_sent`. */
  withdraw: applications.input(applicationById).output(applicationRow),
  /** sales.view. Company and project limits apply; `entityId` narrows within them. */
  list: applications.input(listApplicationsInput).output(applicationList),
  /**
   * sales.view. The Applications tab's badge: what the To review chip would count, in the same
   * company and project scope, without reading any applicant.
   */
  toReviewCount: applications
    .input(applicationsToReviewCountInput)
    .output(applicationsToReviewCount),
  /** sales.view; the KYC part needs compliance.view (else `kycHidden`). */
  get: applications.input(applicationById).output(applicationDetail),
  /**
   * sales.edit. *Asked us to stop* erases the personal data and files at once (owner, question 5),
   * with every earlier link it replaced; for an applicant who declared public office it needs
   * Compliance edit too (FORBIDDEN `compliance_needed`). CONFLICT `not_submitted`, `stale`.
   */
  decline: applications.input(declineApplicationInput).output(applicationDetail),
  /**
   * sales.create, and compliance.edit (FORBIDDEN `compliance_needed`): the applicant becomes a
   * buyer (new, or the contact named) with KYC pending and the accepter as its maker; no unit is
   * reserved. CONFLICT `not_submitted`, `stale`, `id_number_taken`, `possible_duplicate`,
   * `rc_number_taken`, `buyer_archived`, `kind_mismatch`; BAD_REQUEST `time_zone_needed`.
   * NOT_FOUND (a contact outside the caller's buyers).
   */
  accept: applications.input(acceptApplicationInput).output(acceptApplicationOutput),
  /**
   * sales.view and compliance.edit. A 5-minute download (attachment only) of a scan still held
   * for review. NOT_FOUND once released (accepted) or erased.
   */
  scanLink: applications.input(applicationScanLinkInput).output(applicationScanLink),
  /** sales.view. "From their application" on the buyer page: accepted applications in scope. */
  forBuyer: applications.input(applicationsForBuyerInput).output(applicationsForBuyer),
  /** sales.create. The blank form of the project's company, drawn now. CONFLICT `pdf_failed`. */
  blankPdf: applications.input(blankApplicationPdfInput).output(z.file()),
}

export const salesApplicationFormContract = {
  /** sales.view. The company's options, or the defaults. NOT_FOUND (company outside access). */
  get: applications.input(applicationFormInput).output(applicationForm),
  /** sales.view and documents.edit with that company and no project limit. CONFLICT `stale`. */
  save: applications.input(saveApplicationFormInput).output(applicationForm),
  /**
   * The public page's HTML, for a sandboxed iframe: the saved form with sales.view (company in
   * reach), a draft with documents.edit as well (FORBIDDEN `permission`).
   */
  preview: applications.input(previewApplicationFormInput).output(applicationFormPreview),
  /**
   * The blank PDF: the saved form with sales.view (company in reach), a draft with documents.edit
   * as well (FORBIDDEN `permission`). CONFLICT `pdf_failed`.
   */
  pdf: applications.input(applicationFormPdfInput).output(z.file()),
}

/**
 * Slice 6: the signed contract of sale, one per subscription with versions (question 8). Every
 * procedure is NOT_FOUND outside the sale's company and project limits.
 */
export const salesContractsContract = {
  /**
   * sales.view and compliance.view (NOT_FOUND without it). Newest first; removed versions only
   * for sales.delete, marked.
   */
  list: sales.input(listContractsInput).output(z.array(contractVersion)),
  /**
   * sales.edit. The caller's finished `sales_contract` upload becomes the next version. CONFLICT
   * `sale_ended`, `too_many_versions`; BAD_REQUEST `file_unavailable`, `signed_on_future`,
   * `signed_on_before_sale`.
   */
  add: sales.input(addContractInput).output(contractVersion),
  /**
   * sales.view and compliance.view. A 5-minute download link, never inline (audited). NOT_FOUND
   * without Compliance view, or for a removed version unless sales.delete.
   */
  link: sales.input(contractLinkInput).output(letterLinkOutput),
  /** sales.delete. Hides a wrong upload with a reason (kept, never deleted). CONFLICT `already_removed`. */
  remove: sales.input(removeContractInput).output(contractVersion),
}

/**
 * Slice 7: Overdue buyers, from payments' ageing (decision 0042). Only active sales age; company
 * and project limits apply, and `entityId` / `projectId` narrow within them (outside: empty).
 */
export const salesOverdueContract = {
  /** sales.view, 120 a minute. Paginated rows with the filtered set's totals; empty without `finance`. */
  list: sales.input(listOverdueInput).output(overdueList),
}

/**
 * Slice 7: calls with the buyer about one sale, append-only. NOT_FOUND outside the sale's company
 * and project limits.
 */
export const salesCallsContract = {
  /**
   * sales.create, 30 a minute. CONFLICT `sale_ended` (cancelled, defaulted or lapsed),
   * `sale_not_live` (paid in full); BAD_REQUEST `promise_date` (the date moved out of the window,
   * e.g. past midnight).
   */
  log: sales.input(logCallInput).output(salesCall),
  /**
   * sales.view, 120 a minute. The newest 10 calls and reminders, merged, and the promise; notes
   * only for Sales create or edit.
   */
  history: sales.input(contactHistoryInput).output(contactHistory),
  /**
   * Sales edit or Compliance edit. Erases a call's note for good (NDPA); the call stays.
   * Idempotent. NOT_FOUND outside the sale's company and project limits.
   */
  removeNote: sales.input(removeCallNoteInput).output(salesCall),
}

/**
 * Slice 7: **Send reminder** (payments' words and record, so it rides `finance`). Sales edit,
 * within the sales' company and project limits: any id outside them is NOT_FOUND for the whole
 * call. Up to 50 sales (BAD_REQUEST beyond).
 */
const finance = forFeature('finance')
export const salesRemindersContract = {
  /** sales.edit, 30 a minute. Each buyer's email exactly as it would go, or why it's skipped. */
  preview: finance.input(previewRemindersInput).output(reminderPreview),
  /**
   * sales.edit, 30 a minute. Records each reminder, then emails after commit. Idempotent on
   * `requestKey`. Skips `no_email`, `reminded_today`, `not_overdue_or_due`.
   */
  send: finance.input(sendRemindersInput).output(sendRemindersOutput),
}

/**
 * Slice 8: **Reschedule plan** (J-SAL-05, decisions 0053 and 0054). Rides `finance`, as the
 * schedule and its money do: NOT_FOUND without it. Every id goes through the sale's company and
 * project limits (NOT_FOUND outside them).
 */
export const salesReschedulesContract = {
  /**
   * sales.edit, 60 a minute. The sheet: the live rows with what's paid, defaults, blockers
   * (`not_active`, `nothing_left`, `only_charges_left`, `deposit_unpaid`, `cash_held`,
   * `reversal_waiting`, `end_waiting`, `reschedule_waiting`), and with `again` an ended request's
   * inputs (NOT_FOUND when it isn't this sale's, or is still waiting).
   */
  start: finance.input(startRescheduleInput).output(rescheduleStart),
  /**
   * sales.edit, 20 a minute. Rebuilds the schedule from the stored rows and sends it for approval
   * (`sales.schedule.reschedule`); nothing changes until the last approval. CONFLICT `stale`, each
   * blocker's reason, `approval_pending`, `schedule_changed`, `money_mismatch`, `no_rule`,
   * `no_approver`; BAD_REQUEST `months`, `next_due_on`, `too_small`, `reason_required`.
   */
  request: finance.input(requestRescheduleInput).output(requestRescheduleOutput),
  /** Sales view or Finance view. *Earlier schedules*, newest first. */
  history: finance.input(rescheduleHistoryInput).output(rescheduleHistory),
  /**
   * Sales view or Finance view. A reschedule request's frozen *Now* and *New* rows. NOT_FOUND for
   * another action's request or a sale outside scope.
   */
  requestView: finance.input(rescheduleRequestViewInput).output(rescheduleRequestView),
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
  /** Slice 3: reservations, subscriptions and letter terms. */
  reservations: salesReservationsContract,
  subscriptions: salesSubscriptionsContract,
  letterTerms: salesLetterTermsContract,
  /** Slice 4: the buyer application form and each company's form options. */
  applications: salesApplicationsContract,
  applicationForm: salesApplicationFormContract,
  /** Slice 5: import existing sales from a sales register (decision 0048). */
  registerImport: salesRegisterImportContract,
  /** Slice 6: signed contracts of sale. */
  contracts: salesContractsContract,
  /** Slice 7: Overdue buyers and calls. */
  overdue: salesOverdueContract,
  calls: salesCallsContract,
  reminders: salesRemindersContract,
  /** Slice 8: reschedule a payment plan. */
  reschedules: salesReschedulesContract,
  /** sales.view. The *Units available* tile and *Availability* panel; scope-limited. */
  home: sales.input(salesHomeInput).output(salesHome),
}
