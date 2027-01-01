import { DRAFT_STATUSES } from '@vento/shared'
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
import { approvalRequests } from './approvals'
import { users } from './auth'
import { journalEntries, ledgerAccountCompanies } from './ledger'
import { entities, organizations } from './organization'
import { unmatchedMoney } from './paystack'
import { projects } from './projects'
import { bankStatementLines } from './statements'
import { fxRateSource } from './subscriptions'

// Manual journal drafts (Finance slice 5 plan §2–§3, decision 0074). A draft belongs to one
// company and moves draft → sent → posted, back to draft when its request ends without posting,
// or to discarded; it is never deleted, and its lines change only while it is a draft (0100's
// guards). It has no JE number: the entry it posts gets one then (0065).

export const journalDraftStatus = pgEnum('journal_draft_status', DRAFT_STATUSES)

const org = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })
const byUser = () => uuid().references((): AnyPgColumn => users.id, { onDelete: 'restrict' })
const money = () => numeric({ precision: 14, scale: 2 })
const KNOWN_CURRENCY = sql.raw(`('NGN', 'USD', 'GBP', 'EUR')`)

export const journalDrafts = pgTable(
  'journal_drafts',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    /** The sheet's own key: a create retried on a weak network returns the same draft. */
    clientKey: uuid().notNull(),
    status: journalDraftStatus().notNull().default('draft'),
    version: integer().notNull().default(1),
    /** The journal's date: it decides the month. */
    entryOn: date({ mode: 'string' }).notNull(),
    description: text().notNull(),
    /** Why it posts to a control account (needed then at send). */
    reason: text(),
    /** Debits in naira as the lines stand; frozen once sent. */
    totalDebits: money().notNull().default('0'),
    lineCount: smallint().notNull().default(0),
    createdByUserId: byUser().notNull(),
    updatedByUserId: byUser(),
    /**
     * Everyone who saved it while a draft, the creator first (owner Q8: nobody approves a journal
     * they wrote). Copied into the request's exclusions at send.
     */
    editorUserIds: uuid().array().notNull().default(sql`'{}'::uuid[]`),
    sentAt: timestamptz(),
    sentByUserId: byUser(),
    /** The request it waits on while sent. */
    approvalRequestId: uuid(),
    /** The last request that ended without posting (its note shows as "came back"). */
    lastApprovalRequestId: uuid(),
    entryId: uuid(),
    postedAt: timestamptz(),
    discardedAt: timestamptz(),
    discardedByUserId: byUser(),
    /**
     * What it clears (Finance slice 14, decision 0095): a Paystack row or a statement line, set
     * when it is made and never changed (0135). Its first line is then the fixed clearing line.
     */
    clearsUnmatchedMoneyId: uuid(),
    clearsStatementLineId: uuid(),
    ...timestamps,
  },
  // Annotated: it names unmatched_money and bank_statement_lines, which name it back.
  (t): PgTableExtraConfigValue[] => [
    unique('journal_drafts_org_id_unique').on(t.organizationId, t.id),
    // Lines point here with their company, so a line can't sit in another company's draft.
    unique('journal_drafts_org_entity_id_unique').on(t.organizationId, t.entityId, t.id),
    unique('journal_drafts_client_key_unique').on(t.organizationId, t.clientKey),
    foreignKey({
      name: 'journal_drafts_entity_fk',
      columns: [t.organizationId, t.entityId],
      foreignColumns: [entities.organizationId, entities.id],
    }),
    foreignKey({
      name: 'journal_drafts_request_fk',
      columns: [t.organizationId, t.approvalRequestId],
      foreignColumns: [approvalRequests.organizationId, approvalRequests.id],
    }),
    foreignKey({
      name: 'journal_drafts_last_request_fk',
      columns: [t.organizationId, t.lastApprovalRequestId],
      foreignColumns: [approvalRequests.organizationId, approvalRequests.id],
    }),
    // The entry it posted is in its own company.
    foreignKey({
      name: 'journal_drafts_entry_fk',
      columns: [t.organizationId, t.entityId, t.entryId],
      foreignColumns: [journalEntries.organizationId, journalEntries.entityId, journalEntries.id],
    }),
    // What it clears is in its own company.
    foreignKey({
      name: 'journal_drafts_clears_unmatched_fk',
      columns: [t.organizationId, t.entityId, t.clearsUnmatchedMoneyId],
      foreignColumns: [unmatchedMoney.organizationId, unmatchedMoney.entityId, unmatchedMoney.id],
    }),
    foreignKey({
      name: 'journal_drafts_clears_line_fk',
      columns: [t.organizationId, t.entityId, t.clearsStatementLineId],
      foreignColumns: [
        bankStatementLines.organizationId,
        bankStatementLines.entityId,
        bankStatementLines.id,
      ],
    }),
    check(
      'journal_drafts_clears_one',
      sql`num_nonnulls(${t.clearsUnmatchedMoneyId}, ${t.clearsStatementLineId}) <= 1`,
    ),
    // One live clearing journal per row or line (a draft, or waiting for approval).
    uniqueIndex('journal_drafts_clears_unmatched_live')
      .on(t.organizationId, t.clearsUnmatchedMoneyId)
      .where(sql`${t.clearsUnmatchedMoneyId} is not null and ${t.status} in ('draft', 'sent')`),
    uniqueIndex('journal_drafts_clears_line_live')
      .on(t.organizationId, t.clearsStatementLineId)
      .where(sql`${t.clearsStatementLineId} is not null and ${t.status} in ('draft', 'sent')`),
    index('journal_drafts_clears_unmatched_idx')
      .on(t.organizationId, t.clearsUnmatchedMoneyId)
      .where(sql`${t.clearsUnmatchedMoneyId} is not null`),
    index('journal_drafts_clears_line_idx')
      .on(t.organizationId, t.clearsStatementLineId)
      .where(sql`${t.clearsStatementLineId} is not null`),
    // The Drafts and Waiting for approval chips, newest change first.
    index('journal_drafts_list_idx').on(t.organizationId, t.entityId, t.status, t.updatedAt.desc()),
    index('journal_drafts_request_idx')
      .on(t.organizationId, t.approvalRequestId)
      .where(sql`${t.approvalRequestId} is not null`),
    index('journal_drafts_last_request_idx')
      .on(t.organizationId, t.lastApprovalRequestId)
      .where(sql`${t.lastApprovalRequestId} is not null`),
    index('journal_drafts_created_by_idx').on(t.createdByUserId),
    index('journal_drafts_updated_by_idx').on(t.updatedByUserId),
    index('journal_drafts_sent_by_idx').on(t.sentByUserId),
    index('journal_drafts_discarded_by_idx').on(t.discardedByUserId),
    check('journal_drafts_description', sql`char_length(${t.description}) between 1 and 200`),
    check(
      'journal_drafts_reason',
      sql`${t.reason} is null or char_length(${t.reason}) between 3 and 500`,
    ),
    check('journal_drafts_line_count', sql`${t.lineCount} between 0 and 100`),
    check('journal_drafts_total', sql`${t.totalDebits} <> 'NaN' and ${t.totalDebits} >= 0`),
    check('journal_drafts_version_positive', sql`${t.version} >= 1`),
    // What each status carries (plan §3). A sent draft's request id is set once the request is
    // made, in the same transaction.
    check(
      'journal_drafts_status',
      sql`case ${t.status}
        when 'draft' then ${t.sentAt} is null and ${t.sentByUserId} is null
          and ${t.approvalRequestId} is null and ${t.entryId} is null and ${t.postedAt} is null
          and ${t.discardedAt} is null and ${t.discardedByUserId} is null
        when 'sent' then ${t.sentAt} is not null and ${t.sentByUserId} is not null
          and ${t.entryId} is null and ${t.postedAt} is null
          and ${t.discardedAt} is null and ${t.discardedByUserId} is null
        when 'posted' then ${t.entryId} is not null and ${t.postedAt} is not null
          and ${t.sentAt} is not null and ${t.sentByUserId} is not null
          and ${t.discardedAt} is null and ${t.discardedByUserId} is null
        else ${t.discardedAt} is not null and ${t.discardedByUserId} is not null
          and ${t.sentAt} is null and ${t.sentByUserId} is null and ${t.approvalRequestId} is null
          and ${t.entryId} is null and ${t.postedAt} is null
      end`,
    ),
  ],
)

