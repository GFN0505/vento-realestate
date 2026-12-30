import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { withRollback } from '@/test/db'
import { discardPending } from './discard'
import {
  connected,
  connections,
  type PaystackWorld,
  paystackWorld,
  prepareAs,
  testKey,
} from './paystack.test-world'

// 0121's flow trigger, every status move tried in SQL (plan §3, §9 "Guards").

const T = { timeout: 60_000 }
const STATUSES = ['pending', 'live', 'replaced', 'disconnected', 'cancelled'] as const
type Status = (typeof STATUSES)[number]
const ALLOWED = new Set(['pending>live', 'pending>cancelled', 'live>replaced', 'live>disconnected'])
const ILLEGAL = STATUSES.flatMap((from) =>
  STATUSES.filter((to) => to !== from && !ALLOWED.has(`${from}>${to}`)).map(
    (to) => [from, to] as [Status, Status],
  ),
)

/** One row in each status, made by the services. */
async function everyStatus(tx: DbOrTx, w: PaystackWorld): Promise<Record<Status, string>> {
  const replaced = await connected(w)
  const live = await connected(w, { key: testKey('Live2') })
  const park = { entityId: w.parkview.id, account: w.access }
  const gone = await connected(w, { key: testKey('Park'), ...park })
  await tx.execute(sql`update paystack_connections set status = 'disconnected', ended_at = now()
    where id = ${gone.connectionId}`)
  const discarded = await prepareAs(w.ctx.aisha, w, { key: testKey('Drop'), ...park })
  await discardPending(w.ctx.aisha, discarded.pendingId)
  const pending = await prepareAs(w.ctx.aisha, w, { key: testKey('Wait'), ...park })
  return {
    replaced: replaced.connectionId,
    live: live.connectionId,
    disconnected: gone.connectionId,
    cancelled: discarded.pendingId,
    pending: pending.pendingId,
  }
}

async function detailOf(tx: DbOrTx, statement: ReturnType<typeof sql>) {
  try {
    await tx.transaction((sp) => sp.execute(statement))
  } catch (error) {
    const cause = (error as { cause?: { constraint?: string; detail?: string } }).cause
    return `${cause?.constraint}:${cause?.detail}`
  }
  return 'allowed'
}

describe('the Paystack status flow in SQL', T, () => {
  it('refuses all sixteen illegal moves', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const rows = await everyStatus(tx, w)
      expect(ILLEGAL).toHaveLength(16)
      for (const [from, to] of ILLEGAL) {
        const got = await detailOf(
          tx,
          sql`update paystack_connections set status = ${to}::paystack_connection_status,
            ended_at = coalesce(ended_at, now()) where id = ${rows[from]}`,
        )
        expect(got, `${from} → ${to}`).toBe('paystack_connections_flow:status')
      }
    }))

  it('freezes an ended connection’s settlement, flag, version and end', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const rows = await everyStatus(tx, w)
      for (const from of ['replaced', 'disconnected', 'cancelled'] as const) {
        for (const change of [
          sql`version = version + 1`,
          sql`flag = 'refusing', flagged_at = now()`,
          sql`ended_at = now() + interval '1 day'`,
          sql`dva_bank_name = 'Other'`,
        ]) {
          const got = await detailOf(
            tx,
            sql`update paystack_connections set ${change} where id = ${rows[from]}`,
          )
          expect(got, from).toBe('paystack_connections_flow:frozen')
        }
      }
    }))

  it('keeps a pending connection’s settlement account and test findings', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const rows = await everyStatus(tx, w)
      for (const change of [
        sql`settlement_account_id = ${w.wema}`,
        sql`buyers_expected = 9`,
        sql`same_account = false`,
        sql`dva_status = 'unavailable'`,
      ]) {
        const got = await detailOf(
          tx,
          sql`update paystack_connections set ${change} where id = ${rows.pending}`,
        )
        expect(got).toBe('paystack_connections_flow:frozen')
      }
    }))

  it('refuses going live without a gateway, or with another company’s', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      await connected(w)
      const park = { entityId: w.parkview.id, account: w.access }
      const { pendingId } = await prepareAs(w.ctx.aisha, w, { key: testKey('Park'), ...park })
      const [victoria] = await connections(tx, w.org.id)
      for (const gateway of [null, victoria?.gateway_account_id ?? null]) {
        const got = await detailOf(
          tx,
          sql`update paystack_connections set status = 'live', approved_at = now(),
            gateway_account_id = ${gateway} where id = ${pendingId}`,
        )
        expect(got).not.toBe('allowed')
      }
    }))

  it('never lets a pending row take another company’s webhook address', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const victoria = await connected(w)
      const park = { entityId: w.parkview.id, account: w.access }
      const { pendingId } = await prepareAs(w.ctx.aisha, w, { key: testKey('Park'), ...park })
      const got = await detailOf(
        tx,
        sql`update paystack_connections set account_ref = ${victoria.connectionId}
          where id = ${pendingId}`,
      )
      expect(got).not.toBe('allowed')
    }))
})
