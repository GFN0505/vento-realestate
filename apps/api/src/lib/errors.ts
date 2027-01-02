import { ORPCError } from '@orpc/server'
import type {
  BadRequestReason,
  ConflictData,
  ConflictReason,
  CountLimitKey,
  ForbiddenReason,
  JournalField,
} from '@vento/shared'

// Services throw these; oRPC formats them. Messages are end-user copy.

export function notFound(
  message = "We couldn't find that. It may have been removed.",
): ORPCError<'NOT_FOUND', undefined> {
  return new ORPCError('NOT_FOUND', { message })
}

/** A rule zod can't check (it needs the stored row), with the reason the web maps to a field. */
export function badRequest(
  reason: BadRequestReason,
  message: string,
  extra?: {
    swapSuggested?: boolean
    fileIds?: string[]
    /** A manual journal's line refusal: the line and the field its words sit under. */
    position?: number
    field?: JournalField
  },
) {
  return new ORPCError('BAD_REQUEST', { message, data: { reason, ...extra } })
}

export function conflict(
  reason: ConflictReason,
  message: string,
  extra?: Omit<ConflictData, 'reason'>,
) {
  return new ORPCError('CONFLICT', { message, data: { reason, ...extra } })
}

/**
 * Finance slice 11 (plan §4): a provider (Paystack) didn't answer, timed out or failed on its
 * side. Nothing was stored, so trying again is safe.
 */
export function providerUnavailable(message: string) {
  return new ORPCError('SERVICE_UNAVAILABLE', {
    message,
    data: { reason: 'provider_unavailable' as const },
  })
}

/** Too soon to do this again; the web can say when to retry. */
export function tooManyRequests(
  message: string,
  retryAfterSeconds: number,
  reason?: 'uploads_in_progress',
) {
  return new ORPCError('TOO_MANY_REQUESTS', {
    message,
    data: { retryAfterSeconds: Math.max(1, Math.ceil(retryAfterSeconds)), reason },
  })
}

/** The tab names another organization than the session (decision 0013); the web reloads. */
export function organizationChanged() {
  return conflict(
    'organization_changed',
    'This tab is showing a different organization. Reloading…',
  )
}

export function forbidden(
  reason: ForbiddenReason,
  message: string,
  ask?: { askName: string; askRole: string },
) {
  return new ORPCError('FORBIDDEN', { message, data: { reason, ...ask } })
}

/**
 * A create would go over the plan's limit. The message is built for the caller's role
 * (owners get what to do; others get who to ask) and never names a price.
 */
export function planLimit(
  message: string,
  data: { limit: CountLimitKey; included: number; askName?: string; askRole?: string },
) {
  return new ORPCError('FORBIDDEN', { message, data: { reason: 'plan_limit' as const, ...data } })
}

/** Postgres unique_violation, optionally on a named constraint or index. */
export function isUniqueViolation(error: unknown, constraint?: string): boolean {
  const e = findPgError(error)
  return e?.code === '23505' && (!constraint || e.constraint === constraint)
}

/**
 * A foreign key refused the write, optionally a named one: foreign_key_violation (23503, a
 * reference to a row that's gone, or a NO ACTION key) or restrict_violation (23001, an ON DELETE
 * or ON UPDATE RESTRICT key: slice 4's BoQ item on a purchase order, a project's company).
 */
export function isForeignKeyViolation(error: unknown, constraint?: string): boolean {
  const e = findPgError(error)
  return (
    (e?.code === '23503' || e?.code === '23001') && (!constraint || e.constraint === constraint)
  )
}

/**
 * The guard triggers (0008 roles, 0017 approvals, 0019 files, 0021 land, 0023 encumbrances,
 * 0026 boundaries and coordinate systems, 0028 projects, 0031 project limits, 0033 the site
 * diary, 0035 and 0037 costs and imports, 0039 budget controls, 0041 vendors and statutory
 * rules, 0043 requests and purchase orders, 0045 goods received, 0047 sales, 0050 buyers and KYC,
 * 0053 payment plan templates, 0055 branding and price sheet links, 0057 sales, 0062 receipts, 0072 imported sales), named in
 * CONSTRAINT.
 */