/**
 * A draft line (plan §3): one account on in the draft's company, one side above zero in naira,
 * the currency amount signed (debit positive) and, on a foreign bank account's own ledger account
 * only, its rate, source and date. The same checks as `opening_balance_lines`.
 */
export const journalDraftLines = pgTable(
  'journal_draft_lines',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    draftId: uuid().notNull(),
    position: smallint().notNull(),
    accountId: uuid().notNull(),
    debit: money().notNull().default('0'),
    credit: money().notNull().default('0'),
    currency: char({ length: 3 }).notNull().default('NGN'),
    currencyAmount: money().notNull(),
    fxRate: numeric({ precision: 18, scale: 6 }),
    fxRateSource: fxRateSource(),
    fxRateDate: date({ mode: 'string' }),
    projectId: uuid(),
    counterpartyEntityId: uuid(),
    memo: text(),
    ...timestamps,
  },
  (t) => [
    unique('journal_draft_lines_org_id_unique').on(t.organizationId, t.id),
    unique('journal_draft_lines_position_unique').on(t.draftId, t.position),
    foreignKey({
      name: 'journal_draft_lines_draft_fk',
      columns: [t.organizationId, t.entityId, t.draftId],
      foreignColumns: [journalDrafts.organizationId, journalDrafts.entityId, journalDrafts.id],
    }),
    foreignKey({
      name: 'journal_draft_lines_account_fk',
      columns: [t.organizationId, t.entityId, t.accountId],
      foreignColumns: [
        ledgerAccountCompanies.organizationId,
        ledgerAccountCompanies.entityId,
        ledgerAccountCompanies.accountId,
      ],
    }),
    foreignKey({
      name: 'journal_draft_lines_project_fk',
      columns: [t.organizationId, t.projectId, t.entityId],
      foreignColumns: [projects.organizationId, projects.id, projects.entityId],
    }),
    foreignKey({
      name: 'journal_draft_lines_counterparty_fk',
      columns: [t.organizationId, t.counterpartyEntityId],
      foreignColumns: [entities.organizationId, entities.id],
    }),
    index('journal_draft_lines_draft_idx').on(t.organizationId, t.draftId, t.position),
    index('journal_draft_lines_account_idx').on(t.organizationId, t.entityId, t.accountId),
    index('journal_draft_lines_project_idx')
      .on(t.organizationId, t.projectId)
      .where(sql`${t.projectId} is not null`),
    index('journal_draft_lines_counterparty_idx')
      .on(t.organizationId, t.counterpartyEntityId)
      .where(sql`${t.counterpartyEntityId} is not null`),
    check('journal_draft_lines_position', sql`${t.position} between 1 and 100`),
    check(
      'journal_draft_lines_one_side',
      sql`${t.debit} <> 'NaN' and ${t.credit} <> 'NaN' and ${t.currencyAmount} <> 'NaN'
        and ((${t.debit} > 0 and ${t.credit} = 0) or (${t.credit} > 0 and ${t.debit} = 0))`,
    ),
    check('journal_draft_lines_currency', sql`${t.currency} in ${KNOWN_CURRENCY}`),
    check(
      'journal_draft_lines_fx_together',
      sql`(${t.fxRate} is null) = (${t.fxRateSource} is null)
        and (${t.fxRate} is null) = (${t.fxRateDate} is null)
        and (${t.fxRate} is null or (${t.fxRate} <> 'NaN' and ${t.fxRate} > 0))`,
    ),
    check(
      'journal_draft_lines_amounts',
      sql`case when ${t.currency} = 'NGN'
          then ${t.fxRate} is null and ${t.currencyAmount} = ${t.debit} - ${t.credit}
          else ${t.fxRate} is not null and sign(${t.currencyAmount}) = sign(${t.debit} - ${t.credit})
            and ${t.debit} + ${t.credit} = round(abs(${t.currencyAmount}) * ${t.fxRate}, 2)
        end`,
    ),
    check(
      'journal_draft_lines_counterparty_other',
      sql`${t.counterpartyEntityId} is distinct from ${t.entityId}`,
    ),
    check(
      'journal_draft_lines_memo',
      sql`${t.memo} is null or char_length(${t.memo}) between 1 and 200`,
    ),
  ],
)
