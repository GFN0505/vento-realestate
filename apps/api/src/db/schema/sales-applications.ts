import {
  APPLICATION_DECLINE_REASONS,
  APPLICATION_ERASED_REASONS,
  APPLICATION_STATUSES,
  APPLICATION_WITHDRAWN_REASONS,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  boolean,
  char,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  smallint,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, timestamps, timestamptz } from '../columns'
import { users } from './auth'
import { buyerProfiles, kycIdType, kycSourceOfFunds } from './buyers'
import { contactKind } from './contacts'
import { files } from './files'
import { entities, organizations } from './organization'
import { paymentPlanTemplates } from './payments'
import { bytea, organizationDataKeys } from './pii'
import { projects } from './projects'
import { units, unitTypes } from './sales'

// The buyer application form (Sales slice 4 plan §2–§3). Three organization-scoped tables with
// composite same-organization keys (decision 0012):
// - `sales_applications`: the link, its lifecycle and review. No applicant data: only the name
//   and phone the agent typed (erasable) and what it was answered under.
// - `sales_application_details`: everything the applicant typed, one row per submitted
//   application, deleted when it's erased (owner, question 18). The ID number is sealed under the
//   organization's data key with the application's own additional data, and hashed as KYC is, so
//   the duplicate check compares the two directly (decisions 0041, 0047).
// - `application_form_options`: one per company; no row means the defaults.
// 0066 adds the guard triggers.

export const applicationStatus = pgEnum('application_status', APPLICATION_STATUSES)
export const applicationWithdrawnReason = pgEnum(
  'application_withdrawn_reason',
  APPLICATION_WITHDRAWN_REASONS,
)
export const applicationDeclineReason = pgEnum(
  'application_decline_reason',
  APPLICATION_DECLINE_REASONS,
)
export const applicationErasedReason = pgEnum(
  'application_erased_reason',
  APPLICATION_ERASED_REASONS,
)

const org = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })

const byUser = () => uuid().references((): AnyPgColumn => users.id, { onDelete: 'restrict' })

