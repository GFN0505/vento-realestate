import { gzipSync } from 'node:zlib'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { logger } from '@/lib/logger'
import { approvedJournalRequest } from '@/test/approved-request'
import { withRollback } from '@/test/db'
import { contextFor } from '@/test/factories'
import { entryLinesPage, getEntry } from './entry'
import { listJournals } from './journals'
import { journalWalkWorld } from './views.test-world'

// The journals and entry budgets (Finance slice 4 plan §5, §9 "Performance"): at 200,000 entries
// in the company, a page of 50 within 200 ms at p95 and 50 KB gzip, first, middle and last pages
// and a search; an entry and its lines within 100 ms, including the 10,000-line opening entry.
// Timed on demand, as the other perf suites:
// `PERF=1 pnpm --filter @vento/api exec vitest run journals.perf`.

const RUNS = 20
const ENTRIES = 200_000
const OPENING_LINES = 10_000

const p95 = (times: number[]) =>
  [...times].sort((a, b) => a - b)[Math.ceil(times.length * 0.95) - 1] ?? Number.POSITIVE_INFINITY

async function timed(fn: () => Promise<unknown>) {
  const times: number[] = []
  for (let i = 0; i < RUNS; i++) {
    const started = performance.now()
    await fn()
    times.push(performance.now() - started)
  }
  return p95(times)
}

/**
 * 200,000 two-line entries over a year and one 10,000-line entry, written in bulk with the
 * guards off (they check each entry at commit; the reads don't depend on them). Test DB only.
 */
async function fill(tx: DbOrTx, org: string, entity: string, dr: string, cr: string) {
  await tx.execute(sql`set local session_replication_role = replica`)
  await tx.execute(sql`
    insert into journal_entries (organization_id, entity_id, number, entry_date, source_type,
      source_id, event, description, posted_by_user_id, line_count, approval_request_id)
    select ${org}, ${entity}, n + 1, date '2026-01-01' + (n * 365 / ${ENTRIES}),
      (array['receipt', 'grn', 'refund', 'manual_journal', 'refund_payment'])[1 + n % 5]::ledger_source,
      uuidv7(), (array['recorded', 'received', 'due', 'posted', 'paid'])[1 + n % 5]::ledger_event,
      'Bulk entry ' || n, null, 2,
      case when n % 5 = 3 then ${await approvedJournalRequest(tx, org)}::uuid end
    from generate_series(1, ${ENTRIES}) n
  `)
  await tx.execute(sql`
    insert into journal_lines (organization_id, entity_id, entry_id, entry_date, position,
      account_id, debit, credit, currency, currency_amount)
    select e.organization_id, e.entity_id, e.id, e.entry_date, p,
      case when p = 1 then ${dr}::uuid else ${cr}::uuid end,
      case when p = 1 then 1000 else 0 end, case when p = 1 then 0 else 1000 end,
      'NGN', case when p = 1 then 1000 else -1000 end
    from journal_entries e, generate_series(1, 2) p
    where e.organization_id = ${org} and e.entity_id = ${entity} and e.number > 1
  `)
  const big = await tx.execute<{ id: string }>(sql`
    insert into journal_entries (organization_id, entity_id, number, entry_date, source_type,
      source_id, event, description, line_count)
    values (${org}, ${entity}, ${ENTRIES + 2}, '2025-12-31', 'opening_balance', uuidv7(),
      'posted', 'Opening balances', ${OPENING_LINES})
    returning id
  `)
  const id = big.rows[0]?.id ?? ''
  await tx.execute(sql`
    insert into journal_lines (organization_id, entity_id, entry_id, entry_date, position,
      account_id, debit, credit, currency, currency_amount, memo)
    select ${org}, ${entity}, ${id}, '2025-12-31', p,
      case when p % 2 = 1 then ${dr}::uuid else ${cr}::uuid end,
      case when p % 2 = 1 then 250 else 0 end, case when p % 2 = 1 then 0 else 250 end,
      'NGN', case when p % 2 = 1 then 250 else -250 end, 'Line ' || p
    from generate_series(1, ${OPENING_LINES}) p
  `)
  await tx.execute(sql`set local session_replication_role = origin`)
  await tx.execute(sql`analyze journal_entries`)
  await tx.execute(sql`analyze journal_lines`)
  return id
}

describe.skipIf(process.env.PERF !== '1')('journals at 200,000 entries', () => {
  it('lists, finds and opens entries within budget', { timeout: 600_000 }, () =>
    withRollback(async (tx) => {
      const w = await journalWalkWorld(tx)
      const opening = await fill(
        tx,
        w.org.id,
        w.victoria.id,
        await w.accountId('1240'),
        await w.accountId('3200'),
      )
      const ctx = await contextFor(tx, w.org.owner, w.org)
      const base = { entityId: w.victoria.id, page: 1, pageSize: 50, sort: 'date' as const }
      const first = await listJournals(ctx, base)
      expect(first.total).toBe(ENTRIES + 2)
      const gzip = gzipSync(JSON.stringify(first)).byteLength
      const raw = Buffer.byteLength(JSON.stringify(first))
      const middle = Math.floor(first.total / 100)
      const ms = {
        first: await timed(() => listJournals(ctx, base)),
        middle: await timed(() => listJournals(ctx, { ...base, page: middle })),
        posted: await timed(() => listJournals(ctx, { ...base, sort: 'posted' })),
        chip: await timed(() => listJournals(ctx, { ...base, source: 'goods' })),
        // Two source types behind one chip (refund, refund_payment).
        refunds: await timed(() => listJournals(ctx, { ...base, source: 'refunds' })),
        search: await timed(() => listJournals(ctx, { ...base, q: 'JE-0150000' })),
        entry: await timed(() => getEntry(ctx, opening)),
        linesFirst: await timed(() => entryLinesPage(ctx, { id: opening, page: 1, pageSize: 100 })),
        linesLast: await timed(() =>
          entryLinesPage(ctx, { id: opening, page: OPENING_LINES / 100, pageSize: 100 }),
        ),
      }
      logger.info('journals perf p95 ms', {
        ...Object.fromEntries(Object.entries(ms).map(([k, v]) => [k, Math.round(v)])),
        rawKb: Math.round(raw / 1024),
        gzipKb: Math.round(gzip / 1024),
      })
      for (const key of ['first', 'middle', 'posted', 'chip', 'refunds', 'search'] as const) {
        expect(ms[key], key).toBeLessThan(200)
      }
      for (const key of ['entry', 'linesFirst', 'linesLast'] as const) {
        expect(ms[key], key).toBeLessThan(100)
      }
      expect(gzip).toBeLessThan(50 * 1024)
      expect(raw).toBeLessThan(50 * 1024)
    }),
  )
})
