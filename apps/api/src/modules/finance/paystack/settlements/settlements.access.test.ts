import { SYSTEM_ROLE_KEYS, type SystemRoleKey } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { createFakeTransport } from '@/integrations/paystack/fake'
import { pgErrorCode } from '@/lib/errors'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { createMember } from '@/test/factories'
import { transactionsOf } from '../money/money.test-world'
import { settleReference } from '../money/settle'
import { testKey } from '../paystack.test-world'
import {
  lineOf,
  type SettlementsWorld,
  settlementOf,
  settlementsOf,
  settlementsWorld,
} from './settlements.test-world'

// Who sees and changes Paystack settlements (Finance slice 13 plan §6, §9 "Isolation"): each
// role, a company limit, another company's and another organization's payments.

const T = { timeout: 120_000 }
const ID = '01940000-0000-7000-8000-000000000000'
const NOTE = 'Asked Paystack about it'

/** One settlement ₦2,000 short, stored; its id. */
async function short(w: SettlementsWorld) {
  const a = await w.paid('100000.00')
  const s = settlementOf('97700.00')
  await w.pull({ settlements: [[s]], lines: { [s.id]: [[lineOf(a)]] } })
  const [row] = await settlementsOf(w.tx, w.org.id)
  if (!row) throw new Error('nothing stored')
  return row.id
}

const LEVEL: Record<SystemRoleKey, 'full' | 'view' | 'none'> = {
  owner: 'full',
  admin: 'full',
  finance: 'full',
  viewer: 'view',
  land_legal: 'none',
  project_manager: 'none',
  sales: 'none',
  hr: 'none',
  facility: 'none',
}

describe('by role', T, () => {
  it.each(SYSTEM_ROLE_KEYS.filter((r) => r !== 'owner'))('%s', (role) =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const id = await short(w)
      const m = await createMember(tx, w.org, { role })
      const c = w.client(m.user).client.paystack
      const list = c.settlements({ entityId: w.victoria.id })
      const explain = () => c.explainSettlement({ id, note: NOTE })
      if (LEVEL[role] === 'none') await expect(list).rejects.toMatchObject({ code: 'FORBIDDEN' })
      else await expect(list).resolves.toMatchObject({ total: 1 })
      if (LEVEL[role] === 'full') await expect(explain()).resolves.toMatchObject({ id })
      else await expect(explain()).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }),
  )

  it.each(['matchPreview', 'resolveUnmatched', 'leaveUnmatched', 'closeUnmatched'] as const)(
    '%s is refused to a viewer and not found for Finance on a row that isn’t there',
    (name) =>
      withRollback(async (tx) => {
        const w = await settlementsWorld(tx)
        const viewer = await createMember(tx, w.org, { role: 'viewer' })
        const input = {
          matchPreview: { id: ID, subscriptionId: ID },
          resolveUnmatched: { id: ID, subscriptionId: ID, expectedAllocation: 'x' },
          leaveUnmatched: { id: ID, note: NOTE },
          closeUnmatched: { id: ID, note: NOTE },
        }[name]
        const as = (user: typeof viewer.user) =>
          (w.client(user).client.paystack[name] as (i: unknown) => Promise<unknown>)(input)
        await expect(as(viewer.user)).rejects.toMatchObject({ code: 'FORBIDDEN' })
        await expect(as(w.tunde.user)).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }),
  )
})

describe('Mark explained’s note', T, () => {
  it('needs 5 to 500 characters, counted after trimming', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const id = await short(w)
      const c = w.client(w.tunde.user).client.paystack
      for (const note of ['abcd', '  abcd  ', 'x'.repeat(501)]) {
        await expect(c.explainSettlement({ id, note })).rejects.toMatchObject({
          code: 'BAD_REQUEST',
        })
      }
      await expect(c.explainSettlement({ id, note: ' abcde ' })).resolves.toMatchObject({
        explained: { note: 'abcde' },
      })
    }))
})

describe('a member limited to one company', T, () => {
  it('reads and explains that company’s settlements only', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const id = await short(w)
      const m = await createMember(tx, w.org, { role: 'finance', entityIds: [w.victoria.id] })
      const c = w.client(m.user).client.paystack
      expect((await c.settlements({ entityId: w.victoria.id })).total).toBe(1)
      await expect(c.settlements({ entityId: w.parkview.id })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await expect(c.readSettlements({ entityId: w.parkview.id })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await expect(c.explainSettlement({ id, note: NOTE })).resolves.toMatchObject({ id })
    }))
})

describe('Read settlements now', T, () => {
  it('says a company without Paystack isn’t connected', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const c = w.client(w.tunde.user).client.paystack
      await expect(c.readSettlements({ entityId: w.parkview.id })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'not_connected' },
      })
    }))

  it('is refused 9 minutes after the last ask and allowed 11 minutes after', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const c = w.client(w.tunde.user).client.paystack
      await w.pull({ settlements: [[]] })
      // Held, so the read started after the response does nothing in this transaction.
      const ago = (minutes: number) =>
        tx.execute(sql`update paystack_settlement_pulls
          set last_tried_at = now() - make_interval(mins => ${minutes}),
            lease_until = now() + interval '1 hour'
          where organization_id = ${w.org.id}`)
      await ago(9)
      await expect(c.readSettlements({ entityId: w.victoria.id })).rejects.toMatchObject({
        code: 'TOO_MANY_REQUESTS',
      })
      await ago(11)
      await expect(c.readSettlements({ entityId: w.victoria.id })).resolves.toEqual({
        status: 'asked',
      })
    }))
})

