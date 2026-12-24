import {
  ACCOUNT_CLASSES,
  ACCOUNT_SUBTYPE_CLASS,
  ACCOUNT_SUBTYPES,
  LEDGER_DIMENSIONS,
  LEDGER_EVENTS,
  LEDGER_SOURCE_EVENTS,
  LEDGER_SOURCES,
  MIRROR_EVENTS,
  POSTING_OUTCOMES,
  POSTING_ROLES,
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
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, timestamps, timestamptz } from '../columns'
import { approvalRequests } from './approvals'
import { users } from './auth'
import { entities, organizations } from './organization'
import { projectPhases, projects } from './projects'
import { collectionAccounts } from './receipts'
import { fxRateSource } from './subscriptions'

// The ledger (Finance slice 2 plan §3; decisions 0056, 0059, 0065 and 0066). One chart per
// organization, switched on per company; journal entries and lines per company, append-only and
// balanced at commit (the guards are in 0090). Organization-scoped with composite same-organization
// keys (0012), except a line's subscription and contact, which a guard checks instead (0066).
// Enum values only grow.

export const ledgerAccountClass = pgEnum('ledger_account_class', ACCOUNT_CLASSES)
export const ledgerAccountSubtype = pgEnum('ledger_account_subtype', ACCOUNT_SUBTYPES)
export const ledgerDimension = pgEnum('ledger_dimension', LEDGER_DIMENSIONS)
export const ledgerPostingRole = pgEnum('ledger_posting_role', POSTING_ROLES)
export const ledgerSource = pgEnum('ledger_source', LEDGER_SOURCES)
export const ledgerEvent = pgEnum('ledger_event', LEDGER_EVENTS)
export const postingOutcome = pgEnum('posting_outcome', POSTING_OUTCOMES)

const org = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })
const byUser = () => uuid().references((): AnyPgColumn => users.id, { onDelete: 'restrict' })
const money = () => numeric({ precision: 14, scale: 2 })
const quote = (v: string) => `'${v.replace(/'/g, "''")}'`
const pairs = (list: readonly (readonly [string, string])[]) =>
  sql.raw(list.map(([x, y]) => `(${quote(x)}, ${quote(y)})`).join(', '))

const SOURCE_EVENT_PAIRS = pairs(
  Object.entries(LEDGER_SOURCE_EVENTS).flatMap(([s, events]) => events.map((e) => [s, e] as const)),
)
const CLASS_SUBTYPE_PAIRS = pairs(
  Object.entries(ACCOUNT_SUBTYPE_CLASS).map(([subtype, cls]) => [cls, subtype] as const),
)
const MIRRORS = sql.raw(MIRROR_EVENTS.map(quote).join(', '))
const KNOWN_CURRENCY = sql.raw(`('NGN', 'USD', 'GBP', 'EUR')`)

/** One per organization: when its chart was copied from the template. Also the setup lock. */
export const ledgerCharts = pgTable('ledger_charts', {
  organizationId: uuid()
    .primaryKey()
    .references(() => organizations.id, { onDelete: 'restrict' }),
  templateVersion: smallint().notNull(),
  createdByUserId: byUser(),
  ...timestamps,
})

