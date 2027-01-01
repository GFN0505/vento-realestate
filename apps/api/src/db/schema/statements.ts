import {
  BANK_ITEM_KINDS,
  BANK_LINE_DIRECTIONS,
  BANK_LINE_MATCHES,
  BANK_LINE_PROPOSALS,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  char,
  check,
  date,
  foreignKey,
  index,
  integer,
  numeric,
  type PgTableExtraConfigValue,
  pgEnum,
  pgTable,
  smallint,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, timestamps, timestamptz } from '../columns'
import { users } from './auth'
import { importJobs } from './imports'
import { journalDrafts } from './journal-drafts'
import { organizations } from './organization'
import { paystackSettlements } from './paystack'
import { collectionAccounts, receipts } from './receipts'
import { fxRateSource, subscriptions } from './subscriptions'

// Finance slice 14 (plan §3; decision 0094): bank statements and their lines. A statement is one
// imported `bank_statement` job on one bank account; a line is one credit or debit kept from the
// file, deduplicated per account by its key and occurrence. A line's figures are the bank's and
// never change (0133's guard); its proposal is worked out by the exact rules; its match is set by
// a person and cleared only by a receipt's reversal. Lines post nothing: a receipt, a link or (PR
// 2) a bank item or journal explains each.

export const bankLineDirection = pgEnum('bank_line_direction', BANK_LINE_DIRECTIONS)
export const bankLineProposal = pgEnum('bank_line_proposal', BANK_LINE_PROPOSALS)
/** PR 2 (0134) added `bank_item` and `journal` (decision 0095). */
export const bankLineMatch = pgEnum('bank_line_match', BANK_LINE_MATCHES)
/** Record bank item's three templates (PR 2, 0134). */
export const bankItemKind = pgEnum('bank_item_kind', BANK_ITEM_KINDS)

const org = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })

const byUser = () => uuid().references((): AnyPgColumn => users.id, { onDelete: 'restrict' })
const money = () => numeric({ precision: 14, scale: 2 })

export const bankStatements = pgTable(
  'bank_statements',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    collectionAccountId: uuid().notNull(),
    currency: char({ length: 3 }).notNull(),
    importJobId: uuid().notNull(),
    periodFrom: date({ mode: 'string' }).notNull(),
    periodTo: date({ mode: 'string' }).notNull(),
    /** Lines kept. */
    lines: integer().notNull(),
    /** Lines the file carried that were already stored (skipped). */
    leftOut: integer().notNull(),
    credits: money().notNull(),
    debits: money().notNull(),
    /** Null without a balance column. */
    openingBalance: money(),
    closingBalance: money().notNull(),
    importedByUserId: byUser().notNull(),
    ...timestamps,
  },
  (t) => [
    unique('bank_statements_org_id_unique').on(t.organizationId, t.id),
    unique('bank_statements_org_entity_id_unique').on(t.organizationId, t.entityId, t.id),
    // Lines name their statement with its account and currency, so they can't differ.
    unique('bank_statements_org_entity_id_account_unique').on(
      t.organizationId,
      t.entityId,
      t.id,
      t.collectionAccountId,
      t.currency,
    ),
    unique('bank_statements_org_job_unique').on(t.organizationId, t.importJobId),
    foreignKey({
      name: 'bank_statements_job_fk',
      columns: [t.organizationId, t.importJobId],
      foreignColumns: [importJobs.organizationId, importJobs.id],
    }),
    foreignKey({
      name: 'bank_statements_account_fk',
      columns: [t.organizationId, t.entityId, t.collectionAccountId, t.currency],
      foreignColumns: [
        collectionAccounts.organizationId,
        collectionAccounts.entityId,
        collectionAccounts.id,
        collectionAccounts.currency,
      ],
    }),
    // The latest per account (the card, the checklist).
    index('bank_statements_account_idx').on(
      t.organizationId,
      t.collectionAccountId,
      t.periodTo.desc(),
    ),
    index('bank_statements_entity_idx').on(t.organizationId, t.entityId, t.periodTo),
    index('bank_statements_imported_by_idx').on(t.importedByUserId),
    check('bank_statements_period', sql`${t.periodFrom} <= ${t.periodTo}`),
    check('bank_statements_lines', sql`${t.lines} >= 1 and ${t.leftOut} >= 0`),
    check('bank_statements_totals', sql`${t.credits} >= 0 and ${t.debits} >= 0`),
  ],
)

