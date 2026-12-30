import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { bankAccount } from '@/modules/ledger/ledger.test-world'
import { withRollback } from '@/test/db'
import { createMember, setOverride } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { cancelUnsent, discardPending, UNSENT_HOURS } from './discard'
import {
  acceptingGateway,
  auditsOf,
  connected,
  connections,
  KEY,
  type PaystackWorld,
  paystackWorld,
  prepareAs,
  requestOf,
  testKey,
  WHY,
} from './paystack.test-world'
import { changeSettlement } from './request'

// Discard, Disconnect, the 24-hour wipe of unsent keys and the Settings cards, through the
// router (Finance slice 11 plan §2 rules 8 and 10, §4, §6, §9).

const T = { timeout: 60_000 }

const client = (w: PaystackWorld, user = w.aisha.user, paystack = acceptingGateway()) =>
  clientAs(w.ctx.aisha.db, user, { activeOrganizationId: w.org.id, paystack }).client.paystack

describe('discarding and disconnecting', T, () => {
  it('discards an unsent key, wiping it, and refuses a sent one', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { pendingId } = await prepareAs(w.ctx.aisha, w)
      await client(w).discard({ pendingId })
      expect((await connections(tx, w.org.id))[0]).toMatchObject({
        status: 'cancelled',
        secret_key_ciphertext: null,
      })
      const [audit] = await auditsOf(tx, w.org.id, 'finance.paystack.cancelled')
      expect(audit?.metadata).toMatchObject({ why: 'discarded', keyLast4: 'a91c' })
      const sent = await prepareAs(w.ctx.aisha, w, { key: testKey('Sent') })
      await client(w).request({ pendingId: sent.pendingId, reason: WHY })
      await expect(discardPending(w.ctx.aisha, sent.pendingId)).rejects.toMatchObject({
        code: 'CONFLICT',
      })
    }))

  it('disconnects a live connection by version, keeping the key, and ends a waiting change', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { connectionId } = await connected(w)
      const gtb = await bankAccount(tx, w.org, w.victoria.id, {
        bankName: 'GTBank',
        number: '0011223344',
      })
      const change = await changeSettlement(w.ctx.aisha, {
        connectionId,
        settlementAccountId: gtb,
        version: 1,
        reason: WHY,
      })
      if (change.status !== 'waiting') throw new Error('expected waiting')
      await expect(client(w).disconnect({ connectionId, version: 2 })).rejects.toMatchObject({
        data: { reason: 'stale' },
      })
      expect(await client(w).disconnect({ connectionId, version: 1 })).toEqual({
        notice: 'Paystack disconnected for Victoria Gardens Dev. Ltd',
      })
      const [row] = await connections(tx, w.org.id)
      expect(row).toMatchObject({ status: 'disconnected', version: 2 })
      expect(row?.secret_key_ciphertext).not.toBeNull()
      expect((await requestOf(tx, change.requestId))?.status).toBe('cancelled')
      await expect(client(w).disconnect({ connectionId, version: 2 })).rejects.toMatchObject({
        data: { reason: 'not_live' },
      })
      // Connecting again is a new connection on the same lineage (the same Paystack account).
      const again = await connected(w, { key: testKey('Again') })
      const rows = await connections(tx, w.org.id)
      expect(rows.find((r) => r.id === again.connectionId)?.account_ref).toBe(connectionId)
    }))

  it(`wipes keys tested but never sent within ${UNSENT_HOURS} hours, and only those`, () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const old = await prepareAs(w.ctx.aisha, w)
      const fresh = await prepareAs(w.ctx.aisha, w, {
        key: testKey('Fresh'),
        entityId: w.parkview.id,
        account: w.access,
      })
      const now = new Date()
      // created_at is fixed by 0121's flow guard: plant the age past it.
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update paystack_connections
        set created_at = ${new Date(now.getTime() - (UNSENT_HOURS * 3600 + 1) * 1000).toISOString()}::timestamptz
        where id = ${old.pendingId}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      expect(await cancelUnsent(tx, now)).toBeGreaterThanOrEqual(1)
      const rows = await connections(tx, w.org.id)
      expect(rows.find((r) => r.id === old.pendingId)).toMatchObject({
        status: 'cancelled',
        secret_key_ciphertext: null,
      })
      expect(rows.find((r) => r.id === fresh.pendingId)?.status).toBe('pending')
      const [audit] = await auditsOf(tx, w.org.id, 'finance.paystack.cancelled')
      expect(audit?.metadata).toMatchObject({ why: 'never_sent' })
    }))
})