/** An account in the organization's chart. Archived, never deleted (0059). */
export const ledgerAccounts = pgTable(
  'ledger_accounts',
  {
    id: id(),
    organizationId: org(),
    code: text().notNull(),
    name: text().notNull(),
    class: ledgerAccountClass().notNull(),
    subtype: ledgerAccountSubtype().notNull(),
    parentId: uuid(),
    isControl: boolean().notNull().default(false),
    revalues: boolean().notNull().default(false),
    /** Foreign bank accounts' children only. */
    currency: char({ length: 3 }),
    requiredDimensions: ledgerDimension().array().notNull().default(sql`'{}'::ledger_dimension[]`),
    /** A bank account's own child (1100-01): its company and its bank account, both or neither. */
    entityId: uuid(),
    collectionAccountId: uuid(),
    /**
     * The bank account's currency, NGN children included (their `currency` stays null), so the
     * key below ties a child to its company's account in the same currency.
     */
    bankCurrency: char({ length: 3 }).generatedAlwaysAs(
      sql`case when collection_account_id is not null then coalesce(currency, 'NGN') end`,
    ),
    fromTemplate: boolean().notNull().default(false),
    version: integer().notNull().default(1),
    archivedAt: timestamptz(),
    archivedByUserId: byUser(),
    createdByUserId: byUser(),
    ...timestamps,
  },
  (t) => [
    unique('ledger_accounts_org_id_unique').on(t.organizationId, t.id),
    unique('ledger_accounts_org_code_unique').on(t.organizationId, t.code),
    uniqueIndex('ledger_accounts_bank_unique')
      .on(t.organizationId, t.collectionAccountId)
      .where(sql`${t.collectionAccountId} is not null`),
    foreignKey({
      name: 'ledger_accounts_parent_fk',
      columns: [t.organizationId, t.parentId],
      foreignColumns: [t.organizationId, t.id],
    }),
    foreignKey({
      name: 'ledger_accounts_entity_fk',
      columns: [t.organizationId, t.entityId],
      foreignColumns: [entities.organizationId, entities.id],
    }),
    foreignKey({
      name: 'ledger_accounts_bank_fk',
      columns: [t.organizationId, t.entityId, t.collectionAccountId, t.bankCurrency],
      foreignColumns: [
        collectionAccounts.organizationId,
        collectionAccounts.entityId,
        collectionAccounts.id,
        collectionAccounts.currency,
      ],
    }),
    index('ledger_accounts_class_code_idx').on(t.organizationId, t.class, t.code),
    index('ledger_accounts_parent_idx').on(t.organizationId, t.parentId),
    index('ledger_accounts_entity_idx').on(t.organizationId, t.entityId),
    index('ledger_accounts_archived_by_idx').on(t.archivedByUserId),
    index('ledger_accounts_created_by_idx').on(t.createdByUserId),
    check('ledger_accounts_code', sql`${t.code} ~ '^[0-9]{4}(-[0-9]{2,3})?$'`),
    // 1 assets, 2 liabilities, 3 equity, 4 income, 5–8 costs (the template's ranges).
    check(
      'ledger_accounts_code_class',
      sql`(left(${t.code}, 1), ${t.class}::text) in (('1', 'asset'), ('2', 'liability'), ('3', 'equity'), ('4', 'income'), ('5', 'expense'), ('6', 'expense'), ('7', 'expense'), ('8', 'expense'))`,
    ),
    check('ledger_accounts_name', sql`char_length(${t.name}) between 2 and 80`),
    check(
      'ledger_accounts_class_subtype',
      sql`(${t.class}::text, ${t.subtype}::text) in (${CLASS_SUBTYPE_PAIRS})`,
    ),
    check(
      'ledger_accounts_currency',
      sql`${t.currency} is null or (${t.currency} in ${KNOWN_CURRENCY} and ${t.currency} <> 'NGN')`,
    ),
    check(
      'ledger_accounts_bank_pair',
      sql`(${t.entityId} is null) = (${t.collectionAccountId} is null)`,
    ),
    // A child has a suffixed code and a parent; only a child has a currency.
    check(
      'ledger_accounts_bank_child',
      sql`(${t.collectionAccountId} is not null) = (${t.code} like '%-%')
        and (${t.collectionAccountId} is null or ${t.parentId} is not null)
        and (${t.currency} is null or ${t.collectionAccountId} is not null)`,
    ),
    check('ledger_accounts_not_own_parent', sql`${t.parentId} is distinct from ${t.id}`),
    check(
      'ledger_accounts_archived_pair',
      sql`(${t.archivedAt} is null) = (${t.archivedByUserId} is null)`,
    ),
    check('ledger_accounts_version_positive', sql`${t.version} >= 1`),
  ],
)

