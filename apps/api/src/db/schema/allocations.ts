import { ALLOCATION_END_REASONS, ALLOCATION_SOURCES } from '@vento/shared'
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  check,
  date,
  foreignKey,
  index,
  pgEnum,
  pgTable,
  smallint,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, timestamps, timestamptz } from '../columns'
import { users } from './auth'
import { importJobs } from './imports'
import { organizations } from './organization'
import { units } from './sales'
import { salesDocuments, subscriptions } from './subscriptions'

// Sales slice 6 (plan §3, decision 0049): an allocation is a record that a sold unit is this
// buyer's, and the unit's `allocated` status follows it (0077's guards). One current allocation
// per unit and per subscription; slice 7 ends it; never deleted, except an import's own during
// that import's Undo (0048). The composite keys pin it to its subscription's own unit and company.

export const allocationSource = pgEnum('allocation_source', ALLOCATION_SOURCES)
export const allocationEndReason = pgEnum('allocation_end_reason', ALLOCATION_END_REASONS)

export const unitAllocations = pgTable(
  'unit_allocations',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    /** The subscription's company (non-negotiable 10). */
    entityId: uuid().notNull(),
    projectId: uuid().notNull(),
    unitId: uuid().notNull(),
    subscriptionId: uuid().notNull(),
    source: allocationSource().notNull(),
    /** The Lagos day it was allocated (issued, or the register's date). */
    allocatedOn: date({ mode: 'string' }).notNull(),
    /** The `allocation_letter` document (source `letter`). */
    letterDocumentId: uuid(),
    /** The sales register import that recorded it (source `import`). */
    importJobId: uuid(),
    /** Cleared % paid and the threshold when issued (source `letter`). */
    percentPaid: smallint(),
    thresholdPercent: smallint(),
    /** The issuer, or the importer. */
    allocatedByUserId: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: 'restrict' }),
    endedAt: timestamptz(),
    endedReason: allocationEndReason(),
    ...timestamps,
  },
  (t) => [
    unique('unit_allocations_org_id_unique').on(t.organizationId, t.id),
    // Its unit is its subscription's unit, and its company the subscription's company.
    foreignKey({
      name: 'unit_allocations_subscription_unit_fk',
      columns: [t.organizationId, t.subscriptionId, t.unitId],
      foreignColumns: [subscriptions.organizationId, subscriptions.id, subscriptions.unitId],
    }),
    foreignKey({
      name: 'unit_allocations_subscription_entity_fk',
      columns: [t.organizationId, t.subscriptionId, t.entityId],
      foreignColumns: [subscriptions.organizationId, subscriptions.id, subscriptions.entityId],
    }),
    foreignKey({
      name: 'unit_allocations_unit_fk',
      columns: [t.organizationId, t.projectId, t.unitId],
      foreignColumns: [units.organizationId, units.projectId, units.id],
    }),
    foreignKey({
      name: 'unit_allocations_letter_fk',
      columns: [t.organizationId, t.letterDocumentId],
      foreignColumns: [salesDocuments.organizationId, salesDocuments.id],
    }),
    foreignKey({
      name: 'unit_allocations_import_job_fk',
      columns: [t.organizationId, t.projectId, t.importJobId],
      foreignColumns: [importJobs.organizationId, importJobs.projectId, importJobs.id],
    }),
    uniqueIndex('unit_allocations_one_current_per_unit')
      .on(t.unitId)
      .where(sql`${t.endedAt} is null`),
    uniqueIndex('unit_allocations_one_current_per_subscription')
      .on(t.subscriptionId)
      .where(sql`${t.endedAt} is null`),
    uniqueIndex('unit_allocations_letter_unique').on(t.letterDocumentId),
    index('unit_allocations_org_subscription_idx').on(t.organizationId, t.subscriptionId),
    index('unit_allocations_org_project_on_idx').on(
      t.organizationId,
      t.projectId,
      t.allocatedOn.desc(),
    ),
    index('unit_allocations_import_job_idx')
      .on(t.organizationId, t.importJobId)
      .where(sql`${t.importJobId} is not null`),
    index('unit_allocations_allocated_by_idx').on(t.allocatedByUserId),
    check(
      'unit_allocations_letter_source',
      sql`(${t.source} = 'letter') = (${t.letterDocumentId} is not null)`,
    ),
    check(
      'unit_allocations_import_source',
      sql`(${t.source} = 'import') = (${t.importJobId} is not null)`,
    ),
    check(
      'unit_allocations_letter_percent',
      sql`${t.source} <> 'letter' or (${t.percentPaid} is not null and ${t.thresholdPercent} is not null and ${t.percentPaid} between 0 and 100 and ${t.thresholdPercent} between 1 and 100 and ${t.percentPaid} >= ${t.thresholdPercent})`,
    ),
    check(
      'unit_allocations_ended_together',
      sql`(${t.endedAt} is null) = (${t.endedReason} is null)`,
    ),
  ],
)
