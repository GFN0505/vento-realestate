import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  char,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, timestamps } from '../columns'
import { users } from './auth'
import { files } from './files'
import { entities, organizations } from './organization'

// Company branding (Sales slice 3, plan §3): one organization row (entity_id null) and optional
// company rows. A company without a row is "Same as" the organization's; deleting a company's row
// is how it goes back (0055 keeps the organization's row). Colours are stored as chosen;
// contrast.ts works out what is drawn.
export const brandings = pgTable(
  'brandings',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    /** null: the organization's own row. */
    entityId: uuid(),
    /** A `brand_logo` file (0055 checks the purpose). */
    logoFileId: uuid(),
    primaryColour: char({ length: 7 }).notNull(),
    accentColour: char({ length: 7 }),
    phone: text(),
    email: text(),
    address: text(),
    website: text(),
    tagline: text(),
    /** E.164, for wa.me links. */
    whatsapp: text(),
    /** Handles without "@" (design §7.4). */
    instagram: text(),
    /** A handle or the page name. */
    facebook: text(),
    xHandle: text(),
    tiktok: text(),
    version: integer().notNull().default(1),
    updatedByUserId: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [
    unique('brandings_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'brandings_entity_fk',
      columns: [t.organizationId, t.entityId],
      foreignColumns: [entities.organizationId, entities.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'brandings_logo_fk',
      columns: [t.organizationId, t.logoFileId],
      foreignColumns: [files.organizationId, files.id],
    }).onDelete('restrict'),
    uniqueIndex('brandings_organization_unique')
      .on(t.organizationId)
      .where(sql`${t.entityId} is null`),
    uniqueIndex('brandings_company_unique')
      .on(t.organizationId, t.entityId)
      .where(sql`${t.entityId} is not null`),
    index('brandings_logo_idx').on(t.logoFileId),
    index('brandings_updated_by_idx').on(t.updatedByUserId),
    check('brandings_primary_hex', sql`${t.primaryColour} ~ '^#[0-9A-F]{6}$'`),
    check(
      'brandings_accent_hex',
      sql`${t.accentColour} is null or ${t.accentColour} ~ '^#[0-9A-F]{6}$'`,
    ),
    check(
      'brandings_tagline_length',
      sql`${t.tagline} is null or char_length(${t.tagline}) between 1 and 80`,
    ),
    check(
      'brandings_phone_length',
      sql`${t.phone} is null or char_length(${t.phone}) between 1 and 30`,
    ),
    check(
      'brandings_email_shape',
      sql`${t.email} is null or (char_length(${t.email}) <= 254 and position('@' in ${t.email}) > 1)`,
    ),
    check(
      'brandings_address_length',
      sql`${t.address} is null or char_length(${t.address}) between 1 and 300`,
    ),
    check(
      'brandings_website_https',
      sql`${t.website} is null or (${t.website} ~ '^https://' and char_length(${t.website}) <= 200)`,
    ),
    check(
      'brandings_whatsapp_e164',
      sql`${t.whatsapp} is null or ${t.whatsapp} ~ '^\\+[1-9][0-9]{7,14}$'`,
    ),
    check(
      'brandings_handles_shape',
      sql`(${t.instagram} is null or ${t.instagram} ~ '^[A-Za-z0-9._]{1,30}$')
        and (${t.xHandle} is null or ${t.xHandle} ~ '^[A-Za-z0-9._]{1,30}$')
        and (${t.tiktok} is null or ${t.tiktok} ~ '^[A-Za-z0-9._]{1,30}$')
        and (${t.facebook} is null or ${t.facebook} ~ '^[A-Za-z0-9._ -]{1,50}$')`,
    ),
    check('brandings_version_positive', sql`${t.version} >= 1`),
  ],
)
