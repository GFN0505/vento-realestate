import { SCHEDULE_ROW_KINDS, SCHEDULE_VOID_REASONS } from '@vento/shared'
import { sql } from 'drizzle-orm'
import {
  char,
  check,
  date,
  foreignKey,
  index,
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
import { organizations } from './organization'
import { scheduleReschedules } from './schedule-reschedules'
import { subscriptionCharges, subscriptions } from './subscriptions'

// Payments: a subscription's schedule (payments plan §2–§3, decision 0042). Stored rows built by
// the shared `buildSchedule`; never edited except the version-1 deposit date (and charges due
// with it) while the offer is extended, and `voided_at` once. Instalment status is never stored.
// Its own file (not payments.ts) because it references subscriptions, which reference payment
// plan templates: one direction only. 0057's deferred `schedule_rows_balance` keeps each
// version's live rows equal to the contract price plus charges. A reschedule (Sales slice 8,
// decisions 0053 and 0054) voids the replaced rows and inserts new ones beside the paid ones,
// each naming its reschedule; a part row also names the part-paid row it was split from.

export const scheduleRowKind = pgEnum('schedule_row_kind', SCHEDULE_ROW_KINDS)
export const scheduleVoidReason = pgEnum('schedule_void_reason', SCHEDULE_VOID_REASONS)

export const scheduleRows = pgTable(
  'schedule_rows',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    /** The subscription's company, through the composite key (it can't differ). */
    entityId: uuid().notNull(),
    subscriptionId: uuid().notNull(),
    /** Always 1: a reschedule is a record, and its rows sit beside the paid ones (0053). */
    version: smallint().notNull().default(1),
    position: smallint().notNull(),
    kind: scheduleRowKind().notNull(),
    instalmentNumber: smallint(),
    subscriptionChargeId: uuid(),
    label: text().notNull(),
    dueOn: date({ mode: 'string' }).notNull(),
    amount: numeric({ precision: 14, scale: 2 }).notNull(),
    currency: char({ length: 3 }).notNull(),
    voidedAt: timestamptz(),
    voidReason: scheduleVoidReason(),
    /** The reschedule that wrote this row; null for rows written with the sale. */
    rescheduleId: uuid(),
    /** A part row's source: the part-paid row it keeps the paid part of (0054). */
    splitFromRowId: uuid(),
    ...timestamps,
  },
  (t) => [
    unique('schedule_rows_org_id_unique').on(t.organizationId, t.id),
    // Receipt allocations point here with their subscription (payments slice 2), so a receipt
    // can only pay its own subscription's rows.
    unique('schedule_rows_org_id_subscription_unique').on(t.organizationId, t.id, t.subscriptionId),
    foreignKey({
      name: 'schedule_rows_subscription_fk',
      columns: [t.organizationId, t.subscriptionId, t.entityId],
      foreignColumns: [subscriptions.organizationId, subscriptions.id, subscriptions.entityId],
    }),
    // The row's currency is its subscription's (money review): a ₦ row on a £ sale can't exist.
    foreignKey({
      name: 'schedule_rows_subscription_currency_fk',
      columns: [t.organizationId, t.subscriptionId, t.currency],
      foreignColumns: [subscriptions.organizationId, subscriptions.id, subscriptions.currency],
    }),
    // A charge row points at a charge of its own subscription, never another sale's.
    foreignKey({
      name: 'schedule_rows_charge_fk',
      columns: [t.organizationId, t.subscriptionId, t.subscriptionChargeId],
      foreignColumns: [
        subscriptionCharges.organizationId,
        subscriptionCharges.subscriptionId,
        subscriptionCharges.id,
      ],
    }),
    // Sales slice 8: the reschedule of this same sale (0053).
    foreignKey({
      name: 'schedule_rows_reschedule_fk',
      columns: [t.organizationId, t.rescheduleId, t.subscriptionId],
      foreignColumns: [
        scheduleReschedules.organizationId,
        scheduleReschedules.id,
        scheduleReschedules.subscriptionId,
      ],
    }),
    // A part row's source is a row of this same sale (0054).
    foreignKey({
      name: 'schedule_rows_split_from_fk',
      columns: [t.organizationId, t.splitFromRowId, t.subscriptionId],
      foreignColumns: [t.organizationId, t.id, t.subscriptionId],
    }),
    unique('schedule_rows_position_unique').on(t.subscriptionId, t.version, t.position),
    uniqueIndex('schedule_rows_one_deposit')
      .on(t.subscriptionId, t.version)
      .where(sql`${t.kind} = 'deposit'`),
    // The money read.
    index('schedule_rows_live_idx')
      .on(t.organizationId, t.subscriptionId)
      .where(sql`${t.voidedAt} is null`),
    // The newest version of a subscription's schedule, which every money read finds per row:
    // without it the lookup walks the org's rows (20 s for a 2,000-row sales register import).
    index('schedule_rows_version_idx').on(t.organizationId, t.subscriptionId, t.version),
    // Overdue and Home.
    index('schedule_rows_due_idx')
      .on(t.organizationId, t.entityId, t.dueOn)
      .where(sql`${t.voidedAt} is null`),
    index('schedule_rows_charge_idx').on(t.subscriptionChargeId),
    index('schedule_rows_reschedule_idx')
      .on(t.rescheduleId)
      .where(sql`${t.rescheduleId} is not null`),
    // A part-paid row is split once, into one part row (0054).
    uniqueIndex('schedule_rows_split_from_unique')
      .on(t.splitFromRowId)
      .where(sql`${t.splitFromRowId} is not null`),
    check('schedule_rows_amount_positive', sql`${t.amount} > 0`),
    check('schedule_rows_currency_known', sql`${t.currency} in ('NGN', 'USD', 'GBP', 'EUR')`),
    check(
      'schedule_rows_instalment_number',
      sql`(${t.kind} = 'instalment') = (${t.instalmentNumber} is not null)`,
    ),
    check(
      'schedule_rows_charge_link',
      sql`(${t.kind} = 'charge') = (${t.subscriptionChargeId} is not null)`,
    ),
    check('schedule_rows_void_pair', sql`(${t.voidedAt} is null) = (${t.voidReason} is null)`),
    check('schedule_rows_label_length', sql`char_length(${t.label}) between 1 and 60`),
    check(
      'schedule_rows_split_has_reschedule',
      sql`${t.splitFromRowId} is null or ${t.rescheduleId} is not null`,
    ),
    check('schedule_rows_version_positive', sql`${t.version} >= 1 and ${t.position} >= 1`),
  ],
)
