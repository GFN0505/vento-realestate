import { REVALUATION_KINDS } from '@vento/shared'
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
import { booksSettings, ledgerAccounts } from './ledger'
import { organizations } from './organization'
import { projects } from './projects'
import { collectionAccounts } from './receipts'
import { fxRateSource } from './subscriptions'

// FX rates and revaluation (Finance slice 7 plan §3; decisions 0077 and 0078). Rates are the
// organization's own list, live or withdrawn; a run and its inputs belong to one company and are
// append-only. The guards (0105) keep a used rate from changing and a run's entry equal to its
// inputs; the service checks first.

export const fxRevaluationKind = pgEnum('fx_revaluation_kind', REVALUATION_KINDS)

const org = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })
const byUser = () => uuid().references((): AnyPgColumn => users.id, { onDelete: 'restrict' })
const money = () => numeric({ precision: 14, scale: 2 })
const rate = () => numeric({ precision: 18, scale: 6 })
const FOREIGN = sql.raw(`('USD', 'GBP', 'EUR')`)

/**
 * A rate typed for a currency and day (0077): naira per unit. One live rate per currency, day and
 * source. Corrected (version + 1) or removed while unused; once used, only withdrawn.
 */
export const fxRates = pgTable(
  'fx_rates',
  {
    id: id(),
    organizationId: org(),
    currency: char({ length: 3 }).notNull(),
    rateDate: date({ mode: 'string' }).notNull(),
    rate: rate().notNull(),
    source: fxRateSource().notNull(),
    note: text(),
    enteredByUserId: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: 'restrict' }),
    version: integer().notNull().default(1),
    withdrawnAt: timestamptz(),
    withdrawnByUserId: byUser(),
    withdrawReason: text(),
    ...timestamps,
  },
  (t) => [
    unique('fx_rates_org_id_unique').on(t.organizationId, t.id),
    uniqueIndex('fx_rates_live_unique')
      .on(t.organizationId, t.currency, t.rateDate, t.source)
      .where(sql`${t.withdrawnAt} is null`),
    // The offered rate (a window of days, latest first) and the list.
    index('fx_rates_currency_date_idx').on(t.organizationId, t.currency, t.rateDate.desc()),
    index('fx_rates_entered_by_idx').on(t.enteredByUserId),
    index('fx_rates_withdrawn_by_idx').on(t.withdrawnByUserId),
    check('fx_rates_currency', sql`${t.currency} in ${FOREIGN}`),
    check('fx_rates_rate_positive', sql`${t.rate} <> 'NaN' and ${t.rate} > 0`),
    check(
      'fx_rates_withdrawn_together',
      sql`(${t.withdrawnAt} is null) = (${t.withdrawnByUserId} is null)
        and (${t.withdrawnAt} is null) = (${t.withdrawReason} is null)`,
    ),
    check(
      'fx_rates_withdraw_reason',
      sql`${t.withdrawReason} is null or char_length(${t.withdrawReason}) between 3 and 300`,
    ),
    check('fx_rates_note', sql`${t.note} is null or char_length(${t.note}) between 1 and 200`),
    check('fx_rates_version_positive', sql`${t.version} >= 1`),
  ],
)

/** A revaluation run of one company at one date (0078): posts one entry, never changes. */
export const fxRevaluations = pgTable(
  'fx_revaluations',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    kind: fxRevaluationKind().notNull(),
    revaluedOn: date({ mode: 'string' }).notNull(),
    postedByUserId: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [
    unique('fx_revaluations_org_id_unique').on(t.organizationId, t.id),
    // Inputs point here with their company, so an input can't sit in another company's run.
    unique('fx_revaluations_org_entity_id_unique').on(t.organizationId, t.entityId, t.id),
    foreignKey({
      name: 'fx_revaluations_books_fk',
      columns: [t.organizationId, t.entityId],
      foreignColumns: [booksSettings.organizationId, booksSettings.entityId],
    }),
    index('fx_revaluations_history_idx').on(
      t.organizationId,
      t.entityId,
      t.revaluedOn.desc(),
      t.createdAt.desc(),
    ),
    index('fx_revaluations_posted_by_idx').on(t.postedByUserId),
    check(
      'fx_revaluations_month_end',
      sql`${t.kind} <> 'month_end'
        or ${t.revaluedOn} = (date_trunc('month', ${t.revaluedOn}) + interval '1 month - 1 day')::date`,
    ),
  ],
)

/**
 * One unit a run examined (0078), changed or not: a foreign bank account's own account, or one
 * sale on refunds payable, in one currency. Balances are signed (debit positive). Sale and buyer
 * carry no foreign key, as journal lines (0066).
 */
