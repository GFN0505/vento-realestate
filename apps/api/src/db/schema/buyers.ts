import {
  KYC_DOCUMENT_KINDS,
  KYC_ID_TYPES,
  KYC_REVIEW_OUTCOMES,
  KYC_SOURCES_OF_FUNDS,
  KYC_STATUSES,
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
  pgEnum,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, timestamps, timestamptz } from '../columns'
import { users } from './auth'
import { contacts } from './contacts'
import { files } from './files'
import { importJobs } from './imports'
import { organizations } from './organization'
import { bytea, organizationDataKeys } from './pii'

// Buyers and KYC (Sales & CRM slice 2, plan §2–§3). A buyer is a contact with the buyer role and
// its profile (decision 0036); its KYC is one record reused across all of its sales, with the ID
// number encrypted (decision 0041). Composite same-organization keys throughout (decision 0012).

export const kycStatus = pgEnum('kyc_status', KYC_STATUSES)
export const kycIdType = pgEnum('kyc_id_type', KYC_ID_TYPES)
export const kycSourceOfFunds = pgEnum('kyc_source_of_funds', KYC_SOURCES_OF_FUNDS)
export const kycDocumentKind = pgEnum('kyc_document_kind', KYC_DOCUMENT_KINDS)
export const kycReviewOutcome = pgEnum('kyc_review_outcome', KYC_REVIEW_OUTCOMES)

const org = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })

const user = () => uuid().references((): AnyPgColumn => users.id, { onDelete: 'restrict' })

/** The buyer role: archived per role, never deleted. "Buyer since" is `created_at`. */
export const buyerProfiles = pgTable(
  'buyer_profiles',
  {
    id: id(),
    organizationId: org(),
    contactId: uuid().notNull(),
    version: integer().notNull().default(1),
    createdByUserId: user().notNull(),
    archivedAt: timestamptz(),
    archivedByUserId: user(),
    /** The sales register import that created it (decision 0048); null otherwise. */
    importJobId: uuid(),
    ...timestamps,
  },
  (t) => [
    unique('buyer_profiles_org_id_unique').on(t.organizationId, t.id),
    // Sales slice 5 (decision 0048): the import that created it; never changes (0072).
    foreignKey({
      name: 'buyer_profiles_import_job_fk',
      columns: [t.organizationId, t.importJobId],
      foreignColumns: [importJobs.organizationId, importJobs.id],
    }),
    index('buyer_profiles_import_job_idx')
      .on(t.organizationId, t.importJobId)
      .where(sql`${t.importJobId} is not null`),
    // KYC and, from slice 3, reservations and subscriptions point here.
    unique('buyer_profiles_org_contact_unique').on(t.organizationId, t.contactId),
    foreignKey({
      name: 'buyer_profiles_contact_fk',
      columns: [t.organizationId, t.contactId],
      foreignColumns: [contacts.organizationId, contacts.id],
    }),
    // The Buyers list's default page: live buyers, newest first or by name via contacts.
    index('buyer_profiles_live_idx')
      .on(t.organizationId, t.createdAt)
      .where(sql`${t.archivedAt} is null`),
    index('buyer_profiles_created_by_idx').on(t.createdByUserId),
    index('buyer_profiles_archived_by_idx').on(t.archivedByUserId),
    check('buyer_profiles_version_positive', sql`${t.version} >= 1`),
    check(
      'buyer_profiles_archived_by_only_archived',
      sql`(${t.archivedAt} is null) = (${t.archivedByUserId} is null)`,
    ),
  ],
)

