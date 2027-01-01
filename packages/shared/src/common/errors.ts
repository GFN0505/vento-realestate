import { oc } from '@orpc/contract'
import { z } from 'zod'
import { PASSWORD_ERROR_CODES } from '../auth/error-codes'
import { contactMatch } from '../contacts/schema'
import { type FeatureKey, LIMIT_KEYS } from '../features/catalog'
import { id } from './schemas'

/** Why a request has no signed-in person. `session_expired` opens the "Session expired" dialog. */
export const unauthorizedReason = z.enum(['signed_out', 'session_expired'])
export type UnauthorizedReason = z.infer<typeof unauthorizedReason>

export const badRequestReason = z.enum([
  ...PASSWORD_ERROR_CODES,
  'role_needs_two_step',
  /** "Confirm it's you" with the wrong password. */
  'wrong_password',
  /** The console's "Confirm it's you" with a wrong code or backup code (counts towards the lock). */
  'wrong_code',
  /** The console's "Confirm it's you" with a passkey that didn't verify (never counts). */
  'passkey_failed',
  /** An action a rule sends for approval, sent without a reason ("Tell the approver why."). */
  'reason_required',
  /** Reject without a comment the server caught (zod catches it first in the web). */
  'comment_required',
  /** An upload that isn't one of the purpose's file types (declared at start, sniffed at the end). */
  'file_type',
  /** An upload over the purpose's size limit. */
  'file_too_large',
  /** Completing an upload with parts missing, mismatched or a size other than declared. */
  'upload_incomplete',
  /** A file id a record can't use: not this person's, not finished, or already used elsewhere. */
  'file_unavailable',
  /** An LGA that isn't in the parcel's state ("Pick an LGA in Lagos."). */
  'lga_not_in_state',
  /** A date after today in Lagos ("Enter a date on or before today."). */
  'future_date',
  /** Granted without a document of the stage's type in the sheet or the vault. */
  'granted_needs_document',
  /** *What happened* is needed: queried, rejected, or leaving granted. */
  'note_required',
  /** Cleared before it was served ("Enter a date on or after 4 Nov 2026."). */
  'cleared_before_served',
  /** Upload document with type encumbrance evidence: those come from the encumbrance sheets. */
  'evidence_from_encumbrance',
  /** A next date more than a year before the date served or more than 10 years ahead. */
  'next_on_out_of_range',
  /** A boundary in a coordinate system that isn't on the list, or has been withdrawn. */
  'coordinate_system_unknown',
  /** Beacons that land outside Nigeria in the chosen system; `swapSuggested` when swapping fixes it. */
  'outside_nigeria',
  /** A boundary over 10 km² or 10 km across: far bigger than a parcel (and no map sweeps). */
  'boundary_too_large',
  // Projects & site (slice 1).
  /** A phase or milestone date outside the project's planned start and handover. */
  'date_outside_project',
  /** One planned date without the other ("Enter both dates, or neither for now"). */
  'dates_incomplete',
  /** A phase % that isn't a step of 5. */
  'percent_step',
  /** Actual dates out of order, or an end before the phase reached 100%. */
  'actual_dates',
  /** A project already on 20 parcels. */
  'too_many_parcels',
  /** A project already with 200 milestones. */
  'too_many_milestones',
  /** A project manager who isn't active, can't edit projects, or can't see the company. */
  'manager_unavailable',
  /**
   * Companies sent while the member's project limit is kept (`projectIds` omitted): send
   * `projectIds: null` to switch to companies (decision 0030).
   */
  'one_access_kind',
  // Projects & site (slice 2): the site diary.
  /** An entry date outside today and the 7 days before the phone saved it. */
  'entry_date',
  /**
   * A queued entry that waited on the phone for over 30 days ("This entry waited on the phone
   * for over 30 days. Add it again with today's date."): the outbox drops it and says so.
   */
  'waited_too_long',
  /** A delay with reason *Other* and no note ("Say what caused the delay."). */
  'delay_note',
  /** More than 10 photos on one entry. */
  'too_many_photos',
  /** A photo position already taken on the entry, or an issue photo that isn't the entry's. */
  'photo_position',
  /**
   * A site photo that still carries camera metadata (Exif, XMP, IPTC, a comment, a multi-picture
   * index, or bytes after the image), or can't be read to its end: the phone re-encodes
   * every photo before upload (decision 0032), so the outbox sends it without this photo.
   */
  'file_metadata',
  // Projects & site (slice 3): BoQ, rates and budget.
  /** quantity × rate, or the BoQ total, would be over ₦999,999,999,999.99. */
  'amount_too_large',
  /** A rate of 0 or less on a quote ("Enter a rate above 0."). */
  'rate_positive',
  // Projects & site (slice 3): BoQ import.
  /** An import of more than 5,000 rows ("This file has 6,200 rows. Import up to 5,000 at a time."). */
  'too_many_rows',
  /** A column mapping without a description, and an amount or a unit, quantity and rate. */
  'mapping_incomplete',
  /** The staged rows of one import passing about 8 MB ("Split the file in two."). */
  'import_too_large',
  // Projects & site (slice 4 PR 2): vendors.
  /** A registration with body *Other* and no name for it ("Name the body, e.g. NIOB"). */
  'body_other_needed',
  /** A TIN on a person (kind individual): their tax ID is their NIN, not stored yet (NDPA). */
  'tin_not_for_people',
  // Projects & site (slice 4 PR 4): requests and purchase orders.
  /** A request needed before today (Lagos). */
  'needed_by_past',
  /** A PO to deliver before its PO date. */
  'deliver_by_past',
  // Projects & site (slice 4 PR 6): goods received.
  /** A receipt without a photo of the delivery note ("Add a photo of the delivery note."). */
  'photo_needed',
  /** Rejected quantity without a reason, or *Other* without a note. */
  'reject_reason_needed',
  /** Received on after today, or further back than 7 days (30 when it waited offline). */
  'date_out_of_window',
  /** Received on before the PO was approved. */
  'before_approval',
  // Sales & CRM (slice 1): units and price lists.
  /** From and To without the same start and a number at the end, or To before From. */
  'range_invalid',
  /** More than 500 units in one run ("Add up to 500 units at a time."). */
  'too_many_units',
  /** A project already with 30 unit types. */
  'too_many_types',
  /** A combined price sheet over more than 50 projects ("Choose up to 50 projects …"). */
  'too_many_projects',
  /** A run that would take the project past 50 areas. */
  'too_many_areas',
  /** The same number in two rows of a run ("A-05 is in two rows."). */
  'duplicate_in_run',
  /** An effective date before today in Lagos ("Pick today or a later date."). */
  'past_date',
  /** Sending a price list with no price on it. */
  'no_prices',
  /** Release or hold back units of more than one project at once. */
  'mixed_projects',
  // Sales & CRM (slice 2): buyers and KYC.
  /** A phone a buyer can't be reached on, or an existing contact with no phone to use. */
  'phone_invalid',
  /** A country with several time zones and none chosen ("Choose the time zone …"). */
  'time_zone_needed',
  /** A buyer without a country of residence (Use existing on a contact that has none). */
  'country_needed',
  /** An ID number that doesn't fit its type; the message describes it, never echoes it. */
  'id_number_invalid',
  /** The ID type or passport country changed without the number being typed again. */
  'id_number_needed',
  /** The Buyers list's KYC filter without Compliance view. */
  'kyc_not_visible',
  // Payments (slice 1).
  /** A sale's schedule choices the stored plan refuses (the message is the schedule's words). */
  'schedule_invalid',
  // Sales slice 3: branding.
  /** An SVG, a file over 2 MB or under 400 px wide ("Use a PNG or JPG logo, …"). */
  'logo_invalid',
  /** A brand colour that isn't #RRGGBB. */
  'colour_invalid',
  // Sales slice 3: reserve and subscribe.
  /** A foreign currency without its rate, source and date ("Enter the FX rate and its source."). */
  'fx_needed',
  /** A discount above the list price. */
  'discount_above_list',
  /** Extend offer by more than one offer period. */
  'extend_too_far',
  /** A date before today (Lagos): "Pick today or a later date." */
  'date_in_past',
  /** The FX rate's date is after today. */
  'fx_date_invalid',
  // Payments (slice 2): receipts and collection accounts.
  /** A receipt dated after today (Lagos): "Pick today or an earlier date." */
  'date_in_future',
  /** A receipt dated before its subscription was created. */
  'date_before_subscription',
  /** Finance slice 12: Check for a missed transfer on a day before the sale was created. */
  'date_before_sale',
  /** Card receipts come from Paystack only. */
  'method_not_allowed',
  'amount_too_large',
  // Sales slice 4: the buyer application form.
  /** The unit, type or plan a link names isn't sellable or offered on that project now. */
  'interest_invalid',
  // Payments slice 3: opening positions (paid before Vento Real Estate).
  /** Paid to date above what the sale's schedule owes ("… more than its price. Check the figure."). */
  'paid_over_total',
  /** An opening twice for one sale, at or below 0, or dated outside its sale and today. */
  'opening_invalid',
  // Sales slice 5: the sales register import.
  /** Paid-to-date columns mapped without Finance create, or with Finance not available. */
  'paid_to_date_not_allowed',
  // Sales slice 6: the signed contract of sale.
  /** The signed date is after today (Lagos). */
  'signed_on_future',
  /** The signed date is before the sale was made. */
  'signed_on_before_sale',
  // Sales slice 7: calls.
  /** A promise to pay dated outside today to 30 days ahead (Lagos), e.g. after midnight. */
  'promise_date',
  // Payments slice 5: refunds.
  /** A changed deduction above what was received. */
  'kept_over_received',
  /** A refund payment dated after today (Lagos) or before the sale ended. */
  'paid_on',
  // Sales slice 7: ending a sale.
  /** Takes effect on a day before the sale was made or after today (Lagos). */
  'effective_on',
  // Sales slice 8: reschedule a payment plan (the schedule function's own words).
  /** New months outside 1 to 60. */
  'months',
  /** Next due before today or more than 12 months after it (Lagos). */
  'next_due_on',
  /** The months make instalments too small to round ("Use fewer months."). */
  'too_small',
  // Finance slice 3: starting the books (plan §4).
  /** A start date that isn't the last day of its month. */
  'start_not_month_end',
  /** A start date on or after the month-end before today ("Pick a month-end before today."). */
  'start_not_past',
  /** An opening line on an account that needs a project, without one. */
  'project_needed',
  /** An opening line on a foreign bank account without its rate, source and date (or the reverse). */
  'fx_needed',
  /** An opening line on a project of another company. */
  'project_other_company',
  /** An opening line on an account that needs the other company, without one. */
  'counterparty_needed',
  /** An opening line naming its own company, or one outside the group, as the other company. */
  'counterparty_invalid',
  /** A typed or journal line naming another company on an account that doesn't take one. */
  'counterparty_not_taken',
  /** A foreign opening line that comes to ₦0.00 at its rate. */
  'amount_zero',
  /** A foreign opening line whose rate is dated after the start (set, import or send). */
  'fx_after_start',
  // Finance slice 4: the ledger views (plan §4).
  /** A period whose start is after its end ("The start of the period is after its end."). */
  'period_order',
  /** A CSV export over 50,000 lines, with the count in the message. */
  'too_many_lines',
  // Finance slice 5: manual journals (plan §4). Line refusals carry `{ position, field }`.
  /** A naira line given a rate, source and date. */
  'fx_not_needed',
  /** A foreign line whose rate is dated after the journal's date. */
  'fx_after_date',
  /** A reversal dated before the journal it reverses. */
  'before_original',
  // Finance slice 6: month locking (plan §4).
  /** A lock through a day that isn't a month-end. */
  'not_month_end',
  /** A reopen from a day that isn't the first of a month. */
  'not_month_start',
  // Finance slice 7: FX rates and revaluation (plan §4). `date_in_future` (above) also answers a
  // rate dated after today in Lagos.
  /** A revaluation date that is neither a month-end after the start nor the start itself. */
  'not_revaluable_date',
  /** A picked rate outside the date's window, withdrawn, or in another currency. */
  'rate_not_offered',
  // Finance slice 8: bills and vendor tax details (plan §4). `date_in_future` and
  // `project_other_company` (above) also answer a bill.
  /** A bill date before its invoice date ("Book the bill on or after its invoice date."). */
  'bill_before_invoice',
  /** A due date before the invoice date. */
  'due_before_invoice',
  /** A PO that isn't the bill's vendor's, or a PO line that isn't on the bill's PO. */
  'po_other_vendor',
  /** A VAT-registered vendor's line with No VAT and no reason, or VAT for one that isn't. */
  'no_vat_reason',
  /** A PO line whose quantity × rate rounds to ₦0.00 (under half a kobo). */
  'line_amount_zero',
  /** A NIN or Tax ID that isn't 11 or 13 digits (words that never repeat it). */
  'tax_id_format',
  /** A NIN or Tax ID for a company: its TIN is on its contact details. */
  'tax_id_not_for_company',
  /** A resident person with a tax ID and no state of residence. */
  'state_required',
  // Finance slice 9: bill payments (plan §4). `date_in_future` (above) also answers a payment.
  /** Paid on a day before the bill date. */
  'paid_before_bill',
  /** Declared a small company with no day, or a day after today (decision 0083). */
  'declared_on_required',
  /** Only a company can be declared a small company for WHT (decision 0083). */
  'small_company_only',
  // Finance slice 10: WHT remittances (plan §4). `date_in_future` (above) also answers one.
  /** A remittance dated before its period's first day. */
  'before_period',
  // Finance slice 11 (plan §4; decisions 0061, 0087): connecting Paystack.
  /** A secret key that isn't `sk_test_…` or `sk_live_…` (zod catches it first in the web). */
  'key_format',
  /** A live key where this copy takes test keys only (`PAYSTACK_LIVE_KEYS` off). */
  'live_keys_off',
  /** A sole owner connecting at once didn't confirm the processor notice. */
  'notice_unconfirmed',
  /** Approving an action that asks the approver to confirm its statement, without `attested`. */
  'attestation_required',
  // Finance slice 14 (plan §4): bank statements. `mapping_incomplete`, `too_many_rows` and
  // `fx_needed` (above) also answer these procedures.
  /** Import with rows that can't be read and aren't skipped ("3 lines can't be read…"). */
  'rows_unread',
  /** *Statement to* before the last line or after today. */
  'period_to_invalid',
  /** No balance column and no closing balance typed. */
  'closing_needed',
  /** Every line in the file is already imported on the account. */
  'nothing_new',
  // Finance slice 14 PR 2 (decision 0095): Clear with a journal. `fx_after_date` also answers.
  /** A clearing journal dated before the money came in (`field: 'date'`). */
  'clearing_before',
  /** A clearing journal's target changed, or given to a draft made without one. */
  'clears_fixed',
])
export type BadRequestReason = z.infer<typeof badRequestReason>

