import { SYSTEM_ROLE_KEYS, type SystemRoleKey } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { bankAccount } from '@/modules/ledger/ledger.test-world'
import { receiptsWorld } from '@/modules/payments/receipts.test-world'
import { withRollback } from '@/test/db'
import { createMember, createProject, setOverride } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import {
  acceptingGateway,
  connected,
  connections,
  type PaystackWorld,
  paystackWorld,
  prepareAs,
  testKey,
  WHY,
} from './paystack.test-world'

// Who may call each Paystack procedure (plan §6): every built-in role, members limited to a
// company or to projects, the feature switched off, and the limit on testing keys.

const T = { timeout: 60_000 }

const EDITORS: SystemRoleKey[] = ['owner', 'admin', 'finance']
const VIEWERS: SystemRoleKey[] = ['owner', 'admin', 'finance', 'viewer']
const SALES_VIEWERS: SystemRoleKey[] = [
  'owner',
  'admin',
  'land_legal',
  'project_manager',
  'sales',
  'finance',
  'facility',
  'viewer',
]

const clientOf = (tx: DbOrTx, w: PaystackWorld, user: Parameters<typeof clientAs>[1]) =>
  clientAs(tx, user, { activeOrganizationId: w.org.id, paystack: acceptingGateway() }).client

/** Every procedure aimed at Victoria: `live` is connected, `pendingId` waits unsent. */
function callsOn(
  c: ReturnType<typeof clientOf>['paystack'],
  w: PaystackWorld,
  ids: { live: string; pendingId: string; sale: string },
) {
  return {
    prepare: () =>
      c.prepare({
        entityId: w.victoria.id,
        secretKey: testKey('Call'),
        settlementAccountId: w.wema,
      }),
    request: () => c.request({ pendingId: ids.pendingId, reason: WHY }),
    discard: () => c.discard({ pendingId: ids.pendingId }),
    changeSettlement: () =>
      c.changeSettlement({
        connectionId: ids.live,
        settlementAccountId: w.wema,
        version: 1,
        reason: WHY,
      }),
    disconnect: () => c.disconnect({ connectionId: ids.live, version: 1 }),
    retryVirtualAccounts: () => c.retryVirtualAccounts({ entityId: w.victoria.id }),
    virtualAccounts: () => c.virtualAccounts({ entityId: w.victoria.id }),
    saleAccount: () => c.saleAccount({ subscriptionId: ids.sale }),
  }
}

const WRITES = [
  'prepare',
  'request',
  'discard',
  'changeSettlement',
  'disconnect',
  'retryVirtualAccounts',
] as const

async function liveAndPending(w: PaystackWorld) {
  const { connectionId } = await connected(w)
  const { pendingId } = await prepareAs(w.ctx.aisha, w, { key: testKey('Next') })
  return { live: connectionId, pendingId, sale: pendingId }
}

describe('Paystack permissions by role', T, () => {
  it.each(SYSTEM_ROLE_KEYS)('%s reads and writes only what the role allows', (role) =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const ids = await liveAndPending(w)
      const member = await createMember(tx, w.org, { role })
      const c = clientOf(tx, w, member.user).paystack
      const calls = callsOn(c, w, ids)

      if (VIEWERS.includes(role)) {
        const page = await c.companies({})
        expect(page.total).toBe(2)
        expect(page.items.map((i) => i.canConnect)).toEqual(
          [role, role].map((r) => EDITORS.includes(r)),
        )
        expect((await calls.virtualAccounts()).total).toBe(0)
      } else {
        await expect(c.companies({})).rejects.toMatchObject({ code: 'FORBIDDEN' })
        await expect(calls.virtualAccounts()).rejects.toMatchObject({ code: 'FORBIDDEN' })
      }

      if (!EDITORS.includes(role)) {
        for (const name of WRITES) {
          await expect(calls[name](), name).rejects.toMatchObject({ code: 'FORBIDDEN' })
        }
        const rows = await connections(tx, w.org.id)
        expect(rows.map((r) => r.status)).toEqual(['live', 'pending'])
        return
      }
      await calls.request()
      await calls.changeSettlement().catch((e: unknown) => {
        // One waiting request a company: the key change just sent holds it.
        expect(e).toMatchObject({ code: 'CONFLICT' })
      })
      await calls.disconnect()
      await expect(calls.retryVirtualAccounts()).rejects.toMatchObject({
        data: { reason: 'nothing_to_retry' },
      })
      expect((await connections(tx, w.org.id))[0]?.status).toBe('disconnected')
    }),
  )

  it.each(SYSTEM_ROLE_KEYS)('%s reads a sale’s account only with Sales view', (role) =>
    withRollback(async (tx) => {
      const r = await receiptsWorld(tx)
      const sale = await r.offer('A-02', r.adaeze.id)
      const member = await createMember(tx, r.org, { role })
      const call = clientAs(tx, member.user, {
        activeOrganizationId: r.org.id,
      }).client.paystack.saleAccount({ subscriptionId: sale })
      if (SALES_VIEWERS.includes(role)) expect((await call) ?? null).toBeNull()
      else await expect(call).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }),
  )
})