export type GuardName =
  | 'collection_accounts_shown_guard'
  | 'members_role_not_archived'
  | 'invitations_role_not_archived'
  | 'roles_archive_unheld'
  | 'roles_not_in_rule'
  | 'files_attached_kept'
  | 'files_ready_fixed'
  | 'title_document_versions_append_only'
  | 'title_documents_kept'
  | 'parcels_kept'
  | 'title_stages_started_kept'
  | 'title_stages_fixed'
  | 'land_no_truncate'
  | 'record_counters_forward'
  | 'encumbrances_kept'
  | 'encumbrances_cleared_frozen'
  | 'encumbrances_fixed'
  | 'encumbrances_parcel_active'
  | 'parcels_not_encumbered'
  | 'encumbrances_cleared_by_approval'
  | 'title_document_versions_pinned_kept'
  | 'parcel_boundaries_parcel_active'
  | 'parcel_boundaries_fixed'
  | 'coordinate_systems_kept'
  | 'coordinate_systems_fixed'
  | 'coordinate_systems_verified_kept'
  | 'coordinate_system_defaults_kept'
  | 'coordinate_system_defaults_fixed'
  | 'coordinate_system_defaults_code_exists'
  | 'coordinate_system_defaults_no_backdating'
  | 'projects_never_deleted'
  | 'project_children_writable'
  | 'project_children_fixed'
  | 'project_parcels_parcel_active'
  | 'project_phases_remove_unstarted'
  | 'project_areas_never_deleted'
  | 'project_milestones_done_kept'
  | 'milestone_evidence_append_only'
  | 'milestone_evidence_purpose'
  | 'projects_no_truncate'
  | 'project_limits_project_active'
  | 'project_limits_fixed'
  | 'project_limits_no_truncate'
  | 'diary_never_deleted'
  | 'diary_entries_immutable'
  | 'diary_entries_content_window'
  | 'diary_photos_fixed'
  | 'diary_photos_purpose'
  | 'project_issues_fixed'
  | 'phase_budget_matches'
  | 'phase_original_budget_fixed'
  | 'material_rates_append_only'
  | 'materials_never_deleted'
  | 'materials_unit_fixed'
  | 'boq_items_same_unit'
  | 'boq_items_fixed'
  | 'projects_budget_baseline_fixed'
  | 'import_jobs_flow'
  | 'import_jobs_never_deleted'
  | 'import_job_rows_staged_only'
  | 'boq_items_import_staged'
  | 'budget_baselines_append_only'
  | 'projects_budget_baseline_forward'
  | 'contacts_never_deleted'
  | 'vendor_profiles_never_deleted'
  | 'contacts_roles_kept'
  | 'vendor_registrations_append_only'
  | 'vendor_registrations_purpose'
  | 'statutory_rules_no_overlap'
  | 'statutory_rules_fixed'
  | 'statutory_rules_no_truncate'
  | 'purchase_orders_flow'
  | 'purchase_orders_approved_by_engine'
  | 'purchase_orders_fixed_after_draft'
  | 'purchase_orders_never_deleted'
  | 'purchase_order_lines_draft_only'
  | 'purchase_order_subtotal_matches'
  | 'material_requests_never_deleted'
  | 'material_request_lines_fixed'
  | 'goods_receipts_append_only'
  | 'goods_receipts_po_open'
  | 'goods_receipts_vendor_matches'
  | 'goods_receipt_lines_fixed'
  | 'goods_receipt_lines_rate_matches'
  | 'goods_receipt_within_order'
  | 'goods_receipt_photos_fixed'
  | 'goods_receipt_photos_purpose'
  | 'parcel_status_retired'
  | 'sales_children_writable'
  | 'units_never_deleted'
  | 'sales_fixed'
  | 'price_lists_approved_frozen'
  | 'price_lists_approved_by_engine'
  | 'sales_no_truncate'
  | 'buyer_profiles_never_deleted'
  | 'buyer_kyc_never_deleted'
  | 'organization_data_keys_kept'
  | 'contacts_buyer_identity'
  | 'buyer_kyc_documents_append_only'
  | 'buyer_kyc_documents_purpose'
  | 'buyer_kyc_reviews_append_only'
  | 'buyer_kyc_status_moves'
  | 'payment_plan_templates_fixed'
  | 'payment_plan_template_projects_fixed'
  | 'payments_no_truncate'
  | 'brandings_organization_kept'
  | 'brandings_fixed'
  | 'brandings_logo_purpose'
  | 'files_image_size_fixed'
  | 'price_sheet_links_never_deleted'
  | 'price_sheet_links_fixed'
  | 'price_sheet_links_turn_off'
  | 'branding_no_truncate'
  | 'sales_history_kept'
  | 'reservations_flow'
  | 'subscriptions_flow'
  | 'subscription_charges_append_only'
  | 'sales_documents_fixed'
  | 'sales_documents_file_purpose'
  | 'units_status_moves'
  | 'schedule_rows_fixed'
  | 'schedule_rows_balance'
  | 'payments_history_kept'
  | 'payments_append_only'
  | 'receipts_born'
  | 'receipts_flow'
  | 'receipts_reversal_recorded'
  | 'receipt_allocations_fit'
  | 'collection_accounts_fixed'
  | 'collection_accounts_writable'
  | 'sales_applications_never_deleted'
  | 'sales_applications_fixed'
  | 'sales_applications_status_moves'
  | 'sales_application_details_born'
  | 'sales_application_details_fixed'
  | 'sales_application_details_erased_only'
  | 'sales_applications_erased_clean'
  | 'files_copy_settles'
  | 'files_copy_source'
  | 'application_form_options_kept'
  | 'application_form_options_fixed'
  | 'import_jobs_born_staged'
  | 'import_jobs_undone_now'
  | 'import_stamp_born'
  | 'import_stamp_fixed'
  | 'units_born'
  | 'unit_allocations_flow'
  | 'unit_allocations_unit_matches'
  | 'unit_allocations_kept'
  | 'sales_contract_versions_flow'
  | 'sales_calls_flow'
  | 'payment_reminders_flow'
  | 'payment_reminder_rows_flow'
  | 'payment_reminder_requests_kept'
  | 'refunds_flow'
  | 'refund_payments_fit'
  | 'subscription_endings_flow'
  | 'subscriptions_ended_has_ending'
  | 'receipts_sale_not_ended'
  // Sales slice 8 (0087): reschedules, their rows and moved allocations.
  | 'receipt_allocations_moved'
  | 'schedule_rows_rescheduled'
  | 'schedule_reschedules_flow'
  | 'schedule_reschedules_rows'
  // Finance slice 2 (0090): the ledger.
  | 'ledger_append_only'
  | 'journal_entries_balanced'
  | 'journal_lines_valid'
  | 'journal_entries_reversal'
  | 'ledger_books_not_started'
  | 'ledger_period_locked'
  | 'ledger_before_start'
  | 'ledger_accounts_frozen'
  | 'ledger_roles_kept'
  | 'ledger_chart_kept'
  | 'books_settings_flow'
  | 'entity_record_counters_forward'
  | 'ledger_no_truncate'
  // Finance slice 2 PR 3 (0091): the open-date guards on the sources.
  | 'ledger_source_open'
  // Finance slice 3 (0093): starting the books.
  | 'opening_balances_flow'
  | 'opening_balance_lines_draft'
  // Finance slice 6 (0103): month locks move only with their record.
  | 'books_settings_lock_moves'
  | 'period_locks_append_only'
  // Finance slice 7 (0105): FX rates and revaluation.
  | 'fx_rates_guard'
  | 'fx_revaluations_append_only'
  | 'fx_revaluation_start'
  | 'fx_revaluation_lines_check'
  | 'fx_revaluations_posted'
  // Finance slice 8 (0108): vendor bills and vendor tax details.
  | 'vendor_bills_open'
  | 'vendor_bills_flow'
  | 'vendor_bill_lines_draft_only'
  | 'vendor_bill_lines_check'
  | 'vendor_bill_receipt_lines_check'
  | 'goods_receipts_not_billed'
  | 'vendor_bills_totals'
  | 'vendor_bills_posted'
  | 'vendor_profiles_tax_id'
  // Finance slice 8 PR 5 (0109): no payment while a bill's void waits for approval.
  | 'vendor_bills_void_pending'
  // Finance slice 9 (0111): bill payments and their WHT lines.
  | 'bill_payments_open'
  | 'bill_payments_append_only'
  | 'bill_payments_payable'
  | 'bill_payments_balanced'
  | 'vendor_bills_paid_status'
  | 'bill_payments_posted'
  // Finance slice 9 PR 3 (0113): a payment's reversal and its mirror entry.
  | 'bill_payment_reversals_append_only'
  | 'bill_payment_reversals_open'
  | 'bill_payment_reversals_posted'
  // Finance slice 10 (0115): WHT remittances, their items and credit notes; a remitted payment.
  | 'wht_remittances_open'
  | 'wht_remittances_append_only'
  | 'wht_credit_notes_frozen'
  | 'wht_remittance_items_coverable'
  | 'wht_remittances_balanced'
  | 'wht_remittances_posted'
  | 'bill_payment_reversals_unremitted'
  // Finance slice 11 (0119): gateway accounts never pay out or take a person's receipt.
  | 'wht_remittances_from_bank'
  | 'receipts_into_gateway'
  // Finance slice 13 (0131): a queue row is matched by one receipt at a time.
  | 'receipts_one_match'