export const forbiddenReason = z.enum([
  'permission',
  'two_step_setup_required',
  'own_access',
  'owner_only',
  'invitation_email_mismatch',
  /** A granter limited to some entities can only give access within them. */
  'entity_limit',
  /**
   * A granter limited to projects can only give projects within their own access, never
   * companies or all companies (decision 0030).
   */
  'project_limit',
  /** A member limited to projects can't add new ones: a new project would sit outside their limit. */
  'project_limit_create',
  /** A create would go over the plan's limit (projects, entities, people). */
  'plan_limit',
  /** The target role, person or invitation can do things the viewer can't (permission ceiling). */
  'wider_permissions',
  /** Organization-wide changes need access to every company. */
  'all_entities_required',
  /** Built-in roles never change. */
  'built_in_role',
  /** Nobody edits or deletes the role they hold. */
  'own_role',
  /** The caller's own membership or role changed during the request: reload to continue. */
  'access_changed',
  /** A Vento Real Estate staff account can't create or join an organization (decision 0023). */
  'staff_account',
  /** Deciding a step of your own approval request, whatever your role. */
  'own_request',
  /**
   * Seeing the request but not eligible to decide its current step: the role isn't in the step,
   * has no Approve in the module, company access doesn't cover it, decided an earlier step, or the
   * action excludes this person. The message says which.
   */
  'not_eligible',
  /** Editing, archiving or hiding photos on someone else's diary entry, or after 24 hours. */
  'not_author',
  // Sales & CRM (slice 2): KYC maker-checker (owner answer 3).
  /** The sale's agent verifying their own buyer while someone else could. */
  'verifier_is_agent',
  /** Whoever last saved the KYC details verifying them while someone else could. */
  'verifier_is_maker',
  // Payments (slice 2): clearing held cash is the checker for recording it.
  /** "You recorded this receipt, so someone else with Compliance access clears it." */
  'clearer_is_recorder',
  /** The sale's agent clearing their own buyer's cash while someone else could. */
  'clearer_is_agent',
  // Sales slice 4: erasing a declined applicant who declared public office (security M2).
  /** *Asked us to stop* on an applicant who said yes to public office needs Compliance edit too. */
  'compliance_needed',
  // Sales slice 5: a sales register import, and its Undo, are Owners' and Admins' (owner, 14 Dec).
  'owner_or_admin_only',
  // Finance slice 2: Accounting is kept per company (plan §6).
  'company_level_required',
])
export type ForbiddenReason = z.infer<typeof forbiddenReason>

