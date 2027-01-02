import {
  HOLD_REASONS,
  RECEIPT_KINDS,
  RECEIPT_METHODS,
  RECEIPT_STATUSES,
  REVERSAL_REASONS,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  boolean,
  char,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  type PgTableExtraConfigValue,
  pgEnum,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, timestamps, timestamptz } from '../columns'
import { approvalRequests } from './approvals'
import { users } from './auth'
import { buyerProfiles } from './buyers'
import { collectionAccountKind } from './collection-account-kind'
import { files } from './files'
import { importJobs } from './imports'
import { entities, organizations } from './organization'
import { paystackTransactions, unmatchedMoney } from './paystack'
import { scheduleRows } from './schedules'
import { statutoryRules } from './statutory'
import { fxRateSource, subscriptions } from './subscriptions'

// Payments slice 2 (plan §2–§3, decisions 0042 and 0043): collection accounts, receipts, their
// allocations and reversals. Organization-scoped with composite same-organization keys (0012);
// owned by the subscription's company through the keys, so it can't differ. Receipts, allocations
// and reversals are append-only (0062's guards): a mistake is a reversal plus a new receipt, and
// each receipt row carries everything a journal entry needs (0043).

export const receiptKind = pgEnum('receipt_kind', RECEIPT_KINDS)
export const receiptMethod = pgEnum('receipt_method', RECEIPT_METHODS)
export const receiptStatus = pgEnum('receipt_status', RECEIPT_STATUSES)
export const reversalReason = pgEnum('reversal_reason', REVERSAL_REASONS)
export const holdReason = pgEnum('receipt_hold_reason', HOLD_REASONS)
export { collectionAccountKind }

const org = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })

const byUser = () => uuid().references((): AnyPgColumn => users.id, { onDelete: 'restrict' })

const money = () => numeric({ precision: 14, scale: 2 })

/**
 * A bank account a company receives buyers' money into, or (slice 11, `kind = 'gateway'`) the
 * company's Paystack balance, which has no number and is never on letters. Archived, never
 * deleted; `kind` never changes (0119).
 */
