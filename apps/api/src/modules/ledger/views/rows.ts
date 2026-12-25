import {
  type Currency,
  Decimal,
  type JournalRow,
  journalRef,
  type LedgerEvent,
  type LedgerSource,
} from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { sourceRefs } from './sources'

// Journal rows for a page of entries (Finance slice 4 plan §5 "Journals list"): the headers come
// from the caller's query; this adds, for the whole page at once, each entry's Σ debits, its
// foreign debits per currency, the first debit and credit account with "+N", its reversal links
// and its source. A fixed number of queries whatever the page holds (no N+1), each on
// `journal_lines_entry_idx` or `journal_lines_position_unique`.

/** The header columns every view selects (`e` is `journal_entries`). */
export const ENTRY_COLUMNS = sql`e.id, e.entity_id, e.number, e.entry_date::text as entry_date,
  e.posted_at, e.source_type::text as source_type, e.source_id, e.event::text as event,
  e.description, e.reverses_entry_id, e.posted_by_user_id, e.approval_request_id, e.line_count,
  e.reason`

export type EntryHeader = {
  id: string
  entity_id: string
  number: number
  entry_date: string
  posted_at: string | Date
  source_type: LedgerSource
  source_id: string
  event: LedgerEvent
  description: string
  reverses_entry_id: string | null
  posted_by_user_id: string | null
  approval_request_id: string | null
  line_count: number
  reason: string | null
}

type Side = { code: string; name: string; more: number }
type Facts = { total: string; debit: Side; credit: Side }

export const uuidList = (ids: readonly string[]): SQL =>
  sql.join(
    ids.map((v) => sql`${v}::uuid`),
    sql`, `,
  )

const toTotal = (v: string | null) => new Decimal(v ?? 0).toFixed(2)

/** Σ debits and the first account on each side ("+N" other accounts), per entry. */
async function sides(tx: DbOrTx, organizationId: string, ids: SQL): Promise<Map<string, Facts>> {
  const result = await tx.execute<{
    entry_id: string
    total: string
    dr_code: string
    dr_name: string
    dr_n: number
    cr_code: string
    cr_name: string
    cr_n: number
  }>(sql`
    with agg as (
      select l.entry_id, sum(l.debit)::text as total,
        min(l.position) filter (where l.debit > 0) as dr_pos,
        min(l.position) filter (where l.credit > 0) as cr_pos,
        (count(distinct l.account_id) filter (where l.debit > 0))::int as dr_n,
        (count(distinct l.account_id) filter (where l.credit > 0))::int as cr_n
      from journal_lines l
      where l.organization_id = ${organizationId} and l.entry_id in (${ids})
      group by l.entry_id
    )
    select agg.entry_id, agg.total, agg.dr_n, agg.cr_n, da.code as dr_code, da.name as dr_name,
      ca.code as cr_code, ca.name as cr_name
    from agg
    join journal_lines dl on dl.entry_id = agg.entry_id and dl.position = agg.dr_pos
    join ledger_accounts da on da.organization_id = dl.organization_id and da.id = dl.account_id
    join journal_lines cl on cl.entry_id = agg.entry_id and cl.position = agg.cr_pos
    join ledger_accounts ca on ca.organization_id = cl.organization_id and ca.id = cl.account_id
    where dl.organization_id = ${organizationId} and cl.organization_id = ${organizationId}
  `)
  return new Map(
    result.rows.map((r) => [
      r.entry_id,
      {
        total: toTotal(r.total),
        debit: { code: r.dr_code, name: r.dr_name, more: Math.max(0, r.dr_n - 1) },
        credit: { code: r.cr_code, name: r.cr_name, more: Math.max(0, r.cr_n - 1) },
      },
    ]),
  )
}

/** Foreign debits in their own money, per entry and currency (A–Z). */
async function foreign(tx: DbOrTx, organizationId: string, ids: SQL) {
  const result = await tx.execute<{ entry_id: string; currency: Currency; amount: string }>(sql`
    select l.entry_id, l.currency, sum(abs(l.currency_amount))::text as amount
    from journal_lines l
    where l.organization_id = ${organizationId} and l.entry_id in (${ids})
      and l.currency <> 'NGN' and l.debit > 0
    group by l.entry_id, l.currency
    order by l.entry_id, l.currency
  `)
  const out = new Map<string, { currency: Currency; amount: string }[]>()
  for (const r of result.rows) {
    const list = out.get(r.entry_id) ?? []
    list.push({ currency: r.currency, amount: toTotal(r.amount) })
    out.set(r.entry_id, list)
  }
  return out
}

type Link = { id: string; number: number; entry_date: string; reverses_entry_id: string | null }

/** The page's reversals (entries mirroring one of them) and the originals they mirror. */
async function reversalLinks(
  tx: DbOrTx,
  organizationId: string,
  ids: SQL,
  originals: readonly string[],
) {
  const result = await tx.execute<Link>(sql`
    select id, number, entry_date::text as entry_date, reverses_entry_id from journal_entries
    where organization_id = ${organizationId}
      and (reverses_entry_id in (${ids})
        ${originals.length ? sql`or id in (${uuidList(originals)})` : sql``})
  `)
  const reversedBy = new Map<string, Link>()
  const byId = new Map<string, Link>()
  for (const r of result.rows) {
    byId.set(r.id, r)
    if (r.reverses_entry_id) reversedBy.set(r.reverses_entry_id, r)
  }
  return { reversedBy, byId }
}

const NO_SIDE: Side = { code: '', name: '', more: 0 }

/** The journal rows for `headers`, in their order. */
export async function journalRows(
  tx: DbOrTx,
  organizationId: string,
  headers: readonly EntryHeader[],
): Promise<JournalRow[]> {
  if (headers.length === 0) return []
  const ids = uuidList(headers.map((h) => h.id))
  const originals = headers.flatMap((h) => (h.reverses_entry_id ? [h.reverses_entry_id] : []))
  const facts = await sides(tx, organizationId, ids)
  const foreigns = await foreign(tx, organizationId, ids)
  const links = await reversalLinks(tx, organizationId, ids, originals)
  const sources = await sourceRefs(
    tx,
    organizationId,
    headers.map((h) => ({
      entryId: h.id,
      sourceType: h.source_type,
      sourceId: h.source_id,
      event: h.event,
    })),
  )
  return headers.map((h) => {
    const f = facts.get(h.id)
    const by = links.reversedBy.get(h.id)
    const original = h.reverses_entry_id ? links.byId.get(h.reverses_entry_id) : undefined
    const source = sources.get(h.id)
    if (!source) throw new Error('ledger: no source for an entry')
    return {
      id: h.id,
      number: journalRef(h.number),
      entryDate: h.entry_date,
      postedAt: new Date(h.posted_at).toISOString(),
      description: h.description,
      source,
      totalNgn: f?.total ?? '0.00',
      foreign: foreigns.get(h.id) ?? [],
      debit: f?.debit ?? NO_SIDE,
      credit: f?.credit ?? NO_SIDE,
      reversedBy: by ? { id: by.id, number: journalRef(by.number), on: by.entry_date } : null,
      reverses: original
        ? { id: original.id, number: journalRef(original.number), on: original.entry_date }
        : null,
    }
  })
}
