import { z } from 'zod'
import { forFeature } from '../common/errors'
import { id, paginated } from '../common/schemas'
import {
  addRegistrationInput,
  certificateLinkInput,
  certificateLinkOutput,
  createVendorInput,
  listVendorsInput,
  removeRegistrationInput,
  updateVendorInput,
  vendorDetail,
  vendorOption,
  vendorOptionsInput,
  vendorRow,
} from './vendors-schema'

// Vendors and contractors (slice 4 PR 2, plan §5, §6). Gated on `projects.procurement` (which
// needs `projects.costs`; unavailable → NOT_FOUND). Vendors are organization-wide: every member
// with Projects view sees them, while scorecards and open POs count only projects in the
// viewer's scope. Changing a vendor needs access to every company and project (decision B).
const procurement = forFeature('projects.procurement')
const byId = z.strictObject({ id })

export const projectVendorsContract = {
  /** projects.view. Live vendors by name; archived ones only with `archived: true`. */
  list: procurement.input(listVendorsInput).output(paginated(vendorRow)),
  /** projects.view. */
  get: procurement.input(byId).output(vendorDetail),
  /** projects.view. Live vendors for the PO and quote pickers, with their latest rates. */
  options: procurement.input(vendorOptionsInput).output(paginated(vendorOption)),
  /**
   * projects.create (members limited to companies or projects too). CONFLICT `name_taken`
   * (`vendor` names the one to open), `rc_number_taken`.
   */
  create: procurement.input(createVendorInput).output(vendorDetail),
  /**
   * projects.edit, every company and project. CONFLICT `stale` (changedByName), `name_taken`,
   * `rc_number_taken`, `vendor_archived`.
   */
  update: procurement.input(updateVendorInput).output(vendorDetail),
  /**
   * projects.delete, every company and project. Idempotent (Undo). CONFLICT
   * `vendor_has_open_pos`.
   */
  archive: procurement.input(byId).output(vendorDetail),
  /** projects.delete, every company and project. Idempotent. CONFLICT `name_taken`. */
  restore: procurement.input(byId).output(vendorDetail),
  /**
   * projects.edit, every company and project. Renewing is adding a new one. BAD_REQUEST
   * `file_unavailable` (not the caller's finished certificate upload), `body_other_needed`;
   * CONFLICT `vendor_archived`.
   */
  addRegistration: procurement.input(addRegistrationInput).output(vendorDetail),
  /** projects.edit, every company and project. A wrong entry, with a reason. CONFLICT `already_removed`. */
  removeRegistration: procurement.input(removeRegistrationInput).output(vendorDetail),
  /** projects.view. A 5-minute link to a registration's certificate (decision 0025), audited. */
  certificateLink: procurement.input(certificateLinkInput).output(certificateLinkOutput),
}