export const collectionAccounts = pgTable(
  'collection_accounts',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    kind: collectionAccountKind().notNull().default('bank'),
    /** CBN code from NIGERIAN_BANKS; null for a bank abroad and for a gateway. */
    bankCode: text(),
    bankName: text().notNull(),
    accountName: text().notNull(),
    /** Null for a gateway only (`collection_accounts_kind_shape`). */
    accountNumber: text(),
    currency: char({ length: 3 }).notNull(),
    showOnLetters: boolean().notNull().default(true),
    /**
     * Finance slice 14: the statement column map last used, as headings (zod
     * `savedStatementMapping`), written at Import; null until the first statement.
     */
    statementMapping: jsonb(),
    /**
     * B7 (decision 0098, security M1): the bank details as buyers last saw them, and when. Kept
     * by the `collection_accounts_shown_guard` trigger (0141): equal to the row while it's shown,
     * frozen when it stops. Null for an account never shown. Showing it again is compared to it.
     */
    lastShownBankName: text(),
    lastShownAccountName: text(),
    lastShownAccountNumber: text(),
    lastShownCurrency: char({ length: 3 }),
    lastShownAt: timestamptz(),
    archivedAt: timestamptz(),
    archivedByUserId: byUser(),
    version: integer().notNull().default(1),
    createdByUserId: byUser().notNull(),
    ...timestamps,
  },
  (t) => [
    unique('collection_accounts_org_id_unique').on(t.organizationId, t.id),
    // Receipts point here with their company and currency, so another company's account, or one
    // in another currency, can't be used (a database fact, not only a service check).
    unique('collection_accounts_org_entity_id_currency_unique').on(
      t.organizationId,
      t.entityId,
      t.id,
      t.currency,
    ),
    // Slice 11: a Paystack connection names its gateway with (org, company, id, 'gateway'), so it
    // can only be the same company's and only a gateway (plan §3).
    unique('collection_accounts_org_entity_id_kind_unique').on(
      t.organizationId,
      t.entityId,
      t.id,
      t.kind,
    ),
    foreignKey({
      name: 'collection_accounts_entity_fk',
      columns: [t.organizationId, t.entityId],
      foreignColumns: [entities.organizationId, entities.id],
    }),
    uniqueIndex('collection_accounts_live_number_unique')
      .on(t.organizationId, t.entityId, sql`lower(${t.bankName})`, t.accountNumber)
      .where(sql`${t.archivedAt} is null`),
    // Payment instructions: the company's live, shown accounts in a currency.
    index('collection_accounts_shown_idx')
      .on(t.organizationId, t.entityId, t.currency)
      .where(sql`${t.archivedAt} is null and ${t.showOnLetters}`),
    index('collection_accounts_archived_by_idx').on(t.archivedByUserId),
    index('collection_accounts_created_by_idx').on(t.createdByUserId),
    check(
      'collection_accounts_nuban',
      sql`${t.kind} = 'gateway' or ${t.bankCode} is null or ${t.accountNumber} ~ '^[0-9]{10}$'`,
    ),
    check(
      'collection_accounts_foreign_number',
      sql`${t.kind} = 'gateway' or ${t.bankCode} is not null or ${t.accountNumber} ~ '^[A-Z0-9]{6,34}$'`,
    ),
    // A bank has a number. A gateway is NGN, never on letters, with no number or bank code.
    check(
      'collection_accounts_kind_shape',
      sql`case ${t.kind}
        when 'bank' then ${t.accountNumber} is not null
        else ${t.currency} = 'NGN' and not ${t.showOnLetters} and ${t.accountNumber} is null
          and ${t.bankCode} is null
      end`,
    ),
    check(
      'collection_accounts_bank_code',
      sql`${t.bankCode} is null or ${t.bankCode} ~ '^[0-9]{3}$'`,
    ),
    check(
      'collection_accounts_names',
      sql`char_length(${t.bankName}) between 2 and 80 and char_length(${t.accountName}) between 2 and 80`,
    ),
    check('collection_accounts_currency_known', sql`${t.currency} in ('NGN', 'USD', 'GBP', 'EUR')`),
    check(
      'collection_accounts_archived_pair',
      sql`(${t.archivedAt} is null) = (${t.archivedByUserId} is null)`,
    ),
    check('collection_accounts_version_positive', sql`${t.version} >= 1`),
  ],
)

