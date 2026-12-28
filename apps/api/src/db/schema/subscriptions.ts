import {
  DISCOUNT_BASES,
  DISCOUNT_REASONS,
  FX_RATE_SOURCES,
  RESERVATION_RELEASE_REASONS,
  RESERVATION_STATUSES,
  SALES_DOCUMENT_KINDS,
  SALES_DOCUMENT_STATUSES,
  SALES_DOCUMENT_VOID_REASONS,
  SUBSCRIPTION_STATUSES,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  char,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  smallint,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, timestamps, timestamptz } from '../columns'
import { approvalRequests } from './approvals'
import { users } from './auth'
import { buyerProfiles } from './buyers'
import { files } from './files'
import { importJobs } from './imports'
import { organizations } from './organization'
import { paymentPlanTemplates } from './payments'
import { projects } from './projects'
import { priceChargeBasis, priceChargeDue, priceLists, units } from './sales'

// Sales slice 3 (plan §3): reservations, subscriptions, their charges, letters and letter terms.
// Organization-scoped with composite same-organization keys (decision 0012). A subscription
// belongs to its project's company (entity_id), frozen by the key on projects (organization_id,
// id, entity_id). Every money figure is numeric with its currency; the checks pin the arithmetic
// of Sales' shared contract-price maths (packages/shared/src/sales/contract-price.ts), and a
// parity test keeps the two equal. 0057 adds the guard triggers.

export const reservationStatus = pgEnum('reservation_status', RESERVATION_STATUSES)
export const reservationReleaseReason = pgEnum(
  'reservation_release_reason',
  RESERVATION_RELEASE_REASONS,
)
export const subscriptionStatus = pgEnum('subscription_status', SUBSCRIPTION_STATUSES)
export const discountReason = pgEnum('discount_reason', DISCOUNT_REASONS)
export const discountBasis = pgEnum('discount_basis', DISCOUNT_BASES)
export const fxRateSource = pgEnum('fx_rate_source', FX_RATE_SOURCES)
export const salesDocumentKind = pgEnum('sales_document_kind', SALES_DOCUMENT_KINDS)
export const salesDocumentStatus = pgEnum('sales_document_status', SALES_DOCUMENT_STATUSES)
export const salesDocumentVoidReason = pgEnum(
  'sales_document_void_reason',
  SALES_DOCUMENT_VOID_REASONS,
)

const org = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })

const byUser = () => uuid().references((): AnyPgColumn => users.id, { onDelete: 'restrict' })

