import { CSV_BOM } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { approvedJournalRequest } from '@/test/approved-request'
import { withRollback } from '@/test/db'
import { createCustomRole, createMember } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { cr, dr, writeEntry } from '../ledger.test-world'
import { type RawViewsWorld, rawViewsWorld } from './views.test-world'

// Attacks on the CSV exports: formula injection through every free-text column, the cap's last
// allowed size with the running balance carried between the export's internal runs, the foreign
// balance column, the rate limit and two-step on the account ledger.

const TIMEOUT = { timeout: 300_000 }
const PERIOD = { from: '2026-12-01', to: '2026-12-31' }

const rowsOf = async (file: File) =>
  (await file.text()).replace(CSV_BOM, '').trimEnd().split('\r\n')

/** `count` two-line entries over `days` days, ₦1,000 (or £1) in each, guards off. */
async function bulk(
  tx: DbOrTx,
  w: RawViewsWorld,
  o: { account: string; count: number; days: number; gbp?: boolean },
) {
  const equity = await w.accountId('3200')
  const currency = o.gbp ? 'GBP' : 'NGN'
  const bank = o.gbp ? w.gbp : null
  const rate = o.gbp ? '1000.000000' : null
  // Inserting 50,000 entries can pass the pool's 30 s statement timeout on a busy runner.
  await tx.execute(sql`set local statement_timeout = 0`)
  await tx.execute(sql`set local session_replication_role = replica`)
  await tx.execute(sql`
    with e as (
      insert into journal_entries (organization_id, entity_id, number, entry_date,
        source_type, source_id, event, description, line_count, approval_request_id)
      select ${w.org.id}, ${w.victoria.id}, n, date '2026-12-01' + (n % ${o.days}::int),
        'manual_journal', uuidv7(), 'posted', 'Bulk', 2,
        ${await approvedJournalRequest(tx, w.org.id)}::uuid
      from generate_series(1, ${o.count}::int) n
      returning id, entry_date
    )
    insert into journal_lines (organization_id, entity_id, entry_id, entry_date, position,
      account_id, debit, credit, currency, currency_amount, fx_rate, fx_rate_source,
      fx_rate_date, collection_account_id)
    select ${w.org.id}, ${w.victoria.id}, e.id, e.entry_date, p,
      case when p = 1 then ${o.account}::uuid else ${equity}::uuid end,
      case when p = 1 then 1000 else 0 end, case when p = 1 then 0 else 1000 end,
      case when p = 1 then ${currency} else 'NGN' end,
      case when p = 2 then -1000 when ${currency} = 'GBP' then 1 else 1000 end,
      case when p = 1 then ${rate}::numeric end,
      case when p = 1 and ${rate}::numeric is not null then 'cbn_official'::fx_rate_source end,
      case when p = 1 and ${rate}::numeric is not null then e.entry_date end,
      case when p = 1 then ${bank}::uuid end
    from e, generate_series(1, 2) p
  `)
  await tx.execute(sql`set local session_replication_role = origin`)
  // Without statistics for these uncommitted rows Postgres expects one line for this organization,
  // so any index on organization_id looks as good as the one on (organization_id, id): joining
  // lines to entries then reads every entry once per line, and the export never seems to end.
  // Which index wins depends on what other test files left behind, hence only in full runs.
  await tx.execute(sql`analyze journal_entries`)
  await tx.execute(sql`analyze journal_lines`)
  // A badly planned read should fail here, not hold its transaction open while others wait.
  await tx.execute(sql`set local statement_timeout = '60s'`)
}

const exportLedger = (tx: DbOrTx, w: RawViewsWorld, accountId: string) =>
  clientAs(tx, w.org.owner).client.accounting.ledger.export({
    entityId: w.victoria.id,
    accountId,
    ...PERIOD,
  })

