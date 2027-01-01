import { PAID_TWICE_OUTCOMES, PAID_TWICE_STATUSES } from '@vento/shared'
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  char,
  check,
  foreignKey,
  index,
  numeric,
  pgEnum,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, timestamps, timestamptz } from '../columns'
import { users } from './auth'
import { entities, organizations } from './organization'
import { receipts } from './receipts'
import { subscriptions } from './subscriptions'
import { transferNotices } from './transfer-notices'

// Paid twice checks (three ways to get paid, plan §6 M2, §8.8): two payments on one sale that look
// like the same money, raised in the transaction that records the second. `first_receipt_id` is
// the receipt that was there first (for a notice, the Paystack receipt that landed); the other
// side is exactly one of `second_receipt_id` or `transfer_notice_id`, both on the same sale, in
// its currency (the composite keys). open → checked, once; 0139's trigger allows nothing else and
// never a delete. Nothing here moves money.

export const paidTwiceStatus = pgEnum('paid_twice_status', PAID_TWICE_STATUSES)
export const paidTwiceOutcome = pgEnum('paid_twice_outcome', PAID_TWICE_OUTCOMES)

export const paidTwiceChecks = pgTable(
  'paid_twice_checks',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    entityId: uuid().notNull(),
    subscriptionId: uuid().notNull(),
    /** The sale's currency: pins both receipts to the sale through their keys. */
    currency: char({ length: 3 }).notNull(),
    /** The amount both payments share. */
    amount: numeric({ precision: 14, scale: 2 }).notNull(),
    firstReceiptId: uuid().notNull(),
    secondReceiptId: uuid(),
    transferNoticeId: uuid(),
    status: paidTwiceStatus().notNull().default('open'),
    outcome: paidTwiceOutcome(),
    note: text(),
    checkedByUserId: uuid().references((): AnyPgColumn => users.id, { onDelete: 'restrict' }),
    checkedAt: timestamptz(),
    ...timestamps,
  },
  (t) => [
    unique('paid_twice_checks_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'paid_twice_checks_sale_fk',
      columns: [t.organizationId, t.subscriptionId, t.entityId],
      foreignColumns: [subscriptions.organizationId, subscriptions.id, subscriptions.entityId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'paid_twice_checks_entity_fk',
      columns: [t.organizationId, t.entityId],
      foreignColumns: [entities.organizationId, entities.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'paid_twice_checks_first_fk',
      columns: [t.organizationId, t.firstReceiptId, t.subscriptionId, t.currency],
      foreignColumns: [
        receipts.organizationId,
        receipts.id,
        receipts.subscriptionId,
        receipts.currency,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'paid_twice_checks_second_fk',
      columns: [t.organizationId, t.secondReceiptId, t.subscriptionId, t.currency],
      foreignColumns: [
        receipts.organizationId,
        receipts.id,
        receipts.subscriptionId,
        receipts.currency,
      ],
    }).onDelete('restrict'),
    foreignKey({
      name: 'paid_twice_checks_notice_fk',
      columns: [t.organizationId, t.transferNoticeId, t.subscriptionId],
      foreignColumns: [
        transferNotices.organizationId,
        transferNotices.id,
        transferNotices.subscriptionId,
      ],
    }).onDelete('restrict'),
    uniqueIndex('paid_twice_checks_receipt_pair_unique')
      .on(t.organizationId, t.firstReceiptId, t.secondReceiptId)
      .where(sql`${t.secondReceiptId} is not null`),
    uniqueIndex('paid_twice_checks_notice_pair_unique')
      .on(t.organizationId, t.firstReceiptId, t.transferNoticeId)
      .where(sql`${t.transferNoticeId} is not null`),
    index('paid_twice_checks_list_idx').on(t.organizationId, t.entityId, t.status, t.createdAt),
    index('paid_twice_checks_sale_idx').on(t.organizationId, t.subscriptionId),
    index('paid_twice_checks_second_idx')
      .on(t.organizationId, t.secondReceiptId)
      .where(sql`${t.secondReceiptId} is not null`),
    index('paid_twice_checks_notice_idx')
      .on(t.organizationId, t.transferNoticeId)
      .where(sql`${t.transferNoticeId} is not null`),
    index('paid_twice_checks_checked_by_idx')
      .on(t.checkedByUserId)
      .where(sql`${t.checkedByUserId} is not null`),
    check(
      'paid_twice_checks_one_other',
      sql`(${t.secondReceiptId} is null) <> (${t.transferNoticeId} is null)`,
    ),
    check(
      'paid_twice_checks_two_receipts',
      sql`${t.secondReceiptId} is null or ${t.secondReceiptId} <> ${t.firstReceiptId}`,
    ),
    check('paid_twice_checks_amount_positive', sql`${t.amount} > 0`),
    check(
      'paid_twice_checks_checked',
      sql`(${t.status} = 'checked') = (${t.outcome} is not null)
        and (${t.outcome} is null) = (${t.checkedByUserId} is null)
        and (${t.outcome} is null) = (${t.checkedAt} is null)`,
    ),
    check(
      'paid_twice_checks_note',
      sql`(${t.note} is null or char_length(btrim(${t.note})) between 3 and 300)
        and (${t.outcome} is distinct from 'other' or ${t.note} is not null)`,
    ),
  ],
)