/** One KYC record per buyer, created with the profile as `not_collected`. */
export const buyerKyc = pgTable(
  'buyer_kyc',
  {
    id: id(),
    organizationId: org(),
    contactId: uuid().notNull(),
    status: kycStatus().notNull().default('not_collected'),
    /** A company's subject: one director. */
    directorName: text(),
    idType: kycIdType(),
    /** Passports only (question 14). */
    idIssuingCountry: char({ length: 2 }),
    /** iv ‖ AES-256-GCM ciphertext ‖ tag under the organization's data key (decision 0041). */
    idNumberCiphertext: bytea(),
    idNumberKeyId: uuid(),
    /** HMAC-SHA256 under a key derived from the data key: exact matching without decrypting. */
    idNumberHash: bytea(),
    idNumberLast4: text(),
    idExpiresOn: date({ mode: 'string' }),
    occupation: text(),
    sourceOfFunds: kycSourceOfFunds(),
    sourceOfFundsNote: text(),
    pep: boolean(),
    pepNote: text(),
    savedAt: timestamptz(),
    savedByUserId: user(),
    /**
     * Everyone who saved details since the last verify or flag (maker-checker, security M1): none
     * of them verifies unless nobody else could. Emptied by each review.
     */
    makerUserIds: uuid().array().notNull().default(sql`'{}'::uuid[]`),
    /** The latest review; buyer_kyc_reviews keeps every one. */
    decidedAt: timestamptz(),
    decidedByUserId: user(),
    decisionNote: text(),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    unique('buyer_kyc_org_id_unique').on(t.organizationId, t.id),
    unique('buyer_kyc_org_contact_unique').on(t.organizationId, t.contactId),
    foreignKey({
      name: 'buyer_kyc_buyer_fk',
      columns: [t.organizationId, t.contactId],
      foreignColumns: [buyerProfiles.organizationId, buyerProfiles.contactId],
    }),
    foreignKey({
      name: 'buyer_kyc_data_key_fk',
      columns: [t.organizationId, t.idNumberKeyId],
      foreignColumns: [organizationDataKeys.organizationId, organizationDataKeys.id],
    }),
    // The Buyers list's KYC chips and counts.
    index('buyer_kyc_org_status_idx').on(t.organizationId, t.status),
    // The same ID on another buyer (question 4).
    index('buyer_kyc_org_hash_idx')
      .on(t.organizationId, t.idNumberHash)
      .where(sql`${t.idNumberHash} is not null`),
    // Rotation batches.
    index('buyer_kyc_key_idx').on(t.idNumberKeyId),
    index('buyer_kyc_saved_by_idx').on(t.savedByUserId),
    index('buyer_kyc_decided_by_idx').on(t.decidedByUserId),
    check(
      'buyer_kyc_id_number_together',
      sql`num_nonnulls(${t.idNumberCiphertext}, ${t.idNumberKeyId}, ${t.idNumberHash}, ${t.idNumberLast4}) in (0, 4)`,
    ),
    check(
      'buyer_kyc_hash_length',
      sql`${t.idNumberHash} is null or octet_length(${t.idNumberHash}) = 32`,
    ),
    check(
      'buyer_kyc_last4_format',
      sql`${t.idNumberLast4} is null or ${t.idNumberLast4} ~ '^[A-Z0-9]{4}$'`,
    ),
    check(
      'buyer_kyc_issuing_country',
      sql`(${t.idIssuingCountry} is null or ${t.idType} = 'passport') and (${t.idIssuingCountry} is null or ${t.idIssuingCountry} ~ '^[A-Z]{2}$')`,
    ),
    check(
      'buyer_kyc_expiry',
      sql`${t.idExpiresOn} is null or ${t.idType} in ('passport', 'drivers_licence')`,
    ),
    check(
      'buyer_kyc_source_of_funds_note',
      sql`(${t.sourceOfFunds} = 'other') = (${t.sourceOfFundsNote} is not null)`,
    ),
    check('buyer_kyc_pep_note', sql`coalesce(${t.pep}, false) = (${t.pepNote} is not null)`),
    check(
      'buyer_kyc_decided',
      sql`${t.status} not in ('verified', 'flagged') or (${t.decidedAt} is not null and ${t.decidedByUserId} is not null and ${t.idNumberHash} is not null)`,
    ),
    check(
      'buyer_kyc_collected',
      sql`${t.status} = 'not_collected' or (${t.idType} is not null and ${t.idNumberHash} is not null and ${t.savedAt} is not null and ${t.pep} is not null)`,
    ),
    check('buyer_kyc_saved_pair', sql`(${t.savedAt} is null) = (${t.savedByUserId} is null)`),
    check(
      'buyer_kyc_director_length',
      sql`${t.directorName} is null or char_length(${t.directorName}) between 2 and 120`,
    ),
    check(
      'buyer_kyc_occupation_length',
      sql`${t.occupation} is null or char_length(${t.occupation}) between 2 and 80`,
    ),
    check(
      'buyer_kyc_notes_length',
      sql`(${t.sourceOfFundsNote} is null or char_length(${t.sourceOfFundsNote}) between 3 and 500) and (${t.pepNote} is null or char_length(${t.pepNote}) between 3 and 500) and (${t.decisionNote} is null or char_length(${t.decisionNote}) between 3 and 500)`,
    ),
    check('buyer_kyc_version_positive', sql`${t.version} >= 1`),
  ],
)