/** An account on (or switched off) in one company. Lines point here, so only these can post. */
export const ledgerAccountCompanies = pgTable(
  'ledger_account_companies',
  {
    organizationId: org(),
    entityId: uuid().notNull(),
    accountId: uuid().notNull(),
    switchedOffAt: timestamptz(),
    switchedOffByUserId: byUser(),
    ...timestamps,
  },
  (t) => [
    primaryKey({
      name: 'ledger_account_companies_pk',
      columns: [t.organizationId, t.entityId, t.accountId],
    }),
    foreignKey({
      name: 'ledger_account_companies_account_fk',
      columns: [t.organizationId, t.accountId],
      foreignColumns: [ledgerAccounts.organizationId, ledgerAccounts.id],
    }),
    foreignKey({
      name: 'ledger_account_companies_entity_fk',
      columns: [t.organizationId, t.entityId],
      foreignColumns: [entities.organizationId, entities.id],
    }),
    index('ledger_account_companies_account_idx').on(t.organizationId, t.accountId),
    index('ledger_account_companies_switched_by_idx').on(t.switchedOffByUserId),
    check(
      'ledger_account_companies_switched_pair',
      sql`(${t.switchedOffAt} is null) = (${t.switchedOffByUserId} is null)`,
    ),
  ],
)

/** Which account each posting role posts to (0059). Code posts to roles, never to codes. */
export const ledgerPostingRoles = pgTable(
  'ledger_posting_roles',
  {
    organizationId: org(),
    role: ledgerPostingRole().notNull(),
    accountId: uuid().notNull(),
    ...timestamps,
  },
  (t) => [
    primaryKey({ name: 'ledger_posting_roles_pk', columns: [t.organizationId, t.role] }),
    foreignKey({
      name: 'ledger_posting_roles_account_fk',
      columns: [t.organizationId, t.accountId],
      foreignColumns: [ledgerAccounts.organizationId, ledgerAccounts.id],
    }),
    index('ledger_posting_roles_account_idx').on(t.organizationId, t.accountId),
  ],
)

/**
 * A company's books (decisions 0057 and 0063). Written empty when the ledger is set up; slice 3
 * sets the start, slice 6 the lock. Nothing posts until `started_at`.
 */
export const booksSettings = pgTable(
  'books_settings',
  {
    organizationId: org(),
    entityId: uuid().notNull(),
    /** The last day before the books in Vento Real Estate begin. */
    ledgerStartOn: date({ mode: 'string' }),
    openingSentAt: timestamptz(),
    startedAt: timestamptz(),
    /** Always a month-end; entries on or before it are refused. */
    lockedThrough: date({ mode: 'string' }),
    ...timestamps,
  },
  (t) => [
    primaryKey({ name: 'books_settings_pk', columns: [t.organizationId, t.entityId] }),
    foreignKey({
      name: 'books_settings_entity_fk',
      columns: [t.organizationId, t.entityId],
      foreignColumns: [entities.organizationId, entities.id],
    }),
    check(
      'books_settings_started',
      sql`${t.startedAt} is null or (${t.ledgerStartOn} is not null and ${t.openingSentAt} is not null)`,
    ),
    check('books_settings_sent', sql`${t.openingSentAt} is null or ${t.ledgerStartOn} is not null`),
    check(
      'books_settings_locked',
      sql`${t.lockedThrough} is null or (${t.startedAt} is not null
        and ${t.lockedThrough} >= ${t.ledgerStartOn}
        and ${t.lockedThrough} = (date_trunc('month', ${t.lockedThrough}) + interval '1 month - 1 day')::date)`,
    ),
  ],
)

