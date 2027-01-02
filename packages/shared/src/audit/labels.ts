import { projectAccessText } from '../access/access-words'
import {
  MODULE_LABELS,
  PERMISSION_ACTIONS,
  PERMISSION_MODULES,
  type PermissionAction,
} from '../access/permissions'
import { MONTHS } from '../common/nigeria'
import { hectares } from '../land/size'
import { AUDIT_ACTIONS, type AuditAction } from './actions'
import { beaconCountText, landWhat } from './land-labels'
import { paymentsWhat } from './payments-labels'
import { projectsWhat } from './projects-labels'
import { salesWhat } from './sales-labels'

// The audit log in plain words (spec: no codes, ids or JSON). Every action needs an entry here;
// the labels test fails otherwise, so a new AUDIT_ACTIONS value can't ship unlabelled.

/** The audit log's Module filter: a permission module, or the person's own account events. */
export const AUDIT_MODULES = [...PERMISSION_MODULES, 'account'] as const
export type AuditModule = (typeof AUDIT_MODULES)[number]

export const AUDIT_MODULE_LABELS: Record<AuditModule, string> = {
  ...MODULE_LABELS,
  account: 'Sign-in & security',
}

/** What `what` may read from a stored event. Never before/after: those are field changes. */
export type AuditEventForLabel = {
  targetLabel: string | null
  metadata: Readonly<Record<string, unknown>> | null
}

export type AuditActionMeta = {
  module: AuditModule
  /** Static words for search and the CSV: "Changed a role". */
  name: string
  /** The row's What, with the record: "Changed role Site engineer". */
  what: (e: AuditEventForLabel) => string
}

const named =
  (prefix: string, fallback: string) =>
  (e: AuditEventForLabel): string =>
    e.targetLabel ? `${prefix} ${e.targetLabel}` : fallback

const possessive = (name: string): string => (name.endsWith('s') ? `${name}'` : `${name}'s`)

const text = (meta: AuditEventForLabel['metadata'], key: string): string | null => {
  const v = meta?.[key]
  return typeof v === 'string' && v.trim() !== '' ? v : null
}

