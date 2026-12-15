import { END_KINDS, END_REASONS } from '@vento/shared'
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
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, timestamps } from '../columns'
import { approvalRequests } from './approvals'
import { users } from './auth'
import { organizations } from './organization'
import { units } from './sales'
import { subscriptionStatus, subscriptions } from './subscriptions'

// Sales slice 7 (plan §3, decision 0051): how and why a sale ended. One per subscription, written
// in the ending's own transaction and never changed (0085's guards); the subscription reads
// cancelled or defaulted exactly while its ending exists (checked at commit). Owned by the sale's
// company (non-negotiable 10). With money received it names its approval request and approvers,
// and the refund (payments) points back here.

export const subscriptionEndKind = pgEnum('subscription_end_kind', END_KINDS)
export const subscriptionEndReason = pgEnum('subscription_end_reason', END_REASONS)

export const subscriptionEndings = pgTable(
  'subscription_endings',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    entityId: uuid().notNull(),
    projectId: uuid().notNull(),
    unitId: uuid().notNull(),
    subscriptionId: uuid().notNull(),
    kind: subscriptionEndKind().notNull(),
    reason: subscriptionEndReason().notNull(),
    /** The **Why?**. */
    note: text().notNull(),
    /** Takes effect on (Lagos). */
    endedOn: date({ mode: 'string' }).notNull(),
    statusBefore: subscriptionStatus().notNull(),
    requestedByUserId: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: 'restrict' }),
    /** Null when it ran at once (nothing received). */
    approvalRequestId: uuid(),
    /** The approvers in step order, as at the time. */
    approvedBy: jsonb().$type<{ name: string; position: number }[]>(),
    /** Counted receipts when it ended, in `currency`: 0 when it ran at once. */
    received: numeric({ precision: 14, scale: 2 }).notNull(),
    currency: char({ length: 3 }).notNull(),
    ...timestamps,
  },
  (t) => [
    unique('subscription_endings_org_id_unique').on(t.organizationId, t.id),
    // The refund points here with its sale, so it can't name another sale's ending.
    unique('subscription_endings_org_id_subscription_unique').on(
      t.organizationId,
      t.id,
      t.subscriptionId,
    ),
    // The sale's own unit and company (0076's and 0057's keys), in the sale's currency.
    foreignKey({
      name: 'subscription_endings_subscription_unit_fk',
      columns: [t.organizationId, t.subscriptionId, t.unitId],
      foreignColumns: [subscriptions.organizationId, subscriptions.id, subscriptions.unitId],
    }),
    foreignKey({
      name: 'subscription_endings_subscription_entity_fk',
      columns: [t.organizationId, t.subscriptionId, t.entityId],
      foreignColumns: [subscriptions.organizationId, subscriptions.id, subscriptions.entityId],
    }),
    foreignKey({
      name: 'subscription_endings_subscription_currency_fk',
      columns: [t.organizationId, t.subscriptionId, t.currency],
      foreignColumns: [subscriptions.organizationId, subscriptions.id, subscriptions.currency],
    }),
    // The unit's own project, so the project can't differ from the sale's (the unit pins it).
    foreignKey({
      name: 'subscription_endings_unit_fk',
      columns: [t.organizationId, t.projectId, t.unitId],
      foreignColumns: [units.organizationId, units.projectId, units.id],
    }),
    foreignKey({
      name: 'subscription_endings_request_fk',
      columns: [t.organizationId, t.approvalRequestId],
      foreignColumns: [approvalRequests.organizationId, approvalRequests.id],
    }),
    uniqueIndex('subscription_endings_subscription_unique').on(t.subscriptionId),
    index('subscription_endings_org_entity_ended_idx').on(
      t.organizationId,
      t.entityId,
      t.endedOn.desc(),
    ),
    index('subscription_endings_org_project_idx').on(t.organizationId, t.projectId),
    index('subscription_endings_org_unit_idx').on(t.organizationId, t.unitId),
    index('subscription_endings_request_idx').on(t.approvalRequestId),
    index('subscription_endings_requested_by_idx').on(t.requestedByUserId),
    check(
      'subscription_endings_reason_fits',
      sql`(${t.reason} not in ('buyer_asked', 'offer_withdrawn') or ${t.kind} = 'cancelled')
        and (${t.reason} <> 'missed_payments' or ${t.kind} = 'defaulted')`,
    ),
    check(
      'subscription_endings_status_before',
      sql`${t.statusBefore} in ('offered', 'active')
        and (${t.kind} <> 'defaulted' or ${t.statusBefore} = 'active')`,
    ),
    check('subscription_endings_note_length', sql`char_length(${t.note}) between 3 and 500`),
    check(
      'subscription_endings_approval_together',
      sql`(${t.approvalRequestId} is null) = (${t.approvedBy} is null)`,
    ),
    // Money received never ends a sale at once (decision 0051).
    check(
      'subscription_endings_approval_when_received',
      sql`${t.received} >= 0 and (${t.approvalRequestId} is null) = (${t.received} = 0)`,
    ),
    check(
      'subscription_endings_currency_known',
      sql`${t.currency} in ('NGN', 'USD', 'GBP', 'EUR')`,
    ),
  ],
)