/** Per-company record numbers: JE-0001 in each company's own books (decision 0065). */
export const entityRecordCounters = pgTable(
  'entity_record_counters',
  {
    organizationId: org(),
    entityId: uuid().notNull(),
    kind: text().notNull(),
    lastValue: integer().notNull(),
    ...timestamps,
  },
  (t) => [
    primaryKey({
      name: 'entity_record_counters_pk',
      columns: [t.organizationId, t.entityId, t.kind],
    }),
    foreignKey({
      name: 'entity_record_counters_entity_fk',
      columns: [t.organizationId, t.entityId],
      foreignColumns: [entities.organizationId, entities.id],
    }),
    check('entity_record_counters_positive', sql`${t.lastValue} >= 0`),
    // EntityCounterKind (lib/counters.ts); a new kind is added here too.
    check(
      'entity_record_counters_kind',
      sql`${t.kind} in ('journal_entry', 'vendor_bill', 'wht_credit_note')`,
    ),
  ],
)

/** A journal entry's header, in one company. Immutable; a reversal is a new entry. */
export const journalEntries = pgTable(
  'journal_entries',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    /** JE-0001 per company, in posting order (0065). */
    number: integer().notNull(),
    /** The economic date: it decides the month. */
    entryDate: date({ mode: 'string' }).notNull(),
    postedAt: timestamptz().defaultNow().notNull(),
    sourceType: ledgerSource().notNull(),
    sourceId: uuid().notNull(),
    event: ledgerEvent().notNull(),
    description: text().notNull(),
    reversesEntryId: uuid(),
    reason: text(),
    postedByUserId: byUser(),
    approvalRequestId: uuid(),
    /** Seals the entry: the commit check needs exactly this many lines. */
    lineCount: smallint().notNull(),
    ...timestamps,
  },
  (t) => [
    unique('journal_entries_org_id_unique').on(t.organizationId, t.id),
    unique('journal_entries_org_entity_id_unique').on(t.organizationId, t.entityId, t.id),
    // Lines point here with their company and date, so neither can differ from the header's.
    unique('journal_entries_org_entity_id_date_unique').on(
      t.organizationId,
      t.entityId,
      t.id,
      t.entryDate,
    ),
    unique('journal_entries_number_unique').on(t.organizationId, t.entityId, t.number),
    unique('journal_entries_key_unique').on(t.organizationId, t.sourceType, t.sourceId, t.event),
    uniqueIndex('journal_entries_reverses_unique')
      .on(t.reversesEntryId)
      .where(sql`${t.reversesEntryId} is not null`),
    // A record is reversed once: mirrored or posted fresh, never both (plan §10, PR 3).
    uniqueIndex('journal_entries_one_reversal')
      .on(t.organizationId, t.sourceType, t.sourceId)
      .where(sql`${t.event} in ('reversed', 'reversed_covered')`),
    foreignKey({
      name: 'journal_entries_entity_fk',
      columns: [t.organizationId, t.entityId],
      foreignColumns: [entities.organizationId, entities.id],
    }),
    // A reversal stays in its original's company.
    foreignKey({
      name: 'journal_entries_reverses_fk',
      columns: [t.organizationId, t.entityId, t.reversesEntryId],
      foreignColumns: [t.organizationId, t.entityId, t.id],
    }),
    foreignKey({
      name: 'journal_entries_approval_fk',
      columns: [t.organizationId, t.approvalRequestId],
      foreignColumns: [approvalRequests.organizationId, approvalRequests.id],
    }),
    index('journal_entries_date_idx').on(t.organizationId, t.entityId, t.entryDate, t.number),
    index('journal_entries_posted_idx').on(t.organizationId, t.entityId, t.postedAt.desc()),
    index('journal_entries_posted_by_idx').on(t.postedByUserId),
    index('journal_entries_approval_idx').on(t.organizationId, t.approvalRequestId),
    check('journal_entries_number_positive', sql`${t.number} >= 1`),
    check('journal_entries_line_count', sql`${t.lineCount} >= 2`),
    check('journal_entries_description', sql`char_length(${t.description}) between 1 and 200`),
    check(
      'journal_entries_reason',
      sql`${t.reason} is null or char_length(${t.reason}) between 3 and 500`,
    ),
    check(
      'journal_entries_source_event',
      sql`(${t.sourceType}::text, ${t.event}::text) in (${SOURCE_EVENT_PAIRS})`,
    ),
    check(
      'journal_entries_mirror_names_original',
      sql`(${t.event}::text in (${MIRRORS})) = (${t.reversesEntryId} is not null)`,
    ),
  ],
)