/** A hold on one unit for one buyer: active until converted, released or expired. */
export const reservations = pgTable(
  'reservations',
  {
    id: id(),
    organizationId: org(),
    projectId: uuid().notNull(),
    unitId: uuid().notNull(),
    /** The buyer: a contact with a buyer profile. */
    contactId: uuid().notNull(),
    heldUntil: timestamptz().notNull(),
    note: text(),
    status: reservationStatus().notNull().default('active'),
    createdByUserId: byUser().notNull(),
    extendedAt: timestamptz(),
    extendedByUserId: byUser(),
    extensionReason: text(),
    /** Null while active; ended_by is null when the system ended it (expiry). */
    endedAt: timestamptz(),
    endedByUserId: byUser(),
    releasedReason: reservationReleaseReason(),
    subscriptionId: uuid(),
    /** Set while a discount above the limit waits: the unit is held for the buyer meanwhile. */
    approvalRequestId: uuid(),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    unique('reservations_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'reservations_unit_fk',
      columns: [t.organizationId, t.projectId, t.unitId],
      foreignColumns: [units.organizationId, units.projectId, units.id],
    }),
    foreignKey({
      name: 'reservations_buyer_fk',
      columns: [t.organizationId, t.contactId],
      foreignColumns: [buyerProfiles.organizationId, buyerProfiles.contactId],
    }),
    foreignKey({
      name: 'reservations_subscription_fk',
      columns: [t.organizationId, t.subscriptionId],
      foreignColumns: [subscriptions.organizationId, subscriptions.id],
    }),
    foreignKey({
      name: 'reservations_approval_request_fk',
      columns: [t.organizationId, t.approvalRequestId],
      foreignColumns: [approvalRequests.organizationId, approvalRequests.id],
    }),
    // One active hold per unit: where two agents racing for it meet.
    uniqueIndex('reservations_one_active_per_unit').on(t.unitId).where(sql`${t.status} = 'active'`),
    // The sweep and Home's "ends in 31 h".
    index('reservations_active_until_idx')
      .on(t.organizationId, t.status, t.heldUntil)
      .where(sql`${t.status} = 'active'`),
    index('reservations_org_contact_idx').on(t.organizationId, t.contactId),
    index('reservations_org_unit_idx').on(t.organizationId, t.unitId),
    index('reservations_approval_request_idx')
      .on(t.organizationId, t.approvalRequestId)
      .where(sql`${t.approvalRequestId} is not null`),
    index('reservations_subscription_idx').on(t.subscriptionId),
    index('reservations_created_by_idx').on(t.createdByUserId),
    index('reservations_extended_by_idx').on(t.extendedByUserId),
    index('reservations_ended_by_idx').on(t.endedByUserId),
    check('reservations_held_after_created', sql`${t.heldUntil} > ${t.createdAt}`),
    check(
      'reservations_converted_has_subscription',
      sql`(${t.status} = 'converted') = (${t.subscriptionId} is not null)`,
    ),
    check(
      'reservations_ended_iff_not_active',
      sql`(${t.status} = 'active') = (${t.endedAt} is null)`,
    ),
    check(
      'reservations_released_reason',
      sql`(${t.status} = 'released') = (${t.releasedReason} is not null)`,
    ),
    check(
      'reservations_extension_together',
      sql`num_nonnulls(${t.extendedAt}, ${t.extendedByUserId}, ${t.extensionReason}) in (0, 3)`,
    ),
    check(
      'reservations_note_length',
      sql`${t.note} is null or char_length(${t.note}) between 1 and 300`,
    ),
    check(
      'reservations_reason_length',
      sql`${t.extensionReason} is null or char_length(${t.extensionReason}) between 3 and 300`,
    ),
    check('reservations_version_positive', sql`${t.version} >= 1`),
  ],
)

