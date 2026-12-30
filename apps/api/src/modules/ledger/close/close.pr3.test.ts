import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { approvalRequests } from '@/db/schema'
import { withRollback } from '@/test/db'
import { approve } from '../manual/manual.test-world'
import { reopenPlugin } from './approvals'
import { closeChecklistOf } from './checklist-read'
import { closeWorld, DEC, lockAs, reopenAs, TODAY } from './close.test-world'
import { closeCompany, REOPEN_ACTION } from './status'

// What the Month locking page reads (Finance slice 6 PR 3): the reopen approval lists only the
// lock in force, each ledger link names its account, and history times stay UTC (the page shows
// them in Lagos time; the API's own words use the Lagos day).

const T = { timeout: 90_000 }

async function pendingReopen(tx: Parameters<typeof closeWorld>[0], orgId: string) {
  const [row] = await tx
    .select()
    .from(approvalRequests)
    .where(
      and(
        eq(approvalRequests.organizationId, orgId),
        eq(approvalRequests.actionKey, REOPEN_ACTION),
        eq(approvalRequests.status, 'pending'),
      ),
    )
  if (!row) throw new Error('no reopen request')
  return row
}

describe('the reopen approval’s locks', T, () => {
  it('lists only the lock in force after a lock, a reopen and a lock again', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      await lockAs(w.ctx.aisha, w, DEC)
      await reopenAs(w.ctx.aisha, w, '2026-12-01', DEC)
      await approve(w.ctx.owner, (await pendingReopen(tx, w.org.id)).id)
      await lockAs(w.ctx.musa, w, DEC, { reason: undefined })
      await reopenAs(w.ctx.aisha, w, '2026-12-01', DEC)
      const request = await pendingReopen(tx, w.org.id)
      const described = await reopenPlugin.describe(
        tx,
        w.ctx.owner,
        reopenPlugin.payload.parse(request.payload),
      )
      const locks = described.summary.changes.filter((c) => c.field === 'December 2026')
      expect(locks).toEqual([
        {
          field: 'December 2026',
          before: null,
          after: expect.stringMatching(/^Locked \d+ \w+ \d{4} by Musa /),
        },
      ])
    }))

  it('names the Lagos day the lock was made, and history keeps the UTC time', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      await lockAs(w.ctx.aisha, w, DEC)
      // 23:30 UTC on 4 January is 00:30 on 5 January in Lagos.
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update period_locks set created_at = '2027-01-04T23:30:00Z'
        where organization_id = ${w.org.id}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      const company = await closeCompany(w.ctx.aisha, { entityId: w.victoria.id }, TODAY)
      expect(company.history[0]?.at).toBe('2027-01-04T23:30:00.000Z')
      await reopenAs(w.ctx.aisha, w, '2026-12-01', DEC)
      const request = await pendingReopen(tx, w.org.id)
      const described = await reopenPlugin.describe(
        tx,
        w.ctx.owner,
        reopenPlugin.payload.parse(request.payload),
      )
      expect(described.summary.changes.find((c) => c.field === 'December 2026')?.after).toMatch(
        /^Locked 5 Jan 2027 by Aisha Bello/,
      )
    }))
})

describe('the checklist’s links', T, () => {
  it('names each ledger’s account code and name; rows with no sale carry none', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      const list = await closeChecklistOf(w.ctx.aisha, { entityId: w.victoria.id, through: DEC })
      const links = Object.fromEntries(
        list.items.map((i) => [
          i.key,
          i.link?.kind === 'account_ledger' ? i.link.accountCode : (i.link?.kind ?? null),
        ]),
      )
      expect(links).toEqual({
        aml_holds: 'held_receipts',
        suspense: '2290',
        buyer_money: '2200',
        refunds_payable: '2220',
        goods_not_billed: '2120',
        construction_cost: '1420',
        // Slice 8's two: Bills for the company; goods over 60 days, none here, has no link.
        trade_payables: 'bills',
        wht_payable: '2310',
        wht_to_remit: 'taxes',
        goods_unbilled: null,
        opening_equity: '3200',
        between_companies: 'between_companies',
        revaluation: 'revaluation',
      })
      const suspense = list.items.find((i) => i.key === 'suspense')?.link
      expect(suspense?.kind === 'account_ledger' && suspense.accountName).toEqual(
        expect.any(String),
      )
    }))
})
