import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  boolean,
  char,
  check,
  date,
  foreignKey,
  index,
  numeric,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, timestamps } from '../columns'
import { users } from './auth'
import { organizations } from './organization'
import { collectionAccounts } from './receipts'
import { subscriptionEndings } from './subscription-endings'
import { fxRateSource, subscriptions } from './subscriptions'

// Payments slice 5 (Sales slice 7 plan §2–§3, decision 0051): the money owed back when a sale with
// money received ends, worked out once and frozen, and the payments Finance records after the bank
// has paid. Organization-scoped with composite same-organization keys (0012); the refund belongs
// to the sale's company and currency through the keys, and each payment to the refund's.
// Append-only (0083's guards). Each row carries what a journal entry needs (decision 0043).

const org = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })

const money = () => numeric({ precision: 14, scale: 2 })
const rate = () => numeric({ precision: 18, scale: 6 })

/** One per ended sale that had money received: the frozen quote. */
export const refunds = pgTable(
  'refunds',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    subscriptionId: uuid().notNull(),
    /** The ending it came from (one refund per ending, on the same sale). */
    endingId: uuid().notNull(),
    /** The plan's currency. */
    currency: char({ length: 3 }).notNull(),
    /** Counted receipts (openings and credit included), checked against them by the guard. */
    received: money().notNull(),
    /** Counted receipts in naira, each at its own rate (never re-converted). */
    receivedNgn: money().notNull(),
    termsPercent: numeric({ precision: 5, scale: 2 }).notNull(),
    termsClause: text(),
    kept: money().notNull(),
    due: money().notNull(),
    /** The sale's own fixed rate (null for NGN), copied so kept and due in naira can be checked. */
    fxRate: rate(),
    keptNgn: money().notNull(),
    dueNgn: money().notNull(),
    /** Set when someone changed the deduction from the terms' share. */
    changeReason: text(),
    ...timestamps,
  },
  (t) => [
    unique('refunds_org_id_unique').on(t.organizationId, t.id),
    // Refund payments point here with the sale, currency and company (they can't differ).
    unique('refunds_org_id_subscription_currency_entity_unique').on(
      t.organizationId,
      t.id,
      t.subscriptionId,
      t.currency,
      t.entityId,
    ),
    foreignKey({
      name: 'refunds_subscription_fk',
      columns: [t.organizationId, t.subscriptionId, t.entityId],
      foreignColumns: [subscriptions.organizationId, subscriptions.id, subscriptions.entityId],
    }),
    foreignKey({
      name: 'refunds_subscription_currency_fk',
      columns: [t.organizationId, t.subscriptionId, t.currency],
      foreignColumns: [subscriptions.organizationId, subscriptions.id, subscriptions.currency],
    }),
    foreignKey({
      name: 'refunds_ending_fk',
      columns: [t.organizationId, t.endingId, t.subscriptionId],
      foreignColumns: [
        subscriptionEndings.organizationId,
        subscriptionEndings.id,
        subscriptionEndings.subscriptionId,
      ],
    }),
    uniqueIndex('refunds_ending_unique').on(t.endingId),
    uniqueIndex('refunds_subscription_unique').on(t.subscriptionId),
    // Finance home's queue: a company's refunds, oldest first.
    index('refunds_org_entity_created_idx').on(t.organizationId, t.entityId, t.createdAt),
    check('refunds_currency_known', sql`${t.currency} in ('NGN', 'USD', 'GBP', 'EUR')`),
    check('refunds_received_positive', sql`${t.received} > 0 and ${t.receivedNgn} > 0`),
    check('refunds_kept_range', sql`${t.kept} >= 0 and ${t.kept} <= ${t.received}`),
    check('refunds_due', sql`${t.due} = ${t.received} - ${t.kept}`),
    check('refunds_terms_percent', sql`${t.termsPercent} between 0 and 100`),
    // Without a reason, what is kept is the terms' share, half up to the kobo or cent.
    check(
      'refunds_kept_by_terms',
      sql`${t.changeReason} is not null or ${t.kept} = round(${t.received} * ${t.termsPercent} / 100, 2)`,
    ),
    check(
      'refunds_change_reason_length',
      sql`${t.changeReason} is null or char_length(${t.changeReason}) between 3 and 300`,
    ),
    check(
      'refunds_terms_clause_length',
      sql`${t.termsClause} is null or char_length(${t.termsClause}) between 1 and 20`,
    ),
    check(
      'refunds_fx_rate',
      sql`(${t.currency} = 'NGN') = (${t.fxRate} is null) and (${t.fxRate} is null or ${t.fxRate} > 0)`,
    ),
    check(
      'refunds_ngn',
      sql`${t.keptNgn} = case when ${t.currency} = 'NGN' then ${t.kept} else round(${t.kept} * ${t.fxRate}, 2) end
        and ${t.dueNgn} = case when ${t.currency} = 'NGN' then ${t.due} else round(${t.due} * ${t.fxRate}, 2) end`,
    ),
  ],
)

