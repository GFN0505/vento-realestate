import { NOT_SEEN_REASONS, TRANSFER_NOTICE_STATUSES } from '@vento/shared'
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
import { entities, organizations } from './organization'
import { paymentLinks, paymentPageAccounts } from './paystack'
import { receipts } from './receipts'
import { subscriptions } from './subscriptions'

// Transfer notices (three ways to get paid, plan §6 M2; decision 0091): a buyer's "I've sent it"
// from the payment page. Owned by the sale's company through the composite keys, so the link,
// the bank details shown and the receipt can't belong to another sale, company or organization.
// waiting → received | not_seen; not_seen → received; received → waiting only once its receipt
// is reversed (decision 0097). 0138's trigger allows nothing else, keeps what the buyer said and
// how it was closed unchanged, and allows one redaction for a future retention job. B3b (0139)
// adds the attached file: set once while waiting, cleared only once the notice is closed (the
// 90-day deletion).

export const transferNoticeStatus = pgEnum('transfer_notice_status', TRANSFER_NOTICE_STATUSES)
export const transferNoticeReason = pgEnum('transfer_notice_not_seen_reason', NOT_SEEN_REASONS)

export const transferNotices = pgTable(
  'transfer_notices',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    entityId: uuid().notNull(),
    subscriptionId: uuid().notNull(),
    linkId: uuid().notNull(),
    /** The set of bank details the page showed the buyer (the form carries it). */
    shownAccountsId: uuid().notNull(),
    /** The page's details changed between the buyer seeing that set and pressing. */
    shownChanged: boolean().notNull().default(false),
    /** The buyer's network, masked ("102.89.34.x"), to flag a member closing their own notice. */
    sentFrom: text(),
    amount: numeric({ precision: 14, scale: 2 }).notNull(),
    /** The sale's currency (pinned by the key to the sale). */
    currency: char({ length: 3 }).notNull(),
    /** The day the buyer says they sent it (Lagos), today or up to 30 days back. */
    sentOn: date({ mode: 'string' }).notNull(),
    bankReference: text(),
    status: transferNoticeStatus().notNull().default('waiting'),
    receiptId: uuid(),
    /** "Not in the bank": the fixed reason the buyer is emailed. */
    reason: transferNoticeReason(),
    /** Finance's own note on it, never emailed. */
    note: text(),
    closedByUserId: uuid().references((): AnyPgColumn => users.id, { onDelete: 'restrict' }),
    closedAt: timestamptz(),
    /** The buyer's bank receipt (`transfer_proof`, under `review/`), until 90 days after closing. */
    fileId: uuid(),
    ...timestamps,
  },
  (t) => [
    unique('transfer_notices_org_id_unique').on(t.organizationId, t.id),
    // Lets a Paid twice? check name a notice on its own sale.
    unique('transfer_notices_org_id_sale_unique').on(t.organizationId, t.id, t.subscriptionId),
    foreignKey({
      name: 'transfer_notices_file_fk',
      columns: [t.organizationId, t.fileId],
      foreignColumns: [files.organizationId, files.id],
    }).onDelete('restrict'),
    uniqueIndex('transfer_notices_file_unique')
      .on(t.organizationId, t.fileId)
      .where(sql`${t.fileId} is not null`),
    // The 90-day deletion: closed notices still holding a file.
    index('transfer_notices_file_closed_idx')
      .on(t.closedAt)
      .where(sql`${t.fileId} is not null and ${t.status} <> 'waiting'`),
    // Security review S-L3: a notice waiting over 180 days lets its file go too.
    index('transfer_notices_file_waiting_idx')
      .on(t.createdAt)
      .where(sql`${t.fileId} is not null and ${t.status} = 'waiting'`),
    foreignKey({
      name: 'transfer_notices_sale_fk',
      columns: [t.organizationId, t.subscriptionId, t.entityId],
      foreignColumns: [subscriptions.organizationId, subscriptions.id, subscriptions.entityId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'transfer_notices_sale_currency_fk',
      columns: [t.organizationId, t.subscriptionId, t.currency],
      foreignColumns: [subscriptions.organizationId, subscriptions.id, subscriptions.currency],
    }).onDelete('restrict'),
    foreignKey({
      name: 'transfer_notices_entity_fk',
      columns: [t.organizationId, t.entityId],
      foreignColumns: [entities.organizationId, entities.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'transfer_notices_link_fk',
      columns: [t.organizationId, t.linkId, t.subscriptionId],
      foreignColumns: [paymentLinks.organizationId, paymentLinks.id, paymentLinks.subscriptionId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'transfer_notices_shown_fk',
      columns: [t.organizationId, t.shownAccountsId, t.linkId],
      foreignColumns: [
        paymentPageAccounts.organizationId,
        paymentPageAccounts.id,
        paymentPageAccounts.linkId,
      ],
    }).onDelete('restrict'),
    // The receipt is on the same sale, in the same currency (so the same company).
    foreignKey({
      name: 'transfer_notices_receipt_fk',
      columns: [t.organizationId, t.receiptId, t.subscriptionId, t.currency],
      foreignColumns: [
        receipts.organizationId,
        receipts.id,
        receipts.subscriptionId,
        receipts.currency,
      ],
    }).onDelete('restrict'),
    // The same amount and day on one sale is one waiting notice: a second press returns it.
    uniqueIndex('transfer_notices_waiting_unique')
      .on(t.organizationId, t.subscriptionId, t.amount, t.sentOn)
      .where(sql`${t.status} = 'waiting'`),
    uniqueIndex('transfer_notices_receipt_unique')
      .on(t.organizationId, t.receiptId)
      .where(sql`${t.receiptId} is not null`),
    index('transfer_notices_list_idx').on(t.organizationId, t.entityId, t.status, t.createdAt),
    index('transfer_notices_sale_idx').on(t.organizationId, t.subscriptionId, t.status),
    index('transfer_notices_closed_by_idx')
      .on(t.closedByUserId)
      .where(sql`${t.closedByUserId} is not null`),
    check('transfer_notices_amount_positive', sql`${t.amount} > 0`),
    check('transfer_notices_currency_known', sql`${t.currency} in ('NGN', 'USD', 'GBP', 'EUR')`),
    check(
      'transfer_notices_reference_shape',
      sql`${t.bankReference} is null or (char_length(${t.bankReference}) between 1 and 40
        and ${t.bankReference} ~ '^[A-Za-z0-9 ./_-]+$')`,
    ),
    check(
      'transfer_notices_received_has_receipt',
      sql`(${t.status} = 'received') = (${t.receiptId} is not null)`,
    ),
    check(
      'transfer_notices_not_seen_has_reason',
      sql`${t.status} <> 'not_seen' or ${t.reason} is not null`,
    ),
    check(
      'transfer_notices_note_length',
      sql`${t.note} is null or char_length(btrim(${t.note})) between 3 and 300`,
    ),
    check(
      'transfer_notices_closed_pair',
      sql`(${t.status} = 'waiting') = (${t.closedAt} is null)
        and (${t.closedAt} is null) = (${t.closedByUserId} is null)`,
    ),
  ],
)