/** Money a buyer paid, recorded once against one subscription, numbered RCT-0001. */
export const receipts = pgTable(
  'receipts',
  {
    id: id(),
    organizationId: org(),
    /** The subscription's company, through the composite key. */
    entityId: uuid().notNull(),
    subscriptionId: uuid().notNull(),
    /** The buyer, copied from the subscription. */
    contactId: uuid().notNull(),
    kind: receiptKind().notNull().default('receipt'),
    /** Null only for slice 3's opening positions. */
    number: integer(),
    receivedOn: date({ mode: 'string' }).notNull(),
    amount: money().notNull(),
    /** The plan's currency (Release 1: a receipt is always in it). */
    currency: char({ length: 3 }).notNull(),
    fxRate: numeric({ precision: 18, scale: 6 }),
    fxRateSource: fxRateSource(),
    fxRateDate: date({ mode: 'string' }),
    /** amount for NGN; round(amount × fx_rate, 2) otherwise, pinned by a check. */
    amountNgn: money().notNull(),
    /** Null only for an opening position (paid before Vento Real Estate: the method isn't known). */
    method: receiptMethod(),
    collectionAccountId: uuid(),
    bankReference: text(),
    note: text(),
    status: receiptStatus().notNull().default('recorded'),
    /** When it was held for AML review; set at record time only. */
    heldAt: timestamptz(),
    /** The statutory rule that held it; null when no rule covered the day (held all the same). */
    heldRuleId: uuid().references(() => statutoryRules.id, { onDelete: 'restrict' }),
    /** Why it was held (set with `heldAt`, never changed). */
    holdReason: holdReason(),
    clearedAt: timestamptz(),
    clearedByUserId: byUser(),
    clearNote: text(),
    /** Cleared by the recorder or the agent because nobody else could. */
    noOtherClearer: boolean().notNull().default(false),
    /** **Record anyway** on a possible duplicate. */
    duplicateOfReceiptId: uuid(),
    /**
     * Null only on Paystack's own receipts (Finance slice 12, decision 0089), which name their
     * transaction instead (receipts_recorder). Readers left-join the recorder.
     */
    recordedByUserId: byUser(),
    /** Finance slice 12: the verified Paystack transaction this receipt came from. */
    paystackTransactionId: uuid(),
    /**
     * Finance slice 13 (decision 0093): the Unmatched money in row this receipt was matched from,
     * by a person (Match and issue receipt). It names the row's own transaction too.
     */
    unmatchedMoneyId: uuid(),
    /** What the PDF prints, frozen at record (decision 0037). */
    snapshot: jsonb().notNull(),
    /** The client's idempotency key for Record receipt; null for seeds and old rows. */
    requestKey: uuid(),
    pdfFileId: uuid(),
    /** The "Reversed on …" re-render; the original stays. */
    reversedPdfFileId: uuid(),
    emailedAt: timestamptz(),
    reversedAt: timestamptz(),
    /** The sales register import an opening position came with (decision 0048); null otherwise. */
    importJobId: uuid(),
    ...timestamps,
  },
  // Annotated: it and unmatched_money name each other (decision 0093).
  (t): PgTableExtraConfigValue[] => [
    unique('receipts_org_id_unique').on(t.organizationId, t.id),
    // Sales slice 5 (decision 0048): the import that created it; never changes (0072).
    foreignKey({
      name: 'receipts_import_job_fk',
      columns: [t.organizationId, t.importJobId],
      foreignColumns: [importJobs.organizationId, importJobs.id],
    }),
    index('receipts_import_job_idx')
      .on(t.organizationId, t.importJobId)
      .where(sql`${t.importJobId} is not null`),
    // One opening position per subscription (payments slice 3).
    uniqueIndex('receipts_one_opening_per_subscription')
      .on(t.organizationId, t.subscriptionId)
      .where(sql`${t.kind} = 'opening'`),
    // Allocations point here with the subscription and currency (they can't differ).
    unique('receipts_org_id_subscription_currency_unique').on(
      t.organizationId,
      t.id,
      t.subscriptionId,
      t.currency,
    ),
    foreignKey({
      name: 'receipts_subscription_fk',
      columns: [t.organizationId, t.subscriptionId, t.entityId],
      foreignColumns: [subscriptions.organizationId, subscriptions.id, subscriptions.entityId],
    }),
    foreignKey({
      name: 'receipts_subscription_currency_fk',
      columns: [t.organizationId, t.subscriptionId, t.currency],
      foreignColumns: [subscriptions.organizationId, subscriptions.id, subscriptions.currency],
    }),
    foreignKey({
      name: 'receipts_buyer_fk',
      columns: [t.organizationId, t.contactId],
      foreignColumns: [buyerProfiles.organizationId, buyerProfiles.contactId],
    }),
    // The account is the subscription company's and in the receipt's currency.
    foreignKey({
      name: 'receipts_collection_account_fk',
      columns: [t.organizationId, t.entityId, t.collectionAccountId, t.currency],
      foreignColumns: [
        collectionAccounts.organizationId,
        collectionAccounts.entityId,
        collectionAccounts.id,
        collectionAccounts.currency,
      ],
    }),
    foreignKey({
      name: 'receipts_pdf_file_fk',
      columns: [t.organizationId, t.pdfFileId],
      foreignColumns: [files.organizationId, files.id],
    }),
    foreignKey({
      name: 'receipts_reversed_pdf_file_fk',
      columns: [t.organizationId, t.reversedPdfFileId],
      foreignColumns: [files.organizationId, files.id],
    }),
    foreignKey({
      name: 'receipts_duplicate_of_fk',
      columns: [t.organizationId, t.duplicateOfReceiptId],
      foreignColumns: [t.organizationId, t.id],
    }),
    // The Record sheet's idempotency key: a repeat returns the first receipt.
    uniqueIndex('receipts_org_request_key_unique')
      .on(t.organizationId, t.requestKey)
      .where(sql`${t.requestKey} is not null`),
    // Same-day cash per buyer (the structuring hold).
    index('receipts_org_contact_cash_day_idx')
      .on(t.organizationId, t.contactId, t.receivedOn)
      .where(sql`${t.method} = 'cash' and ${t.status} <> 'reversed'`),
    uniqueIndex('receipts_org_number_unique')
      .on(t.organizationId, t.number)
      .where(sql`${t.number} is not null`),
    index('receipts_org_subscription_idx').on(t.organizationId, t.subscriptionId, t.receivedOn),
    // The list and Home, newest first within a company.
    index('receipts_org_entity_received_idx').on(t.organizationId, t.entityId, t.receivedOn.desc()),
    index('receipts_held_idx').on(t.organizationId, t.status).where(sql`${t.status} = 'held'`),
    // The duplicate check: same reference (case and spaces ignored) and amount within 90 days.
    index('receipts_duplicate_check_idx').on(
      t.organizationId,
      t.entityId,
      sql`lower(regexp_replace(${t.bankReference}, '\\s', '', 'g'))`,
      t.amount,
      t.receivedOn,
    ),
    index('receipts_account_idx').on(t.organizationId, t.collectionAccountId),
    // Finance slice 14 rule (1): receipts into an account around a day. receipts_account_idx is
    // dropped in a later migration.
    index('receipts_account_day_idx').on(t.organizationId, t.collectionAccountId, t.receivedOn),
    // Finance slice 12 (decision 0089): a Paystack receipt goes only into its own transaction's
    // gateway. Several receipts (one per sale reached) may share one transaction.
    foreignKey({
      name: 'receipts_paystack_transaction_fk',
      columns: [t.organizationId, t.entityId, t.paystackTransactionId, t.collectionAccountId],
      foreignColumns: [
        paystackTransactions.organizationId,
        paystackTransactions.entityId,
        paystackTransactions.id,
        paystackTransactions.gatewayAccountId,
      ],
    }),
    // Finance slice 13 (decision 0093): a matched receipt names its row with the row's own
    // transaction, and the row names the receipt back (unmatched_money_resolved_receipt_fk).
    foreignKey({
      name: 'receipts_unmatched_money_fk',
      columns: [t.organizationId, t.entityId, t.unmatchedMoneyId, t.paystackTransactionId],
      foreignColumns: [
        unmatchedMoney.organizationId,
        unmatchedMoney.entityId,
        unmatchedMoney.id,
        unmatchedMoney.paystackTransactionId,
      ],
    }),
    unique('receipts_org_entity_id_unmatched_unique').on(
      t.organizationId,
      t.entityId,
      t.id,
      t.unmatchedMoneyId,
    ),
    // A row made by reversing a Paystack receipt names that receipt with its transaction.
    unique('receipts_org_entity_id_transaction_unique').on(
      t.organizationId,
      t.entityId,
      t.id,
      t.paystackTransactionId,
    ),
    check(
      'receipts_matched_paystack',
      sql`${t.unmatchedMoneyId} is null or ${t.paystackTransactionId} is not null`,
    ),
    index('receipts_unmatched_money_idx')
      .on(t.organizationId, t.unmatchedMoneyId)
      .where(sql`${t.unmatchedMoneyId} is not null`),
    index('receipts_paystack_transaction_idx')
      .on(t.organizationId, t.paystackTransactionId)
      .where(sql`${t.paystackTransactionId} is not null`),
    check(
      'receipts_recorder',
      sql`${t.recordedByUserId} is not null or ${t.paystackTransactionId} is not null`,
    ),
    index('receipts_contact_idx').on(t.organizationId, t.contactId),
    index('receipts_recorded_by_idx').on(t.recordedByUserId),
    index('receipts_cleared_by_idx').on(t.clearedByUserId),
    index('receipts_held_rule_idx').on(t.heldRuleId),
    index('receipts_duplicate_of_idx').on(t.duplicateOfReceiptId),
    // Finance slice 7 (decision 0077): whether a listed rate was used.
    index('receipts_fx_rate_use_idx')
      .on(t.organizationId, t.currency, t.fxRateDate)
      .where(sql`${t.fxRate} is not null`),
    check('receipts_amount_positive', sql`${t.amount} > 0`),
    check('receipts_currency_known', sql`${t.currency} in ('NGN', 'USD', 'GBP', 'EUR')`),
    check('receipts_ngn_has_no_rate', sql`(${t.currency} = 'NGN') = (${t.fxRate} is null)`),
    check(
      'receipts_fx_together',
      sql`num_nonnulls(${t.fxRate}, ${t.fxRateSource}, ${t.fxRateDate}) in (0, 3)`,
    ),
    check('receipts_fx_rate_positive', sql`${t.fxRate} is null or ${t.fxRate} > 0`),
    check(
      'receipts_amount_ngn',
      sql`${t.amountNgn} = case when ${t.currency} = 'NGN' then ${t.amount} else round(${t.amount} * ${t.fxRate}, 2) end`,
    ),
    // A receipt has a number, a method and an account; an opening (paid before Vento Real Estate)
    // has its import and none of them, no bank reference and is never held (decision 0048).
    check(
      'receipts_kind_fields',
      sql`(${t.kind} = 'receipt') = (${t.number} is not null)
        and (${t.kind} = 'receipt') = (${t.method} is not null)
        and (${t.kind} <> 'receipt' or ${t.collectionAccountId} is not null)
        and (${t.kind} = 'opening') = (${t.importJobId} is not null)
        and (${t.kind} <> 'opening' or (${t.collectionAccountId} is null and ${t.bankReference} is null and ${t.heldAt} is null))`,
    ),
    check('receipts_held_is_cash', sql`${t.heldAt} is null or ${t.method} = 'cash'`),
    check(
      'receipts_held_status',
      sql`${t.status} <> 'held' or (${t.heldAt} is not null and ${t.clearedAt} is null)`,
    ),
    check('receipts_held_rule_only_held', sql`${t.heldRuleId} is null or ${t.heldAt} is not null`),
    check('receipts_hold_reason_with_held', sql`(${t.holdReason} is null) = (${t.heldAt} is null)`),
    check(
      'receipts_cleared_together',
      sql`num_nonnulls(${t.clearedAt}, ${t.clearedByUserId}, ${t.clearNote}) in (0, 3)
        and (${t.clearedAt} is null or ${t.heldAt} is not null)
        and (${t.clearedAt} is not null or not ${t.noOtherClearer})`,
    ),
    check('receipts_reversed_at', sql`(${t.status} = 'reversed') = (${t.reversedAt} is not null)`),
    check(
      'receipts_reversed_pdf_only_reversed',
      sql`${t.reversedPdfFileId} is null or ${t.status} = 'reversed'`,
    ),
    check(
      'receipts_bank_reference_length',
      sql`${t.bankReference} is null or char_length(${t.bankReference}) between 1 and 80`,
    ),
    check(
      'receipts_note_length',
      sql`${t.note} is null or char_length(${t.note}) between 1 and 300`,
    ),
    check(
      'receipts_clear_note_length',
      sql`${t.clearNote} is null or char_length(${t.clearNote}) between 3 and 500`,
    ),
  ],
)