/** The ID scan and CAC certificate, with history: a replaced one stays (AML evidence). */
export const buyerKycDocuments = pgTable(
  'buyer_kyc_documents',
  {
    id: id(),
    organizationId: org(),
    contactId: uuid().notNull(),
    kind: kycDocumentKind().notNull(),
    fileId: uuid().notNull(),
    addedByUserId: user().notNull(),
    replacedAt: timestamptz(),
    replacedByUserId: user(),
    ...timestamps,
  },
  (t) => [
    unique('buyer_kyc_documents_org_id_unique').on(t.organizationId, t.id),
    unique('buyer_kyc_documents_file_unique').on(t.fileId),
    foreignKey({
      name: 'buyer_kyc_documents_kyc_fk',
      columns: [t.organizationId, t.contactId],
      foreignColumns: [buyerKyc.organizationId, buyerKyc.contactId],
    }),
    foreignKey({
      name: 'buyer_kyc_documents_file_fk',
      columns: [t.organizationId, t.fileId],
      foreignColumns: [files.organizationId, files.id],
    }),
    // The current document of each kind.
    uniqueIndex('buyer_kyc_documents_current_unique')
      .on(t.organizationId, t.contactId, t.kind)
      .where(sql`${t.replacedAt} is null`),
    index('buyer_kyc_documents_added_by_idx').on(t.addedByUserId),
    index('buyer_kyc_documents_replaced_by_idx').on(t.replacedByUserId),
    check(
      'buyer_kyc_documents_replaced_pair',
      sql`(${t.replacedAt} is null) = (${t.replacedByUserId} is null)`,
    ),
  ],
)

/** Every verify and flag, append-only: the AML evidence trail. */
export const buyerKycReviews = pgTable(
  'buyer_kyc_reviews',
  {
    id: id(),
    organizationId: org(),
    contactId: uuid().notNull(),
    outcome: kycReviewOutcome().notNull(),
    note: text(),
    /** Verified by the maker or the sale's agent because nobody else could. */
    noOtherVerifier: boolean().notNull().default(false),
    decidedByUserId: user().notNull(),
    ...timestamps,
  },
  (t) => [
    unique('buyer_kyc_reviews_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'buyer_kyc_reviews_kyc_fk',
      columns: [t.organizationId, t.contactId],
      foreignColumns: [buyerKyc.organizationId, buyerKyc.contactId],
    }),
    index('buyer_kyc_reviews_contact_idx').on(t.organizationId, t.contactId, t.createdAt.desc()),
    index('buyer_kyc_reviews_decided_by_idx').on(t.decidedByUserId),
    check('buyer_kyc_reviews_flag_note', sql`${t.outcome} <> 'flagged' or ${t.note} is not null`),
    check(
      'buyer_kyc_reviews_note_length',
      sql`${t.note} is null or char_length(${t.note}) between 3 and 500`,
    ),
  ],
)
