import { z } from 'zod'
import { forFeature } from '../common/errors'
import { id, paginated } from '../common/schemas'
import {
  cancelPoInput,
  cancelRequestInput,
  closePoInput,
  createPoInput,
  createRequestInput,
  listPosInput,
  listRequestsInput,
  pdfLinkInput,
  pdfLinkOutput,
  poDetail,
  poRow,
  poSendOutput,
  poSuggestOutput,
  requestCreated,
  requestRow,
  sendPoInput,
  suggestPoInput,
  updatePoInput,
} from './procurement-schema'

// Material requests and purchase orders (slice 4 PR 4, plan §5, §6). Gated on
// `projects.procurement` (which needs `projects.costs`; unavailable → NOT_FOUND). Every record
// reaches scope through its project (projectScope): outside it, NOT_FOUND.
const procurement = forFeature('projects.procurement')
const byId = z.strictObject({ id })

export const projectRequestsContract = {
  /** projects.view. Open first (by needed-by), then the rest newest first. */
  list: procurement.input(listRequestsInput).output(paginated(requestRow)),
  /** projects.view. */
  get: procurement.input(byId).output(requestRow),
  /**
   * projects.create. No approval (spec question 8). BAD_REQUEST `needed_by_past`; CONFLICT
   * `project_archived`, `entity_archived`, `unit_mismatch`.
   */
  create: procurement.input(createRequestInput).output(requestCreated),
  /**
   * projects.create for one's own request, else projects.edit (FORBIDDEN). CONFLICT
   * `request_ordered` ("MR-0012 is on PO-0007. Cancel the PO first."), `request_cancelled`.
   */
  cancel: procurement.input(cancelRequestInput).output(requestRow),
}

export const projectPoContract = {
  /** projects.view. Newest first. */
  list: procurement.input(listPosInput).output(paginated(poRow)),
  /** projects.view. */
  get: procurement.input(byId).output(poDetail),
  /** projects.view. Rate pre-fill (vendor → library → BoQ) and the vendor picker's order. */
  suggest: procurement.input(suggestPoInput).output(poSuggestOutput),
  /**
   * projects.create. A draft with its number. CONFLICT `registration_expired`, `vendor_archived`,
   * `project_archived`, `entity_archived`, `unit_mismatch`, `request_line_taken`,
   * `phase_mismatch`, `vat_rule_missing`; BAD_REQUEST `deliver_by_past`.
   */
  create: procurement.input(createPoInput).output(poDetail),
  /** projects.create. A draft not waiting. CONFLICT as create, plus `stale`, `not_draft`, `waiting_for_approval`. */
  update: procurement.input(updatePoInput).output(poDetail),
  /**
   * projects.edit. Issues it at once, or sends it for approval (`projects.po.approve`). CONFLICT
   * as update, plus the engine's `no_approver` and `already_pending`; BAD_REQUEST `reason_required`.
   */
  send: procurement.input(sendPoInput).output(poSendOutput),
  /** projects.edit. Approved or partly received only; releases what's committed. CONFLICT `po_not_open`. */
  close: procurement.input(closePoInput).output(poDetail),
  /**
   * projects.edit. A draft (its waiting request too) or an approved PO with nothing received.
   * CONFLICT `po_partly_received`, `po_not_open`.
   */
  cancel: procurement.input(cancelPoInput).output(poDetail),
  /**
   * projects.view. A 5-minute link to the issued PO's PDF (decision 0037): made and stored on the
   * first call, audited. CONFLICT `po_not_issued`.
   */
  pdfLink: procurement.input(pdfLinkInput).output(pdfLinkOutput),
}
