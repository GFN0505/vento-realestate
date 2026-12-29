import {
  CONTACT_KINDS,
  CONTACT_ROLES,
  NIGERIAN_STATES,
  REGISTRATION_BODIES,
  VENDOR_TAX_ID_FORMS,
  VENDOR_TRADES,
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
import { files } from './files'
import { importJobs } from './imports'
import { organizations } from './organization'
import { bytea, organizationDataKeys } from './pii'

// Contacts (decision 0036, Projects & site slice 4 PR 2): one organization-wide table for every
// outside person or company, with roles; each role's details in its own table keyed by
// (organization_id, contact_id). Vendors and contractors are the first role. Composite
// same-organization keys throughout (decision 0012).

export const contactKind = pgEnum('contact_kind', CONTACT_KINDS)
/** Only grows: each module adds its role (Sales: buyers and leads). */
export const contactRole = pgEnum('contact_role', CONTACT_ROLES)
export const vendorTrade = pgEnum('vendor_trade', VENDOR_TRADES)
export const registrationBody = pgEnum('registration_body', REGISTRATION_BODIES)
/** An individual vendor's sealed tax ID: a NIN or the 13-digit Tax ID (decision 0081). */
export const vendorTaxIdForm = pgEnum('vendor_tax_id_form', VENDOR_TAX_ID_FORMS)

const quote = (v: string) => `'${v.replace(/'/g, "''")}'`
const STATES = sql.raw(NIGERIAN_STATES.map(quote).join(', '))

const org = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })

/** Master data: archived, never deleted (0041). A role's archive is its own table's. */
export const contacts = pgTable(
  'contacts',
  {
    id: id(),
    organizationId: org(),
    kind: contactKind().notNull(),
    name: text().notNull(),
    phone: text(),
    email: text(),
    address: text(),
    /** Normalised "RC 1234567": unique among live contacts. */
    rcNumber: text(),
    tin: text(),
    vatRegistered: boolean().notNull().default(false),
    roles: contactRole().array().notNull(),
    /** Country of residence, ISO 3166-1 alpha-2; required while the contact is a buyer. */
    country: char({ length: 2 }),
    city: text(),
    /** IANA; set from the country, asked for only where it has several zones. */
    timeZone: text(),
    /** Worked out by the database (`contact_segment`, 0049): local, diaspora_uk, … or null. */
    segment: text().generatedAlwaysAs(sql`contact_segment(country)`),
    /**
     * The phone's international digits (`contact_phone_key`, 0049; twin of shared `phoneKey`),
     * for every row old and new: the duplicate check compares these.
     */
    phoneKey: text().generatedAlwaysAs(sql`contact_phone_key(phone)`),
    version: integer().notNull().default(1),
    createdByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    archivedAt: timestamptz(),
    archivedByUserId: uuid().references((): AnyPgColumn => users.id, { onDelete: 'restrict' }),
    /** The sales register import that created it (decision 0048); null otherwise. */
    importJobId: uuid(),
    ...timestamps,
  },
  (t) => [
    unique('contacts_org_id_unique').on(t.organizationId, t.id),
    // Sales slice 5 (decision 0048): the import that created it; never changes (0072).
    foreignKey({
      name: 'contacts_import_job_fk',
      columns: [t.organizationId, t.importJobId],
      foreignColumns: [importJobs.organizationId, importJobs.id],
    }),
    index('contacts_import_job_idx')
      .on(t.organizationId, t.importJobId)
      .where(sql`${t.importJobId} is not null`),
    uniqueIndex('contacts_org_rc_unique')
      .on(t.organizationId, sql`upper(${t.rcNumber})`)
      .where(sql`${t.archivedAt} is null and ${t.rcNumber} is not null`),
    // Each module lists its role's contacts.
    index('contacts_roles_idx').using('gin', t.roles),
    // Name search and the duplicate-name check.
    index('contacts_org_name_idx').on(t.organizationId, sql`lower(${t.name})`),
    index('contacts_created_by_idx').on(t.createdByUserId),
    // The duplicate check (Sales slice 2): phone and email across every contact.
    index('contacts_org_phone_key_idx')
      .on(t.organizationId, t.phoneKey)
      .where(sql`${t.phoneKey} is not null`),
    index('contacts_org_email_idx')
      .on(t.organizationId, sql`lower(${t.email})`)
      .where(sql`${t.email} is not null`),
    index('contacts_org_segment_idx')
      .on(t.organizationId, t.segment)
      .where(sql`${t.segment} is not null`),
    index('contacts_archived_by_idx').on(t.archivedByUserId),
    check('contacts_name_length', sql`char_length(${t.name}) between 2 and 120`),
    check('contacts_phone_length', sql`${t.phone} is null or char_length(${t.phone}) <= 20`),
    check('contacts_email_length', sql`${t.email} is null or char_length(${t.email}) <= 254`),
    check('contacts_address_length', sql`${t.address} is null or char_length(${t.address}) <= 300`),
    check(
      'contacts_rc_number_length',
      sql`${t.rcNumber} is null or char_length(${t.rcNumber}) <= 20`,
    ),
    // A person's tax ID is their NIN: not stored until an encrypted ID store exists (NDPA).
    check('contacts_tin_company_only', sql`${t.kind} = 'company' or ${t.tin} is null`),
    check('contacts_tin_length', sql`${t.tin} is null or char_length(${t.tin}) <= 20`),
    check('contacts_roles_present', sql`cardinality(${t.roles}) >= 1`),
    check('contacts_country_format', sql`${t.country} is null or ${t.country} ~ '^[A-Z]{2}$'`),
    check(
      'contacts_city_length',
      sql`${t.city} is null or char_length(${t.city}) between 1 and 60`,
    ),
    check(
      'contacts_time_zone_format',
      sql`${t.timeZone} is null or (${t.timeZone} ~ '^[A-Za-z_]+(/[A-Za-z0-9_+-]+)*$' and char_length(${t.timeZone}) <= 60)`,
    ),
    check(
      'contacts_time_zone_needs_country',
      sql`${t.timeZone} is null or ${t.country} is not null`,
    ),
    check('contacts_version_positive', sql`${t.version} >= 1`),
    check(
      'contacts_archived_by_only_archived',
      sql`${t.archivedByUserId} is null or ${t.archivedAt} is not null`,
    ),
  ],
)