/** A buyer's commitment to buy one unit, numbered SUB-0001 per organization. */
export const subscriptions = pgTable(
  'subscriptions',
  {
    id: id(),
    organizationId: org(),
    /** The project's company, frozen once sold. */
    entityId: uuid().notNull(),
    projectId: uuid().notNull(),
    unitId: uuid().notNull(),
    contactId: uuid().notNull(),
    number: integer().notNull(),
    /** The creator; the maker of a discount request. */
    salesAgentUserId: byUser().notNull(),
    subscribedOn: date({ mode: 'string' }).notNull(),
    status: subscriptionStatus().notNull().default('offered'),
    offerValidUntil: date({ mode: 'string' }).notNull(),
    offerFirstUntil: date({ mode: 'string' }).notNull(),
    offerExtendedAt: timestamptz(),
    offerExtendedByUserId: byUser(),
    offerExtensionReason: text(),
    /** Null only for an imported sale (decision 0048): its list price is its contract price. */
    priceListId: uuid(),
    listPrice: numeric({ precision: 14, scale: 2 }).notNull(),
    discountAmount: numeric({ precision: 14, scale: 2 }).notNull().default('0.00'),
    /** Null when the discount was typed in naira. */
    discountPercentEntered: numeric({ precision: 5, scale: 2 }),
    discountReason: discountReason(),
    discountNote: text(),
    discountBasis: discountBasis().notNull().default('none'),
    discountApprovalRequestId: uuid(),
    /** Null only for an imported sale that fits no template (decision 0048). */
    planTemplateId: uuid(),
    planName: text().notNull(),
    planPriceChangePercent: numeric({ precision: 5, scale: 2 }).notNull(),
    /** Signed, whole naira. */
    planPriceChangeAmount: numeric({ precision: 14, scale: 2 }).notNull(),
    /** Copied from the template: the deposit can't be less. */
    depositMinPercent: numeric({ precision: 5, scale: 2 }).notNull(),
    /** Copied from the template: months can't be more. */
    planMaxMonths: smallint().notNull(),
    /** In the plan's currency. */
    depositAmount: numeric({ precision: 14, scale: 2 }).notNull(),
    months: smallint().notNull(),
    firstInstalmentOn: date({ mode: 'string' }),
    contractPriceNgn: numeric({ precision: 14, scale: 2 }).notNull(),
    currency: char({ length: 3 }).notNull().default('NGN'),
    /** In `currency`, fixed for the life of the sale. */
    contractPrice: numeric({ precision: 14, scale: 2 }).notNull(),
    /** NGN per unit of `currency`; null for NGN. */
    fxRate: numeric({ precision: 18, scale: 6 }),
    fxRateSource: fxRateSource(),
    fxRateDate: date({ mode: 'string' }),
    activatedAt: timestamptz(),
    completedAt: timestamptz(),
    lapsedAt: timestamptz(),
    version: integer().notNull().default(1),
    /** The sales register import that created it (decision 0048); null otherwise. */
    importJobId: uuid(),
    ...timestamps,
  },
  (t) => [
    unique('subscriptions_org_id_unique').on(t.organizationId, t.id),
    // Sales slice 5 (decision 0048): the import that created it; never changes (0072).
    // The import that created it, on the same project (decision 0048).
    foreignKey({
      name: 'subscriptions_import_job_fk',
      columns: [t.organizationId, t.projectId, t.importJobId],
      foreignColumns: [importJobs.organizationId, importJobs.projectId, importJobs.id],
    }),
    index('subscriptions_import_job_idx')
      .on(t.organizationId, t.importJobId)
      .where(sql`${t.importJobId} is not null`),
    // Only an import may leave out the price list or the plan template (decision 0048).
    check(
      'subscriptions_price_list_or_import',
      sql`${t.priceListId} is not null or ${t.importJobId} is not null`,
    ),
    check(
      'subscriptions_template_or_import',
      sql`${t.planTemplateId} is not null or ${t.importJobId} is not null`,
    ),
    // Schedule rows (and receipts) name the company through the subscription: it can't differ.
    unique('subscriptions_org_id_entity_unique').on(t.organizationId, t.id, t.entityId),
    // Slice 6: an allocation names its subscription's own unit through this key.
    unique('subscriptions_org_id_unit_unique').on(t.organizationId, t.id, t.unitId),
    // Charges copy the currency through this key, so a naira charge equals its naira amount.
    unique('subscriptions_org_id_currency_unique').on(t.organizationId, t.id, t.currency),
    unique('subscriptions_org_number_unique').on(t.organizationId, t.number),
    foreignKey({
      name: 'subscriptions_project_fk',
      columns: [t.organizationId, t.projectId, t.entityId],
      foreignColumns: [projects.organizationId, projects.id, projects.entityId],
    }),
    foreignKey({
      name: 'subscriptions_unit_fk',
      columns: [t.organizationId, t.projectId, t.unitId],
      foreignColumns: [units.organizationId, units.projectId, units.id],
    }),
    foreignKey({
      name: 'subscriptions_buyer_fk',
      columns: [t.organizationId, t.contactId],
      foreignColumns: [buyerProfiles.organizationId, buyerProfiles.contactId],
    }),
    foreignKey({
      name: 'subscriptions_price_list_fk',
      columns: [t.organizationId, t.projectId, t.priceListId],
      foreignColumns: [priceLists.organizationId, priceLists.projectId, priceLists.id],
    }),
    foreignKey({
      name: 'subscriptions_plan_template_fk',
      columns: [t.organizationId, t.planTemplateId],
      foreignColumns: [paymentPlanTemplates.organizationId, paymentPlanTemplates.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'subscriptions_discount_request_fk',
      columns: [t.organizationId, t.discountApprovalRequestId],
      foreignColumns: [approvalRequests.organizationId, approvalRequests.id],
    }),
    // One open subscription per unit: no unit is sold twice.
    uniqueIndex('subscriptions_one_open_per_unit')
      .on(t.unitId)
      .where(sql`${t.status} in ('offered', 'active', 'completed')`),
    index('subscriptions_org_entity_status_idx').on(
      t.organizationId,
      t.entityId,
      t.status,
      t.subscribedOn.desc(),
    ),
    index('subscriptions_org_project_status_idx').on(t.organizationId, t.projectId, t.status),
    index('subscriptions_org_contact_idx').on(t.organizationId, t.contactId),
    // The sweep and Home's "Ending soon".
    index('subscriptions_offered_until_idx')
      .on(t.organizationId, t.status, t.offerValidUntil)
      .where(sql`${t.status} = 'offered'`),
    index('subscriptions_org_agent_idx').on(t.organizationId, t.salesAgentUserId),
    index('subscriptions_org_unit_idx').on(t.organizationId, t.unitId),
    index('subscriptions_price_list_idx').on(t.priceListId),
    index('subscriptions_plan_template_idx').on(t.planTemplateId),
    index('subscriptions_discount_request_idx').on(t.discountApprovalRequestId),
    index('subscriptions_extended_by_idx').on(t.offerExtendedByUserId),
    // Finance slice 7 (decision 0077): whether a listed rate was used (same currency, date, source
    // and value).
    index('subscriptions_fx_rate_use_idx')
      .on(t.organizationId, t.currency, t.fxRateDate)
      .where(sql`${t.fxRate} is not null`),
    check('subscriptions_number_positive', sql`${t.number} >= 1`),
    check('subscriptions_list_price_positive', sql`${t.listPrice} > 0`),
    check(
      'subscriptions_discount_range',
      sql`${t.discountAmount} >= 0 and ${t.discountAmount} <= ${t.listPrice}`,
    ),
    // A % discount is the list × % rounded half away from zero to the naira (question 5).
    check(
      'subscriptions_discount_percent_matches',
      sql`${t.discountPercentEntered} is null or (${t.discountPercentEntered} > 0 and ${t.discountPercentEntered} <= 100 and ${t.discountAmount} = round(${t.listPrice} * ${t.discountPercentEntered} / 100, 0))`,
    ),
    // Every operand numeric (never float8), so round() takes ties away from zero as decimal.js does.
    check(
      'subscriptions_plan_change_matches',
      sql`${t.planPriceChangeAmount} = round((${t.listPrice} - ${t.discountAmount}) * ${t.planPriceChangePercent} / 100, 0)`,
    ),
    check('subscriptions_plan_change_range', sql`${t.planPriceChangePercent} between -20 and 30`),
    check(
      'subscriptions_contract_ngn_matches',
      sql`${t.contractPriceNgn} = ${t.listPrice} - ${t.discountAmount} + ${t.planPriceChangeAmount} and ${t.contractPriceNgn} > 0`,
    ),
    check('subscriptions_currency_known', sql`${t.currency} in ('NGN', 'USD', 'GBP', 'EUR')`),
    check(
      'subscriptions_fx_together',
      sql`(${t.currency} = 'NGN') = (${t.fxRate} is null) and num_nonnulls(${t.fxRate}, ${t.fxRateSource}, ${t.fxRateDate}) in (0, 3) and (${t.fxRate} is null or ${t.fxRate} > 0)`,
    ),
    // The foreign price is NGN ÷ rate half up to the cent, pinned without dividing (exact):
    // (price − 0.005) × rate ≤ NGN < (price + 0.005) × rate.
    check(
      'subscriptions_contract_price_matches',
      sql`${t.contractPrice} > 0 and case when ${t.currency} = 'NGN' then ${t.contractPrice} = ${t.contractPriceNgn} else (${t.contractPrice} - 0.005) * ${t.fxRate} <= ${t.contractPriceNgn} and ${t.contractPriceNgn} < (${t.contractPrice} + 0.005) * ${t.fxRate} end`,
    ),
    check(
      'subscriptions_deposit_range',
      sql`${t.depositAmount} > 0 and ${t.depositAmount} <= ${t.contractPrice} and ${t.depositAmount} >= round(${t.contractPrice} * ${t.depositMinPercent} / 100, 2)`,
    ),
    check(
      'subscriptions_months_range',
      sql`${t.months} between 0 and 120 and ${t.months} <= ${t.planMaxMonths} and ${t.planMaxMonths} between 0 and 120`,
    ),
    check(
      'subscriptions_outright',
      sql`(${t.months} = 0) = (${t.depositAmount} = ${t.contractPrice}) and (${t.months} = 0) = (${t.firstInstalmentOn} is null)`,
    ),
    check(
      'subscriptions_first_after_offer',
      sql`${t.firstInstalmentOn} is null or ${t.firstInstalmentOn} > ${t.offerValidUntil}`,
    ),
    check(
      'subscriptions_discount_basis',
      sql`(${t.discountBasis} = 'none') = (${t.discountAmount} = 0) and (${t.discountReason} is not null) = (${t.discountAmount} > 0) and (${t.discountBasis} = 'approved') = (${t.discountApprovalRequestId} is not null)`,
    ),
    check(
      'subscriptions_discount_note',
      sql`(${t.discountReason} is distinct from 'other' or ${t.discountNote} is not null) and (${t.discountNote} is null or char_length(${t.discountNote}) between 1 and 300)`,
    ),
    // `a <= b` on booleans reads "a implies b".
    check(
      'subscriptions_status_dates',
      sql`(${t.status} in ('active', 'completed', 'defaulted')) <= (${t.activatedAt} is not null) and (${t.status} in ('offered', 'lapsed')) <= (${t.activatedAt} is null) and (${t.status} = 'completed') = (${t.completedAt} is not null) and (${t.status} = 'lapsed') = (${t.lapsedAt} is not null)`,
    ),
    check(
      'subscriptions_offer_dates',
      sql`${t.offerValidUntil} >= ${t.subscribedOn} and ${t.offerFirstUntil} >= ${t.subscribedOn} and ${t.offerValidUntil} >= ${t.offerFirstUntil}`,
    ),
    check(
      'subscriptions_extension_together',
      sql`num_nonnulls(${t.offerExtendedAt}, ${t.offerExtendedByUserId}, ${t.offerExtensionReason}) in (0, 3) and (${t.offerExtensionReason} is null or char_length(${t.offerExtensionReason}) between 3 and 300)`,
    ),
    check('subscriptions_plan_name_length', sql`char_length(${t.planName}) between 1 and 40`),
    check('subscriptions_version_positive', sql`${t.version} >= 1`),
  ],
)

/** The list's charges copied onto the sale (never discounted): in naira and in its currency. */
export const subscriptionCharges = pgTable(
  'subscription_charges',
  {
    id: id(),
    organizationId: org(),
    subscriptionId: uuid().notNull(),
    position: smallint().notNull(),
    name: text().notNull(),
    basis: priceChargeBasis().notNull(),
    /** For a % charge: the % of the list price it came from. */
    percent: numeric({ precision: 7, scale: 4 }),
    amountNgn: numeric({ precision: 14, scale: 2 }).notNull(),
    /** In the subscription's currency (copied through the key, so it can't differ). */
    currency: char({ length: 3 }).notNull(),
    amount: numeric({ precision: 14, scale: 2 }).notNull(),
    due: priceChargeDue().notNull(),
    ...timestamps,
  },
  (t) => [
    unique('subscription_charges_org_id_unique').on(t.organizationId, t.id),
    unique('subscription_charges_org_subscription_id_unique').on(
      t.organizationId,
      t.subscriptionId,
      t.id,
    ),
    foreignKey({
      name: 'subscription_charges_subscription_fk',
      columns: [t.organizationId, t.subscriptionId, t.currency],
      foreignColumns: [subscriptions.organizationId, subscriptions.id, subscriptions.currency],
    }),
    unique('subscription_charges_position_unique').on(t.subscriptionId, t.position),
    index('subscription_charges_org_subscription_idx').on(t.organizationId, t.subscriptionId),
    check('subscription_charges_position_range', sql`${t.position} between 1 and 10`),
    check('subscription_charges_name_length', sql`char_length(${t.name}) between 1 and 60`),
    check('subscription_charges_positive', sql`${t.amountNgn} > 0 and ${t.amount} > 0`),
    check(
      'subscription_charges_ngn_matches',
      sql`${t.currency} <> 'NGN' or ${t.amount} = ${t.amountNgn}`,
    ),
    check(
      'subscription_charges_percent',
      sql`(${t.basis} = 'percent') = (${t.percent} is not null)`,
    ),
  ],
)

/** A letter of offer (and, in slice 6, allocation letters): one row per version. */
export const salesDocuments = pgTable(
  'sales_documents',
  {
    id: id(),
    organizationId: org(),
    subscriptionId: uuid().notNull(),
    kind: salesDocumentKind().notNull(),
    /** LO-0001 per organization: the same number across a letter's versions. */
    number: integer().notNull(),
    version: smallint().notNull(),
    /** The PDF's facts, frozen at issue (validated by letterOfOfferSnapshot). */
    snapshot: jsonb().notNull(),
    /** Rendered after commit; null until then (a failed render is retried on download). */
    fileId: uuid(),
    /** The "Void" re-render, made on the first download after voiding; the original stays. */
    voidFileId: uuid(),
    status: salesDocumentStatus().notNull().default('issued'),
    issuedByUserId: byUser().notNull(),
    voidedAt: timestamptz(),
    voidReason: salesDocumentVoidReason(),
    ...timestamps,
  },
  (t) => [
    unique('sales_documents_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'sales_documents_subscription_fk',
      columns: [t.organizationId, t.subscriptionId],
      foreignColumns: [subscriptions.organizationId, subscriptions.id],
    }),
    foreignKey({
      name: 'sales_documents_file_fk',
      columns: [t.organizationId, t.fileId],
      foreignColumns: [files.organizationId, files.id],
    }),
    foreignKey({
      name: 'sales_documents_void_file_fk',
      columns: [t.organizationId, t.voidFileId],
      foreignColumns: [files.organizationId, files.id],
    }),
    unique('sales_documents_version_unique').on(t.subscriptionId, t.kind, t.version),
    uniqueIndex('sales_documents_one_issued')
      .on(t.subscriptionId, t.kind)
      .where(sql`${t.status} = 'issued'`),
    unique('sales_documents_number_version_unique').on(
      t.organizationId,
      t.kind,
      t.number,
      t.version,
    ),
    index('sales_documents_org_subscription_idx').on(t.organizationId, t.subscriptionId),
    index('sales_documents_file_idx').on(t.fileId),
    index('sales_documents_void_file_idx').on(t.voidFileId),
    index('sales_documents_issued_by_idx').on(t.issuedByUserId),
    check('sales_documents_version_positive', sql`${t.version} >= 1 and ${t.number} >= 1`),
    check(
      'sales_documents_void_together',
      sql`(${t.status} = 'void') = (${t.voidedAt} is not null) and (${t.voidedAt} is null) = (${t.voidReason} is null)`,
    ),
    check(
      'sales_documents_void_file_only_void',
      sql`${t.voidFileId} is null or ${t.status} = 'void'`,
    ),
  ],
)