/**
 * A database guard trigger refused the write (check_violation naming the guard). The services
 * check first, so this only maps a race or a forgotten path to the same CONFLICT copy.
 */
export function isGuardViolation(error: unknown, name: GuardName): boolean {
  const e = findPgError(error)
  return e?.code === '23514' && e.constraint === name
}

/** A guard's DETAIL and HINT (0091's `ledger_source_open` puts its reason and day there). */
export function guardDetail(error: unknown): { detail?: string; hint?: string } {
  const e = findPgError(error)
  return { detail: e?.detail, hint: e?.hint }
}

/** The SQLSTATE of a Postgres error (or one wrapped by Drizzle), if there is one. */
export function pgErrorCode(error: unknown): string | undefined {
  return findPgError(error)?.code
}

/** Postgres chose this transaction to break a deadlock (40P01): it rolled back; try once more. */
export function isDeadlock(error: unknown): boolean {
  return findPgError(error)?.code === '40P01'
}

/** A CHECK constraint (not a guard trigger) refused the write: check_violation naming it. */
export function isCheckViolation(error: unknown, constraint: string): boolean {
  const e = findPgError(error)
  return e?.code === '23514' && e.constraint === constraint
}

type PgError = { code?: string; constraint?: string; detail?: string; hint?: string }

// Drizzle wraps driver errors; the pg error is on `cause`.
function findPgError(error: unknown): PgError | undefined {
  let current: unknown = error
  for (let i = 0; i < 3 && current && typeof current === 'object'; i++) {
    const candidate = current as PgError & { cause?: unknown }
    if (typeof candidate.code === 'string') return candidate
    current = candidate.cause
  }
  return undefined
}