/**
 * The vendor or contractor role's details: one per contact holding either role. Archived per
 * role, so archiving a vendor leaves the contact's other roles alone. POs point here.
 */
export const vendorProfiles = pgTable(
  'vendor_profiles',
  {
    id: id(),
    organizationId: org(),
    contactId: uuid().notNull(),
    trades: vendorTrade().array().notNull(),
    paymentTerms: text(),
    // Vendor tax details (Finance slice 8 plan §3, decision 0081). A company's TIN stays on its
    // contact; a person's NIN or Tax ID is sealed here under the organization's data key, with
    // its keyed hash and last 4. Never returned by a procedure.
    taxResident: boolean().notNull().default(true),
    taxState: text(),
    /** Declared a small company (decision 0083), and the day it did (0111 checks they pair). */
    smallBusiness: boolean().notNull().default(false),
    smallCompanyDeclaredOn: date({ mode: 'string' }),
    taxIdCiphertext: bytea(),
    taxIdKeyId: uuid(),
    taxIdHash: bytea(),
    taxIdLast4: text(),
    taxIdForm: vendorTaxIdForm(),
    version: integer().notNull().default(1),
    archivedAt: timestamptz(),
    archivedByUserId: uuid().references((): AnyPgColumn => users.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [
    unique('vendor_profiles_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'vendor_profiles_tax_id_key_fk',
      columns: [t.organizationId, t.taxIdKeyId],
      foreignColumns: [organizationDataKeys.organizationId, organizationDataKeys.id],
    }),
    index('vendor_profiles_tax_id_key_idx')
      .on(t.organizationId, t.taxIdKeyId)
      .where(sql`${t.taxIdKeyId} is not null`),
    check('vendor_profiles_tax_state', sql`${t.taxState} is null or ${t.taxState} in (${STATES})`),
    // Added NOT VALID and validated in 0111, after its backfill.
    check(
      'vendor_profiles_small_declared',
      sql`${t.smallBusiness} = (${t.smallCompanyDeclaredOn} is not null)`,
    ),
    check(
      'vendor_profiles_tax_id_together',
      sql`(${t.taxIdCiphertext} is null) = (${t.taxIdKeyId} is null)
        and (${t.taxIdCiphertext} is null) = (${t.taxIdHash} is null)
        and (${t.taxIdCiphertext} is null) = (${t.taxIdLast4} is null)
        and (${t.taxIdCiphertext} is null) = (${t.taxIdForm} is null)`,
    ),
    check(
      'vendor_profiles_tax_id_shape',
      sql`(${t.taxIdLast4} is null or ${t.taxIdLast4} ~ '^[0-9]{4}$')
        and (${t.taxIdHash} is null or octet_length(${t.taxIdHash}) = 32)`,
    ),
    // The vendor's id everywhere (rates, POs) is its contact's.
    unique('vendor_profiles_org_contact_unique').on(t.organizationId, t.contactId),
    foreignKey({
      name: 'vendor_profiles_contact_fk',
      columns: [t.organizationId, t.contactId],
      foreignColumns: [contacts.organizationId, contacts.id],
    }),
    index('vendor_profiles_live_idx').on(t.organizationId).where(sql`${t.archivedAt} is null`),
    index('vendor_profiles_trades_idx').using('gin', t.trades),
    index('vendor_profiles_archived_by_idx').on(t.archivedByUserId),
    check('vendor_profiles_trades_count', sql`cardinality(${t.trades}) between 1 and 5`),
    check(
      'vendor_profiles_payment_terms_length',
      sql`${t.paymentTerms} is null or char_length(${t.paymentTerms}) <= 120`,
    ),
    check('vendor_profiles_version_positive', sql`${t.version} >= 1`),
    check(
      'vendor_profiles_archived_by_only_archived',
      sql`${t.archivedByUserId} is null or ${t.archivedAt} is not null`,
    ),
  ],
)

/**
 * A COREN, CORBON, ARCON or other registration with its certificate. Never edited: renewing adds
 * a row, and a wrong one is removed with a reason (0041). The current one per body is the
 * latest expiry not removed.
 */
export const vendorRegistrations = pgTable(
  'vendor_registrations',
  {
    id: id(),
    organizationId: org(),
    contactId: uuid().notNull(),
    body: registrationBody().notNull(),
    bodyOther: text(),
    number: text().notNull(),
    expiresOn: date({ mode: 'string' }).notNull(),
    certificateFileId: uuid().notNull(),
    addedByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    removedAt: timestamptz(),
    removedByUserId: uuid().references((): AnyPgColumn => users.id, { onDelete: 'restrict' }),
    removedReason: text(),
    ...timestamps,
  },
  (t) => [
    unique('vendor_registrations_org_id_unique').on(t.organizationId, t.id),
    unique('vendor_registrations_certificate_unique').on(t.certificateFileId),
    foreignKey({
      name: 'vendor_registrations_vendor_fk',
      columns: [t.organizationId, t.contactId],
      foreignColumns: [vendorProfiles.organizationId, vendorProfiles.contactId],
    }),
    foreignKey({
      name: 'vendor_registrations_certificate_fk',
      columns: [t.organizationId, t.certificateFileId],
      foreignColumns: [files.organizationId, files.id],
    }),
    // The current registration per body.
    index('vendor_registrations_current_idx')
      .on(t.organizationId, t.contactId, t.body, t.expiresOn.desc())
      .where(sql`${t.removedAt} is null`),
    // Expiring and expired across vendors (the list's chips, Home's queue).
    index('vendor_registrations_expiry_idx')
      .on(t.organizationId, t.expiresOn)
      .where(sql`${t.removedAt} is null`),
    index('vendor_registrations_added_by_idx').on(t.addedByUserId),
    index('vendor_registrations_removed_by_idx').on(t.removedByUserId),
    check(
      'vendor_registrations_body_other',
      sql`(${t.body} = 'other') = (${t.bodyOther} is not null)`,
    ),
    check(
      'vendor_registrations_body_other_length',
      sql`${t.bodyOther} is null or char_length(${t.bodyOther}) between 2 and 40`,
    ),
    check('vendor_registrations_number_length', sql`char_length(${t.number}) between 2 and 40`),
    check('vendor_registrations_expiry_floor', sql`${t.expiresOn} >= date '2000-01-01'`),
    check(
      'vendor_registrations_removed_fields',
      sql`(${t.removedAt} is null and ${t.removedByUserId} is null and ${t.removedReason} is null) or (${t.removedAt} is not null and ${t.removedByUserId} is not null and char_length(${t.removedReason}) between 3 and 300)`,
    ),
  ],
)