/**
 * A line: one account, debit or credit in NGN, with its currency amount (signed: debit
 * positive) and rate. Subscription and contact have no foreign key (decision 0066).
 */
export const journalLines = pgTable(
  'journal_lines',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    entryId: uuid().notNull(),
    entryDate: date({ mode: 'string' }).notNull(),
    position: smallint().notNull(),
    accountId: uuid().notNull(),
    debit: money().notNull().default('0'),
    credit: money().notNull().default('0'),
    currency: char({ length: 3 }).notNull(),
    currencyAmount: money().notNull(),
    fxRate: numeric({ precision: 18, scale: 6 }),
    fxRateSource: fxRateSource(),
    fxRateDate: date({ mode: 'string' }),
    projectId: uuid(),
    phaseId: uuid(),
    subscriptionId: uuid(),
    contactId: uuid(),
    counterpartyEntityId: uuid(),
    collectionAccountId: uuid(),
    memo: text(),
    ...timestamps,
  },
  (t) => [
    unique('journal_lines_org_id_unique').on(t.organizationId, t.id),
    unique('journal_lines_position_unique').on(t.entryId, t.position),
    foreignKey({
      name: 'journal_lines_entry_fk',
      columns: [t.organizationId, t.entityId, t.entryId, t.entryDate],
      foreignColumns: [
        journalEntries.organizationId,
        journalEntries.entityId,
        journalEntries.id,
        journalEntries.entryDate,
      ],
    }),
    // Only an account switched on in the line's company (its activation row) can post.
    foreignKey({
      name: 'journal_lines_account_fk',
      columns: [t.organizationId, t.entityId, t.accountId],
      foreignColumns: [
        ledgerAccountCompanies.organizationId,
        ledgerAccountCompanies.entityId,
        ledgerAccountCompanies.accountId,
      ],
    }),
    foreignKey({
      name: 'journal_lines_project_fk',
      columns: [t.organizationId, t.projectId, t.entityId],
      foreignColumns: [projects.organizationId, projects.id, projects.entityId],
    }),
    foreignKey({
      name: 'journal_lines_phase_fk',
      columns: [t.organizationId, t.projectId, t.phaseId],
      foreignColumns: [projectPhases.organizationId, projectPhases.projectId, projectPhases.id],
    }),
    foreignKey({
      name: 'journal_lines_counterparty_fk',
      columns: [t.organizationId, t.counterpartyEntityId],
      foreignColumns: [entities.organizationId, entities.id],
    }),
    foreignKey({
      name: 'journal_lines_bank_fk',
      columns: [t.organizationId, t.entityId, t.collectionAccountId, t.currency],
      foreignColumns: [
        collectionAccounts.organizationId,
        collectionAccounts.entityId,
        collectionAccounts.id,
        collectionAccounts.currency,
      ],
    }),
    index('journal_lines_account_date_idx').on(
      t.organizationId,
      t.entityId,
      t.accountId,
      t.entryDate,
    ),
    index('journal_lines_entry_idx').on(t.organizationId, t.entryId),
    index('journal_lines_subscription_idx')
      .on(t.organizationId, t.entityId, t.subscriptionId)
      .where(sql`${t.subscriptionId} is not null`),
    index('journal_lines_project_idx')
      .on(t.organizationId, t.projectId)
      .where(sql`${t.projectId} is not null`),
    index('journal_lines_contact_idx')
      .on(t.organizationId, t.contactId)
      .where(sql`${t.contactId} is not null`),
    index('journal_lines_bank_idx')
      .on(t.organizationId, t.collectionAccountId)
      .where(sql`${t.collectionAccountId} is not null`),
    index('journal_lines_counterparty_idx')
      .on(t.organizationId, t.counterpartyEntityId)
      .where(sql`${t.counterpartyEntityId} is not null`),
    check('journal_lines_position', sql`${t.position} >= 1`),
    // Exactly one side above zero, never negative. numeric takes 'NaN', which sorts above every
    // number and equals itself, so a NaN pair would pass `> 0` and balance: refused outright.
    check(
      'journal_lines_one_side',
      sql`${t.debit} <> 'NaN' and ${t.credit} <> 'NaN' and ${t.currencyAmount} <> 'NaN'
        and ((${t.debit} > 0 and ${t.credit} = 0) or (${t.credit} > 0 and ${t.debit} = 0))`,
    ),
    check('journal_lines_currency', sql`${t.currency} in ${KNOWN_CURRENCY}`),
    check(
      'journal_lines_fx_together',
      sql`(${t.fxRate} is null) = (${t.fxRateSource} is null)
        and (${t.fxRate} is null) = (${t.fxRateDate} is null)
        and (${t.fxRate} is null or (${t.fxRate} <> 'NaN' and ${t.fxRate} > 0))`,
    ),
    // NGN: no rate and the currency amount is the signed NGN. Foreign: a rate, and the NGN is the
    // currency amount at it, rounded half up to the kobo (0056), unless the amount is 0 (an
    // adjustment line: revaluation or residue). Debits carry a positive amount, credits negative.
    check(
      'journal_lines_amounts',
      sql`case when ${t.currency} = 'NGN'
          then ${t.fxRate} is null and ${t.currencyAmount} = ${t.debit} - ${t.credit}
          else ${t.fxRate} is not null and (${t.currencyAmount} = 0
            or (sign(${t.currencyAmount}) = sign(${t.debit} - ${t.credit})
              and ${t.debit} + ${t.credit} = round(abs(${t.currencyAmount}) * ${t.fxRate}, 2)))
        end`,
    ),
    check('journal_lines_phase_project', sql`${t.phaseId} is null or ${t.projectId} is not null`),
    check(
      'journal_lines_counterparty_other',
      sql`${t.counterpartyEntityId} is distinct from ${t.entityId}`,
    ),
    check('journal_lines_memo', sql`${t.memo} is null or char_length(${t.memo}) between 1 and 200`),
  ],
)