export const fxRevaluationLines = pgTable(
  'fx_revaluation_lines',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    revaluationId: uuid().notNull(),
    position: smallint().notNull(),
    accountId: uuid().notNull(),
    currency: char({ length: 3 }).notNull(),
    subscriptionId: uuid(),
    contactId: uuid(),
    projectId: uuid(),
    collectionAccountId: uuid(),
    currencyBalance: money().notNull(),
    carryingNgn: money().notNull(),
    fxRateId: uuid().notNull(),
    fxRate: rate().notNull(),
    fxRateSource: fxRateSource().notNull(),
    fxRateDate: date({ mode: 'string' }).notNull(),
    newNgn: money().notNull(),
    differenceNgn: money().notNull(),
    ...timestamps,
  },
  (t) => [
    unique('fx_revaluation_lines_org_id_unique').on(t.organizationId, t.id),
    unique('fx_revaluation_lines_position_unique').on(
      t.organizationId,
      t.revaluationId,
      t.position,
    ),
    // One input per unit: account, currency and (on refunds payable) sale.
    unique('fx_revaluation_lines_unit_unique')
      .on(t.organizationId, t.revaluationId, t.accountId, t.currency, t.subscriptionId)
      .nullsNotDistinct(),
    foreignKey({
      name: 'fx_revaluation_lines_run_fk',
      columns: [t.organizationId, t.entityId, t.revaluationId],
      foreignColumns: [fxRevaluations.organizationId, fxRevaluations.entityId, fxRevaluations.id],
    }),
    foreignKey({
      name: 'fx_revaluation_lines_account_fk',
      columns: [t.organizationId, t.accountId],
      foreignColumns: [ledgerAccounts.organizationId, ledgerAccounts.id],
    }),
    // A used rate can't be deleted (0077); the guard refuses changing it too.
    foreignKey({
      name: 'fx_revaluation_lines_rate_fk',
      columns: [t.organizationId, t.fxRateId],
      foreignColumns: [fxRates.organizationId, fxRates.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'fx_revaluation_lines_bank_fk',
      columns: [t.organizationId, t.collectionAccountId],
      foreignColumns: [collectionAccounts.organizationId, collectionAccounts.id],
    }),
    // A sale's project is in the run's company, as journal lines' are.
    foreignKey({
      name: 'fx_revaluation_lines_project_fk',
      columns: [t.organizationId, t.projectId, t.entityId],
      foreignColumns: [projects.organizationId, projects.id, projects.entityId],
    }),
    index('fx_revaluation_lines_run_idx').on(t.organizationId, t.revaluationId),
    index('fx_revaluation_lines_rate_idx').on(t.organizationId, t.fxRateId),
    index('fx_revaluation_lines_account_idx').on(t.organizationId, t.accountId),
    index('fx_revaluation_lines_bank_idx')
      .on(t.organizationId, t.collectionAccountId)
      .where(sql`${t.collectionAccountId} is not null`),
    index('fx_revaluation_lines_project_idx')
      .on(t.organizationId, t.projectId)
      .where(sql`${t.projectId} is not null`),
    check('fx_revaluation_lines_currency', sql`${t.currency} in ${FOREIGN}`),
    check('fx_revaluation_lines_position', sql`${t.position} between 1 and 5000`),
    // numeric takes 'NaN', which equals itself and would pass the sums below: refused outright.
    check(
      'fx_revaluation_lines_numbers',
      sql`${t.currencyBalance} <> 'NaN' and ${t.carryingNgn} <> 'NaN' and ${t.fxRate} <> 'NaN'
        and ${t.newNgn} <> 'NaN' and ${t.differenceNgn} <> 'NaN' and ${t.fxRate} > 0`,
    ),
    // Postgres rounds numeric half away from zero, as decimal.js ROUND_HALF_UP does.
    check(
      'fx_revaluation_lines_new_ngn',
      sql`${t.newNgn} = round(${t.currencyBalance} * ${t.fxRate}, 2)`,
    ),
    check(
      'fx_revaluation_lines_difference',
      sql`${t.differenceNgn} = ${t.newNgn} - ${t.carryingNgn}`,
    ),
    // A sale's unit on refunds payable, or a bank account's: never both, never neither.
    check(
      'fx_revaluation_lines_unit',
      sql`(${t.subscriptionId} is null) <> (${t.collectionAccountId} is null)
        and (${t.subscriptionId} is not null or (${t.contactId} is null and ${t.projectId} is null))`,
    ),
  ],
)
