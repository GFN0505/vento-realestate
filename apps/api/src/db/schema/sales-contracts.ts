import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  check,
  date,
  foreignKey,
  index,
  pgTable,
  smallint,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, timestamps, timestamptz } from '../columns'
import { users } from './auth'
import { files } from './files'
import { organizations } from './organization'
import { subscriptions } from './subscriptions'

// Sales slice 6 (plan §3): the signed contract of sale, one per subscription with versions. Each
// upload is the next version; the newest not removed is the current one. Append-only: only the
// removed fields are set, once (0077). Owned by the sale's company (non-negotiable 10). The
// services come in PR 3; the table and its guards ship with the allocation's migration.

export const salesContractVersions = pgTable(
  'sales_contract_versions',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    entityId: uuid().notNull(),
    subscriptionId: uuid().notNull(),
    versionNo: smallint().notNull(),
    fileId: uuid().notNull(),
    signedOn: date({ mode: 'string' }),
    note: text(),
    uploadedByUserId: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: 'restrict' }),
    removedAt: timestamptz(),
    removedByUserId: uuid().references((): AnyPgColumn => users.id, { onDelete: 'restrict' }),
    removedReason: text(),
    ...timestamps,
  },
  (t) => [
    unique('sales_contract_versions_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'sales_contract_versions_subscription_fk',
      columns: [t.organizationId, t.subscriptionId, t.entityId],
      foreignColumns: [subscriptions.organizationId, subscriptions.id, subscriptions.entityId],
    }),
    foreignKey({
      name: 'sales_contract_versions_file_fk',
      columns: [t.organizationId, t.fileId],
      foreignColumns: [files.organizationId, files.id],
    }),
    unique('sales_contract_versions_number_unique').on(t.subscriptionId, t.versionNo),
    unique('sales_contract_versions_file_unique').on(t.fileId),
    index('sales_contract_versions_org_subscription_idx').on(
      t.organizationId,
      t.subscriptionId,
      t.versionNo.desc(),
    ),
    index('sales_contract_versions_uploaded_by_idx').on(t.uploadedByUserId),
    index('sales_contract_versions_removed_by_idx').on(t.removedByUserId),
    check('sales_contract_versions_number_range', sql`${t.versionNo} between 1 and 20`),
    check(
      'sales_contract_versions_note_length',
      sql`${t.note} is null or char_length(${t.note}) between 1 and 300`,
    ),
    check(
      'sales_contract_versions_removed_together',
      sql`num_nonnulls(${t.removedAt}, ${t.removedByUserId}, ${t.removedReason}) in (0, 3) and (${t.removedReason} is null or char_length(${t.removedReason}) between 3 and 300)`,
    ),
  ],
)
