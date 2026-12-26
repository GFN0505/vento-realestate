import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { nextEntityNumber } from '@/lib/counters'
import { approvedJournalRequest } from '@/test/approved-request'
import type { TestOrg } from '@/test/factories'
import { DAY } from './ledger.test-world'

// Raw SQL for the guard tests: rows written with plain INSERT/UPDATE statements, with no drizzle
// defaults and no factory, as a forgotten code path or a person at psql would write them.

/** `insert into <table> (cols) values (...)`; keys are column names in snake_case. */
export function rawInsert(tx: DbOrTx, table: string, row: Record<string, unknown>) {
  const columns = Object.keys(row)
  return tx.execute(sql`insert into ${sql.identifier(table)}
    (${sql.join(
      columns.map((c) => sql.identifier(c)),
      sql`, `,
    )})
    values (${sql.join(
      columns.map((c) => sql`${row[c]}`),
      sql`, `,
    )})`)
}

export type RawEntry = { id: string; entityId: string; entryDate: string; sourceId: string }

type RawEntryOptions = {
  entityId: string
  entryDate?: string
  sourceType?: string
  sourceId?: string
  event?: string
  lineCount?: number
  /** Skips the counter, for a company the counter would refuse first. */
  number?: number
  reverses?: string | null
  more?: Record<string, unknown>
}

/** An entry header only; its lines follow with `rawLine`. */
export async function rawEntry(tx: DbOrTx, org: Pick<TestOrg, 'id'>, o: RawEntryOptions) {
  const entry: RawEntry = {
    id: randomUUID(),
    entityId: o.entityId,
    entryDate: o.entryDate ?? DAY,
    sourceId: o.sourceId ?? randomUUID(),
  }
  await rawInsert(tx, 'journal_entries', {
    id: entry.id,
    organization_id: org.id,
    entity_id: o.entityId,
    number: o.number ?? (await nextEntityNumber(tx, org.id, o.entityId, 'journal_entry')),
    entry_date: entry.entryDate,
    source_type: o.sourceType ?? 'manual_journal',
    source_id: entry.sourceId,
    event: o.event ?? (o.reverses ? 'reversed' : 'posted'),
    description: 'Raw entry',
    reverses_entry_id: o.reverses ?? null,
    line_count: o.lineCount ?? 2,
    approval_request_id:
      (o.sourceType ?? 'manual_journal') === 'manual_journal'
        ? await approvedJournalRequest(tx, org.id)
        : null,
    ...o.more,
  })
  return entry
}

/** An NGN line, debit or credit, written raw. `more` overrides any column. */
export function rawLine(
  tx: DbOrTx,
  org: Pick<TestOrg, 'id'>,
  entry: RawEntry,
  position: number,
  accountId: string,
  side: 'dr' | 'cr',
  amount: string,
  more: Record<string, unknown> = {},
) {
  return rawInsert(tx, 'journal_lines', {
    organization_id: org.id,
    entity_id: entry.entityId,
    entry_id: entry.id,
    entry_date: entry.entryDate,
    position,
    account_id: accountId,
    debit: side === 'dr' ? amount : '0',
    credit: side === 'cr' ? amount : '0',
    currency: 'NGN',
    currency_amount: side === 'dr' ? amount : `-${amount}`,
    ...more,
  })
}

/** A balanced two-line entry written raw; the lines can be changed through `more`. */
export async function rawPair(
  tx: DbOrTx,
  org: Pick<TestOrg, 'id'>,
  o: RawEntryOptions & { debit: string; credit: string; amount?: string },
  lineMore: { dr?: Record<string, unknown>; cr?: Record<string, unknown> } = {},
) {
  const amount = o.amount ?? '100.00'
  const entry = await rawEntry(tx, org, o)
  await rawLine(tx, org, entry, 1, o.debit, 'dr', amount, lineMore.dr)
  await rawLine(tx, org, entry, 2, o.credit, 'cr', amount, lineMore.cr)
  return entry
}

/** The account of a chart by code, for any organization. */
export async function accountOf(tx: DbOrTx, org: Pick<TestOrg, 'id'>, code: string) {
  const result = await tx.execute<{ id: string }>(
    sql`select id from ledger_accounts where organization_id = ${org.id} and code = ${code}`,
  )
  const row = result.rows[0]
  if (!row) throw new Error(`no account ${code}`)
  return row.id
}

/** What a failed write threw, for an assertion message: the SQLSTATE, constraint and text. */
export function why(error: unknown): string {
  const e = error as { code?: string; constraint?: string; message?: string; cause?: unknown }
  const pg = typeof e?.code === 'string' ? e : (e?.cause as typeof e)
  return error === undefined
    ? 'not refused'
    : `${pg?.code} ${pg?.constraint ?? ''} ${pg?.message ?? e?.message ?? ''}`
}