describe('the Settings cards', T, () => {
  it('show each company once, with the live connection, the waiting one and its approver', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { connectionId } = await connected(w)
      const next = await prepareAs(w.ctx.aisha, w, { key: testKey('Next') })
      const sent = await client(w).request({ pendingId: next.pendingId, reason: WHY })
      if (sent.status !== 'waiting') throw new Error('expected waiting')
      const page = await client(w).companies({})
      expect(page).toMatchObject({ page: 1, pageSize: 25, total: 2 })
      const [parkview, victoria] = page.items
      expect(parkview).toMatchObject({
        entity: { name: 'Parkview Homes Ltd' },
        connection: null,
        pending: null,
        canConnect: true,
        settlementOptions: [{ id: w.access, label: 'Access Bank ··4321' }],
      })
      expect(victoria?.connection).toMatchObject({
        id: connectionId,
        status: 'live',
        mode: 'test',
        keyLast4: 'a91c',
        settlesTo: { id: w.wema, label: 'Wema Bank ··6789' },
        webhookUrl: `http://localhost:5173/api/webhooks/paystack/${connectionId}`,
        webhookReachable: false,
        // Whoever asked for it; the approver is in the approval and the audit.
        connectedBy: 'Aisha Bello',
        dva: { status: 'available', bankName: 'Test Bank' },
        virtualAccounts: { active: 0, pending: 0, failed: 0, needed: 0 },
        version: 1,
      })
      expect(victoria?.pending).toMatchObject({
        id: next.pendingId,
        sameAccount: true,
        request: { id: sent.requestId, waitingFor: w.org.owner.name },
        webhookUrl: `http://localhost:5173/api/webhooks/paystack/${connectionId}`,
      })
      // No key ever leaves the server.
      expect(JSON.stringify(page)).not.toContain(KEY)
    }))

  it('show a member limited to a company only that company, and refuse the others', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const pv = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      const page = await client(w, pv.user).companies({})
      expect(page.items.map((c) => c.entity.name)).toEqual(['Parkview Homes Ltd'])
      await expect(
        client(w, pv.user).prepare({
          entityId: w.victoria.id,
          secretKey: KEY,
          settlementAccountId: w.wema,
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('are refused to Sales, to Finance view on writes, and answer not found with the feature off', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const sales = await createMember(tx, w.org, { role: 'sales' })
      await expect(client(w, sales.user).companies({})).rejects.toMatchObject({ code: 'FORBIDDEN' })
      const viewer = await createMember(tx, w.org, { role: 'viewer' })
      await expect(
        client(w, viewer.user).prepare({
          entityId: w.victoria.id,
          secretKey: KEY,
          settlementAccountId: w.wema,
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.paystack', enabled: false })
      await expect(client(w).companies({})).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('answer the PR 3 reads as empty, after the scope check', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      expect(await client(w).virtualAccounts({ entityId: w.victoria.id })).toEqual({
        items: [],
        page: 1,
        pageSize: 25,
        total: 0,
      })
      await expect(
        client(w).retryVirtualAccounts({ entityId: w.victoria.id }),
      ).rejects.toMatchObject({ data: { reason: 'nothing_to_retry' } })
      const other = await paystackWorld(tx)
      await expect(
        client(w).virtualAccounts({ entityId: other.victoria.id }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))
})
