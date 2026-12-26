import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { logger } from '@/lib/logger'
import { approvedJournalRequest } from '@/test/approved-request'
import { withRollback } from '@/test/db'
import { startBooks } from '@/test/factories'
import { DAY, START } from '../ledger.test-world'
import { manualWorld } from '../manual/manual.test-world'
import { betweenCompanies, netsQuery } from './between'

// Between companies' budget (Finance slice 5 plan §5, §9): p95 within 200 ms at 1,000,000 lines
// in the organization, 2,000 of them on the intercompany accounts, and the nets query on an
// index (EXPLAIN: the partial counterparty index or the account-and-date one, never a sequential
// scan of journal_lines). No new index was needed. Timed on demand, as the
// other perf suites: `PERF=1 pnpm --filter @vento/api exec vitest run between.perf`.

const RUNS = 20
const ENTRIES = 500_000
const INTERCOMPANY = 1_000

const p95 = (times: number[]) =>
  [...times].sort((a, b) => a - b)[Math.ceil(times.length * 0.95) - 1] ?? Number.POSITIVE_INFINITY

type Ids = { org: string; victoria: string; parkview: string; other: string[]; ic: string }

/**
 * 500,000 two-line entries split between the two companies on ordinary accounts, then 1,000
 * intercompany entries in each, written in bulk with the guards off (the read doesn't depend on
 * them). Test DB only.
 */
async function fill(tx: DbOrTx, ids: Ids) {
  const request = await approvedJournalRequest(tx, ids.org)
  await tx.execute(sql`set local session_replication_role = replica`)
  await tx.execute(sql`
    insert into journal_entries (organization_id, entity_id, number, entry_date, source_type,
      source_id, event, description, line_count, approval_request_id)
    select ${ids.org}, case when n % 2 = 0 then ${ids.victoria}::uuid else ${ids.parkview}::uuid end,
      n + 1000, date '2026-12-01' + (n % 15), 'manual_journal', uuidv7(), 'posted',
      'Bulk entry ' || n, 2, ${request}::uuid
    from generate_series(1, ${ENTRIES + INTERCOMPANY * 2}) n
  `)
  await tx.execute(sql`
    insert into journal_lines (organization_id, entity_id, entry_id, entry_date, position,
      account_id, debit, credit, currency, currency_amount, counterparty_entity_id)
    select e.organization_id, e.entity_id, e.id, e.entry_date, p,
      case
        when p = 1 and e.number > ${ENTRIES + 1000} then ${ids.ic}::uuid
        when p = 1 then ${ids.other[0]}::uuid
        else ${ids.other[1]}::uuid
      end,
      case when p = 1 then 1000 else 0 end, case when p = 1 then 0 else 1000 end,
      'NGN', case when p = 1 then 1000 else -1000 end,
      case when p = 1 and e.number > ${ENTRIES + 1000} then
        case when e.entity_id = ${ids.victoria}::uuid then ${ids.parkview}::uuid
          else ${ids.victoria}::uuid end
      end
    from journal_entries e, generate_series(1, 2) p
    where e.organization_id = ${ids.org} and e.number >= 1000
  `)
  await tx.execute(sql`set local session_replication_role = origin`)
  await tx.execute(sql`analyze journal_entries`)
  await tx.execute(sql`analyze journal_lines`)
}

describe.skipIf(process.env.PERF !== '1')('Between companies at 1,000,000 lines', () => {
  it('answers within budget on an index', { timeout: 600_000 }, () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      await startBooks(tx, w.org, w.parkview.id, { startOn: START })
      const ids: Ids = {
        org: w.org.id,
        victoria: w.victoria.id,
        parkview: w.parkview.id,
        other: [await w.accountId('1240'), await w.accountId('3200')],
        ic: await w.accountId('1710'),
      }
      await fill(tx, ids)
      const count = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from journal_lines where organization_id = ${w.org.id}`)
      expect(count.rows[0]?.n).toBeGreaterThanOrEqual(1_000_000)
      const input = { asAt: DAY }
      const first = await betweenCompanies(w.ctx.owner, input)
      expect(first.pairs).toHaveLength(1)
      const times: number[] = []
      for (let i = 0; i < RUNS; i++) {
        const started = performance.now()
        await betweenCompanies(w.ctx.owner, input)
        times.push(performance.now() - started)
      }
      const accounts = await tx.execute<{ id: string }>(sql`
        select id from ledger_accounts where organization_id = ${w.org.id}
          and subtype::text in ('intercompany_receivable', 'intercompany_payable')`)
      const query = netsQuery(
        w.org.id,
        [w.victoria.id, w.parkview.id],
        accounts.rows.map((r) => r.id),
        DAY,
      )
      const plan = await tx.execute<{ 'QUERY PLAN': string }>(sql`explain ${query}`)
      const text = plan.rows.map((r) => r['QUERY PLAN']).join('\n')
      const ms = Math.round(p95(times))
      logger.info('between companies perf', { p95Ms: ms, plan: text })
      expect(text).not.toMatch(/Seq Scan on journal_lines/)
      // Either index is a narrow range: the partial counterparty index holds only lines naming
      // a company, which is to say intercompany lines.
      expect(text).toMatch(/journal_lines_(account_date|counterparty)_idx/)
      expect(ms).toBeLessThan(200)
    }),
  )
})