/** A project's letter terms: plain text the lawyers keep. No row = the placeholder. */
export const projectLetterTerms = pgTable(
  'project_letter_terms',
  {
    id: id(),
    organizationId: org(),
    projectId: uuid().notNull(),
    body: text().notNull(),
    // Slice 7 (payments): refund terms, contract terms per project and not statutory. What the
    // developer keeps of everything received when a sale is cancelled or defaulted, and the
    // clause it comes from. 0% with no clause until someone sets them.
    cancelKeepPercent: numeric({ precision: 5, scale: 2 }).notNull().default('0'),
    cancelClause: text(),
    defaultKeepPercent: numeric({ precision: 5, scale: 2 }).notNull().default('0'),
    defaultClause: text(),
    version: integer().notNull().default(1),
    updatedByUserId: byUser().notNull(),
    ...timestamps,
  },
  (t) => [
    unique('project_letter_terms_org_id_unique').on(t.organizationId, t.id),
    unique('project_letter_terms_org_project_unique').on(t.organizationId, t.projectId),
    foreignKey({
      name: 'project_letter_terms_project_fk',
      columns: [t.organizationId, t.projectId],
      foreignColumns: [projects.organizationId, projects.id],
    }),
    index('project_letter_terms_updated_by_idx').on(t.updatedByUserId),
    check('project_letter_terms_body_length', sql`char_length(${t.body}) between 1 and 20000`),
    check('project_letter_terms_version_positive', sql`${t.version} >= 1`),
    check(
      'project_letter_terms_keep_percent',
      sql`${t.cancelKeepPercent} between 0 and 100 and ${t.defaultKeepPercent} between 0 and 100`,
    ),
    check(
      'project_letter_terms_clause_length',
      sql`(${t.cancelClause} is null or char_length(${t.cancelClause}) between 1 and 20)
        and (${t.defaultClause} is null or char_length(${t.defaultClause}) between 1 and 20)`,
    ),
  ],
)
