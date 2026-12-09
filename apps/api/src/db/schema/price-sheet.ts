import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  check,
  foreignKey,
  index,
  pgEnum,
  pgTable,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, timestamps, timestamptz } from '../columns'
import { users } from './auth'
import { organizations } from './organization'
import { bytea, organizationDataKeys } from './pii'
import { projects } from './projects'

// The price sheet's share link (Sales slice 3, decision 0044). The token is never stored in
// plain: `token_hash` (SHA-256, unique) finds the row from a request with no organization; the
// sealed copy (AES-GCM under the organization's data key, decision 0041) lets staff copy the link
// again. One live link per project; turned off for good, except Undo within 15 minutes of a
// person turning it off (0055). The system turns it off when its project or company is archived
// (in that transaction) and when Sales is no longer available (on the first visit after; it
// answers 404 from the moment Sales goes).

export const LINK_OFF_REASONS = [
  'person',
  'project_archived',
  'company_archived',
  'feature_off',
] as const
export type LinkOffReason = (typeof LINK_OFF_REASONS)[number]
export const linkOffReason = pgEnum('link_off_reason', LINK_OFF_REASONS)

export const priceSheetLinks = pgTable(
  'price_sheet_links',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    projectId: uuid().notNull(),
    tokenHash: bytea().notNull(),
    tokenSealed: bytea().notNull(),
    tokenKeyId: uuid().notNull(),
    createdByUserId: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: 'restrict' }),
    turnedOffAt: timestamptz(),
    /** null when the system turned it off (an archive, the feature). */
    turnedOffByUserId: uuid().references((): AnyPgColumn => users.id, { onDelete: 'restrict' }),
    turnedOffReason: linkOffReason(),
    ...timestamps,
  },
  (t) => [
    unique('price_sheet_links_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'price_sheet_links_project_fk',
      columns: [t.organizationId, t.projectId],
      foreignColumns: [projects.organizationId, projects.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'price_sheet_links_key_fk',
      columns: [t.organizationId, t.tokenKeyId],
      foreignColumns: [organizationDataKeys.organizationId, organizationDataKeys.id],
    }).onDelete('restrict'),
    uniqueIndex('price_sheet_links_token_hash_unique').on(t.tokenHash),
    uniqueIndex('price_sheet_links_one_live')
      .on(t.organizationId, t.projectId)
      .where(sql`${t.turnedOffAt} is null`),
    index('price_sheet_links_project_idx').on(t.organizationId, t.projectId, t.createdAt.desc()),
    index('price_sheet_links_created_by_idx').on(t.createdByUserId),
    index('price_sheet_links_turned_off_by_idx').on(t.turnedOffByUserId),
    index('price_sheet_links_key_idx').on(t.tokenKeyId),
    check('price_sheet_links_hash_length', sql`octet_length(${t.tokenHash}) = 32`),
    check(
      'price_sheet_links_turned_off_together',
      sql`(${t.turnedOffAt} is null) = (${t.turnedOffReason} is null) and (${t.turnedOffByUserId} is null or ${t.turnedOffAt} is not null) and (${t.turnedOffReason} is distinct from 'person' or ${t.turnedOffByUserId} is not null)`,
    ),
  ],
)