async function refusal(tx: DbOrTx, statement: ReturnType<typeof sql>) {
  try {
    await tx.transaction((s) => s.execute(statement))
    return null
  } catch (error) {
    const cause = (error as { cause?: { constraint?: string } }).cause
    return { code: pgErrorCode(error), constraint: cause?.constraint }
  }
}
const LINK_REFUSED = { code: '23514', constraint: 'paystack_settlement_link' }

describe('another organization’s payment', T, () => {
  it('named by a settlement is never linked, charged or shown', () =>
    withRollback(async (tx) => {
      const b = await settlementsWorld(tx)
      const theirs = await b.paid('100000.00', { feesKobo: null })
      const a = await settlementsWorld(tx)
      const s = settlementOf('99700.00')
      await a.pull(
        { settlements: [[s]], lines: { [s.id]: [[lineOf({ ...theirs, feesKobo: '30000' })]] } },
        { deps: { today: '2099-01-01' } },
      )
      expect((await settlementsOf(tx, a.org.id))[0]).toMatchObject({
        check: 'unknown',
        expected: '0.00',
      })
      const untouched = await tx.execute(sql`select settlement_id, fees
        from paystack_transactions where organization_id = ${b.org.id}`)
      expect(untouched.rows).toEqual([{ settlement_id: null, fees: null }])
      expect(await settlementsOf(tx, b.org.id)).toEqual([])
      const mine = await b
        .client(b.tunde.user)
        .client.paystack.companies({ entityId: b.victoria.id })
      const card = mine.items[0]
      expect(card?.connection?.payments.settlements).toMatchObject({
        lastSettledOn: null,
        flagged: 0,
        flag: null,
      })
    }))
})

describe('another company’s payment (same organization)', T, () => {
  /** Parkview on its own Paystack account, with one queued payment. */
  async function parkviewPayment(w: SettlementsWorld) {
    await w.connect({
      entityId: w.parkview.id,
      account: w.access,
      key: testKey('Park'),
      // The fake keeps one Paystack account per organization; a new one is Parkview's own.
      transport: createFakeTransport(),
    })
    const r = await w.tx.execute<{ account_ref: string; mode: 'test' | 'live' }>(sql`
      select account_ref, mode::text as mode from paystack_connections
      where organization_id = ${w.org.id} and entity_id = ${w.parkview.id} and status = 'live'`)
    const c = r.rows[0]
    if (!c) throw new Error('Parkview is not connected')
    const v = w.transfer('5000.00', {
      to: { customerCode: 'CUS_nobody', accountNumber: '9900000000' },
    })
    const done = await settleReference(w.deps(w.answer(v)), {
      organizationId: w.org.id,
      entityId: w.parkview.id,
      accountRef: c.account_ref,
      mode: c.mode,
      reference: v.reference,
    })
    if (done.kind !== 'queued') throw new Error(`settled as ${done.kind}`)
    return { v, id: done.transactionId }
  }

  it('is unknown to this company’s settlement, and can’t be linked by hand', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      const park = await parkviewPayment(w)
      const s = settlementOf('4700.00')
      await w.pull(
        { settlements: [[s]], lines: { [s.id]: [[lineOf(park.v)]] } },
        { deps: { today: '2099-01-01' } },
      )
      const [row] = await settlementsOf(tx, w.org.id)
      expect(row?.check).toBe('unknown')
      expect((await transactionsOf(tx, w.org.id)).map((t) => t.id)).toEqual([park.id])
      expect(
        await refusal(
          tx,
          sql`update paystack_transactions set settlement_id = ${row?.id} where id = ${park.id}`,
        ),
      ).toEqual(LINK_REFUSED)
    }))
})

describe('a settlement of the other mode', T, () => {
  it('can’t take a payment: test money is never paid out by a live payout', () =>
    withRollback(async (tx) => {
      const w = await settlementsWorld(tx)
      await w.paid('1000.00')
      // No live-mode connection exists here, so the other-mode settlement is planted past the
      // foreign keys; the link trigger is then tried with triggers on.
      await tx.execute(sql`set local session_replication_role = replica`)
      const planted = await tx.execute<{ id: string }>(sql`
        insert into paystack_settlements (organization_id, entity_id, connection_id, account_ref,
          mode, paystack_id, currency, total_processed, total_fees, total_amount,
          effective_amount, settled_on, bank_account_id, gateway_account_id, payments, expected,
          difference, "check")
        values (${w.org.id}, ${w.victoria.id}, ${w.live.id}, ${w.live.account_ref}, 'live',
          'planted', 'NGN', 1, 0, 1, 1, ${TODAY}, ${w.wema}, ${w.live.gateway_account_id}, 1, 1, 0,
          'agrees')
        returning id`)
      await tx.execute(sql`set local session_replication_role = origin`)
      expect(w.live.mode).toBe('test')
      expect(
        await refusal(
          tx,
          sql`update paystack_transactions set settlement_id = ${planted.rows[0]?.id}
            where organization_id = ${w.org.id}`,
        ),
      ).toEqual(LINK_REFUSED)
    }))
})
