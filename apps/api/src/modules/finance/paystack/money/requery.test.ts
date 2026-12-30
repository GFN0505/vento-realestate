import { addDays } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { paystackFailure, paystackOk, scriptedGateway } from '@/integrations/paystack/scripted'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { contextFor } from '@/test/factories'
import { type MoneyWorld, moneyWorld } from './money.test-world'
import { requery } from './requery'

// Finance slice 12 PR 2 (plan §6 `paystack.requery`, §9 "Requery"): Check for a missed transfer.
// The buyer's stored events are settled first (found: no call to Paystack); else Paystack is
// asked to requery the buyer's own account for the day, at most once every 10 minutes per account
// (too soon names the time); Paystack down keeps the time, so it isn't hammered; the audit row
// never holds the account number.

const T = { timeout: 120_000 }

async function call(
  w: MoneyWorld & { tx: DbOrTx },
  transport = scriptedGateway({
    requeryDedicatedAccount: [paystackOk({ queued: true as const })],
  }),
  saleId = w.adaezeSale,
  paidOn = TODAY,
) {
  const ctx = await contextFor(w.tx, w.tunde.user, w.org, w.storage)
  return {
    transport,
    out: await requery(
      ctx,
      { transport, liveKeys: false, mailer: w.mailer, storage: w.storage, today: TODAY },
      { subscriptionId: saleId, paidOn },
    ).then(
      (v) => ({ ok: true as const, v }),
      (e: { code?: string; message?: string; data?: { reason?: string; retryAt?: string } }) => ({
        ok: false as const,
        e,
      }),
    ),
  }
}

const world = async (tx: DbOrTx) => ({ ...(await moneyWorld(tx)), tx })

async function requeriedAt(w: MoneyWorld & { tx: DbOrTx }, id: string) {
  const r = await w.tx.execute<{ at: string | null }>(sql`select requeried_at::text as at
    from virtual_accounts
    where organization_id = ${w.org.id} and id = ${id}`)
  return r.rows[0]?.at ?? null
}

describe('Check for a missed transfer', T, () => {
  it("asks Paystack for the buyer's own account and day, then waits 10 minutes", () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const first = await call(w)
      expect(first.out).toEqual({ ok: true, v: { status: 'asked' } })
      const asked = first.transport.calls.filter((c) => c.method === 'requeryDedicatedAccount')
      expect(asked).toHaveLength(1)
      expect(asked[0]?.args[0]).toMatchObject({
        accountNumber: w.adaezeVa.accountNumber,
        date: TODAY,
      })
      expect(await requeriedAt(w, w.adaezeVa.id)).not.toBeNull()
      const again = await call(w)
      expect(again.out).toMatchObject({
        ok: false,
        e: { code: 'CONFLICT', data: { reason: 'requery_too_soon' } },
      })
      if (again.out.ok) return
      expect(again.out.e.message).toMatch(/\d{2}:\d{2}/)
      expect(again.out.e.data?.retryAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
      expect(again.transport.calls).toHaveLength(0)
    }))

  it('settles a stored event of the buyer first: found, Paystack never asked', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const v = w.transfer('150000.00')
      await w.store(v)
      const transport = w.answerBy(v)
      const ctx = await contextFor(tx, w.tunde.user, w.org, w.storage)
      const out = await requery(
        ctx,
        { transport, liveKeys: false, mailer: w.mailer, storage: w.storage, today: TODAY },
        { subscriptionId: w.adaezeSale, paidOn: TODAY },
      )
      expect(out.status).toBe('found')
      if (out.status !== 'found') return
      expect(out.receipts).toHaveLength(1)
      expect(out.receipts[0]?.number).toMatch(/^RCT-\d{4}$/)
      expect(await requeriedAt(w, w.adaezeVa.id)).toBeNull()
    }))

  it("another buyer's stored event is left for the sweep", () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const v = w.transfer('150000.00', {
        to: { customerCode: 'CUS_someone', accountNumber: '9900000001' },
      })
      const id = await w.store(v)
      const first = await call(w)
      expect(first.out).toEqual({ ok: true, v: { status: 'asked' } })
      const r = await tx.execute<{ status: string }>(sql`select status::text as status
        from provider_events where id = ${id}`)
      expect(r.rows[0]?.status).toBe('received')
    }))

  it('Paystack down: unavailable, and the 10 minutes still run', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const down = scriptedGateway({
        requeryDedicatedAccount: [paystackFailure('unavailable', 503)],
      })
      const first = await call(w, down)
      expect(first.out).toMatchObject({ ok: false, e: { code: 'SERVICE_UNAVAILABLE' } })
      expect(await requeriedAt(w, w.adaezeVa.id)).not.toBeNull()
      expect((await call(w)).out).toMatchObject({ ok: false, e: { code: 'CONFLICT' } })
    }))

  it('a buyer without their own account is told so; no call', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const chidiSale = await w.sell('A-03', w.chidi.id)
      const { out, transport } = await call(w, undefined, chidiSale)
      expect(out).toMatchObject({
        ok: false,
        e: { code: 'CONFLICT', data: { reason: 'no_virtual_account' } },
      })
      expect(transport.calls).toHaveLength(0)
    }))

  it('refuses a day in the future or before the sale', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const future = await call(w, undefined, w.adaezeSale, addDays(TODAY, 1))
      expect(future.out).toMatchObject({ ok: false, e: { data: { reason: 'date_in_future' } } })
      const before = await call(w, undefined, w.adaezeSale, addDays(TODAY, -400))
      expect(before.out).toMatchObject({ ok: false, e: { data: { reason: 'date_before_sale' } } })
    }))

  it('audits who asked, for which sale and day, never the account number', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await call(w)
      const r = await tx.execute<{ metadata: unknown; action: string }>(sql`
        select action, metadata from audit_events
        where organization_id = ${w.org.id} and action = 'finance.paystack.requeried'`)
      expect(r.rows).toHaveLength(1)
      expect(r.rows[0]?.metadata).toMatchObject({ subscriptionId: w.adaezeSale, paidOn: TODAY })
      expect(JSON.stringify(r.rows)).not.toContain(w.adaezeVa.accountNumber)
    }))
})