export const conflictReason = z.enum([
  'rc_number_taken',
  'last_owner',
  'last_entity',
  'already_member',
  'already_invited',
  'already_onboarded',
  'invitation_expired',
  'invitation_withdrawn',
  'invitation_not_pending',
  'account_exists',
  'not_archivable',
  /** An archived entity of this organization was chosen for access; choose again. */
  'entity_unavailable',
  /**
   * An archived project was chosen for access (choose again), or an invitation's project was
   * archived before it was accepted.
   */
  'project_unavailable',
  /** Another live role already has this name (any case, built-ins included). */
  'role_name_taken',
  /** Someone saved the role since it was loaded; `changedByName` says who. */
  'role_changed',
  /** Active members or open invitations hold the role; `holders` has the counts. */
  'role_in_use',
  /** The chosen role was deleted meanwhile; choose another. */
  'role_unavailable',
  /** 50 custom roles already. */
  'role_limit',
  /** The entity is archived; restore it to make changes. */
  'entity_archived',
  /** Restore of an entity that is already active. */
  'not_restorable',
  /**
   * The tab names a different organization than the session (decision 0013). The web never
   * shows the message; it reloads into the session's organization with a notice.
   */
  'organization_changed',
  /** A Vento Real Estate console change the platform operation refused; `message` is its own sentence. */
  'platform_refused',
  /** The console change was previewed against a state that has since moved; `changedByName` says who. */
  'platform_stale',
  /**
   * Customer invite or resend to an email that is a Vento Real Estate staff account, or accepting
   * a customer invitation with one; `staffAccounts` lists the emails on invite.
   */
  'staff_account',
  /** Staff sign-up: the invited email got a customer account after the invitation was sent. */
  'staff_customer_account',
  /** A pending approval request for this record and action exists; `requestId` opens it. */
  'approval_pending',
  /** The request passed its 7 days; it now reads expired. */
  'approval_expired',
  /** The record changed after the request was made, so it expired instead of running. */
  'approval_stale',
  /** Someone decided this step a moment ago; `changedByName` says who. */
  'approval_decided',
  /** The request is no longer pending (approved, rejected, cancelled or expired). */
  'approval_not_pending',
  /** A money action with nobody else eligible to approve: refused before anything is saved. */
  'no_approver',
  /** Another approval rule already covers this action, amount and company scope. */
  'approval_rule_exists',
  /** Someone saved or deleted the rule since it was loaded; `changedByName` says who. */
  'approval_rule_changed',
  /** The role is named in approval rules; `count` says how many. */
  'role_in_rule',
  /** An export over the row cap; `count` is how many rows the filters match. */
  'too_many_rows',
  /** Someone saved the record since it was loaded; `changedByName` says who (land). */
  'stale',
  /** The parcel is archived: read-only until restored (and no project reopens onto it). */
  'parcel_archived',
  /** Edit stages: a stage that has started or has documents stays. */
  'stage_started',
  /** Removing the only file behind a granted stage. */
  'evidence_for_granted',
  /** Undo after 2 minutes, by someone else, or after a later change: it's a new update now. */
  'undo_expired',
  /** **Add as a separate document** with a name this type already uses on the parcel. */
  'document_name_taken',
  /** The parcel's vault is full (200 documents); new versions of existing ones still go in. */
  'too_many_documents',
  /**
   * An action that refuses without a rule (decision 0026) found none for the record's company:
   * "Clearing an encumbrance needs an approval rule…".
   */
  'no_rule',
  /** Archiving a parcel with an active encumbrance ("Clear the caveat before archiving …"). */
  'encumbered',
  /**
   * Archiving a company whose parcels have an active encumbrance; `count` is how many parcels:
   * "2 parcels in Parkview Estates Ltd have an active encumbrance. Clear them first."
   */
  'entity_encumbered',
  /** Editing an encumbrance while a request to clear it waits. */
  'clearing_pending',
  /** The encumbrance is cleared: frozen, nothing changes it. */
  'encumbrance_cleared',
  /** Removing the only kept version of an encumbrance's evidence or clearance. */
  'evidence_for_encumbrance',
  /**
   * A new sale on a parcel an active encumbrance blocks (decision 0027): "Court order
   * FHC/L/CS/1182/2026 blocks new sales on Plot 22, Folu Ayo." Raised for Projects and Sales.
   */
  'sales_blocked',
  // Projects & site (slice 1).
  /** Another non-archived project has this name (any case). */
  'name_taken',
  /** The project is archived: read-only until restored. */
  'project_archived',
  /** A status move that isn't one step (or planning → construction). */
  'status_not_next',
  /** Leaving planning without both planned dates. */
  'status_needs_dates',
  /** New project dates would leave a phase or milestone outside them. */
  'phases_outside_dates',
  /** Removing a phase that has started or has milestones. */
  'phase_in_use',
  /** Planned dates are the baseline: they change only in planning ("Move the forecast date instead."). */
  'baseline_locked',
  /** Removing (or marking again) a milestone that is done. */
  'milestone_done',
  /** Removing a milestone that holds evidence (append-only, so it stays in the history). */
  'milestone_has_evidence',
  /** Reopening a milestone that isn't done. */
  'not_done',
  /** Archiving a parcel an open project is built on. */
  'on_open_project',
  // Projects & site (slice 2): the site diary.
  /** The phone-made id belongs to an entry saved by someone else. */
  'client_id_taken',
  /** The entry was saved on this phone by someone else (`expectedUserId` isn't the caller). */
  'other_person',
  /** The author's 24 hours to edit have passed: a correction is a new entry. */
  'edit_window',
  /** The diary entry is archived: restore it first (also for its issue). */
  'entry_archived',
  // Projects & site (slice 3): BoQ, rates and budget.
  /** A material's unit, once it has rates or BoQ items ("… its unit stays."). */
  'unit_in_use',
  /** Linking a BoQ item to a material priced in another unit. */
  'unit_mismatch',
  /** The material is archived: no new quotes or links until it's restored. */
  'material_archived',
  /** The project's area was removed (archived) since the item was made: the item can't use it. */
  'area_archived',
  /** A project already with 10,000 BoQ items. */
  'too_many_items',
  /** Removing a BoQ item a purchase order uses (slice 4). */
  'item_costed',
  /** Keep as original budget on a project that already has one (it's kept once). */
  'already_baselined',
  /** Keep as original budget before construction has started. */
  'not_started',
  /** Keep as original budget with a BoQ total of ₦0. */
  'empty_boq',
  /** Withdrawing a rate that came from a purchase order (slice 4). */
  'rate_from_po',
  // Projects & site (slice 3): BoQ import.
  /** The import was imported, undone or discarded already. */
  'job_not_staged',
  /** Check or Import before every declared row arrived. */
  'rows_missing',
  /** Import with rows still to fix ("3 rows still need fixing."). */
  'rows_need_fixing',
  /** A phase rows point at was removed from the project since the preview. */
  'phase_removed',
  /** Undo of an import whose items are on purchase orders (slice 4). */
  'import_costed',
  /** Undo of an import already undone. */
  'already_undone',
  /** Import with every row skipped: nothing would be added. */
  'nothing_to_import',
  /** Three imports already waiting for this person, or twenty in the organization. */
  'too_many_imports',
  // Projects & site (slice 4 PR 1): budget controls (decision 0038).
  /** A change to this BoQ item (or an Undo of this import) already waits for approval. */
  'waiting_for_approval',
  /** Supersede original budget on a project whose original budget isn't kept yet. */
  'not_baselined',
  /** Import again (or change the preview) while the import waits for approval. */
  'job_waiting',
  /** Fifty BoQ changes already waiting for this person on this project (security M2). */
  'too_many_waiting',
  /** Supersede original budget when every phase already equals its original (review 9). */
  'nothing_to_supersede',
  // Projects & site (slice 4 PR 2): vendors and statutory rules.
  /** The vendor is archived: restore it before changing it or adding registrations. */
  'vendor_archived',
  /** Archiving a vendor with open or waiting POs ("… has 2 open POs. Close or cancel them …"). */
  'vendor_has_open_pos',
  /** Removing a registration that was removed already. */
  'already_removed',
  /** No `vat.standard_rate` rule covers the date (platform configuration missing). */
  'vat_rule_missing',
  // Projects & site (slice 4 PR 4): requests and purchase orders.
  /** A PO to a vendor whose current registration has expired ("Upload the renewed certificate …"). */
  'registration_expired',
  /** Cancelling a request whose lines are on a PO ("MR-0012 is on PO-0007. Cancel the PO first."). */
  'request_ordered',
  /** The request was cancelled already. */
  'request_cancelled',
  /** A request line already on another PO line. */
  'request_line_taken',
  /** A PO line's phase isn't its BoQ item's phase (or its request isn't this project's). */
  'phase_mismatch',
  /** Changing or sending a PO that isn't a draft (approved POs don't change). */
  'not_draft',
  /** Closing (or cancelling) a PO that isn't open. */
  'po_not_open',
  /** Cancelling a PO part of which has arrived ("Close it instead."). */
  'po_partly_received',
  /** The PDF of a PO that isn't issued yet. */
  'po_not_issued',
  /** The PDF couldn't be made ("Try again."); approval is never blocked by it. */
  'pdf_failed',
  /** Archiving a project with an open or waiting PO ("Close or cancel PO-0007 …"). */
  'po_open',
  /** Moving a project with purchase orders to another company. */
  'project_has_pos',
  // Projects & site (slice 4 PR 6): goods received.
  /** More accepted than is left on a PO line ("Only 400 bags are left on PO-0007 for …"). */
  'over_receipt',
  /** Reversing a receipt that was reversed already. */
  'already_reversed',
  /** Reversing a receipt on a closed PO. */
  'po_closed',
  /** Reversing a delivery Finance has billed (unreachable until vendor bills). */
  'goods_billed',
  // Sales & CRM (slice 1): units and price lists.
  /** Another unit type of the project has this name (any case). */
  'type_name_taken',
  /** Removing a unit type that units or prices use. */
  'type_in_use',
  /** Another unit of the project has this number (any case, archived ones included). */
  'number_taken',
  /** Holding back, archiving or re-numbering a unit with a reservation or a sale. */
  'has_sale',
  /** Changing an archived unit: restore it first. */
  'unit_archived',
  /** A unit's new type would change its list price: prices change only through a price list. */
  'type_changes_price',
  /** A draft prices a unit that was archived ("A-14 is archived. Remove its price …"). */
  'unit_archived_priced',
  /** A second draft price list on a project ("Phase 3 prices is already a draft …"). */
  'draft_exists',
  /** Another approved list of the project starts on this date. */
  'date_taken',
  /** Changing or deleting an approved price list. */
  'prices_locked',
  /** Unlinking a blocked parcel from a project with units. */
  'parcel_blocks_units',
  /** Removing a project area that live units use ("Block A has 20 units …"). */
  'area_has_units',
  // Sales & CRM (slice 2): buyers and KYC.
  /** The phone, email or RC number matches other contacts; `matches` lists them (Create anyway). */
  'possible_duplicate',
  /** **Use {name}** on a contact that is already a buyer; `contact` opens it. */
  'already_buyer',
  /** Changing a contact's shared details that the editor couldn't change from its other roles. */
  'shared_fields_locked',
  /** The buyer is archived: restore it before changing it or its KYC. */
  'buyer_archived',
  /** The ID number is already on another buyer's own KYC; `contact` opens it. */
  'id_number_taken',
  /** Verify with details missing; `missing` lists them in the form's words. */
  'kyc_incomplete',
  /** Verify with an ID that expired before today in Lagos. */
  'id_expired',
  /** Verify without source of funds while it's required. */
  'source_of_funds_needed',
  /** Verify on a record that's verified already. */
  'already_verified',
  /** Flag before any KYC details were saved. */
  'kyc_not_collected',
  /** Flag on a record that is flagged already (its note stands until it is verified). */
  'already_flagged',
  /** No `aml.source_of_funds_threshold` rule covers the day (platform configuration missing). */
  'aml_rule_missing',
  // Payments (slice 1): payment plan templates.
  /** A 21st live template ("Keep up to 20 live plans. Retire one first."). */
  'too_many_templates',
  /** Deleting a template a subscription used ("… Retire it instead."). */
  'template_in_use',
  /** Retiring, deleting or unsetting the default ("Pick another default first."). */
  'default_retire',
  /** Changing or making default a retired template ("Restore 24 months first."). */
  'template_retired',
  /** A letter with the placeholder terms can't be emailed or shared ("Set the project's letter terms…"). */
  'terms_placeholder',
  // Sales slice 3: the availability and price sheet and its share link.
  /** The project has no current approved price list ("… Prices can be shared once one is approved."). */
  'no_current_list',
  /** No unit is sellable ("No units are available to share."). */
  'none_available',
  /** Create link while one is live: one live link per project. */
  'link_exists',
  /** Undo of a turned-off link after 15 minutes, or once a newer link exists. */
  'undo_too_late',
  // Sales slice 3: reserve and subscribe.
  /** Another agent reserved or sold the unit a moment ago ("A-14 was just reserved by Grace Umeh. …"). */
  'unit_taken',
  /** The unit is held for another buyer ("… reserved for Ifeoma Nnaji until 5 Dec, 14:00. Release it first."). */
  'unit_reserved',
  /** Land is available and the project has no linked parcel ("Link the land … before selling its units."). */
  'no_land_linked',
  /** The unit has no price on the current list, or isn't released. */
  'no_price',
  /** The project is archived, completed or its company archived: nothing new is sold on it. */
  'project_closed',
  /** A reservation extended once already ("This reservation was already extended once."). */
  'already_extended',
  /** Extend or release a reservation that isn't active any more. */
  'reservation_ended',
  /** The current list or the unit's price differs from the flow's; `newListPrice` is the price now. */
  'prices_changed',
  /** The schedule the server builds differs from the preview's ("The plan changed. …"). */
  'plan_changed',
  /** A discount for this unit already waits for approval; `requestId` opens it. */
  'discount_pending',
  /** The unit has an open subscription. */
  'already_sold',
  /** Owner decision B: the agent already has the most active holds allowed (Settings → Sales). */
  'hold_limit',
  /** Extend offer on a subscription that isn't offered. */
  'not_offered',
  /** Extend offer to or past the first instalment ("The first instalment is due on 14 Jan 2027. …"). */
  'extend_past_first_instalment',
  /** Email a letter to a buyer with no email address. */
  'no_email',
  /** Email or share a void letter. */
  'letter_void',
  /** Archive a buyer with an open reservation or subscription. */
  'buyer_has_sale',
  // Payments (slice 2): receipts and collection accounts.
  /** A receipt on a lapsed, cancelled or defaulted subscription ("SUB-0142 lapsed on …"). */
  'subscription_closed',
  /** The allocation preview no longer matches ("SUB-0142 changed while you were recording…"). */
  'allocation_changed',
  /** Same reference and amount in the company within 90 days; `receipt` opens it. Record anyway. */
  'possible_duplicate_receipt',
  /** A receipt in another currency than the plan's (Release 1). */
  'wrong_currency',
  /** The account isn't the subscription company's, or not in the plan's currency. */
  'account_not_company',
  /** The company already has a live account with this bank and number. */
  'account_taken',
  /** A receipt names the account: its number, bank and currency are frozen. */
  'account_in_use',
  /** A held receipt has no PDF or email until it's cleared. */
  'receipt_held',
  /** Clearing a receipt that isn't held (cleared or reversed meanwhile). */
  'not_held',
  'request_key_reused',
  // Finance slice 2: the ledger (decisions 0057 and 0063).
  /** Dated on or before the company's `locked_through` ("The books are locked through 30 Nov…"). */
  'books_locked',
  /** Dated on or before the books' start once the opening balances are sent. */
  'books_before_start',
  /** A bank account's own ledger account was archived in the chart; Finance or support restores it. */
  'ledger_account_archived',
  // Finance slice 2: the chart of accounts (plan §4). Each message names the account or company.
  /** Another account already has the code ("Code 6150 is already used by Insurance."). */
  'code_taken',
  /** The class doesn't match the code's first digit ("Codes starting 6 are costs. …"). */
  'code_range',
  /** A posting role maps to the account: it can't be archived or switched off. */
  'role_account',
  /** The account has a balance in a company ("… has ₦1,250,000.00 on this account."). */
  'has_balance',
  /** A bank account's own ledger account: Bank accounts looks after it. */
  'bank_account',
  /** Switching an account in a company Accounting hasn't set up yet (no books row). */
  'ledger_not_set_up',
  /** Slice 7: Send reminder between 20:00 and 08:00 Lagos. */
  'quiet_hours',
  // Sales slice 7: statements of account.
  /** Three statements emailed to one sale's buyer today already. */
  'recently_sent',
  // Sales slice 4: the buyer application form.
  /** The organization already has 500 open links ("… Withdraw some first."). */
  'too_many_open_links',
  /** Send again or Withdraw on a link that isn't open (submitted, ended, already sent again). */
  'not_sent',
  /** Accept or decline an application that isn't waiting for review. */
  'not_submitted',
  /** Accept for an existing contact of the other kind (a company's application for a person). */
  'kind_mismatch',
  /** Use {name} with an application whose ID number isn't the one on that buyer's KYC. */
  'id_differs',
  // Payments slice 3: an opening position for a sale another import (or no import) added.
  'not_imported',
  // Sales slice 5: the sales register import.
  /** Import found the project or the rows different from the last check; nothing was written. */
  'rows_changed',
  /** Undo of an import something now depends on (a receipt, letter, reservation, KYC…). */
  'import_used',
  // Sales slice 6: allocation. Each message comes from `allocationReason`.
  /** Allocate a sale that isn't active or completed ("Only sold units can be allocated."). */
  'not_sold',
  /** The sale or its unit already has a current allocation ("A-14 is already allocated."). */
  'already_allocated',
  /** Cleared % paid is below the threshold ("38% paid · allocation from 50%"). */
  'below_threshold',
  /** Enough paid only with cash held for AML review ("… It counts once cleared."). */
  'held_cash',
  /** The buyer's KYC isn't satisfied (verified, ID in date, source of funds when due). */
  'kyc_not_satisfied',
  /** An instalment is overdue ("… Allocation waits until it's paid."). */
  'overdue',
  /** Reissue on a sale with no current allocation. */
  'not_allocated',
  /** Reissue on an allocation recorded from the sales register: it has no letter. */
  'import_allocation',
  /** Reissue past the allocation letter's version cap (20); a 21st signed contract version. */
  'too_many_versions',
  /** A signed contract, or a call, on a sale that lapsed, was cancelled or defaulted. */
  'sale_ended',
  /** Slice 7: a call on a sale paid in full: nothing to chase. */
  'sale_not_live',
  // Payments slice 5: refunds.
  /** A refund payment above what is still due ("Only ₦13,800,000.00 is still due."). */
  'over_due',
  /** The account isn't the refund company's, live, in the refund's currency. */
  'account_unavailable',
  // Sales slice 7: ending a sale (decision 0051). Each message names the sale or receipt.
  /** Not offered or active (cancel), or not active (default). */
  'not_endable',
  'fully_paid',
  /** Mark as defaulted with nothing overdue. */
  'not_overdue',
  /** Cash held for AML review on the sale: clear or reverse it first. */
  'cash_held',
  /** A receipt reversal on the sale waits for approval: decide it first. */
  'reversal_waiting',
  /** An ending of the sale already waits for approval. */
  'end_waiting',
  /** What the sale received moved while the sheet was open. */
  'money_received',
  // Sales slice 8: reschedule a payment plan. Each message names the sale or receipt.
  /** The sale isn't active (offered, completed or ended). */
  'not_active',
  /** Nothing is unpaid on the sale. */
  'nothing_left',
  /** Only fees (charges) are unpaid: nothing to spread over months (plan question 1). */
  'only_charges_left',
  /** The deposit isn't fully paid (possible after a reversal on an active sale). */
  'deposit_unpaid',
  /** A new schedule waits for approval on the sale (the ending sheet's blocker). */
  'reschedule_waiting',
  /** The schedule the server works out differs from the sheet's (a payment landed). */
  'schedule_changed',
  /** The sale's rows don't add up to its money read, or it holds credit beside a balance. */
  'money_mismatch',
  // Finance slice 3: starting the books (plan §4, §5). Each message names the company.
  /** Changing the start date while the opening balances wait for approval. */
  'start_frozen',
  /** Changing the start date once the books have started. */
  'books_started',
  // `not_started` (above) also answers resuming a catch-up or adjusting before the books start.
  /** Changing opening balances that wait for approval. */
  'opening_sent',
  /** A typed opening line on a control account (plan Q5). */
  'control_account',
  /** A typed opening line on an account archived or switched off in the company. */
  'account_off',
  /** A typed or journal line on a bank parent (1100, 1150): its bank accounts take the lines. */
  'bank_parent',
  /** Sending opening balances whose debits and credits differ. */
  'not_balanced',
  /** Sending opening balances with no start date. */
  'start_not_set',
  /** Opening balances above the entry's 30,000-line limit (plan §12). */
  'too_many_lines',
  /** A register import with paid to date, or its Undo, while the openings wait (plan Q1). */
  'openings_waiting',
  /** Changing a posted round of opening balances (adjust them instead). */
  'opening_posted',
  /** Sending opening balances with no line at all. */
  'nothing_to_send',
  /** A typed opening line on an account that needs a dimension a typed line can't carry. */
  'account_dimension',
  /** Moving the financial year once any company's books have started (slice 4 owner Q1). */
  'financial_year_fixed',
  // Finance slice 5: manual journals (plan §4).
  /** Changing a journal draft that waits for approval. */
  'draft_sent',
  /** Changing a journal draft that is posted or discarded. */
  'draft_closed',
  /** Drafting a journal before the company's books have started. */
  'books_not_started',
  /** Sending a journal with fewer than two lines. */
  'too_few_lines',
  /** Reversing an entry that is itself a reversal. */
  'is_reversal',
  // Finance slice 6: month locking (plan §4).
  /** Locking while the catch-up is still posting records since the start. */
  'catching_up',
  /** Locking while the catch-up is stopped on a record. */
  'catch_up_stopped',
  /** Locking a month that hasn't ended in Lagos. */
  'month_not_ended',
  /** Locking through the books' start month or earlier. */
  'before_books',
  /** The month is already locked. */
  'already_locked',
  /** Locking while a reopen for the company waits for approval. */
  'reopen_waiting',
  /** The lock moved since the person looked. */
  'lock_changed',
  /** More close checklist items are open than the person saw. */
  'checklist_changed',
  /** Reopening a month that isn't locked. */
  'not_locked',
  // Finance slice 7: FX rates and revaluation (plan §4).
  /** A live rate for the currency, day and source exists already (`rateId` names it). */
  'rate_exists',
  /** More than 10% from the last live rate for the currency (`previous`, `percent`), unconfirmed. */
  'rate_jump',
  /** Correcting or removing a rate a record used (withdraw it instead). */
  'rate_used',
  /** Changing a rate that was withdrawn. */
  'rate_withdrawn',
  /** Withdrawing a rate nobody used (correct or remove it instead). */
  'rate_not_used',
  /** Revaluing a month-end that hasn't come in Lagos. */
  'not_reached',
  /** Revaluing the start once a month after it is locked. */
  'start_locked',
  /** A currency with a foreign balance has no rate in the date's window. */
  'rate_missing',
  /** An archived or switched-off account still holds a difference to move. */
  'account_unusable',
  /** The units, rates or differences changed since the preview. */
  'revaluation_changed',
  /** Every foreign balance is already at the date's rate. */
  'nothing_to_revalue',
  // Finance slice 8: bills (plan §4).
  /** The same invoice from the vendor in the company on a bill that isn't void (`bill`). */
  'invoice_exists',
  /** A PO line billed beyond what is received and not billed (`poLineId`, `left`). */
  'over_unbilled',
  /** Old-books lines above the company's 2110 balance less what other bills hold (`left`). */
  'old_books_over',
  /** The lines and the typed invoice total differ by ₦1.00 or more. */
  'invoice_total_differs',
  /** A PO that is draft or cancelled. */
  'po_not_billable',
  /** A line on an account bills can't post to (bank, tax, control, equity, income). */
  'account_not_allowed',
  /** Changing a bill that isn't a draft (waiting, approved, paid or void). */
  'bill_not_draft',
  /** Send for approval without the invoice attached. */
  'invoice_missing',
  /** Voiding a void bill. */
  'bill_void',
  /** Voiding a bill with a payment (slice 9). */
  'bill_paid',
  /** Voiding (or, slice 9, paying) an approved bill while its void waits for approval (0082). */
  'void_pending',
  /** No WHT rule for a category and residency on the day (platform data missing). */
  'wht_rule_missing',
  /** Making a person with a sealed NIN or Tax ID a company (decision 0081). */
  'tax_id_held',
  // Finance slice 9: bill payments (plan §4). `bill_void`, `void_pending`, `stale`,
  // `wht_rule_missing`, `account_unavailable`, `request_key_reused`, `books_not_started`,
  // `books_locked` and `books_before_start` (above) also answer a payment.
  /** Paying a draft, waiting or paid bill. */
  'bill_not_payable',
  /** Settling more than is left on the bill (`left`). */
  'over_outstanding',
  /** WHT to a resident person's state with no state of residence on file. */
  'wht_state_missing',
  /** WHT would take the whole payment: nothing leaves the bank. */
  'bank_not_positive',
  // Finance slice 9 PR 3 (decision 0084): reversing a bill payment. `stale`, `books_locked`,
  // `account_off` and the engine's `no_rule` and `no_approver` (above) also answer it.
  /** Reversing a payment that is already reversed. */
  'payment_reversed',
  /** Reversing a payment whose reversal already waits for approval (`requestId`). */
  'reversal_pending',
  // Finance slice 10 (plan §4; decision 0085): WHT remittances. `stale`, `account_unavailable`,
  // `books_locked`, `books_before_start`, `books_not_started` and `request_key_reused` (above)
  // also answer one.
  /** No live payment with WHT left to remit in the period on or before the day. */
  'nothing_to_remit',
  /** A payment the remittance would cover has a reversal waiting (`requestId`). */
  'reversal_waiting',
  /** Reversing a payment whose WHT is on a live remittance (decision 0085). */
  'wht_remitted',
  /** Archiving a company with WHT kept back and not yet remitted (`amount`). */
  'wht_unremitted',
  /** Archiving a company while a WHT remittance's reversal waits for approval (decision 0086). */
  'wht_reversal_waiting',
  /** Emailing a credit note already sent 3 times today (the message names it). */
  'too_many_emails',
  // Slice 10 PR 4 (decision 0086): reversing a remittance. `reversal_pending`, `books_locked`,
  // `account_off` and the engine's `no_rule` and `no_approver` (above) also answer it.
  /** Reversing, or emailing the credit notes of, a remittance that is reversed. */
  'remittance_reversed',
  // Finance slice 11 (plan §4; decisions 0061, 0087): Paystack. `stale` and
  // `account_unavailable` (the settlement account, above) also answer these procedures.
  /** Paystack didn't accept the secret key (its 401). Nothing is stored. */
  'key_rejected',
  /** The same secret key is pending or live for a company (the message names it). */
  'key_in_use',
  /** The company already has a connection waiting for approval (`requestId`). */
  'already_pending',
  /** The connection was already decided (sent, live, cancelled). */
  'not_pending',
  /** The connection isn't live (disconnected, replaced). */
  'not_live',
  /** Try again with no failed virtual account to retry. */
  'nothing_to_retry',
  /** Try again on a buyer whose contact still lacks what Paystack needs (the words name it). */
  'still_missing',
  /** Editing or archiving a gateway account: Paystack keeps it up to date. */
  'gateway_account',
  // Finance slice 12 (plan §4). `nothing_to_retry` (above) also answers Try again on payments.
  /** Check for a missed transfer for a buyer with no virtual account on the company's account. */
  'no_virtual_account',
  /** Paystack's once-every-10-minutes Requery rule (`retryAt`, Lagos time in the words). */
  'requery_too_soon',
  /** The company has no live Paystack connection. */
  'not_connected',
  /** A card payment link the sale can't have (the words say why). */
  'link_unavailable',
  // Finance slice 13 (plan §4; decisions 0092, 0093). `not_connected`, `subscription_closed`,
  // `allocation_changed` and `wrong_currency` (a sale in another currency than naira, above)
  // also answer these procedures.
  /** Mark explained on a settlement that adds up. */
  'nothing_to_explain',
  /** Mark explained on a settlement already explained (the words say by whom). */
  'already_explained',
  /** Matching, leaving or closing a queue row that is no longer open (the words say who did). */
  'unmatched_not_open',
  /** Matching money in another currency: refund it in Paystack, then close it. */
  'currency_not_ngn',
  /** Closing naira in the queue: it is matched, never closed. */
  'close_naira',
  // Finance slice 14 (plan §4; decisions 0094, 0095). `job_not_staged`, `too_many_imports`,
  // `undo_expired`, `allocation_changed`, `subscription_closed`, `wrong_currency`,
  // `books_not_started` and `possible_duplicate_receipt` (above) also answer these procedures.
  /** A statement into a gateway account (Paystack reads its own settlements). */
  'account_not_bank',
  /** A statement into an archived bank account. */
  'account_archived',
  /** Undo import with lines already matched (the words count them). */
  'undo_matched',
  /** Confirming, linking, matching or leaving a line that's no longer open (the words say who). */
  'line_not_open',
  /** A receipt or bank item from a line on or before the books' start (only linking is allowed). */
  'line_before_start',
  /** A receipt from money out, or a bank item template on the wrong side (PR 2). */
  'line_direction',
  /** Linking a line to a receipt or settlement that isn't one of its candidates. */
  'not_a_candidate',
  /** A foreign bank item with no FX rate for the day (PR 2). */
  'fx_rate_missing',
  /** A bank item template that doesn't fit the line's direction (PR 2). */
  'template_direction',
  /** A clearing journal already waiting for the row or line (PR 2). */
  'clearing_waiting',
  /** A clearing journal already drafted (not sent) for the row or line (PR 2). */
  'clearing_drafted',
  /** A clearing journal whose row or line was matched or cleared meanwhile (PR 2). */
  'clears_not_open',
  // Three ways to get paid B3: transfer notices.
  /** "Not in the bank" on a notice already received or closed. */
  'already_closed',
  /** Record receipt from a notice another receipt has already answered. */
  'notice_closed',
  // B3b: a Paid twice? check someone has already checked.
  'already_checked',
])
export type ConflictReason = z.infer<typeof conflictReason>