/**
 * What became of each posting key (source, record, event): an entry, covered by opening
 * balances (slice 3), or nothing to post. One per key, never changed.
 */
export const postingLinks = pgTable(
  'posting_links',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    sourceType: ledgerSource().notNull(),
    sourceId: uuid().notNull(),
    event: ledgerEvent().notNull(),
    outcome: postingOutcome().notNull(),
    entryId: uuid(),
    ...timestamps,
  },
  (t) => [
    unique('posting_links_org_id_unique').on(t.organizationId, t.id),
    unique('posting_links_key_unique').on(t.organizationId, t.sourceType, t.sourceId, t.event),
    uniqueIndex('posting_links_one_reversal')
      .on(t.organizationId, t.sourceType, t.sourceId)
      .where(sql`${t.event} in ('reversed', 'reversed_covered')`),
    foreignKey({
      name: 'posting_links_entity_fk',
      columns: [t.organizationId, t.entityId],
      foreignColumns: [entities.organizationId, entities.id],
    }),
    foreignKey({
      name: 'posting_links_entry_fk',
      columns: [t.organizationId, t.entityId, t.entryId],
      foreignColumns: [journalEntries.organizationId, journalEntries.entityId, journalEntries.id],
    }),
    // Slice 3's catch-up: the company's keys of one source type.
    index('posting_links_entity_source_idx').on(t.organizationId, t.entityId, t.sourceType),
    index('posting_links_entry_idx').on(t.organizationId, t.entryId),
    check(
      'posting_links_entry_iff_posted',
      sql`(${t.outcome} = 'posted') = (${t.entryId} is not null)`,
    ),
  ],
)