describe('Paystack for a member with limits', T, () => {
  it('a member limited to Parkview finds nothing of Victoria, on any procedure', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const ids = await liveAndPending(w)
      const pv = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      const c = clientOf(tx, w, pv.user)
      const calls = callsOn(c.paystack, w, ids)
      for (const name of [...WRITES, 'virtualAccounts'] as const) {
        await expect(calls[name](), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      expect((await c.paystack.companies({ entityId: w.victoria.id })).items).toEqual([])
      expect((await connections(tx, w.org.id)).map((r) => r.status)).toEqual(['live', 'pending'])
    }))

  it('does not show a member limited to Parkview the request to connect Victoria', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { pendingId } = await prepareAs(w.ctx.aisha, w)
      const sent = await clientOf(tx, w, w.aisha.user).paystack.request({ pendingId, reason: WHY })
      if (sent.status !== 'waiting') throw new Error('expected waiting')
      const pv = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      const approvals = clientOf(tx, w, pv.user).approvals
      await expect(approvals.get({ id: sent.requestId })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await expect(
        approvals.decide({ requestId: sent.requestId, decision: 'approve' }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect((await approvals.list({})).total).toBe(0)
    }))

  it('a member limited to projects sees no company and reaches no write', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const ids = await liveAndPending(w)
      const project = await createProject(tx, w.org, { entityId: w.victoria.id })
      const limited = await createMember(tx, w.org, { role: 'finance', projectIds: [project.id] })
      const c = clientOf(tx, w, limited.user).paystack
      expect(await c.companies({})).toMatchObject({ items: [], total: 0 })
      const calls = callsOn(c, w, ids)
      for (const name of [...WRITES, 'virtualAccounts'] as const) {
        await expect(calls[name](), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      expect((await connections(tx, w.org.id)).map((r) => r.status)).toEqual(['live', 'pending'])
    }))

  it('answers not found on every procedure with finance.paystack off', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const ids = await liveAndPending(w)
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.paystack', enabled: false })
      const c = clientOf(tx, w, w.aisha.user).paystack
      const calls = callsOn(c, w, ids)
      for (const name of Object.keys(calls) as (keyof typeof calls)[]) {
        await expect(calls[name](), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      await expect(c.companies({})).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('pages the companies by name', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const c = clientOf(tx, w, w.aisha.user).paystack
      const second = await c.companies({ page: 2, pageSize: 1 })
      expect(second).toMatchObject({ page: 2, pageSize: 1, total: 2 })
      expect(second.items.map((i) => i.entity.name)).toEqual(['Victoria Gardens Dev. Ltd'])
    }))

  it('takes ten key tests a minute from a member, then refuses', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const other = await bankAccount(tx, w.org, w.victoria.id, {
        bankName: 'GTBank',
        number: '0011223344',
      })
      const c = clientAs(tx, w.aisha.user, {
        activeOrganizationId: w.org.id,
        rateLimit: true,
      }).client.paystack
      const attempt = (i: number) =>
        c.prepare({
          entityId: w.victoria.id,
          secretKey: testKey(`Try${i}`),
          settlementAccountId: other,
        })
      for (let i = 0; i < 10; i++) await attempt(i)
      await expect(attempt(10)).rejects.toMatchObject({ code: 'TOO_MANY_REQUESTS' })
    }))
})