/** Money paid back at the bank, recorded after it happened. Append-only. */
export const refundPayments = pgTable(
  'refund_payments',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    refundId: uuid().notNull(),
    subscriptionId: uuid().notNull(),
    paidOn: date({ mode: 'string' }).notNull(),
    amount: money().notNull(),
    currency: char({ length: 3 }).notNull(),
    /** This payment's own rate, source and date (null for NGN). */
    fxRate: rate(),
    fxRateSource: fxRateSource(),
    fxRateDate: date({ mode: 'string' }),
    /** amount for NGN; round(amount × fx_rate, 2) otherwise. Against the refund's `due_ngn`
     * share, the difference is the FX gain or loss the ledger posts. */
    amountNgn: money().notNull(),
    /** The rate is further from the sale's than the organization's FX tolerance (as receipts). */
    fxRateOff: boolean().notNull().default(false),
    collectionAccountId: uuid().notNull(),
    bankReference: text(),
    note: text(),
    recordedByUserId: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: 'restrict' }),
    /** The Record sheet's idempotency key. */
    requestKey: uuid(),
    ...timestamps,
  },
  (t) => [
    unique('refund_payments_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'refund_payments_refund_fk',
      columns: [t.organizationId, t.refundId, t.subscriptionId, t.currency, t.entityId],
      foreignColumns: [
        refunds.organizationId,
        refunds.id,
        refunds.subscriptionId,
        refunds.currency,
        refunds.entityId,
      ],
    }),
    // Paid from the refund company's account in the refund's currency.
    foreignKey({
      name: 'refund_payments_collection_account_fk',
      columns: [t.organizationId, t.entityId, t.collectionAccountId, t.currency],
      foreignColumns: [
        collectionAccounts.organizationId,
        collectionAccounts.entityId,
        collectionAccounts.id,
        collectionAccounts.currency,
      ],
    }),
    index('refund_payments_org_refund_idx').on(t.organizationId, t.refundId, t.paidOn),
    index('refund_payments_org_entity_paid_idx').on(t.organizationId, t.entityId, t.paidOn.desc()),
    uniqueIndex('refund_payments_org_request_key_unique')
      .on(t.organizationId, t.requestKey)
      .where(sql`${t.requestKey} is not null`),
    index('refund_payments_account_idx').on(t.organizationId, t.collectionAccountId),
    index('refund_payments_recorded_by_idx').on(t.recordedByUserId),
    // Finance slice 7 (decision 0077): whether a listed rate was used.
    index('refund_payments_fx_rate_use_idx')
      .on(t.organizationId, t.currency, t.fxRateDate)
      .where(sql`${t.fxRate} is not null`),
    check('refund_payments_amount_positive', sql`${t.amount} > 0`),
    check('refund_payments_currency_known', sql`${t.currency} in ('NGN', 'USD', 'GBP', 'EUR')`),
    check('refund_payments_ngn_has_no_rate', sql`(${t.currency} = 'NGN') = (${t.fxRate} is null)`),
    check(
      'refund_payments_fx_together',
      sql`num_nonnulls(${t.fxRate}, ${t.fxRateSource}, ${t.fxRateDate}) in (0, 3)`,
    ),
    check('refund_payments_fx_rate_positive', sql`${t.fxRate} is null or ${t.fxRate} > 0`),
    check(
      'refund_payments_amount_ngn',
      sql`${t.amountNgn} = case when ${t.currency} = 'NGN' then ${t.amount} else round(${t.amount} * ${t.fxRate}, 2) end`,
    ),
    check('refund_payments_rate_off_foreign', sql`not ${t.fxRateOff} or ${t.currency} <> 'NGN'`),
    check(
      'refund_payments_bank_reference_length',
      sql`${t.bankReference} is null or char_length(${t.bankReference}) between 1 and 80`,
    ),
    check(
      'refund_payments_note_length',
      sql`${t.note} is null or char_length(${t.note}) between 1 and 300`,
    ),
  ],
)