const count = (meta: AuditEventForLabel['metadata'], key: string): number | null => {
  const v = meta?.[key]
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

/** Vento Real Estate's own changes store their plain-words sentence in `metadata.message`. */
const ventoNotice =
  (fallback: string) =>
  (e: AuditEventForLabel): string =>
    text(e.metadata, 'message') ?? fallback

const s = (module: AuditModule, name: string, what?: AuditActionMeta['what']): AuditActionMeta => ({
  module,
  name,
  what: what ?? (() => name),
})

export const AUDIT_ACTION_META: Readonly<Record<AuditAction, AuditActionMeta>> = {
  'organization.created': s(
    'settings',
    'Created the organization',
    named('Created', 'Created the organization'),
  ),
  'organization.updated': s(
    'settings',
    'Changed the organization',
    named('Changed', 'Changed the organization'),
  ),
  // Decision 0018: people say "company", the code says "entity".
  'entity.created': s('settings', 'Added a company', named('Added company', 'Added a company')),
  'entity.updated': s(
    'settings',
    'Changed a company',
    named('Changed company', 'Changed a company'),
  ),
  'entity.archived': s(
    'settings',
    'Archived a company',
    named('Archived company', 'Archived a company'),
  ),
  'entity.restored': s(
    'settings',
    'Restored a company',
    named('Restored company', 'Restored a company'),
  ),
  'role.created': s('settings', 'Created a role', named('Created role', 'Created a role')),
  'role.updated': s('settings', 'Changed a role', named('Changed role', 'Changed a role')),
  'role.deleted': s('settings', 'Deleted a role', named('Deleted role', 'Deleted a role')),
  'invitation.sent': s('settings', 'Invited someone', named('Invited', 'Invited someone')),
  'invitation.resent': s(
    'settings',
    'Resent an invitation',
    named('Resent the invitation to', 'Resent an invitation'),
  ),
  'invitation.withdrawn': s(
    'settings',
    'Withdrew an invitation',
    named('Withdrew the invitation to', 'Withdrew an invitation'),
  ),
  'invitation.accepted': s('settings', 'Joined from an invitation'),
  'invitation.declined': s('settings', 'Declined an invitation'),
  'member.access_changed': s('settings', "Changed someone's role or companies", (e) =>
    e.targetLabel
      ? `Changed ${possessive(e.targetLabel)} role or companies`
      : "Changed someone's role or companies",
  ),
  'member.removed': s('settings', 'Removed someone', named('Removed', 'Removed someone')),
  'two_step.enabled': s('account', 'Turned on two-step sign-in'),
  'two_step.disabled': s('account', 'Turned off two-step sign-in'),
  'two_step.reset': s('account', "Reset someone's two-step sign-in", (e) =>
    e.targetLabel
      ? `Reset ${possessive(e.targetLabel)} two-step sign-in`
      : "Reset someone's two-step sign-in",
  ),
  'two_step.backup_codes_regenerated': s('account', 'Made new backup codes'),
  'two_step.backup_code_used': s('account', 'Signed in with a backup code'),
  'account.password_changed': s('account', 'Changed their password'),
  'account.password_reset': s('account', 'Reset their password'),
  'auth.signed_in': s('account', 'Signed in'),
  'auth.sign_in_failed': s('account', 'Entered a wrong password'),
  'auth.two_step_failed': s('account', 'Entered a wrong two-step code'),
  'auth.locked_out': s('account', 'Locked out after too many tries'),
  'auth.wrong_surface': s('account', 'Tried to sign in at the other Vento Real Estate address'),
  'session.revoked': s(
    'account',
    'Signed out a device',
    named('Signed out', 'Signed out a device'),
  ),
  'session.revoked_others': s('account', 'Signed out everywhere else'),
  'session.revoked_by_removal': s('account', 'Signed out on removal', (e) =>
    e.targetLabel ? `Signed ${e.targetLabel} out on removal` : 'Signed out on removal',
  ),
  'passkey.added': s('account', 'Added a passkey', named('Added passkey', 'Added a passkey')),
  'passkey.renamed': s(
    'account',
    'Renamed a passkey',
    named('Renamed a passkey to', 'Renamed a passkey'),
  ),
  'passkey.removed': s(
    'account',
    'Removed a passkey',
    named('Removed passkey', 'Removed a passkey'),
  ),
  'passkey.suspected_clone': s('account', 'A passkey may have been copied', (e) =>
    e.targetLabel
      ? `Passkey ${e.targetLabel} may have been copied`
      : 'A passkey may have been copied',
  ),
  'account.name_changed': s('account', 'Changed their name'),
  'plan.assigned': s('settings', 'Changed the plan', ventoNotice('Changed the plan')),
  'plan.trial_started': s('settings', 'Started a trial', ventoNotice('Started a trial')),
  'plan.trial_ended': s('settings', 'The trial ended', ventoNotice('The trial ended')),
  'plan.trial_cancelled': s('settings', 'Ended the trial', ventoNotice('Ended the trial')),
  'plan.add_on_added': s('settings', 'Added an add-on', ventoNotice('Added an add-on')),
  'plan.add_on_removed': s('settings', 'Removed an add-on', ventoNotice('Removed an add-on')),
  'plan.add_on_changed': s('settings', 'Changed an add-on', ventoNotice('Changed an add-on')),
  'plan.feature_overridden': s('settings', 'Changed a feature', ventoNotice('Changed a feature')),
  'plan.limit_overridden': s('settings', 'Changed a limit', ventoNotice('Changed a limit')),
  'plan.override_cleared': s(
    'settings',
    'Cleared a plan change',
    ventoNotice('Cleared a plan change'),
  ),
  'release.group_changed': s(
    'settings',
    'Changed early access',
    ventoNotice('Changed early access'),
  ),
  'release.override_set': s(
    'settings',
    'Turned a feature on or off',
    ventoNotice('Turned a feature on or off'),
  ),
  'release.override_cleared': s(
    'settings',
    'Cleared a feature setting',
    ventoNotice('Cleared a feature setting'),
  ),
  'console.opened': s('account', 'Opened the Vento Real Estate console'),
  // Approval events are filed under Settings until money modules plug in; each carries
  // `metadata.module`, so the filter can widen to it without a backfill.
  'approval.requested': s(
    'settings',
    'Asked for approval',
    named('Asked for approval:', 'Asked for approval'),
  ),
  'approval.step_approved': s('settings', 'Approved a step', (e) => {
    const step = count(e.metadata, 'position')
    const which = step === null ? 'a step' : `step ${step}`
    return e.targetLabel ? `Approved ${which}: ${e.targetLabel}` : `Approved ${which}`
  }),
  'approval.approved': s('settings', 'Approved a request', named('Approved', 'Approved a request')),
  'approval.rejected': s('settings', 'Rejected a request', named('Rejected', 'Rejected a request')),
  'approval.cancelled': s(
    'settings',
    'Cancelled a request',
    named('Cancelled the request:', 'Cancelled a request'),
  ),
  'approval.expired': s('settings', 'A request expired', (e) =>
    e.targetLabel ? `Request expired: ${e.targetLabel}` : 'A request expired',
  ),
  'approval_rule.created': s(
    'settings',
    'Added an approval rule',
    named('Added approval rule:', 'Added an approval rule'),
  ),
  'approval_rule.updated': s(
    'settings',
    'Changed an approval rule',
    named('Changed approval rule:', 'Changed an approval rule'),
  ),
  'approval_rule.deleted': s(
    'settings',
    'Deleted an approval rule',
    named('Deleted approval rule:', 'Deleted an approval rule'),
  ),
  'audit.exported': s('settings', 'Exported the audit log', (e) => {
    const n = count(e.metadata, 'count')
    return n === null
      ? 'Exported the audit log'
      : `Exported the audit log · ${n.toLocaleString('en-NG')} ${n === 1 ? 'entry' : 'entries'}`
  }),
  'land.parcel.created': s('land', 'Added a parcel', landWhat.parcelCreated),
  'land.parcel.updated': s('land', 'Changed a parcel', landWhat.parcelUpdated),
  'land.parcel.archived': s(
    'land',
    'Archived a parcel',
    named('Archived parcel', 'Archived the parcel'),
  ),
  'land.parcel.restored': s(
    'land',
    'Restored a parcel',
    named('Restored parcel', 'Restored the parcel'),
  ),
  'land.title_stage.updated': s('land', 'Updated a title stage', landWhat.stageUpdated),
  'land.title_stages.changed': s('land', 'Changed the title stages', landWhat.stagesChanged),
  'land.document.uploaded': s('land', 'Uploaded a title document', landWhat.documentUploaded),
  'land.document.removed': s('land', 'Removed a title document version', landWhat.documentRemoved),
  'land.document.restored': s(
    'land',
    'Restored a title document version',
    landWhat.documentRestored,
  ),
  'land.document.link_issued': s('land', 'Opened a title document', landWhat.linkIssued),
  'land.encumbrance.recorded': s('land', 'Recorded an encumbrance', landWhat.encumbranceRecorded),
  'land.encumbrance.updated': s(
    'land',
    "Changed an encumbrance's details",
    landWhat.encumbranceUpdated,
  ),
  'land.encumbrance.cleared': s('land', 'Cleared an encumbrance', landWhat.encumbranceCleared),
  'land.boundary.set': s('land', 'Set a boundary', landWhat.boundarySet),
  'land.boundary.removed': s('land', 'Removed a boundary', landWhat.boundaryRemoved),
  'projects.project.created': s('projects', 'Created a project', projectsWhat.created),
  'projects.project.updated': s('projects', 'Changed a project', projectsWhat.updated),
  'projects.project.status_changed': s(
    'projects',
    "Changed a project's status",
    projectsWhat.statusChanged,
  ),
  'projects.project.archived': s(
    'projects',
    'Archived a project',
    named('Archived project', 'Archived the project'),
  ),
  'projects.project.restored': s(
    'projects',
    'Restored a project',
    named('Restored project', 'Restored the project'),
  ),
  'projects.project.parcel_linked': s(
    'projects',
    'Linked a parcel to a project',
    projectsWhat.parcelLinked,
  ),
  'projects.project.parcel_unlinked': s(
    'projects',
    'Unlinked a parcel from a project',
    projectsWhat.parcelUnlinked,
  ),
  'projects.phases.changed': s(
    'projects',
    "Changed a project's phases",
    projectsWhat.phasesChanged,
  ),
  'projects.progress.updated': s('projects', 'Updated progress', projectsWhat.progressUpdated),
  'projects.milestone.created': s('projects', 'Added a milestone', projectsWhat.milestoneCreated),
  'projects.milestone.updated': s('projects', 'Changed a milestone', projectsWhat.milestoneUpdated),
  'projects.milestone.removed': s('projects', 'Removed a milestone', projectsWhat.milestoneRemoved),
  'projects.milestone.done': s('projects', 'Marked a milestone done', projectsWhat.milestoneDone),
  'projects.milestone.undone': s('projects', 'Reopened a milestone', projectsWhat.milestoneUndone),
  'projects.file.link_issued': s('projects', 'Opened milestone evidence', projectsWhat.linkIssued),
  'projects.diary.created': s('projects', 'Added a diary entry', projectsWhat.diaryCreated),
  'projects.diary.updated': s('projects', 'Changed a diary entry', projectsWhat.diaryUpdated),
  'projects.diary.archived': s('projects', 'Archived a diary entry', projectsWhat.diaryArchived),
  'projects.diary.restored': s('projects', 'Restored a diary entry', projectsWhat.diaryRestored),
  'projects.diary.photo_hidden': s('projects', 'Hid a site photo', projectsWhat.photoHidden),
  'projects.diary.photo_restored': s(
    'projects',
    'Restored a site photo',
    projectsWhat.photoRestored,
  ),
  'projects.issue.raised': s('projects', 'Raised a site issue', projectsWhat.issueRaised),
  'projects.issue.resolved': s('projects', 'Resolved a site issue', projectsWhat.issueResolved),
  'projects.issue.reopened': s('projects', 'Reopened a site issue', projectsWhat.issueReopened),
  'projects.material.created': s(
    'projects',
    'Added a material',
    named('Added material', 'Added a material'),
  ),
  'projects.material.updated': s(
    'projects',
    'Changed a material',
    named('Changed material', 'Changed a material'),
  ),
  'projects.material.archived': s(
    'projects',
    'Archived a material',
    named('Archived material', 'Archived a material'),
  ),
  'projects.material.restored': s(
    'projects',
    'Restored a material',
    named('Restored material', 'Restored a material'),
  ),
  'projects.rate.added': s('projects', 'Added a material rate', projectsWhat.rateAdded),
  'projects.rate.withdrawn': s('projects', 'Withdrew a material rate', projectsWhat.rateWithdrawn),
  'projects.rate.restored': s('projects', 'Restored a material rate', projectsWhat.rateRestored),
  'projects.boq.item_changed': s('projects', 'Changed the BoQ', projectsWhat.boqItemChanged),
  'projects.boq.imported': s('projects', 'Imported a BoQ', projectsWhat.boqImported),
  'projects.boq.import_undone': s('projects', 'Undid a BoQ import', projectsWhat.boqImportUndone),
  'projects.budget.baselined': s(
    'projects',
    'Kept the original budget',
    projectsWhat.budgetBaselined,
  ),
  'projects.budget.superseded': s(
    'projects',
    'Superseded the original budget',
    projectsWhat.budgetSuperseded,
  ),
  'projects.vendor.created': s(
    'projects',
    'Added a vendor',
    named('Added vendor', 'Added a vendor'),
  ),
  'projects.vendor.updated': s(
    'projects',
    'Changed a vendor',
    named('Changed vendor', 'Changed a vendor'),
  ),
  'projects.vendor.archived': s(
    'projects',
    'Archived a vendor',
    named('Archived vendor', 'Archived a vendor'),
  ),
  'projects.vendor.restored': s(
    'projects',
    'Restored a vendor',
    named('Restored vendor', 'Restored a vendor'),
  ),
  'projects.vendor.registration_changed': s(
    'projects',
    "Changed a vendor's registration",
    projectsWhat.registrationChanged,
  ),
  'projects.request.created': s('projects', 'Sent a material request', projectsWhat.requestCreated),
  'projects.request.cancelled': s(
    'projects',
    'Cancelled a material request',
    projectsWhat.requestCancelled,
  ),
  'projects.po.created': s('projects', 'Drafted a purchase order', projectsWhat.poCreated),
  'projects.po.updated': s('projects', 'Changed a draft purchase order', projectsWhat.poUpdated),
  'projects.po.sent': s('projects', 'Sent a purchase order', projectsWhat.poSent),
  'projects.po.approved': s('projects', 'Approved a purchase order', projectsWhat.poApproved),
  'projects.po.closed': s('projects', 'Closed a purchase order', projectsWhat.poClosed),
  'projects.po.cancelled': s('projects', 'Cancelled a purchase order', projectsWhat.poCancelled),
  'projects.goods.received': s('projects', 'Received goods', projectsWhat.goodsReceived),
  'projects.goods.reversed': s('projects', 'Reversed goods received', projectsWhat.goodsReversed),
  'sales.unit_type.created': s('sales', 'Added a unit type', salesWhat.typeCreated),
  'sales.unit_type.updated': s('sales', 'Changed a unit type', salesWhat.typeUpdated),
  'sales.unit_type.removed': s('sales', 'Removed a unit type', salesWhat.typeRemoved),
  'sales.units.created': s('sales', 'Added units', salesWhat.unitsCreated),
  'sales.unit.updated': s('sales', 'Changed a unit', salesWhat.unitUpdated),
  'sales.unit.released': s('sales', 'Released a unit for sale', salesWhat.unitReleased),
  'sales.unit.held_back': s('sales', 'Held back a unit', salesWhat.unitHeldBack),
  'sales.unit.archived': s('sales', 'Archived a unit', salesWhat.unitArchived),
  'sales.unit.restored': s('sales', 'Restored a unit', salesWhat.unitRestored),
  'sales.price_list.created': s('sales', 'Drafted prices', salesWhat.listCreated),
  'sales.price_list.updated': s('sales', 'Changed draft prices', salesWhat.listUpdated),
  'sales.price_list.deleted': s('sales', 'Deleted draft prices', salesWhat.listDeleted),
  'sales.price_list.sent': s('sales', 'Sent prices for approval', salesWhat.listSent),
  'sales.price_list.approved': s('sales', 'Approved prices', salesWhat.listApproved),
  'sales.settings.updated': s('sales', 'Changed the sales settings'),
  'sales.buyer.created': s('sales', 'Added a buyer', salesWhat.buyerCreated),
  'sales.buyer.updated': s('sales', 'Changed a buyer', salesWhat.buyerUpdated),
  'sales.buyer.duplicate_overridden': s(
    'sales',
    'Added a buyer despite a possible duplicate',
    salesWhat.duplicateOverridden,
  ),
  'sales.buyer.archived': s('sales', 'Archived a buyer', salesWhat.buyerArchived),
  'sales.buyer.restored': s('sales', 'Restored a buyer', salesWhat.buyerRestored),
  'sales.kyc.saved': s('compliance', 'Saved KYC details', salesWhat.kycSaved),
  'sales.kyc.verified': s('compliance', 'Verified KYC', salesWhat.kycVerified),
  'sales.kyc.flagged': s('compliance', 'Flagged KYC', salesWhat.kycFlagged),
  'sales.file.link_issued': s('compliance', 'Opened a KYC document', salesWhat.kycFileOpened),
  'sales.plan_template.created': s('sales', 'Added a payment plan', paymentsWhat.templateCreated),
  'sales.plan_template.updated': s('sales', 'Changed a payment plan', paymentsWhat.templateUpdated),
  'sales.plan_template.retired': s('sales', 'Retired a payment plan', paymentsWhat.templateRetired),
  'sales.plan_template.restored': s(
    'sales',
    'Restored a payment plan',
    paymentsWhat.templateRestored,
  ),
  'sales.plan_template.deleted': s('sales', 'Deleted a payment plan', paymentsWhat.templateDeleted),
  'sales.plan_template.default_set': s(
    'sales',
    'Made a payment plan the default',
    paymentsWhat.templateDefaultSet,
  ),
  'sales.plan_template.default_cleared': s(
    'sales',
    'Another payment plan became the default',
    paymentsWhat.templateDefaultCleared,
  ),
  'sales.price_sheet.issued': s('sales', 'Made a price sheet', salesWhat.priceSheetIssued),
  'sales.price_sheet_link.created': s('sales', 'Shared a price sheet link', salesWhat.linkCreated),
  'sales.price_sheet_link.turned_off': s(
    'sales',
    'Turned off a price sheet link',
    salesWhat.linkTurnedOff,
  ),
  'sales.price_sheet_link.restored': s(
    'sales',
    'Turned a price sheet link back on',
    salesWhat.linkRestored,
  ),
  'sales.reservation.created': s('sales', 'Reserved a unit', salesWhat.reservationCreated),
  'sales.reservation.extended': s('sales', 'Extended a reservation', salesWhat.reservationExtended),
  'sales.reservation.released': s('sales', 'Released a reservation', salesWhat.reservationReleased),
  'sales.reservation.restored': s(
    'sales',
    'Undid a reservation release',
    salesWhat.reservationRestored,
  ),
  'sales.reservation.expired': s('sales', 'A reservation ended', salesWhat.reservationExpired),
  'sales.reservation.converted': s(
    'sales',
    'Turned a reservation into a subscription',
    salesWhat.reservationConverted,
  ),
  'sales.subscription.created': s('sales', 'Created a subscription', salesWhat.subscriptionCreated),
  'sales.subscription.offer_extended': s('sales', 'Extended an offer', salesWhat.offerExtended),
  'sales.subscription.activated': s(
    'sales',
    'A subscription became active',
    salesWhat.subscriptionActivated,
  ),
  'sales.subscription.completed': s(
    'sales',
    'A subscription was paid in full',
    salesWhat.subscriptionCompleted,
  ),
  'sales.subscription.lapsed': s('sales', 'An offer lapsed', salesWhat.subscriptionLapsed),
  'sales.subscription.end_requested': s('sales', 'Asked to end a subscription'),
  'sales.subscription.cancelled': s('sales', 'Cancelled a subscription'),
  'sales.subscription.defaulted': s('sales', 'Marked a subscription as defaulted'),
  'sales.discount.requested': s(
    'sales',
    'Asked for a discount above the limit',
    salesWhat.discountRequested,
  ),
  'sales.document.issued': s('sales', 'Issued a letter', salesWhat.documentIssued),
  'sales.document.emailed': s('sales', 'Emailed a letter', salesWhat.documentEmailed),
  'sales.document.voided': s('sales', 'Voided a letter', salesWhat.documentVoided),
  'sales.allocation.issued': s('sales', 'Allocated a unit', salesWhat.allocationIssued),
  'sales.allocation.recorded': s(
    'sales',
    'Recorded an allocation from the sales register',
    salesWhat.allocationRecorded,
  ),
  'sales.allocation.ended': s('sales', 'Ended an allocation'),
  'sales.document.uploaded': s('sales', 'Uploaded a signed contract', salesWhat.documentUploaded),
  'sales.contract.removed': s('sales', 'Removed a signed contract', salesWhat.contractRemoved),
  'sales.contract.link_issued': s('sales', 'Opened a signed contract', salesWhat.contractOpened),
  'sales.kyc.reopened': s('compliance', 'Reopened KYC (ID expired)', salesWhat.kycReopened),
  'sales.letter_terms.updated': s(
    'sales',
    'Changed the letter terms',
    salesWhat.letterTermsUpdated,
  ),
  'sales.call.logged': s('sales', 'Logged a call with a buyer', salesWhat.callLogged),
  'sales.call.note_removed': s('sales', 'Removed a call note', salesWhat.callNoteRemoved),
  'sales.reminder.sent': s('sales', 'Sent a payment reminder', paymentsWhat.reminderSent),
  'sales.application.sent': s('sales', 'Sent an application form', salesWhat.applicationSent),
  'sales.application.submitted': s(
    'sales',
    'An application was submitted',
    salesWhat.applicationSubmitted,
  ),
  'sales.application.accepted': s(
    'sales',
    'Accepted an application',
    salesWhat.applicationAccepted,
  ),
  'sales.application.declined': s(
    'sales',
    'Declined an application',
    salesWhat.applicationDeclined,
  ),
  'sales.application.withdrawn': s(
    'sales',
    'Withdrew an application link',
    salesWhat.applicationWithdrawn,
  ),
  'sales.application.expired': s(
    'sales',
    'An application link expired',
    salesWhat.applicationExpired,
  ),
  'sales.application.erased': s(
    'sales',
    'Erased an application’s personal data',
    salesWhat.applicationErased,
  ),
  'sales.application.link_locked': s(
    'sales',
    'An application link locked',
    salesWhat.applicationLinkLocked,
  ),
  'sales.application_form.updated': s(
    'sales',
    'Changed the application form',
    salesWhat.applicationFormUpdated,
  ),
  'sales.import.imported': s('sales', 'Imported a sales register', salesWhat.registerImported),
  'sales.import.undone': s(
    'sales',
    'Undid a sales register import',
    salesWhat.registerImportUndone,
  ),
  'sales.schedule.created': s('sales', 'Made the payment schedule', paymentsWhat.scheduleCreated),
  'sales.schedule.voided': s('sales', 'Voided the payment schedule', paymentsWhat.scheduleVoided),
  'sales.schedule.deposit_moved': s('sales', 'Moved the deposit date', paymentsWhat.depositMoved),
  'sales.schedule.reschedule_requested': s(
    'sales',
    'Asked to reschedule a payment plan',
    paymentsWhat.rescheduleRequested,
  ),
  'sales.schedule.rescheduled': s('sales', 'Rescheduled a payment plan', paymentsWhat.rescheduled),
  'finance.collection_account.created': s(
    'finance',
    'Added a bank account',
    paymentsWhat.accountCreated,
  ),
  'finance.collection_account.updated': s(
    'finance',
    'Changed a bank account',
    paymentsWhat.accountUpdated,
  ),
  'finance.collection_account.archived': s(
    'finance',
    'Archived a bank account',
    paymentsWhat.accountArchived,
  ),
  'finance.collection_account.restored': s(
    'finance',
    'Restored a bank account',
    paymentsWhat.accountRestored,
  ),
  'finance.collection_account.change_requested': s(
    'finance',
    'Asked to change the bank details buyers see',
    paymentsWhat.accountChangeRequested,
  ),
  'finance.receipt.recorded': s('finance', 'Recorded a receipt', paymentsWhat.receiptRecorded),
  'finance.receipt.held': s(
    'compliance',
    'Held a cash receipt for AML review',
    paymentsWhat.receiptHeld,
  ),
  'finance.receipt.cleared': s('compliance', 'Cleared held cash', paymentsWhat.receiptCleared),
  'finance.receipt.duplicate_overridden': s(
    'finance',
    'Recorded a receipt with the same reference anyway',
    paymentsWhat.receiptDuplicate,
  ),
  'finance.receipt.reversed': s('finance', 'Reversed a receipt', paymentsWhat.receiptReversed),
  'finance.receipt.emailed': s('finance', 'Emailed a receipt', paymentsWhat.receiptEmailed),
  'finance.statement.issued': s(
    'finance',
    'Made a statement of account',
    paymentsWhat.statementIssued,
  ),
  'finance.statement.not_issued': s(
    'finance',
    'Couldn’t email a new schedule',
    paymentsWhat.statementNotIssued,
  ),
  'finance.reminder.sent': s('finance', 'Sent a payment reminder', paymentsWhat.reminderSent),
  'finance.reminders.turned_on': s('finance', 'Turned on automatic reminders'),
  'finance.reminders.turned_off': s('finance', 'Turned off automatic reminders'),
  'finance.refund.due_recorded': s('finance', 'Recorded a refund due'),
  'finance.refund.payment_recorded': s('finance', 'Recorded a refund payment'),
  'finance.opening_position.imported': s(
    'finance',
    'Imported paid to date',
    paymentsWhat.openingImported,
  ),
  'finance.opening_position.undone': s(
    'finance',
    'Removed imported paid to date',
    paymentsWhat.openingUndone,
  ),
  'finance.chart.created': s('accounting', 'Set up the chart of accounts'),
  'finance.account.created': s(
    'accounting',
    'Added a ledger account',
    named('Added ledger account', 'Added a ledger account'),
  ),
  'finance.account.renamed': s(
    'accounting',
    'Renamed a ledger account',
    named('Renamed ledger account', 'Renamed a ledger account'),
  ),
  'finance.account.archived': s(
    'accounting',
    'Archived a ledger account',
    named('Archived ledger account', 'Archived a ledger account'),
  ),
  'finance.account.restored': s(
    'accounting',
    'Restored a ledger account',
    named('Restored ledger account', 'Restored a ledger account'),
  ),
  'finance.account.switched_on': s(
    'accounting',
    'Switched a ledger account on for a company',
    // A new company gets the whole chart in one event: "Switched the chart on for Parkview Homes".
    (e) => {
      const company = text(e.metadata, 'company')
      if (company) return `Switched the chart on for ${company}`
      return named('Switched on ledger account', 'Switched a ledger account on for a company')(e)
    },
  ),
  'finance.account.switched_off': s(
    'accounting',
    'Switched a ledger account off for a company',
    named('Switched off ledger account', 'Switched a ledger account off for a company'),
  ),
  'finance.books.updated': s('accounting', 'Changed the books settings', (e) =>
    e.targetLabel
      ? `Changed the books settings for ${e.targetLabel}`
      : 'Changed the books settings',
  ),
  'finance.opening_balances.line_set': s(
    'accounting',
    'Changed an opening balance line',
    named('Changed an opening balance line for', 'Changed an opening balance line'),
  ),
  'finance.opening_balances.line_removed': s(
    'accounting',
    'Removed an opening balance line',
    named('Removed an opening balance line for', 'Removed an opening balance line'),
  ),
  'finance.opening_balances.imported': s(
    'accounting',
    'Imported a trial balance',
    named('Imported a trial balance for', 'Imported a trial balance'),
  ),
  'finance.opening_balances.balanced': s(
    'accounting',
    'Put the difference on opening balance equity',
    named(
      'Put the difference on opening balance equity for',
      'Put the difference on opening balance equity',
    ),
  ),
  'finance.opening_balances.adjustment_opened': s(
    'accounting',
    'Started adjusting opening balances',
    named('Started adjusting opening balances for', 'Started adjusting opening balances'),
  ),
  'finance.opening_balances.requested': s(
    'accounting',
    'Sent opening balances for approval',
    named('Sent opening balances for approval for', 'Sent opening balances for approval'),
  ),
  'finance.opening_balances.posted': s(
    'accounting',
    'Posted opening balances',
    named('Posted opening balances for', 'Posted opening balances'),
  ),
  'finance.books.started': s(
    'accounting',
    'Started the books',
    named('Started the books for', 'Started the books'),
  ),
  'finance.books.caught_up': s(
    'accounting',
    'Posted every record since the books started',
    named(
      'Posted every record since the books started for',
      'Posted every record since the books started',
    ),
  ),
  'finance.books.catch_up_stopped': s(
    'accounting',
    'Stopped posting records since the books started',
    named(
      'Stopped posting records since the books started for',
      'Stopped posting records since the books started',
    ),
  ),
  'finance.trial_balance.exported': s('accounting', 'Exported a trial balance', (e) => {
    const n = count(e.metadata, 'count')
    const what = e.targetLabel
      ? `Exported the trial balance for ${e.targetLabel}`
      : 'Exported a trial balance'
    return n === null ? what : `${what} · ${n.toLocaleString('en-NG')} ${n === 1 ? 'row' : 'rows'}`
  }),
  'finance.account_ledger.exported': s('accounting', 'Exported an account ledger', (e) => {
    const n = count(e.metadata, 'count')
    // `account` (its code), not `code`: the audit trail drops any key named like a secret code.
    const account = text(e.metadata, 'account')
    const what = account ? `Exported the ledger of ${account}` : 'Exported an account ledger'
    const where = e.targetLabel ? `${what} for ${e.targetLabel}` : what
    return n === null
      ? where
      : `${where} · ${n.toLocaleString('en-NG')} ${n === 1 ? 'line' : 'lines'}`
  }),
  'finance.journal.drafted': s(
    'accounting',
    'Drafted a journal',
    named('Drafted journal', 'Drafted a journal'),
  ),
  'finance.journal.draft_saved': s(
    'accounting',
    'Changed a journal draft',
    named('Changed journal draft', 'Changed a journal draft'),
  ),
  'finance.journal.discarded': s(
    'accounting',
    'Discarded a journal draft',
    named('Discarded journal draft', 'Discarded a journal draft'),
  ),
  'finance.journal.requested': s('accounting', 'Sent a journal for approval', (e) =>
    e.targetLabel ? `Sent journal ${e.targetLabel} for approval` : 'Sent a journal for approval',
  ),
  'finance.journal.posted': s('accounting', 'Posted a manual journal', (e) => {
    const number = text(e.metadata, 'number')
    const what = number ? `Posted manual journal ${number}` : 'Posted a manual journal'
    return e.targetLabel ? `${what} · ${e.targetLabel}` : what
  }),
  'finance.journal.reversal_requested': s(
    'accounting',
    'Asked to reverse a journal',
    named('Asked to reverse', 'Asked to reverse a journal'),
  ),
  'finance.journal.reversed': s('accounting', 'Reversed a manual journal', (e) => {
    const number = text(e.metadata, 'number')
    const what = number ? `Reversed a manual journal with ${number}` : 'Reversed a manual journal'
    return e.targetLabel ? `${what} · ${e.targetLabel}` : what
  }),
  'finance.account.dimension_required': s(
    'accounting',
    'Required the other company on an account',
    named('Required the other company on', 'Required the other company on an account'),
  ),
  'finance.period.locked': s('accounting', 'Locked a month', (e) => {
    const span = text(e.metadata, 'span')
    const what = span ? `Locked ${span}` : 'Locked a month'
    return e.targetLabel ? `${what} · ${e.targetLabel}` : what
  }),
  'finance.period.reopen_requested': s('accounting', 'Asked to reopen a month', (e) => {
    const span = text(e.metadata, 'span')
    const what = span ? `Asked to reopen ${span}` : 'Asked to reopen a month'
    return e.targetLabel ? `${what} · ${e.targetLabel}` : what
  }),
  'finance.period.reopened': s('accounting', 'Reopened a month', (e) => {
    const span = text(e.metadata, 'span')
    const what = span ? `Reopened ${span}` : 'Reopened a month'
    return e.targetLabel ? `${what} · ${e.targetLabel}` : what
  }),
  'finance.fx_rate.added': s(
    'accounting',
    'Added an FX rate',
    named('Added FX rate', 'Added an FX rate'),
  ),
  'finance.fx_rate.corrected': s(
    'accounting',
    'Corrected an FX rate',
    named('Corrected FX rate', 'Corrected an FX rate'),
  ),
  'finance.fx_rate.removed': s(
    'accounting',
    'Removed an FX rate',
    named('Removed FX rate', 'Removed an FX rate'),
  ),
  'finance.fx_rate.withdrawn': s(
    'accounting',
    'Withdrew an FX rate',
    named('Withdrew FX rate', 'Withdrew an FX rate'),
  ),
  'finance.revaluation.posted': s('accounting', 'Posted a revaluation', (e) => {
    const on = text(e.metadata, 'onText')
    const what = on ? `Posted the revaluation at ${on}` : 'Posted a revaluation'
    return e.targetLabel ? `${what} · ${e.targetLabel}` : what
  }),
  'finance.vendor_tax.updated': s('finance', "Changed a vendor's tax details", (e) =>
    e.targetLabel ? `Changed tax details · ${e.targetLabel}` : "Changed a vendor's tax details",
  ),
  'finance.bill.created': s(
    'finance',
    'Recorded a bill',
    named('Recorded bill', 'Recorded a bill'),
  ),
  'finance.bill.updated': s('finance', 'Changed a bill', named('Changed bill', 'Changed a bill')),
  'finance.bill.requested': s(
    'finance',
    'Sent a bill for approval',
    named('Sent for approval: bill', 'Sent a bill for approval'),
  ),
  'finance.bill.approved': s(
    'finance',
    'Approved a bill',
    named('Approved bill', 'Approved a bill'),
  ),
  'finance.bill.sent_back': s(
    'finance',
    'A bill came back',
    named('Came back: bill', 'A bill came back'),
  ),
  'finance.bill.voided': s('finance', 'Voided a bill', named('Voided bill', 'Voided a bill')),
  'finance.bill.void_requested': s(
    'finance',
    'Asked to void a bill',
    named('Asked to void bill', 'Asked to void a bill'),
  ),
  'finance.bill.void_ended': s(
    'finance',
    "A bill's void wasn't approved",
    named('Void not approved: bill', "A bill's void wasn't approved"),
  ),
  'finance.bill.invoice_link_issued': s(
    'finance',
    "Opened a bill's invoice",
    named('Opened the invoice of bill', "Opened a bill's invoice"),
  ),
  'finance.bill_payment.recorded': s(
    'finance',
    'Paid a bill',
    named('Recorded a payment on', 'Recorded a bill payment'),
  ),
  'finance.bill_payment.reversal_requested': s(
    'finance',
    'Asked to reverse a bill payment',
    named('Asked to reverse a payment on', 'Asked to reverse a bill payment'),
  ),
  'finance.bill_payment.reversed': s(
    'finance',
    'Reversed a bill payment',
    named('Reversed a payment on', 'Reversed a bill payment'),
  ),
  'finance.bill_payment.reversal_ended': s(
    'finance',
    "A bill payment's reversal wasn't approved",
    named('Reversal not approved: payment on', "A bill payment's reversal wasn't approved"),
  ),
  'finance.wht.remitted': s(
    'finance',
    'Recorded a WHT remittance',
    named('Recorded WHT remitted for', 'Recorded a WHT remittance'),
  ),
  'finance.wht_credit_note.issued': s(
    'finance',
    'Issued WHT credit notes',
    named('Issued WHT credit notes for', 'Issued WHT credit notes'),
  ),
  'finance.wht_credit_note.emailed': s(
    'finance',
    'Emailed a WHT credit note',
    named('Emailed WHT credit note', 'Emailed a WHT credit note'),
  ),
  'finance.wht.schedule_exported': s(
    'finance',
    'Exported a WHT schedule',
    named('Exported the WHT schedule of', 'Exported a WHT schedule'),
  ),
  'finance.wht_remittance.reversal_requested': s(
    'finance',
    'Asked to reverse a WHT remittance',
    named('Asked to reverse the WHT remittance', 'Asked to reverse a WHT remittance'),
  ),
  'finance.wht_remittance.reversed': s(
    'finance',
    'Reversed a WHT remittance',
    named('Reversed the WHT remittance', 'Reversed a WHT remittance'),
  ),
  'finance.wht_remittance.reversal_ended': s(
    'finance',
    "A WHT remittance's reversal wasn't approved",
    named('Reversal not approved: WHT remittance', "A WHT remittance's reversal wasn't approved"),
  ),
  'finance.wht_credit_note.cancelled': s(
    'finance',
    'Cancelled WHT credit notes',
    named('Cancelled WHT credit notes for', 'Cancelled WHT credit notes'),
  ),
  'finance.wht_credit_note.link_issued': s(
    'finance',
    'Opened a WHT credit note',
    named('Opened WHT credit note', 'Opened a WHT credit note'),
  ),
  'finance.paystack.tested': s(
    'finance',
    'Tested a Paystack key',
    named('Tested a Paystack key for', 'Tested a Paystack key'),
  ),
  'finance.paystack.connect_requested': s(
    'finance',
    'Asked to connect Paystack',
    named('Asked to connect Paystack for', 'Asked to connect Paystack'),
  ),
  'finance.paystack.connected': s(
    'finance',
    'Connected Paystack',
    named('Connected Paystack for', 'Connected Paystack'),
  ),
  'finance.paystack.settlement_changed': s(
    'finance',
    "Changed Paystack's settlement account",
    named("Changed Paystack's settlement account for", "Changed Paystack's settlement account"),
  ),
  'finance.paystack.disconnected': s(
    'finance',
    'Disconnected Paystack',
    named('Disconnected Paystack for', 'Disconnected Paystack'),
  ),
  'finance.paystack.cancelled': s(
    'finance',
    'A Paystack connection was cancelled',
    named('Paystack connection cancelled for', 'A Paystack connection was cancelled'),
  ),
  'finance.paystack.event_scrubbed': s(
    'finance',
    "Removed a buyer's details from a Paystack event",
    named(
      "Removed a buyer's details from a Paystack event for",
      "Removed a buyer's details from a Paystack event",
    ),
  ),
  'finance.paystack.flagged': s(
    'finance',
    'Paystack stopped giving buyers accounts',
    named('Paystack stopped giving buyers accounts for', 'Paystack stopped giving buyers accounts'),
  ),
  'finance.paystack.flag_cleared': s(
    'finance',
    "Restarted buyers' payment accounts",
    named("Restarted buyers' payment accounts for", "Restarted buyers' payment accounts"),
  ),
  'finance.paystack.paused_by_vento': s(
    'finance',
    'Vento Real Estate paused Paystack',
    ventoNotice('Vento Real Estate paused Paystack'),
  ),
  'finance.paystack.resumed_by_vento': s(
    'finance',
    'Vento Real Estate turned Paystack back on',
    ventoNotice('Vento Real Estate turned Paystack back on'),
  ),
  'finance.unmatched.queued': s(
    'finance',
    'Held Paystack money in Unmatched money in',
    named(
      'Held Paystack money in Unmatched money in for',
      'Held Paystack money in Unmatched money in',
    ),
  ),
  'finance.paystack.requeried': s(
    'finance',
    'Asked Paystack to check for a missed transfer',
    named(
      'Asked Paystack to check for a missed transfer by',
      'Asked Paystack to check for a missed transfer',
    ),
  ),
  'finance.paystack.events_retried': s(
    'finance',
    'Asked Paystack again about payments it couldn’t confirm',
    named(
      'Asked Paystack again about payments it couldn’t confirm for',
      'Asked Paystack again about payments it couldn’t confirm',
    ),
  ),
  'finance.paystack.settlement_recorded': s(
    'finance',
    'Recorded a Paystack settlement',
    named('Recorded a Paystack settlement for', 'Recorded a Paystack settlement'),
  ),
  'finance.paystack.settlement_flagged': s(
    'finance',
    "Flagged a Paystack settlement that doesn't add up",
    named(
      "Flagged a Paystack settlement that doesn't add up for",
      "Flagged a Paystack settlement that doesn't add up",
    ),
  ),
  'finance.paystack.settlement_explained': s(
    'finance',
    'Marked a Paystack settlement explained',
    named('Marked explained', 'Marked a Paystack settlement explained'),
  ),
  'finance.paystack.settlements_read': s(
    'finance',
    'Asked Paystack for its settlements',
    named('Asked Paystack for its settlements for', 'Asked Paystack for its settlements'),
  ),
  'finance.unmatched.resolved': s(
    'finance',
    'Matched money in Unmatched money in to a sale',
    named('Matched to a sale:', 'Matched money in Unmatched money in to a sale'),
  ),
  'finance.unmatched.left': s(
    'finance',
    'Left money in Unmatched money in for later',
    named('Left for later:', 'Left money in Unmatched money in for later'),
  ),
  'finance.unmatched.dismissed': s(
    'finance',
    'Closed money in Unmatched money in as refunded in Paystack',
    named(
      'Closed as refunded in Paystack:',
      'Closed money in Unmatched money in as refunded in Paystack',
    ),
  ),
  'finance.unmatched.reopened': s(
    'finance',
    'Put money back in Unmatched money in',
    named('Put back in Unmatched money in:', 'Put money back in Unmatched money in'),
  ),
  'finance.unmatched.cleared': s(
    'finance',
    'Cleared money in Unmatched money in with a journal',
    named('Cleared with a journal:', 'Cleared money in Unmatched money in with a journal'),
  ),
  'finance.transfer_notice.sent': s(
    'finance',
    "A buyer said they've sent a transfer",
    named("A buyer said they've sent", "A buyer said they've sent a transfer"),
  ),
  'finance.transfer_notice.received': s(
    'finance',
    'Recorded the receipt for a transfer notice',
    named('Recorded the receipt for the transfer of', 'Recorded the receipt for a transfer notice'),
  ),
  'finance.transfer_notice.not_seen': s(
    'finance',
    'Marked a transfer not in the bank',
    named('Marked not in the bank: the transfer of', 'Marked a transfer not in the bank'),
  ),
  'finance.transfer_notice.reopened': s(
    'finance',
    'A transfer notice is waiting again: its receipt was reversed',
    named(
      'Waiting again, its receipt reversed: the transfer of',
      'A transfer notice is waiting again: its receipt was reversed',
    ),
  ),
  'finance.transfer_notice.proof_added': s(
    'finance',
    "A buyer attached their bank's receipt to a transfer notice",
    named(
      "A buyer attached their bank's receipt to the transfer of",
      "A buyer attached their bank's receipt",
    ),
  ),
  'finance.transfer_notice.proof_downloaded': s(
    'finance',
    "Downloaded a buyer's bank receipt",
    named(
      "Downloaded the buyer's bank receipt for the transfer of",
      "Downloaded a buyer's bank receipt",
    ),
  ),
  'finance.transfer_notice.proof_deleted': s(
    'finance',
    "Deleted a buyer's bank receipt 90 days after the notice closed",
    named("Deleted the buyer's bank receipt for the transfer of", "Deleted a buyer's bank receipt"),
  ),
  'finance.paid_twice.raised': s(
    'finance',
    'Two payments on a sale may be the same money',
    named('Paid twice? Two payments of', 'Two payments on a sale may be the same money'),
  ),
  'finance.paid_twice.checked': s(
    'finance',
    'Checked a Paid twice? on a sale',
    named('Checked Paid twice? for two payments of', 'Checked a Paid twice? on a sale'),
  ),
  'finance.bank_statement.imported': s(
    'finance',
    'Imported a bank statement',
    named('Imported a bank statement for', 'Imported a bank statement'),
  ),
  'finance.bank_statement.undone': s(
    'finance',
    'Undid a bank statement import',
    named('Undid the bank statement import for', 'Undid a bank statement import'),
  ),
  'finance.bank_statement.line_matched': s(
    'finance',
    'Matched a bank statement line',
    named('Matched a bank statement line:', 'Matched a bank statement line'),
  ),
  'finance.bank_statement.line_left': s(
    'finance',
    'Left a bank statement line for later',
    named('Left for later:', 'Left a bank statement line for later'),
  ),
  'finance.bank_statement.line_reopened': s(
    'finance',
    'Put a bank statement line back to match',
    named('Put back to match:', 'Put a bank statement line back to match'),
  ),
  'finance.bank_statement.rechecked': s(
    'finance',
    'Checked a bank statement again',
    named('Checked again:', 'Checked a bank statement again'),
  ),
  'finance.bank_item.recorded': s(
    'finance',
    'Recorded a bank item',
    named('Recorded a bank item:', 'Recorded a bank item'),
  ),
  'finance.virtual_account.assigned': s(
    'finance',
    'Gave a buyer their own payment account',
    named('Gave their own payment account to', 'Gave a buyer their own payment account'),
  ),
  // One row per buyer (targeted at the contact) and one summary for the company with the count.
  'finance.virtual_account.retired': s('finance', "Retired buyers' payment accounts", (e) =>
    typeof e.metadata?.retired === 'number'
      ? named("Retired buyers' payment accounts for", "Retired buyers' payment accounts")(e)
      : named('Retired the payment account of', "Retired a buyer's payment account")(e),
  ),
  'platform.branding.updated': s('settings', 'Changed the branding', (e) =>
    e.targetLabel ? `Changed the branding · ${e.targetLabel}` : 'Changed the branding',
  ),
  'platform.branding.company_override_set': s('settings', 'Changed a company’s branding', (e) => {
    const own = e.metadata?.mode === 'own'
    const words = own
      ? 'Gave a company its own branding'
      : 'Set a company back to the organization’s branding'
    return e.targetLabel ? `${words} · ${e.targetLabel}` : words
  }),
}

export function isAuditAction(value: string): value is AuditAction {
  return (AUDIT_ACTIONS as readonly string[]).includes(value)
}

/**
 * The row's What. Stored actions are text, so one from a later release (or a rolled-back one)
 * still reads as words, never as its code.
 */
export function auditWhat(action: string, e: AuditEventForLabel): string {
  return isAuditAction(action) ? AUDIT_ACTION_META[action].what(e) : 'Made a change'
}

export function auditModuleOf(action: string): AuditModule | null {
  return isAuditAction(action) ? AUDIT_ACTION_META[action].module : null
}

/** The actions the Module filter matches. */
export function auditActionsInModule(module: AuditModule): AuditAction[] {
  return AUDIT_ACTIONS.filter((a) => AUDIT_ACTION_META[a].module === module)
}

/** Search: actions whose words contain `q` ("role" → every role and member-role action). */
export function auditActionsMatching(q: string): AuditAction[] {
  const needle = q.trim().toLowerCase()
  if (needle === '') return []
  return AUDIT_ACTIONS.filter((a) => AUDIT_ACTION_META[a].name.toLowerCase().includes(needle))
}

// ---------------------------------------------------------------------------------------------
// Field changes (before → after)

/** Labels for stored before/after keys. Anything else reads "Other details changed". */
export const FIELD_LABELS: Readonly<Record<string, string>> = {
  name: 'Name',
  description: 'Description',
  requiresTwoStep: 'Two-step required',
  role: 'Role',
  entities: 'Companies',
  /** Access limited to projects (decision 0030), stored as their names. */
  projects: 'Projects',
  status: 'Status',
  email: 'Email',
  expiresAt: 'Expires',
  source: 'Copied from',
  headOfficeState: 'Head office state',
  financialYearStartMonth: 'Financial year starts',
  singleCompanyConfirmed: 'Only one company',
  twoStepRequiredForEveryone: 'Two-step required for everyone',
  type: 'Type',
  rcNumber: 'RC number',
  tin: 'TIN',
  vatRegistered: 'VAT registered',
  plan: 'Plan',
  endsOn: 'Ends on',
  addOn: 'Add-on',
  budget: 'Monthly budget',
  releaseGroup: 'Early access group',
  // Approval rules, stored as words (plan §6.4).
  action: 'Action',
  when: 'When',
  approvedBy: 'Approved by',
  companies: 'Companies',
  // Land & title (stored as words: company names, stage labels, sizes like "4.20 ha").
  state: 'State',
  lga: 'LGA',
  area: 'Area or town',
  size: 'Size',
  company: 'Company',
  acquiredOn: 'Acquisition date',
  acquisitionCost: 'Acquisition cost',
  seller: 'Bought from',
  notes: 'Notes',
  statusOn: 'Date',
  reference: 'Reference',
  issuedBy: 'Issued by',
  note: 'What happened',
  followUpOn: 'Follow up by',
  stages: 'Title stages',
  number: 'Number',
  issuedOn: 'Issue date',
  // Encumbrances (slice 2).
  claimant: 'Claimant or holder',
  servedOn: 'Date served or lodged',
  lawyer: 'Lawyer',
  nextOn: 'Next date',
  clearedOn: 'Cleared on',
  clearanceNote: 'Clearance note',
  // Boundaries (slice 3).
  coordinateSystem: 'Coordinate system',
  beacons: 'Beacons',
  areaSqm: 'Area from the beacons',
  surveyPlanAreaSqm: 'Area on survey plan',
  // Projects & site (slice 1), stored as words (phase labels, area names, the manager's name).
  plannedStartOn: 'Planned start',
  plannedHandoverOn: 'Planned handover',
  plannedUnits: 'Planned units',
  manager: 'Project manager',
  areas: 'Areas',
  phases: 'Phases',
  percent: '% complete',
  actualStartOn: 'Actual start',
  actualEndOn: 'Actual end',
  plannedOn: 'Planned date',
  forecastOn: 'Forecast date',
  doneOn: 'Done on',
  phase: 'Phase',
  // Site diary (slice 2), stored as words: the area's name or "Site-wide", phrase labels,
  // "Materials · full day" or "None".
  entryOn: 'Diary date',
  siteArea: 'Area',
  workDone: 'Work done',
  workers: 'Workers on site',
  delay: 'Delay',
  phrases: 'Phrases',
  photoCount: 'Photos',
  locationRecorded: 'Location recorded',
  issueStatus: 'Issue status',
  // BoQ and material rates (slice 3), stored as words: the phase label, the material's and area's
  // names; quantities and amounts as stored decimals.
  group: 'Group',
  unit: 'Unit',
  quantity: 'Quantity',
  rate: 'Rate',
  amount: 'Amount',
  specification: 'Specification',
  itemRef: 'Item ref',
  section: 'Bill section',
  material: 'Material',
  // Budget controls (slice 4 PR 1): a superseded original budget, as a stored decimal.
  originalTotal: 'Original budget',
  // Vendors (slice 4 PR 2), stored as words: "Company" or "Person", role and trade labels.
  kind: 'Company or person',
  roles: 'Roles',
  trades: 'Trades',
  phone: 'Phone',
  address: 'Address',
  paymentTerms: 'Payment terms',
  // Purchase orders (slice 4 PR 4), stored as words: the vendor's and area's names, each line as
  // "2,000 bag · Cement 42.5R × ₦9,800", money as stored decimals.
  vendor: 'Vendor',
  deliverBy: 'Deliver by',
  siteContactName: 'Site contact',
  siteContactPhone: 'Site contact phone',
  lines: 'Lines',
  subtotal: 'Subtotal',
  total: 'Total',
  // Sales (slice 1), stored as words: the block's and type's names, sizes and money as stored
  // decimals, prices as "3-bed terrace ₦85,000,000" lines.
  block: 'Block',
  sizeSqm: 'Size (m²)',
  unitKind: 'Kind',
  bedrooms: 'Bedrooms',
  effectiveFrom: 'Effective from',
  prices: 'Prices',
  unitPrices: 'Unit prices',
  charges: 'Charges',
  listNote: 'Note',
  discountLimitPercent: 'Discount limit (%)',
  listPrice: 'List price',
  // Buyers (slice 2), stored as words: the country's code, the segment's label. Phone, email and
  // address are only ever "Added", "Changed" or "Removed" (NDPA).
  country: 'Country of residence',
  city: 'City',
  timeZone: 'Time zone',
  segment: 'Segment',
  // KYC (slice 2): every value is only a marker, never the detail itself (decision 0041).
  directorName: "Director's name",
  idType: 'ID type',
  idIssuingCountry: 'Issuing country',
  identityNumber: 'ID number',
  idExpiresOn: 'ID expiry date',
  idScan: 'ID scan',
  cacCertificate: 'CAC certificate',
  occupation: 'Occupation',
  sourceOfFunds: 'Source of funds',
  sourceOfFundsNote: 'Source of funds details',
  pep: 'PEP answer',
  pepNote: 'PEP note',
}

export const OTHER_DETAILS_CHANGED = 'Other details changed'

/** Who did an account event, when they aren't a member of the organization reading it. */
export const OTHER_ORGANIZATION_ACTOR = 'An admin in another organization'

export type AuditFieldChange = { label: string; before: string | null; after: string | null }

type Json = Readonly<Record<string, unknown>> | null | undefined

const ACTION_WORDS: Record<PermissionAction, string> = {
  view: 'View',
  create: 'Create',
  edit: 'Edit',
  delete: 'Delete',
  export: 'Export',
  approve: 'Approve',
}

/**
 * Before → after, field by field, in plain words. Permissions expand to one row per module
 * ("Projects & construction: View → View, Approve"); keys without a label, or values that aren't
 * plain, collapse into one "Other details changed" row so raw JSON never reaches anyone.
 */
export function auditFieldChanges(before: Json, after: Json): AuditFieldChange[] {
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])]
  const rows: AuditFieldChange[] = []
  let other = false
  for (const key of keys) {
    const was = before?.[key]
    const now = after?.[key]
    if (key === 'permissions') {
      const expanded = permissionRows(was, now)
      if (expanded) rows.push(...expanded)
      else other = true
      continue
    }
    const label = FIELD_LABELS[key]
    const b = formatValue(key, was)
    const a = formatValue(key, now)
    if (!label || b === UNREADABLE || a === UNREADABLE) other = true
    else rows.push({ label, before: b, after: a })
  }
  if (other) rows.push({ label: OTHER_DETAILS_CHANGED, before: null, after: null })
  return rows
}

