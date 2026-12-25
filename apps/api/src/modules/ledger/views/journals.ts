import {
  grnReference,
  JOURNAL_FILTER_SOURCES,
  JOURNAL_SOURCE_FILTERS,
  type JournalList,
  type JournalSourceFilter,
  type LedgerSource,
  type listJournalsInput,
  PERIOD_ORDER_MESSAGE,
} from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { consistentRead } from '@/db/consistent-read'
import { badRequest } from '@/lib/errors'
import { companyInScopeForRead } from '../openings/round'
import { ENTRY_COLUMNS, type EntryHeader, journalRows } from './rows'
import { booksStatus } from './status'

// Journals (Finance slice 4 plan §5 "Journals list"): one company's entries, newest first by entry
// date (then JE number) or by JE number alone ("Order posted"). Filters: a period, a source chip
// and a reference search. One query for the page, one for its count, one for the chips' counts
// (`journal_entries_source_idx`), then the page's rows (rows.ts). Organization from context
// first, then the company, which must be in the viewer's scope (NOT_FOUND otherwise).

export type ViewsCtx = Pick<ServiceContext, 'db' | 'organizationId' | 'member'>
type Input = z.output<typeof listJournalsInput>

/** What `q` names: a JE, RCT, GRN or SUB number, or nothing we can search by. */
export type Search =
  | { kind: 'none' }
  | { kind: 'invalid' }
  | { kind: 'je' | 'receipt' | 'grn' | 'subscription'; number: number }

const PREFIX: Record<string, Exclude<Search['kind'], 'none' | 'invalid'>> = {
  JE: 'je',
  RCT: 'receipt',
  GRN: 'grn',
  SUB: 'subscription',
}

/** "rct-0031", "RCT 31", "JE-0214" → the kind and number; anything else is `invalid`. */
export function parseSearch(q: string | undefined): Search {
  const text = q?.trim()
  if (!text) return { kind: 'none' }
  const m = /^(JE|RCT|GRN|SUB)[\s-]?0*(\d{1,9})$/i.exec(text)
  const kind = m ? PREFIX[(m[1] ?? '').toUpperCase()] : undefined
  const number = Number(m?.[2])
  if (!kind || !Number.isSafeInteger(number) || number < 1) return { kind: 'invalid' }
  return { kind, number }
}

const sourceList = (sources: readonly LedgerSource[]) =>
  sql.join(
    sources.map((s) => sql`${s}::ledger_source`),
    sql`, `,
  )

/** The search as a condition on `e` (journal_entries), each on its own index. */
function searchCondition(organizationId: string, entityId: string, s: Search): SQL {
  switch (s.kind) {
    case 'none':
      return sql`true`
    case 'invalid':
      return sql`false`
    case 'je':
      return sql`e.number = ${s.number}`
    case 'receipt':
      return sql`e.source_type = 'receipt' and e.source_id = (select r.id from receipts r
        where r.organization_id = ${organizationId} and r.number = ${s.number})`
    case 'grn':
      return sql`e.source_type = 'grn' and e.source_id = (select g.id from goods_receipts g
        where g.organization_id = ${organizationId} and g.reference = ${grnReference(s.number)})`
    case 'subscription':
      return sql`e.id in (select distinct l.entry_id from journal_lines l
        where l.organization_id = ${organizationId} and l.entity_id = ${entityId}
          and l.subscription_id = (select s.id from subscriptions s
            where s.organization_id = ${organizationId} and s.number = ${s.number}))`
  }
}

function periodCondition(input: Pick<Input, 'from' | 'to'>): SQL {
  const parts: SQL[] = []
  if (input.from) parts.push(sql`e.entry_date >= ${input.from}`)
  if (input.to) parts.push(sql`e.entry_date <= ${input.to}`)
  return parts.length ? sql.join(parts, sql` and `) : sql`true`
}

export function assertPeriod(from: string | undefined, to: string | undefined) {
  if (from && to && from > to) throw badRequest('period_order', PERIOD_ORDER_MESSAGE)
}

/** The chips' counts in the period, from `journal_entries_source_idx`. */
async function chipCounts(tx: DbOrTx, ctx: ViewsCtx, entityId: string, period: SQL) {
  const result = await tx.execute<{ source_type: LedgerSource; n: number }>(sql`
    select e.source_type::text as source_type, count(*)::int as n from journal_entries e
    where e.organization_id = ${ctx.organizationId} and e.entity_id = ${entityId} and ${period}
    group by e.source_type
  `)
  const by = new Map(result.rows.map((r) => [r.source_type, r.n]))
  const sum = (sources: readonly LedgerSource[]) =>
    sources.reduce((n, s) => n + (by.get(s) ?? 0), 0)
  const chips = Object.fromEntries(
    JOURNAL_SOURCE_FILTERS.map((f) => [f, sum(JOURNAL_FILTER_SOURCES[f])]),
  ) as Record<JournalSourceFilter, number>
  return { all: [...by.values()].reduce((a, b) => a + b, 0), ...chips }
}

/**
 * A page of the company's journal entries. NOT_FOUND for a company outside scope or the
 * organization; BAD_REQUEST `period_order`; a `q` that isn't a reference is an empty page with
 * `notAReference`.
 */
export async function listJournals(ctx: ViewsCtx, input: Input): Promise<JournalList> {
  assertPeriod(input.from, input.to)
  return consistentRead(ctx.db, async (tx) => {
    const company = await companyInScopeForRead(tx, ctx, input.entityId)
    const search = parseSearch(input.q)
    const period = periodCondition(input)
    const source = input.source
      ? sql`e.source_type in (${sourceList(JOURNAL_FILTER_SOURCES[input.source])})`
      : sql`true`
    const where = sql`e.organization_id = ${ctx.organizationId} and e.entity_id = ${company.id}
      and ${period} and ${source} and ${searchCondition(ctx.organizationId, company.id, search)}`
    const order =
      input.sort === 'posted' ? sql`e.number desc` : sql`e.entry_date desc, e.number desc`
    const offset = (input.page - 1) * input.pageSize
    const page = await tx.execute<EntryHeader>(sql`
      select ${ENTRY_COLUMNS} from journal_entries e where ${where}
      order by ${order} limit ${input.pageSize} offset ${offset}
    `)
    const [counted] = (
      await tx.execute<{ n: number }>(
        sql`select count(*)::int as n from journal_entries e where ${where}`,
      )
    ).rows
    const counts = await chipCounts(tx, ctx, company.id, period)
    const items = await journalRows(tx, ctx.organizationId, page.rows)
    return {
      items,
      page: input.page,
      pageSize: input.pageSize,
      total: counted?.n ?? 0,
      books: await booksStatus(tx, ctx.organizationId, company),
      counts,
      notAReference: search.kind === 'invalid',
    }
  })
}