/**
 * A manual journal's line refusal (Finance slice 5 plan §4): the line (1-based, as the sheet
 * numbers them; absent for the journal as a whole) and the field the words sit under. Bills
 * (Finance slice 8) and vendor tax details use the same pair, with their own fields appended.
 */
export const JOURNAL_FIELDS = [
  'account',
  'amount',
  'project',
  'counterparty',
  'rate',
  'reason',
  'date',
  'quantity',
  'phase',
  'vat',
  'line',
  'vendor',
  'purchaseOrder',
  'invoiceNumber',
  'invoiceDate',
  'billDate',
  'dueDate',
  'invoiceTotal',
  'invoiceFile',
  'taxId',
  'state',
] as const
export type JournalField = (typeof JOURNAL_FIELDS)[number]
const lineRefusal = {
  position: z.number().int().min(1).optional(),
  field: z.enum(JOURNAL_FIELDS).optional(),
}

/**
 * Errors every procedure may return. `message` is always end-user copy from the spec;
 * `data.reason` lets the web choose a screen or state without parsing the message.
 */
export const errorMap = {
  /**
   * Password rules checked on the server (reuse, or length and number where zod didn't run), and
   * `role_needs_two_step`: a role that can manage money, payroll or access sent without two-step.
   */
  BAD_REQUEST: {
    status: 400,
    message: 'Check the highlighted fields',
    data: z.object({
      reason: badRequestReason,
      /** `outside_nigeria`: swapping easting and northing would put the beacons in Nigeria. */
      swapSuggested: z.boolean().optional(),
      /** `file_unavailable` on a diary save: the uploads to send again (the outbox re-uploads them). */
      fileIds: z.array(id).optional(),
      ...lineRefusal,
    }),
  },
  UNAUTHORIZED: {
    status: 401,
    message: 'Please sign in',
    data: z.object({ reason: unauthorizedReason }),
  },
  FORBIDDEN: {
    status: 403,
    message: "You don't have access to this",
    data: z.object({
      reason: forbiddenReason,
      /** Who to ask, e.g. "Olumide Bankole". Only for `permission`. */
      askName: z.string().optional(),
      /** That person's role, e.g. "owner". */
      askRole: z.string().optional(),
      /** `plan_limit` only: which limit, and how many the plan includes. */
      limit: z.enum(LIMIT_KEYS).optional(),
      included: z.number().int().optional(),
    }),
  },
  NOT_FOUND: {
    status: 404,
    message: "We couldn't find that. It may have been removed.",
    /**
     * Only ever set for an active super-admin, so the console can open "Confirm it's you" or
     * the two-step set-up in one round trip. Everyone else gets no data.
     */
    data: z
      .object({ reason: z.enum(['console_window_closed', 'console_two_step_required']) })
      .optional(),
  },
  CONFLICT: {
    status: 409,
    message: 'That conflicts with something that already exists',
    data: z.object({
      reason: conflictReason,
      /**
       * `already_member` / `already_invited` on invitations.create: every clashing email, so the
       * invite sheet marks each row at once. `already_member` wins when both kinds clash.
       */
      alreadyMembers: z.array(z.string()).optional(),
      alreadyInvited: z.array(z.object({ email: z.string(), id })).optional(),
      /**
       * `rc_number_taken`: the company already using the RC number, for "Restore it instead"
       * when it's archived. Only companies within the viewer's access are named.
       */
      entity: z.object({ id, name: z.string(), archived: z.boolean() }).optional(),
      /** `role_changed` / `platform_stale` / `stale`: who saved it last, e.g. "Aisha Bello". */
      changedByName: z.string().optional(),
      /** `role_in_use`: active members and open invitations holding the role. */
      holders: z
        .object({ members: z.number().int().min(0), invited: z.number().int().min(0) })
        .optional(),
      /** `staff_account` on invitations.create: every email that is a staff account. */
      staffAccounts: z.array(z.string()).optional(),
      /**
       * `platform_refused`: the console's next step, e.g. an **End trial** link, or **Resend** on
       * the staff invitation already open for that email (`invitationId`).
       */
      next: z.enum(['end_trial', 'change_ai_budget', 'resend_invitation']).optional(),
      invitationId: id.optional(),
      /**
       * `approval_pending`: the request already waiting for this record and action;
       * `waiting_for_approval`: the BoQ change waiting on this item or import (Cancel request).
       */
      requestId: id.optional(),
      /** Slice 7 `cash_held` / `reversal_waiting`: the receipt to open. */
      receiptId: id.optional(),
      /** `name_taken` / `rc_number_taken` on vendors: the live vendor to open instead. */
      vendor: z.object({ id, name: z.string() }).optional(),
      /**
       * `role_in_rule`: rules naming the role; `too_many_rows`: rows matching the filters;
       * `entity_encumbered`: the company's parcels with an active encumbrance.
       */
      count: z.number().int().min(0).optional(),
      /** `over_receipt`: the PO line over, and what's left on it, so the form marks that line. */
      poLineId: id.optional(),
      left: z.string().optional(),
      /** `possible_duplicate`: the contacts the phone, email or RC number matched. */
      matches: z.array(contactMatch).optional(),
      /** `already_buyer` / `id_number_taken`: the contact to open instead. */
      contact: z.object({ id, name: z.string() }).optional(),
      /** `kyc_incomplete`: what's left, in the form's words. */
      missing: z.array(z.string()).optional(),
      /** `prices_changed`: the unit's list price now (null when it has none), for the Price step. */
      newListPrice: z.string().nullable().optional(),
      /** `possible_duplicate_receipt`: the receipt with the same reference and amount. */
      receipt: z.object({ id, number: z.string(), receivedOn: z.string() }).optional(),
      /** `rate_exists`: the live rate to correct instead. */
      rateId: id.optional(),
      /** `rate_jump`: the last live rate for the currency, and how far the new one is from it. */
      previous: z.object({ rate: z.string(), date: z.string() }).optional(),
      percent: z.string().optional(),
      /** `invoice_exists`: the bill already holding the invoice, to open instead. */
      bill: z.object({ id, number: z.string() }).optional(),
      /** `requery_too_soon`: when Paystack can be asked again. */
      retryAt: z.iso.datetime().optional(),
      ...lineRefusal,
    }),
  },
  /**
   * Finance slice 11 (plan §4): a provider Vento Real Estate calls (Paystack) didn't answer, timed
   * out or failed on its side. Nothing was stored; trying again later is safe.
   */
  SERVICE_UNAVAILABLE: {
    status: 503,
    message: "A service we rely on didn't answer. Try again in a minute.",
    data: z.object({ reason: z.enum(['provider_unavailable']) }),
  },
  TOO_MANY_REQUESTS: {
    status: 429,
    message: 'Too many attempts. Wait a minute and try again.',
    data: z.object({
      retryAfterSeconds: z.number().int().min(1),
      /** `uploads_in_progress`: 30 unfinished uploads already; finish or cancel one first. */
      reason: z.enum(['uploads_in_progress']).optional(),
    }),
  },
  /** Anything unexpected. `reference` is in the server log line too, so support can find it. */
  INTERNAL_SERVER_ERROR: {
    status: 500,
    message: 'Something went wrong on our side',
    data: z.object({ reference: z.string() }),
  },
} as const