describe('ledger export attacks', TIMEOUT, () => {
  it('defuses formulas in company, account and memo cells of both files', () =>
    withRollback(async (tx) => {
      const w = await rawViewsWorld(tx)
      const prepay = await w.accountId('1240')
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        lines: [
          dr(prepay, '1.00', { memo: '@SUM(1+1)' }),
          cr(await w.accountId('3200'), '1.00', { memo: '+2349012345678' }),
        ],
      })
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update entities set name = '=cmd|calc' where id = ${w.victoria.id}`)
      await tx.execute(sql`update ledger_accounts set name = '-2+3,"x"' where id = ${prepay}`)
      await tx.execute(sql`update ledger_accounts set name = '=HYPERLINK("u")'
        where organization_id = ${w.org.id} and code = '3200'`)
      await tx.execute(sql`set local session_replication_role = origin`)
      const ledger = await rowsOf(await exportLedger(tx, w, prepay))
      const tb = await rowsOf(
        await clientAs(tx, w.org.owner).client.accounting.trialBalance.export({
          entityId: w.victoria.id,
          asAt: '2026-12-31',
        }),
      )
      expect(ledger[0]).toBe(`"Company","'=cmd|calc"`)
      expect(ledger.at(-1)).toContain(`"'@SUM(1+1)",1.00`)
      expect(tb[0]).toBe(`"Company","'=cmd|calc"`)
      expect(tb.join('\n')).toContain(`"1240","'-2+3,""x""","asset"`)
      expect(tb.join('\n')).toContain(`"3200","'=HYPERLINK(""u"")","equity"`)
    }))

  it('exports exactly 50,000 lines, the balance carried through every run', () =>
    withRollback(async (tx) => {
      const w = await rawViewsWorld(tx)
      const prepay = await w.accountId('1240')
      await bulk(tx, w, { account: prepay, count: 50_000, days: 28 })
      const rows = await rowsOf(await exportLedger(tx, w, prepay))
      const lines = rows.slice(11)
      expect(lines).toHaveLength(50_000)
      expect(rows[8]).toBe('"Closing balance",50000000.00')
      // Every line adds ₦1,000 to the one before it.
      const wrong = lines.findIndex((l, i) => !l.endsWith(`,${(i + 1) * 1000}.00`))
      expect(wrong).toBe(-1)
    }))

  it('carries a foreign account’s own balance between runs', () =>
    withRollback(async (tx) => {
      const w = await rawViewsWorld(tx)
      await bulk(tx, w, { account: w.gbpChild, count: 6_000, days: 8, gbp: true })
      const rows = await rowsOf(await exportLedger(tx, w, w.gbpChild))
      expect(rows[6]).toBe(
        '"Amounts","Naira at booked rates, adjusted at each revaluation; GBP beside"',
      )
      expect(rows[10]?.endsWith('"Balance","Balance (GBP)"')).toBe(true)
      const lines = rows.slice(11)
      expect(lines).toHaveLength(6_000)
      const wrong = lines.findIndex((l, i) => !l.endsWith(`,${(i + 1) * 1000}.00,${i + 1}.00`))
      expect(wrong).toBe(-1)
    }))

  it('allows ten exports a minute across both files, then asks to wait', () =>
    withRollback(async (tx) => {
      const w = await rawViewsWorld(tx)
      const prepay = await w.accountId('1240')
      const c = clientAs(tx, w.org.owner, { rateLimit: true }).client.accounting
      const tb = { entityId: w.victoria.id, asAt: '2026-12-31' }
      const ledger = { entityId: w.victoria.id, accountId: prepay, ...PERIOD }
      for (let i = 0; i < 5; i++) {
        await c.trialBalance.export(tb)
        await c.ledger.export(ledger)
      }
      await expect(c.trialBalance.export(tb)).rejects.toMatchObject({ code: 'TOO_MANY_REQUESTS' })
      await expect(c.ledger.export(ledger)).rejects.toMatchObject({ code: 'TOO_MANY_REQUESTS' })
    }))

  it('needs two-step for the account ledger file, and writes no audit event when refused', () =>
    withRollback(async (tx) => {
      const w = await rawViewsWorld(tx)
      const role = await createCustomRole(tx, w.org, {
        name: 'Ledger exporter',
        permissions: { accounting: ['view', 'export'] },
        requiresTwoStep: true,
      })
      const member = await createMember(tx, w.org, { role: 'sales', roleId: role.id })
      await expect(
        clientAs(tx, member.user).client.accounting.ledger.export({
          entityId: w.victoria.id,
          accountId: w.wemaChild,
          ...PERIOD,
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', data: { reason: 'two_step_setup_required' } })
      const events = await tx.execute(sql`select 1 from audit_events
        where organization_id = ${w.org.id} and action = 'finance.account_ledger.exported'`)
      expect(events.rows).toEqual([])
    }))
})