const UNREADABLE = Symbol('unreadable')

function formatValue(key: string, value: unknown): string | null | typeof UNREADABLE {
  if (value === undefined || value === null) return null
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (key === 'financialYearStartMonth' && typeof value === 'number') {
    return MONTHS[value - 1] ?? String(value)
  }
  if (key === 'percent' && typeof value === 'number') return `${value}%`
  if (typeof value === 'number') return String(value)
  if (typeof value === 'string' && MONEY_KEYS.has(key)) {
    // BoQ money reads as its pages do: kobo only when there are some ("₦2,500,000").
    return key === 'acquisitionCost' ? nairaText(value) : wholeNairaText(value)
  }
  if (typeof value === 'string' && key === 'quantity') return quantityText(value)
  if (typeof value === 'string' && AREA_KEYS.has(key)) return `${hectares(value)} ha`
  // The full beacons are the boundary's history; the change reads as their count.
  if (key === 'beacons' && Array.isArray(value)) return beaconCountText(value.length)
  if (typeof value === 'string' && DATE_KEYS.has(key)) return dateText(value)
  if (typeof value === 'string') {
    if (key === 'entities' && value === 'all') return 'All companies'
    if (key === 'status' || key === 'type' || key === 'releaseGroup') return humanise(value)
    return value
  }
  if (Array.isArray(value) && value.every((v) => typeof v === 'string')) {
    if (key === 'projects' && value.length > 0) return projectAccessText(value)
    return value.length === 0 ? 'None' : value.join(', ')
  }
  return UNREADABLE
}