/** The data of a FORBIDDEN error, e.g. `{ reason: 'plan_limit', limit: 'entities', included: 2 }`. */
export type ForbiddenData = z.infer<(typeof errorMap)['FORBIDDEN']['data']>

/** The data of a CONFLICT error, e.g. `{ reason: 'already_invited', alreadyInvited: [...] }`. */
export type ConflictData = z.infer<(typeof errorMap)['CONFLICT']['data']>

/** The data of a NOT_FOUND error; only the Vento Real Estate console sends any. */
export type NotFoundData = z.infer<(typeof errorMap)['NOT_FOUND']['data']>

/**
 * Procedure metadata (decision 0016). `feature` is the catalog key the procedure belongs to, or
 * null for platform procedures with no flag. The server gates on it; a test checks every
 * procedure declares it. `area: 'console'` marks console procedures (decision 0021), and
 * only those: a walk test checks both directions.
 */
export type ProcedureMeta = { feature?: FeatureKey | null; area?: 'console' }

/** Base contract builder: the shared error map, no feature declared. Use `platform` or `forFeature`. */
export const base = oc.$meta<ProcedureMeta>({}).errors(errorMap)

/** Platform procedures: no flag, in every plan (accounts, organization, team, access). */
export const platform = base.meta({ feature: null })

/** Module procedures: `const sales = forFeature('sales')`, then `sales.input(…).output(…)`. */
export const forFeature = (feature: FeatureKey) => base.meta({ feature })
