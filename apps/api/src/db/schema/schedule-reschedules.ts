import { RESCHEDULE_REASONS } from '@vento/shared'
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  char,
  check,
  date,
  foreignKey,
  index,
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
import { id, timestamps } from '../columns'
import { approvalRequests } from './approvals'
import { users } from './auth'
import { organizations } from './organization'
import { subscriptions } from './subscriptions'

// Sales slice 8 (plan §2–§3, decisions 0053 and 0054): a payment plan's reschedule is a record.
// One row per approved reschedule, written by its own request's last approval in the same
// transaction that voids the replaced rows and inserts the new ones (0087's guards). Rows stay in
// one stored version; `to_version` is the number shown on screen. Owned by the sale's company.
// Never changed or deleted.

export const rescheduleReason = pgEnum('reschedule_reason', RESCHEDULE_REASONS)

const money = () => numeric({ precision: 14, scale: 2 })

export const scheduleReschedules = pgTable(
  'schedule_reschedules',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    /** The sale's company, through the composite key (it can't differ). */
    entityId: uuid().notNull(),
    subscriptionId: uuid().notNull(),
    /** The schedule as sold is version 1; the first reschedule goes from 1 to 2. */
    fromVersion: smallint().notNull(),
    toVersion: smallint().notNull(),
    months: smallint().notNull(),
    nextDueOn: date({ mode: 'string' }).notNull(),
    reason: rescheduleReason().notNull(),
    /** The **Why?**: read by approvers, never by the buyer. */
    note: text().notNull(),
    /** Money as it stood when asked (frozen), in the plan's currency. */
    currency: char({ length: 3 }).notNull(),
    received: money().notNull(),
    balance: money().notNull(),
    /** The approval amount in naira: the balance for NGN, at the sale's rate otherwise. */
    amountNgn: money().notNull(),
    /** The sale's own rate for a foreign plan; null for NGN. */
    fxRate: numeric({ precision: 18, scale: 6 }),
    /** What it replaced: "Version 1 · 24 monthly instalments from 14 Jan 2027". */
    replacedMonths: smallint().notNull(),
    replacedFirstDueOn: date({ mode: 'string' }),
    /** Every live row at approval (label, due date, amount, paid, status, part). */
    rowsBefore: jsonb().notNull(),
    /** The new rows exactly as approved. */
    rowsAfter: jsonb().notNull(),
    requestedByUserId: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: 'restrict' }),
    /** Always a request: the action refuses with no rule or nobody else to approve. */
    approvalRequestId: uuid().notNull(),
    /** The approvers in step order, as at the time. */
    approvedBy: jsonb().$type<{ name: string; position: number }[]>().notNull(),
    ...timestamps,
  },
  (t) => [
    unique('schedule_reschedules_org_id_unique').on(t.organizationId, t.id),
    // Schedule rows point here with their sale, so a row can't name another sale's reschedule.
    unique('schedule_reschedules_org_id_subscription_unique').on(
      t.organizationId,
      t.id,
      t.subscriptionId,
    ),
    foreignKey({
      name: 'schedule_reschedules_subscription_fk',
      columns: [t.organizationId, t.subscriptionId, t.entityId],
      foreignColumns: [subscriptions.organizationId, subscriptions.id, subscriptions.entityId],
    }),
    foreignKey({
      name: 'schedule_reschedules_request_fk',
      columns: [t.organizationId, t.approvalRequestId],
      foreignColumns: [approvalRequests.organizationId, approvalRequests.id],
    }),
    uniqueIndex('schedule_reschedules_subscription_version_unique').on(
      t.subscriptionId,
      t.toVersion,
    ),
    uniqueIndex('schedule_reschedules_request_unique').on(t.approvalRequestId),
    // Earlier schedules and the sale's header, newest first.
    index('schedule_reschedules_org_subscription_idx').on(
      t.organizationId,
      t.subscriptionId,
      t.createdAt.desc(),
    ),
    index('schedule_reschedules_requested_by_idx').on(t.requestedByUserId),
    check('schedule_reschedules_months', sql`${t.months} between 1 and 60`),
    check(
      'schedule_reschedules_versions',
      sql`${t.fromVersion} >= 1 and ${t.toVersion} = ${t.fromVersion} + 1`,
    ),
    check('schedule_reschedules_note_length', sql`char_length(${t.note}) between 3 and 500`),
    check(
      'schedule_reschedules_money',
      sql`${t.balance} > 0 and ${t.received} >= 0 and ${t.amountNgn} > 0`,
    ),
    check(
      'schedule_reschedules_currency_known',
      sql`${t.currency} in ('NGN', 'USD', 'GBP', 'EUR')`,
    ),
    check(
      'schedule_reschedules_ngn_has_no_rate',
      sql`(${t.currency} = 'NGN') = (${t.fxRate} is null)`,
    ),
    check(
      'schedule_reschedules_ngn_amount',
      sql`${t.currency} <> 'NGN' or ${t.amountNgn} = ${t.balance}`,
    ),
    check(
      'schedule_reschedules_rows_arrays',
      sql`jsonb_typeof(${t.rowsBefore}) = 'array' and jsonb_typeof(${t.rowsAfter}) = 'array'`,
    ),
    check('schedule_reschedules_approved_by_array', sql`jsonb_typeof(${t.approvedBy}) = 'array'`),
  ],
)