/** Where a receipt's money went: written once at record time, never moved or deleted. */
export const receiptAllocations = pgTable(
  'receipt_allocations',
  {
    id: id(),
    organizationId: org(),
    receiptId: uuid().notNull(),
    subscriptionId: uuid().notNull(),
    scheduleRowId: uuid().notNull(),
    amount: money().notNull(),
    currency: char({ length: 3 }).notNull(),
    /**
     * Sales slice 8 (decision 0054): the allocation this one replaces, when a reschedule split a
     * part-paid row and moved its money to the part row. Insert-only; each allocation moves once.
     * Per-receipt reads skip the allocation moved away (`allocations-sql.ts`).
     */
    movedFromAllocationId: uuid(),
    ...timestamps,
  },
  (t) => [
    unique('receipt_allocations_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'receipt_allocations_moved_from_fk',
      columns: [t.organizationId, t.movedFromAllocationId],
      foreignColumns: [t.organizationId, t.id],
    }),
    uniqueIndex('receipt_allocations_moved_from_unique')
      .on(t.movedFromAllocationId)
      .where(sql`${t.movedFromAllocationId} is not null`),
    foreignKey({
      name: 'receipt_allocations_receipt_fk',
      columns: [t.organizationId, t.receiptId, t.subscriptionId, t.currency],
      foreignColumns: [
        receipts.organizationId,
        receipts.id,
        receipts.subscriptionId,
        receipts.currency,
      ],
    }),
    // The row is one of the receipt's own subscription's rows.
    foreignKey({
      name: 'receipt_allocations_row_fk',
      columns: [t.organizationId, t.scheduleRowId, t.subscriptionId],
      foreignColumns: [scheduleRows.organizationId, scheduleRows.id, scheduleRows.subscriptionId],
    }),
    unique('receipt_allocations_receipt_row_unique').on(t.receiptId, t.scheduleRowId),
    index('receipt_allocations_org_row_idx').on(t.organizationId, t.scheduleRowId),
    index('receipt_allocations_org_receipt_idx').on(t.organizationId, t.receiptId),
    check('receipt_allocations_amount_positive', sql`${t.amount} > 0`),
  ],
)