const AREA_KEYS = new Set(['areaSqm', 'surveyPlanAreaSqm'])
const MONEY_KEYS = new Set(['acquisitionCost', 'rate', 'amount', 'originalTotal'])

const DATE_KEYS = new Set([
  'acquiredOn',
  'statusOn',
  'followUpOn',
  'issuedOn',
  'servedOn',
  'nextOn',
  'clearedOn',
  'plannedStartOn',
  'plannedHandoverOn',
  'actualStartOn',
  'actualEndOn',
  'plannedOn',
  'forecastOn',
  'doneOn',
  'entryOn',
])

/** "840000000.00" → "₦840,000,000.00". */
function nairaText(amount: string): string {
  const [whole = '', fraction] = amount.split('.')
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `₦${grouped}${fraction === undefined ? '' : `.${fraction}`}`
}

/** "2500000.00" → "₦2,500,000", "9812.50" → "₦9,812.50": as the BoQ and budget pages show it. */
function wholeNairaText(amount: string): string {
  return nairaText(amount).replace(/\.00$/, '')
}

/** "18400.000" → "18,400"; "12.500" → "12.5". */
function quantityText(value: string): string {
  const [whole = '', fraction = ''] = value.split('.')
  const kept = fraction.replace(/0+$/, '')
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${kept ? `.${kept}` : ''}`
}

/** "₦9,800.00" for sentences built from audit values. */
export const auditNairaText = nairaText

const SHORT_MONTHS = MONTHS.map((m) => m.slice(0, 3))

/** "2025-09-02" → "2 Sep 2025"; anything else as it is. */
function dateText(value: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!m) return value
  return `${Number(m[3])} ${SHORT_MONTHS[Number(m[2]) - 1] ?? m[2]} ${m[1]}`
}

function humanise(code: string): string {
  const words = code.replaceAll('_', ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

function isActionList(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((a) => typeof a === 'string')
}

function asRecord(v: unknown): Readonly<Record<string, unknown>> | null {
  if (v === undefined || v === null) return {}
  return typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

function permissionRows(was: unknown, now: unknown): AuditFieldChange[] | null {
  const b = asRecord(was)
  const a = asRecord(now)
  if (!b || !a) return null
  const rows: AuditFieldChange[] = []
  for (const module of PERMISSION_MODULES) {
    if (!(module in b) && !(module in a)) continue
    const before = b[module] ?? []
    const after = a[module] ?? []
    if (!isActionList(before) || !isActionList(after)) return null
    rows.push({
      label: MODULE_LABELS[module],
      before: actionsText(before),
      after: actionsText(after),
    })
  }
  return rows
}

function actionsText(actions: readonly string[]): string {
  const known = PERMISSION_ACTIONS.filter((a) => actions.includes(a))
  return known.length === 0 ? 'No access' : known.map((a) => ACTION_WORDS[a]).join(', ')
}

/** "2026-11-18" → "18 Nov 2026", for sentences built from audit values. */
export const auditDateText = dateText