export const bankStatementLines = pgTable(
  'bank_statement_lines',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    collectionAccountId: uuid().notNull(),
    currency: char({ length: 3 }).notNull(),
    statementId: uuid().notNull(),
    // What the bank says: never changes (0133).
    /** The file's row. */
    rowNumber: integer().notNull(),
    lineOn: date({ mode: 'string' }).notNull(),
    narration: text().notNull(),
    reference: text(),
    direction: bankLineDirection().notNull(),
    amount: money().notNull(),
    /** Signed (an overdraft is negative); null without a balance column. */
    balance: money(),
    /** sha256 hex of account, day, direction, amount, narration (upper case) and balance. */
    lineKey: char({ length: 64 }).notNull(),
    occurrence: smallint().notNull(),
    // The proposal: worked out, refreshed by Check again while unmatched.
    proposal: bankLineProposal().notNull().default('none'),
    proposedReceiptId: uuid(),
    proposedSettlementId: uuid(),
    proposedSubscriptionId: uuid(),
    /** Up to five receipts or settlements a Check could be (hints; Link checks them again). */
    candidateIds: uuid().array().notNull().default(sql`'{}'::uuid[]`),
    proposalNote: text(),
    proposedAt: timestamptz().notNull().defaultNow(),
    // The match: set by a person, cleared only by a receipt's reversal.
    match: bankLineMatch(),
    receiptId: uuid(),
    paystackSettlementId: uuid(),
    /** The receipt's day, when it was issued from the line (rule 8). */
    postedOn: date({ mode: 'string' }),
    matchedByUserId: byUser(),
    matchedAt: timestamptz(),
    /** The allocation digest Match and issue receipt confirmed (a replay answers its receipt). */
    matchedDigest: text(),
    /**
     * When a receipt's reversal last put the line back to match: such a line is never Exact again
     * (a person matches it).
     */
    reopenedAt: timestamptz(),
    // Not buyer money (PR 2; decision 0095). A bank item's template and, on a foreign account,
    // the rate it posted at; a clearing journal's draft (its posted entry explains the line).
    bankItemKind: bankItemKind(),
    fxRate: numeric({ precision: 18, scale: 6 }),
    fxRateSource: fxRateSource(),
    fxRateDate: date({ mode: 'string' }),
    journalDraftId: uuid(),
    // Leave for later.
    leftNote: text(),
    leftByUserId: byUser(),
    leftAt: timestamptz(),
    ...timestamps,
  },
  // Annotated: it and journal_drafts name each other (decision 0095), which TypeScript can't infer.
  (t): PgTableExtraConfigValue[] => [
    unique('bank_statement_lines_org_id_unique').on(t.organizationId, t.id),
    unique('bank_statement_lines_org_entity_id_unique').on(t.organizationId, t.entityId, t.id),
    // The dedupe (plan §2 rule 3).
    unique('bank_statement_lines_key_unique').on(
      t.organizationId,
      t.collectionAccountId,
      t.lineKey,
      t.occurrence,
    ),
    unique('bank_statement_lines_row_unique').on(t.organizationId, t.statementId, t.rowNumber),
    // One line per receipt, and per settlement.
    uniqueIndex('bank_statement_lines_receipt_unique')
      .on(t.organizationId, t.receiptId)
      .where(sql`${t.match} in ('receipt_linked', 'receipt_recorded')`),
    uniqueIndex('bank_statement_lines_settlement_unique')
      .on(t.organizationId, t.paystackSettlementId)
      .where(sql`${t.paystackSettlementId} is not null`),
    foreignKey({
      name: 'bank_statement_lines_statement_fk',
      columns: [t.organizationId, t.entityId, t.statementId, t.collectionAccountId, t.currency],
      foreignColumns: [
        bankStatements.organizationId,
        bankStatements.entityId,
        bankStatements.id,
        bankStatements.collectionAccountId,
        bankStatements.currency,
      ],
    }),
    foreignKey({
      name: 'bank_statement_lines_account_fk',
      columns: [t.organizationId, t.entityId, t.collectionAccountId, t.currency],
      foreignColumns: [
        collectionAccounts.organizationId,
        collectionAccounts.entityId,
        collectionAccounts.id,
        collectionAccounts.currency,
      ],
    }),
    // The receipt's account, currency and amount are checked by bank_line_targets (0133).
    foreignKey({
      name: 'bank_statement_lines_receipt_fk',
      columns: [t.organizationId, t.receiptId],
      foreignColumns: [receipts.organizationId, receipts.id],
    }),
    foreignKey({
      name: 'bank_statement_lines_proposed_receipt_fk',
      columns: [t.organizationId, t.proposedReceiptId],
      foreignColumns: [receipts.organizationId, receipts.id],
    }),
    foreignKey({
      name: 'bank_statement_lines_settlement_fk',
      columns: [t.organizationId, t.entityId, t.paystackSettlementId],
      foreignColumns: [
        paystackSettlements.organizationId,
        paystackSettlements.entityId,
        paystackSettlements.id,
      ],
    }),
    foreignKey({
      name: 'bank_statement_lines_proposed_settlement_fk',
      columns: [t.organizationId, t.entityId, t.proposedSettlementId],
      foreignColumns: [
        paystackSettlements.organizationId,
        paystackSettlements.entityId,
        paystackSettlements.id,
      ],
    }),
    // The journal that cleared the line is in the line's company.
    foreignKey({
      name: 'bank_statement_lines_journal_draft_fk',
      columns: [t.organizationId, t.entityId, t.journalDraftId],
      foreignColumns: [journalDrafts.organizationId, journalDrafts.entityId, journalDrafts.id],
    }),
    index('bank_statement_lines_journal_draft_idx')
      .on(t.organizationId, t.journalDraftId)
      .where(sql`${t.journalDraftId} is not null`),
    foreignKey({
      name: 'bank_statement_lines_proposed_subscription_fk',
      columns: [t.organizationId, t.proposedSubscriptionId, t.entityId],
      foreignColumns: [subscriptions.organizationId, subscriptions.id, subscriptions.entityId],
    }),
    // The matching page's tabs.
    index('bank_statement_lines_tab_idx').on(t.organizationId, t.statementId, t.proposal, t.lineOn),
    // Unmatched money in → Bank statements, and the checklist.
    index('bank_statement_lines_queue_idx')
      .on(t.organizationId, t.entityId, t.lineOn)
      .where(
        sql`${t.direction} = 'credit' and ${t.match} is null and ${t.proposal} <> 'before_start'`,
      ),
    // The balance check's lines posted after the statement ends (a locked month, a later journal).
    index('bank_statement_lines_account_posted_idx')
      .on(t.organizationId, t.collectionAccountId, t.postedOn)
      .where(sql`${t.postedOn} is not null`),
    index('bank_statement_lines_account_day_idx').on(
      t.organizationId,
      t.collectionAccountId,
      t.lineOn,
    ),
    index('bank_statement_lines_proposed_receipt_idx')
      .on(t.organizationId, t.proposedReceiptId)
      .where(sql`${t.proposedReceiptId} is not null`),
    index('bank_statement_lines_proposed_settlement_idx')
      .on(t.organizationId, t.proposedSettlementId)
      .where(sql`${t.proposedSettlementId} is not null`),
    index('bank_statement_lines_proposed_subscription_idx')
      .on(t.organizationId, t.proposedSubscriptionId)
      .where(sql`${t.proposedSubscriptionId} is not null`),
    index('bank_statement_lines_matched_by_idx')
      .on(t.matchedByUserId)
      .where(sql`${t.matchedByUserId} is not null`),
    index('bank_statement_lines_left_by_idx')
      .on(t.leftByUserId)
      .where(sql`${t.leftByUserId} is not null`),
    check('bank_statement_lines_amount', sql`${t.amount} > 0`),
    check('bank_statement_lines_occurrence', sql`${t.occurrence} >= 1`),
    check('bank_statement_lines_row_number', sql`${t.rowNumber} >= 1`),
    check('bank_statement_lines_key', sql`${t.lineKey} ~ '^[0-9a-f]{64}$'`),
    check(
      'bank_statement_lines_texts',
      sql`char_length(${t.narration}) between 1 and 500
        and (${t.reference} is null or char_length(${t.reference}) between 1 and 100)
        and (${t.proposalNote} is null or char_length(${t.proposalNote}) <= 200)
        and (${t.leftNote} is null or char_length(${t.leftNote}) between 5 and 500)`,
    ),
    check('bank_statement_lines_candidates', sql`cardinality(${t.candidateIds}) <= 5`),
    // The match and its columns agree; receipts and settlements are money in only.
    check(
      'bank_statement_lines_match_fields',
      sql`(${t.match} is null) = (${t.matchedAt} is null)
        and (${t.matchedAt} is null) = (${t.matchedByUserId} is null)
        and (coalesce(${t.match}::text, '') in ('receipt_linked', 'receipt_recorded'))
          = (${t.receiptId} is not null)
        and (coalesce(${t.match}::text, '') = 'settlement_linked')
          = (${t.paystackSettlementId} is not null)
        and (${t.direction} = 'credit' or coalesce(${t.match}::text, '')
          not in ('receipt_linked', 'receipt_recorded', 'settlement_linked'))
        and (coalesce(${t.match}::text, '') in ('receipt_recorded', 'bank_item', 'journal')
          or ${t.postedOn} is null)
        and (coalesce(${t.match}::text, '') = 'bank_item') = (${t.bankItemKind} is not null)
        and (coalesce(${t.match}::text, '') in ('bank_item', 'journal'))
          <= (${t.postedOn} is not null)
        and (coalesce(${t.match}::text, '') = 'journal') = (${t.journalDraftId} is not null)`,
    ),
    // A bank item's rate: all three or none, only on a foreign bank item, never on a naira one.
    check(
      'bank_statement_lines_fx',
      sql`num_nonnulls(${t.fxRate}, ${t.fxRateSource}, ${t.fxRateDate}) in (0, 3)
        and (${t.fxRate} is null or (${t.fxRate} <> 'NaN' and ${t.fxRate} > 0))
        and (${t.fxRate} is null or (${t.bankItemKind} is not null and ${t.currency} <> 'NGN'))
        and (${t.bankItemKind} is null or ${t.currency} = 'NGN' or ${t.fxRate} is not null)`,
    ),
    check(
      'bank_statement_lines_left_fields',
      sql`num_nonnulls(${t.leftNote}, ${t.leftByUserId}, ${t.leftAt}) in (0, 3)`,
    ),
  ],
)