/** One link to one prospect: sent → submitted → accepted / declined, or expired / withdrawn. */
export const salesApplications = pgTable(
  'sales_applications',
  {
    id: id(),
    organizationId: org(),
    /** The project's company, frozen when the form is sent. */
    entityId: uuid().notNull(),
    projectId: uuid().notNull(),
    /** APP-0001 per organization. */
    number: integer().notNull(),
    /** SHA-256 of the token: the public lookup. The token itself is never stored (0044). */
    tokenHash: bytea().notNull(),
    expiresAt: timestamptz().notNull(),
    sentByUserId: byUser().notNull(),
    status: applicationStatus().notNull().default('sent'),
    /** What the agent typed: personal, erasable, never matched on and never in the page's HTML. */
    prefillName: text(),
    prefillPhone: text(),
    /** What the link names (not personal): a unit or a type, and a plan. */
    prefillUnitId: uuid(),
    prefillUnitTypeId: uuid(),
    prefillPlanTemplateId: uuid(),
    /** The options in force when the link was first opened: what it's answered under. */
    formSnapshot: jsonb(),
    openedAt: timestamptz(),
    refusedSubmits: smallint().notNull().default(0),
    submittedAt: timestamptz(),
    decidedAt: timestamptz(),
    decidedByUserId: byUser(),
    declineReason: applicationDeclineReason(),
    declineNote: text(),
    /** The buyer it became (accepted only). */
    contactId: uuid(),
    withdrawnAt: timestamptz(),
    /** Null when the system locked the link. */
    withdrawnByUserId: byUser(),
    withdrawnReason: applicationWithdrawnReason(),
    /** Send again: the link this one replaced. */
    replacesApplicationId: uuid(),
    erasedAt: timestamptz(),
    /** Why it was erased ("Not reviewed in time"): set with `erased_at`. */
    erasedReason: applicationErasedReason(),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    unique('sales_applications_org_id_unique').on(t.organizationId, t.id),
    // The details row names its project through this, so its interest unit is the project's.
    unique('sales_applications_org_id_project_unique').on(t.organizationId, t.id, t.projectId),
    unique('sales_applications_org_number_unique').on(t.organizationId, t.number),
    uniqueIndex('sales_applications_token_hash_unique').on(t.tokenHash),
    // A link is sent again once: the newer one is the one to send again.
    uniqueIndex('sales_applications_replaces_unique')
      .on(t.replacesApplicationId)
      .where(sql`${t.replacesApplicationId} is not null`),
    foreignKey({
      name: 'sales_applications_project_fk',
      columns: [t.organizationId, t.projectId, t.entityId],
      foreignColumns: [projects.organizationId, projects.id, projects.entityId],
    }),
    foreignKey({
      name: 'sales_applications_prefill_unit_fk',
      columns: [t.organizationId, t.projectId, t.prefillUnitId],
      foreignColumns: [units.organizationId, units.projectId, units.id],
    }),
    foreignKey({
      name: 'sales_applications_prefill_type_fk',
      columns: [t.organizationId, t.projectId, t.prefillUnitTypeId],
      foreignColumns: [unitTypes.organizationId, unitTypes.projectId, unitTypes.id],
    }),
    foreignKey({
      name: 'sales_applications_prefill_plan_fk',
      columns: [t.organizationId, t.prefillPlanTemplateId],
      foreignColumns: [paymentPlanTemplates.organizationId, paymentPlanTemplates.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'sales_applications_buyer_fk',
      columns: [t.organizationId, t.contactId],
      foreignColumns: [buyerProfiles.organizationId, buyerProfiles.contactId],
    }),
    foreignKey({
      name: 'sales_applications_replaces_fk',
      columns: [t.organizationId, t.replacesApplicationId],
      foreignColumns: [t.organizationId, t.id],
    }),
    // The list, its chips and Home's queue.
    index('sales_applications_list_idx').on(
      t.organizationId,
      t.entityId,
      t.status,
      t.submittedAt.desc(),
    ),
    index('sales_applications_project_idx').on(t.organizationId, t.projectId, t.createdAt.desc()),
    // The expiry sweep, across organizations.
    index('sales_applications_sent_expiry_idx')
      .on(t.status, t.expiresAt)
      .where(sql`${t.status} = 'sent'`),
    // The erasure sweep (PR 3): declined, not yet erased.
    index('sales_applications_declined_idx')
      .on(t.status, t.decidedAt)
      .where(sql`${t.status} = 'declined' and ${t.erasedAt} is null`),
    // The erasure sweep's other passes (owner, question 5 and 14 Dec 2026): submissions nobody
    // reviewed, and ended links still holding the name or phone the agent typed.
    index('sales_applications_unreviewed_idx')
      .on(t.submittedAt)
      .where(sql`${t.status} = 'submitted' and ${t.erasedAt} is null`),
    index('sales_applications_expired_prefill_idx')
      .on(t.expiresAt)
      .where(
        sql`${t.status} = 'expired' and ${t.erasedAt} is null and (${t.prefillName} is not null or ${t.prefillPhone} is not null)`,
      ),
    index('sales_applications_withdrawn_prefill_idx')
      .on(t.withdrawnAt)
      .where(
        sql`${t.status} = 'withdrawn' and ${t.erasedAt} is null and (${t.prefillName} is not null or ${t.prefillPhone} is not null)`,
      ),
    // The buyer page's "From their application".
    index('sales_applications_contact_idx')
      .on(t.organizationId, t.contactId)
      .where(sql`${t.contactId} is not null`),
    // The 500 open links cap.
    index('sales_applications_open_idx')
      .on(t.organizationId, t.status)
      .where(sql`${t.status} = 'sent'`),
    index('sales_applications_sent_by_idx').on(t.sentByUserId),
    index('sales_applications_decided_by_idx').on(t.decidedByUserId),
    index('sales_applications_withdrawn_by_idx').on(t.withdrawnByUserId),
    index('sales_applications_prefill_unit_idx').on(t.prefillUnitId),
    index('sales_applications_prefill_type_idx').on(t.prefillUnitTypeId),
    index('sales_applications_prefill_plan_idx').on(t.prefillPlanTemplateId),
    check('sales_applications_number_positive', sql`${t.number} >= 1`),
    check('sales_applications_hash_length', sql`octet_length(${t.tokenHash}) = 32`),
    check(
      'sales_applications_expiry',
      sql`${t.expiresAt} > ${t.createdAt} and ${t.expiresAt} <= ${t.createdAt} + interval '14 days 1 minute'`,
    ),
    check('sales_applications_refused_range', sql`${t.refusedSubmits} between 0 and 10`),
    check(
      'sales_applications_one_interest',
      sql`${t.prefillUnitId} is null or ${t.prefillUnitTypeId} is null`,
    ),
    check(
      'sales_applications_prefill_name_length',
      sql`${t.prefillName} is null or char_length(${t.prefillName}) between 2 and 120`,
    ),
    check(
      'sales_applications_prefill_phone',
      sql`${t.prefillPhone} is null or ${t.prefillPhone} ~ '^\\+[1-9][0-9]{7,14}$'`,
    ),
    check(
      'sales_applications_opened_together',
      sql`(${t.formSnapshot} is null) = (${t.openedAt} is null) and (${t.formSnapshot} is null or jsonb_typeof(${t.formSnapshot}) = 'object')`,
    ),
    check(
      'sales_applications_submitted',
      sql`(${t.submittedAt} is not null) = (${t.status} in ('submitted', 'accepted', 'declined')) and (${t.submittedAt} is null or ${t.formSnapshot} is not null)`,
    ),
    check(
      'sales_applications_decided',
      sql`((${t.decidedAt} is not null) = (${t.status} in ('accepted', 'declined'))) and ((${t.decidedByUserId} is not null) = (${t.status} in ('accepted', 'declined')))`,
    ),
    check(
      'sales_applications_decline_reason',
      sql`(${t.declineReason} is not null) = (${t.status} = 'declined') and (${t.declineNote} is null or ${t.status} = 'declined')`,
    ),
    // A note is needed for Other until the application is erased, which clears it (it's free text).
    check(
      'sales_applications_decline_note',
      sql`(${t.declineNote} is null or char_length(${t.declineNote}) between 3 and 300) and (${t.declineReason} is distinct from 'other' or ${t.declineNote} is not null or ${t.erasedAt} is not null)`,
    ),
    check(
      'sales_applications_accepted_contact',
      sql`(${t.contactId} is not null) = (${t.status} = 'accepted')`,
    ),
    check(
      'sales_applications_withdrawn',
      sql`(${t.withdrawnAt} is not null) = (${t.status} = 'withdrawn') and (${t.withdrawnReason} is not null) = (${t.status} = 'withdrawn') and (${t.withdrawnByUserId} is null or ${t.status} = 'withdrawn') and (${t.status} <> 'withdrawn' or (${t.withdrawnByUserId} is null) = (${t.withdrawnReason} = 'locked'))`,
    ),
    // A submission left unreviewed for 90 days is erased but stays `submitted` (owner, 14 Dec 2026).
    check(
      'sales_applications_erased',
      sql`${t.erasedAt} is null or (${t.status} in ('submitted', 'declined', 'expired', 'withdrawn') and ${t.prefillName} is null and ${t.prefillPhone} is null and ${t.declineNote} is null)`,
    ),
    check(
      'sales_applications_erased_reason',
      sql`(${t.erasedReason} is null) = (${t.erasedAt} is null) and (${t.erasedReason} is distinct from 'not_reviewed' or ${t.status} = 'submitted') and (${t.status} <> 'submitted' or ${t.erasedReason} is null or ${t.erasedReason} = 'not_reviewed')`,
    ),
    check('sales_applications_version_positive', sql`${t.version} >= 1`),
  ],
)

/** What the applicant typed: one row per submitted application, deleted when it's erased. */
export const salesApplicationDetails = pgTable(
  'sales_application_details',
  {
    id: id(),
    organizationId: org(),
    applicationId: uuid().notNull(),
    projectId: uuid().notNull(),
    kind: contactKind().notNull(),
    name: text().notNull(),
    /** E.164. */
    phone: text().notNull(),
    email: text(),
    /** Country of residence, ISO 3166-1 alpha-2. */
    country: char({ length: 2 }).notNull(),
    address: text().notNull(),
    rcNumber: text(),
    /** A company's KYC subject: one director, whose ID this is. */
    directorName: text(),
    idType: kycIdType().notNull(),
    idIssuingCountry: char({ length: 2 }),
    idExpiresOn: date({ mode: 'string' }),
    /** Sealed for the application (field `application_id_number`); cleared on Accept (0047). */
    idNumberCiphertext: bytea(),
    idNumberKeyId: uuid(),
    /** The KYC keyed hash of the same number: compared with buyer_kyc.id_number_hash directly. */
    idNumberHash: bytea(),
    /** Kept after Accept for the record. */
    idNumberLast4: text().notNull(),
    occupation: text(),
    sourceOfFunds: kycSourceOfFunds(),
    sourceOfFundsNote: text(),
    pep: boolean().notNull(),
    pepNote: text(),
    /** The optional answers, shared `applicationAnswers` (v1). */
    answers: jsonb().notNull(),
    interestUnitId: uuid(),
    interestUnitTypeId: uuid(),
    interestPlanTemplateId: uuid(),
    /** The typed signature. */
    declarationName: text().notNull(),
    declaredAt: timestamptz().notNull(),
    /** `application_document` files under `review/`; cleared when they're released. */
    idScanFileId: uuid(),
    cacFileId: uuid(),
    ...timestamps,
  },
  (t) => [
    unique('sales_application_details_org_id_unique').on(t.organizationId, t.id),
    unique('sales_application_details_application_unique').on(t.organizationId, t.applicationId),
    foreignKey({
      name: 'sales_application_details_application_fk',
      columns: [t.organizationId, t.applicationId, t.projectId],
      foreignColumns: [
        salesApplications.organizationId,
        salesApplications.id,
        salesApplications.projectId,
      ],
    }),
    foreignKey({
      name: 'sales_application_details_key_fk',
      columns: [t.organizationId, t.idNumberKeyId],
      foreignColumns: [organizationDataKeys.organizationId, organizationDataKeys.id],
    }),
    foreignKey({
      name: 'sales_application_details_id_scan_fk',
      columns: [t.organizationId, t.idScanFileId],
      foreignColumns: [files.organizationId, files.id],
    }),
    foreignKey({
      name: 'sales_application_details_cac_fk',
      columns: [t.organizationId, t.cacFileId],
      foreignColumns: [files.organizationId, files.id],
    }),
    foreignKey({
      name: 'sales_application_details_unit_fk',
      columns: [t.organizationId, t.projectId, t.interestUnitId],
      foreignColumns: [units.organizationId, units.projectId, units.id],
    }),
    foreignKey({
      name: 'sales_application_details_type_fk',
      columns: [t.organizationId, t.projectId, t.interestUnitTypeId],
      foreignColumns: [unitTypes.organizationId, unitTypes.projectId, unitTypes.id],
    }),
    foreignKey({
      name: 'sales_application_details_plan_fk',
      columns: [t.organizationId, t.interestPlanTemplateId],
      foreignColumns: [paymentPlanTemplates.organizationId, paymentPlanTemplates.id],
    }).onDelete('restrict'),
    // The duplicate check (PR 3): the same ID on a waiting application.
    index('sales_application_details_hash_idx')
      .on(t.organizationId, t.idNumberHash)
      .where(sql`${t.idNumberHash} is not null`),
    // Rotation batches.
    index('sales_application_details_key_idx').on(t.idNumberKeyId),
    index('sales_application_details_id_scan_idx').on(t.idScanFileId),
    index('sales_application_details_cac_idx').on(t.cacFileId),
    index('sales_application_details_unit_idx').on(t.interestUnitId),
    index('sales_application_details_type_idx').on(t.interestUnitTypeId),
    index('sales_application_details_plan_idx').on(t.interestPlanTemplateId),
    check(
      'sales_application_details_id_number_together',
      sql`num_nonnulls(${t.idNumberCiphertext}, ${t.idNumberKeyId}, ${t.idNumberHash}) in (0, 3) and (${t.idNumberHash} is null or octet_length(${t.idNumberHash}) = 32)`,
    ),
    check('sales_application_details_last4', sql`${t.idNumberLast4} ~ '^[A-Z0-9]{4}$'`),
    check(
      'sales_application_details_id_facts',
      sql`(${t.idExpiresOn} is not null) = (${t.idType} in ('passport', 'drivers_licence')) and (${t.idIssuingCountry} is not null) = (${t.idType} = 'passport') and (${t.idIssuingCountry} is null or ${t.idIssuingCountry} ~ '^[A-Z]{2}$')`,
    ),
    // A company gives its RC number, a director and a CAC certificate (released with the ID scan).
    check(
      'sales_application_details_kind',
      sql`case when ${t.kind} = 'company' then ${t.rcNumber} is not null and ${t.directorName} is not null and (${t.cacFileId} is not null or ${t.idScanFileId} is null) else ${t.occupation} is not null and ${t.rcNumber} is null and ${t.directorName} is null and ${t.cacFileId} is null end`,
    ),
    check(
      'sales_application_details_notes',
      sql`(${t.sourceOfFunds} = 'other') = (${t.sourceOfFundsNote} is not null) and ${t.pep} = (${t.pepNote} is not null)`,
    ),
    check(
      'sales_application_details_lengths',
      sql`char_length(${t.name}) between 2 and 120 and char_length(${t.phone}) <= 20 and (${t.email} is null or char_length(${t.email}) <= 254) and char_length(${t.address}) between 1 and 300 and (${t.rcNumber} is null or char_length(${t.rcNumber}) <= 20) and (${t.directorName} is null or char_length(${t.directorName}) between 2 and 120) and (${t.occupation} is null or char_length(${t.occupation}) between 2 and 80) and (${t.sourceOfFundsNote} is null or char_length(${t.sourceOfFundsNote}) between 3 and 500) and (${t.pepNote} is null or char_length(${t.pepNote}) between 3 and 500)`,
    ),
    check('sales_application_details_country', sql`${t.country} ~ '^[A-Z]{2}$'`),
    check(
      'sales_application_details_declaration',
      sql`char_length(${t.declarationName}) between 2 and 120`,
    ),
    check('sales_application_details_answers', sql`jsonb_typeof(${t.answers}) = 'object'`),
    check(
      'sales_application_details_one_interest',
      sql`${t.interestUnitId} is null or ${t.interestUnitTypeId} is null`,
    ),
  ],
)

/** A company's application form: optional questions, intro, declaration. No row = defaults. */
export const applicationFormOptions = pgTable(
  'application_form_options',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    askNextOfKin: boolean().notNull().default(false),
    askEmployer: boolean().notNull().default(false),
    askPreferredContact: boolean().notNull().default(false),
    askHeardFrom: boolean().notNull().default(false),
    askJointApplicant: boolean().notNull().default(false),
    intro: text(),
    declaration: text().notNull(),
    version: integer().notNull().default(1),
    updatedByUserId: byUser().notNull(),
    ...timestamps,
  },
  (t) => [
    unique('application_form_options_org_id_unique').on(t.organizationId, t.id),
    unique('application_form_options_org_entity_unique').on(t.organizationId, t.entityId),
    foreignKey({
      name: 'application_form_options_entity_fk',
      columns: [t.organizationId, t.entityId],
      foreignColumns: [entities.organizationId, entities.id],
    }),
    index('application_form_options_updated_by_idx').on(t.updatedByUserId),
    check(
      'application_form_options_intro_length',
      sql`${t.intro} is null or char_length(${t.intro}) between 1 and 600`,
    ),
    check(
      'application_form_options_declaration_length',
      sql`char_length(${t.declaration}) between 20 and 3000`,
    ),
    check('application_form_options_version_positive', sql`${t.version} >= 1`),
  ],
)
