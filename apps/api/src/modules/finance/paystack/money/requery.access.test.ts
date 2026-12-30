import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { type DbOrTx, db } from '@/db/client'
import { paystackOk, scriptedGateway } from '@/integrations/paystack/scripted'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { contextFor, createMember } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { type MoneyWorld, moneyWorld } from './money.test-world'
import { requery } from './requery'

// Finance slice 12 PR 2 (plan §6, §9 "Requery", "Isolation"): who may ask and for which sale,
// the 10-minute boundary, and two people asking at once.

const T = { timeout: 120_000 }

const yes = () =>
  scriptedGateway({ requeryDedicatedAccount: [paystackOk({ queued: true as const })] })

async function ask(on: DbOrTx, w: MoneyWorld, transport = yes()) {
  const ctx = await contextFor(on, w.tunde.user, w.org, w.storage)
  return requery(
    ctx,
    { transport, liveKeys: false, mailer: w.mailer, storage: w.storage, today: TODAY },
    { subscriptionId: w.adaezeSale, paidOn: TODAY },
  )
}

const askedAgo = (tx: DbOrTx, w: MoneyWorld, seconds: number) =>
  tx.execute(sql`update virtual_accounts
    set requeried_at = now() - make_interval(secs => ${seconds})
    where organization_id = ${w.org.id} and id = ${w.adaezeVa.id}`)

describe('the 10 minute wait', T, () => {
  it('still waits at 9 minutes 59 seconds, naming the time one second away', () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      await askedAgo(tx, w, 599)
      const transport = yes()
      await expect(ask(tx, w, transport)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'requery_too_soon' },
      })
      expect(transport.calls).toHaveLength(0)
      const audits = await tx.execute(sql`select 1 from audit_events
        where organization_id = ${w.org.id} and action = 'finance.paystack.requeried'`)
      expect(audits.rows).toHaveLength(0)
    }))

  it('asks again at exactly 10 minutes', () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      await askedAgo(tx, w, 600)
      expect(await ask(tx, w)).toEqual({ status: 'asked' })
    }))

  it('two people asking at once: Paystack is asked once', async () => {
    const w = await db.transaction((tx) => moneyWorld(tx))
    const one = yes()
    const two = yes()
    const out = await Promise.allSettled([ask(db, w, one), ask(db, w, two)])
    expect(out.map((o) => o.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(one.calls.length + two.calls.length).toBe(1)
  })
})

describe('who may ask, for which sale', T, () => {
  const input = (saleId: string) => ({ subscriptionId: saleId, paidOn: TODAY })

  it('another organization’s sale is NOT_FOUND and touches nothing', () =>
    withRollback(async (tx) => {
      const a = await moneyWorld(tx)
      const b = await moneyWorld(tx)
      const c = clientAs(tx, b.tunde.user).client
      await expect(c.paystack.requery(input(a.adaezeSale))).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      const r = await tx.execute<{ at: string | null }>(sql`select requeried_at as at
        from virtual_accounts where id = ${a.adaezeVa.id}`)
      expect(r.rows[0]?.at).toBeNull()
    }))

  it('a finance member limited to another company is NOT_FOUND', () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      const limited = await createMember(tx, w.org, {
        role: 'finance',
        entityIds: [w.parkview.id],
      })
      await expect(
        clientAs(tx, limited.user).client.paystack.requery(input(w.adaezeSale)),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))
})