/** One per reversed receipt, written by the approval's last step with the status move. */
export const receiptReversals = pgTable(
  'receipt_reversals',
  {
    id: id(),
    organizationId: org(),
    receiptId: uuid().notNull(),
    reason: reversalReason().notNull(),
    note: text().notNull(),
    requestedByUserId: byUser().notNull(),
    /** Always a request: reversals never run without a rule or with nobody else to approve. */
    approvalRequestId: uuid().notNull(),
    /** Approver names in step order, as the engine passed them. */
    approvedBy: jsonb().notNull(),
    ...timestamps,
  },
  (t) => [
    unique('receipt_reversals_org_id_unique').on(t.organizationId, t.id),
    unique('receipt_reversals_receipt_unique').on(t.receiptId),
    foreignKey({
      name: 'receipt_reversals_receipt_fk',
      columns: [t.organizationId, t.receiptId],
      foreignColumns: [receipts.organizationId, receipts.id],
    }),
    foreignKey({
      name: 'receipt_reversals_approval_request_fk',
      columns: [t.organizationId, t.approvalRequestId],
      foreignColumns: [approvalRequests.organizationId, approvalRequests.id],
    }),
    index('receipt_reversals_org_receipt_idx').on(t.organizationId, t.receiptId),
    index('receipt_reversals_approval_request_idx').on(t.organizationId, t.approvalRequestId),
    index('receipt_reversals_requested_by_idx').on(t.requestedByUserId),
    check('receipt_reversals_note_length', sql`char_length(${t.note}) between 3 and 500`),
  ],
)
