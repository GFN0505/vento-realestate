import { gzipSync } from 'node:zlib'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { logger } from '@/lib/logger'
import { withRollback } from '@/test/db'
import {
  contextFor,
  createEntity,
  createOrganization,
  ledgerReady,
  startBooks,
} from '@/test/factories'
import { listChart } from './chart-read'
import { bankAccount, cr, DAY, dr, START, writeEntry } from './ledger.test-world'

// The chart budget (Finance slice 2 plan §7, §9 "Performance"): at 300 accounts × 10 companies,
// `chart.list` (100 a page, the shared cap) within 200 ms at p95 and 50 KB; the first
// ledger setup within 500 ms and a no-op one within 5 ms. Timed on demand, as the other perf
// suites: `PERF=1 pnpm --filter @vento/api exec vitest run chart.perf`.

const RUNS = 20
const COMPANIES = 10
const ACCOUNTS = 300

const p95 = (times: number[]) =>
  [...times].sort((a, b) => a - b)[Math.ceil(times.length * 0.95) - 1] ?? Number.POSITIVE_INFINITY

async function timed(runs: number, fn: () => Promise<unknown>) {
  const times: number[] = []
  for (let i = 0; i < runs; i++) {
    const started = performance.now()
    await fn()
    times.push(performance.now() - started)
  }
  return p95(times)
}

/** Custom costs 6001… until the chart has `ACCOUNTS`, each on in every company. */
async function fillChart(tx: DbOrTx, organizationId: string) {
  await tx.execute(sql`
    with made as (
      insert into ledger_accounts (organization_id, code, name, class, subtype)
      select ${organizationId}, (6000 + n)::text, 'Cost line ' || n, 'expense', 'operating_expense'
      from generate_series(1, 999) n
      where not exists (select 1 from ledger_accounts a
        where a.organization_id = ${organizationId} and a.code = (6000 + n)::text)
      limit greatest(0, ${ACCOUNTS} - (select count(*) from ledger_accounts
        where organization_id = ${organizationId}))
      returning id
    )
    insert into ledger_account_companies (organization_id, entity_id, account_id)
    select ${organizationId}, e.id, made.id from made
    join entities e on e.organization_id = ${organizationId}
  `)
}

describe.skipIf(process.env.PERF !== '1')('the chart at 300 accounts × 10 companies', () => {
  it('lists within 200 ms at p95 and 50 KB gzip; sets up within budget', { timeout: 300_000 }, () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const companies = []
      for (let i = 0; i < COMPANIES; i++) {
        const e = await createEntity(tx, org, { name: `Company ${i + 1} Ltd` })
        await bankAccount(tx, org, e.id, { number: `01234567${String(i).padStart(2, '0')}` })
        companies.push(e)
      }
      const first = performance.now()
      await ledgerReady(tx, org)
      const setupMs = performance.now() - first
      await fillChart(tx, org.id)
      // Some exceptions to carry: 49 cost lines off in three companies.
      await tx.execute(sql`update ledger_account_companies c set switched_off_at = now(), switched_off_by_user_id = ${org.owner.id}
        from ledger_accounts a, (select id from entities where organization_id = ${org.id}
          order by name desc limit 3) e
        where c.organization_id = ${org.id} and a.organization_id = c.organization_id
          and a.id = c.account_id and c.entity_id = e.id
          and a.code between '6001' and '6050' and not a.from_template`)
      // The no-op run checks every company × account for a missing row: timed at full size.
      const noopMs = await timed(RUNS, () => ledgerReady(tx, org))
      const victoria = companies[0]
      if (!victoria) throw new Error('no company')
      await startBooks(tx, org, victoria.id, { startOn: START })
      const id = async (code: string) =>
        (
          await tx.execute<{ id: string }>(
            sql`select id from ledger_accounts where organization_id = ${org.id} and code = ${code}`,
          )
        ).rows[0]?.id ?? ''
      for (let n = 1; n <= 50; n++) {
        await writeEntry(tx, org, {
          entityId: victoria.id,
          entryDate: DAY,
          lines: [dr(await id(String(6000 + n)), '1000.00'), cr(await id('1240'), '1000.00')],
        })
      }
      const ctx = await contextFor(tx, org.owner, org)
      const input = { page: 1, pageSize: 100, show: 'all' as const }
      const seen: { id: string; off: string[] }[] = []
      for (let page = 1; page <= ACCOUNTS / 100; page++) {
        seen.push(...(await listChart(ctx, { ...input, page })).items)
      }
      expect(new Set(seen.map((a) => a.id)).size).toBe(ACCOUNTS)
      // 6001–6050 less 6010 Salaries (the template's, with a role).
      expect(seen.filter((a) => a.off.length === 3)).toHaveLength(49)
      // The heaviest page: the one carrying the switched-off rows.
      const out = await listChart(ctx, { ...input, page: 2 })
      const raw = Buffer.byteLength(JSON.stringify(out))
      const gzip = gzipSync(JSON.stringify(out)).byteLength
      const listMs = await timed(RUNS, () => listChart(ctx, { ...input, page: 2 }))
      const oneMs = await timed(RUNS, () => listChart(ctx, { ...input, entityId: victoria.id }))
      logger.info('chart perf', {
        setupMs: Math.round(setupMs),
        noopMs: Math.round(noopMs * 10) / 10,
        listMs: Math.round(listMs),
        oneCompanyMs: Math.round(oneMs),
        rawKb: Math.round(raw / 1024),
        gzipKb: Math.round(gzip / 1024),
      })
      expect(setupMs).toBeLessThan(500)
      expect(noopMs).toBeLessThan(5)
      expect(listMs).toBeLessThan(200)
      expect(oneMs).toBeLessThan(200)
      expect(gzip).toBeLessThan(50 * 1024)
    }),
  )
})
