import { paystackCompaniesInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { cancelForLeaver, cancelRequest } from '@/approvals/engine'
import type { DbOrTx } from '@/db/client'
import { ledgerAccounts } from '@/db/schema'
import { bankAccount } from '@/modules/ledger/ledger.test-world'
import { withRollback } from '@/test/db'
import { contextFor, createMember, ledgerReady } from '@/test/factories'
import {
  approve,
  auditsOf,
  connected,
  connections,
  gatewaysOf,
  type PaystackWorld,
  paystackWorld,
  prepareAs,
  reject,
  requestOf,
  testKey,
  WHY,
} from './paystack.test-world'
import { paystackCompanies } from './read'
import { changeSettlement, requestConnection } from './request'

// The approval's refusals and failure paths (plan §2 rules 5–7, §9 "Approval"), and the gateway
// across key changes (decision 0087).

const T = { timeout: 60_000 }

async function secondOwner(tx: DbOrTx, w: PaystackWorld) {
  const made = await createMember(tx, w.org, { role: 'owner', name: 'Ngozi Bankole' })
  return contextFor(tx, made.user, w.org)
}

async function sendAs(w: PaystackWorld, ctx = w.ctx.aisha, key?: string) {
  const prepared = await prepareAs(ctx, w, key ? { key } : {})
  const out = await requestConnection(ctx, { pendingId: prepared.pendingId, reason: WHY })
  if (out.status !== 'waiting') throw new Error('expected waiting')
  return { connectionId: prepared.pendingId, requestId: out.requestId }
}

async function gtbank(tx: DbOrTx, w: PaystackWorld) {
  return bankAccount(tx, w.org, w.victoria.id, { bankName: 'GTBank', number: '0011223344' })
}

async function settlementAsked(tx: DbOrTx, w: PaystackWorld, connectionId: string) {
  const account = await gtbank(tx, w)
  const out = await changeSettlement(w.ctx.aisha, {
    connectionId,
    settlementAccountId: account,
    version: 1,
    reason: WHY,
  })
  if (out.status !== 'waiting') throw new Error('expected waiting')
  return { account, requestId: out.requestId }
}

async function expectWiped(tx: DbOrTx, organizationId: string) {
  const [row] = await connections(tx, organizationId)
  expect(row).toMatchObject({
    status: 'cancelled',
    secret_key_ciphertext: null,
    secret_key_key_id: null,
    secret_key_hash: null,
  })
}

describe('finance.paystack.connect refusals', T, () => {
  it('refuses the owner who asked, for a connection and a settlement change', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const ngozi = await secondOwner(tx, w)
      const sent = await sendAs(w, w.ctx.owner)
      await expect(approve(w.ctx.owner, sent.requestId)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
      await approve(ngozi, sent.requestId)
      const account = await gtbank(tx, w)
      const change = await changeSettlement(ngozi, {
        connectionId: sent.connectionId,
        settlementAccountId: account,
        version: 1,
        reason: WHY,
      })
      if (change.status !== 'waiting') throw new Error('expected waiting')
      await expect(approve(ngozi, change.requestId)).rejects.toMatchObject({ code: 'FORBIDDEN' })
      expect((await connections(tx, w.org.id))[0]?.settlement_account_id).toBe(w.wema)
    }))

  it('refuses the owner who tested a key someone else sent', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const ngozi = await secondOwner(tx, w)
      const prepared = await prepareAs(w.ctx.owner, w)
      const out = await requestConnection(w.ctx.aisha, {
        pendingId: prepared.pendingId,
        reason: WHY,
      })
      if (out.status !== 'waiting') throw new Error('expected waiting')
      await expect(approve(w.ctx.owner, out.requestId)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
      await approve(ngozi, out.requestId)
      expect((await connections(tx, w.org.id))[0]?.status).toBe('live')
    }))

  it('connects at once when the sole owner sends a key Finance tested', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const prepared = await prepareAs(w.ctx.aisha, w)
      const out = await requestConnection(w.ctx.owner, {
        pendingId: prepared.pendingId,
        reason: WHY,
        processorNoticeConfirmed: true,
      })
      expect(out.status).toBe('connected')
    }))

  it('is not an Admin’s to approve', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const admin = await createMember(tx, w.org, { role: 'admin' })
      const sent = await sendAs(w)
      await expect(
        approve(await contextFor(tx, admin.user, w.org), sent.requestId),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect((await connections(tx, w.org.id))[0]?.status).toBe('pending')
    }))

  it('runs once: a second approval is refused and makes no second gateway', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const ngozi = await secondOwner(tx, w)
      const sent = await sendAs(w)
      await approve(w.ctx.owner, sent.requestId)
      await expect(approve(ngozi, sent.requestId)).rejects.toMatchObject({ code: 'CONFLICT' })
      await expect(approve(w.ctx.owner, sent.requestId)).rejects.toMatchObject({
        code: 'CONFLICT',
      })
      expect(await gatewaysOf(tx, w.org.id, w.victoria.id)).toHaveLength(1)
      expect(await auditsOf(tx, w.org.id, 'finance.paystack.connected')).toHaveLength(1)
    }))

  it('says a second send is waiting, not that the connection was decided', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const sent = await sendAs(w)
      const error = await requestConnection(w.ctx.aisha, {
        pendingId: sent.connectionId,
        reason: WHY,
      }).catch((e: Error) => e)
      expect(error).toMatchObject({ data: { reason: 'already_pending' } })
      expect((error as Error).message).not.toContain('already decided')
    }))
})

describe('a request that ends without running', T, () => {
  it('wipes the key when the approval is tried after it expired', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const sent = await sendAs(w)
      await tx.execute(sql`update approval_requests set expires_at = now() - interval '1 minute'
        where id = ${sent.requestId}`)
      await expect(approve(w.ctx.owner, sent.requestId)).rejects.toMatchObject({ code: 'CONFLICT' })
      await expectWiped(tx, w.org.id)
    }))

  it('wipes the key when the maker loses Finance before approval', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const sent = await sendAs(w)
      await tx.execute(sql`update members set role_id = ${w.org.roleIds.get('viewer')}
        where organization_id = ${w.org.id} and user_id = ${w.aisha.user.id}`)
      await expect(approve(w.ctx.owner, sent.requestId)).rejects.toMatchObject({ code: 'CONFLICT' })
      await expectWiped(tx, w.org.id)
      expect(await gatewaysOf(tx, w.org.id, w.victoria.id)).toEqual([])
    }))

  it('wipes the key when the maker leaves the organization', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      await sendAs(w)
      await cancelForLeaver(tx, {
        organizationId: w.org.id,
        memberId: w.ctx.aisha.member.id,
        makerName: 'Aisha Bello',
        actor: { userId: w.org.owner.id, name: w.org.owner.name },
      })
      await expectWiped(tx, w.org.id)
    }))

  it('leaves the live connection alone when a settlement change is rejected or cancelled', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { connectionId } = await connected(w)
      const first = await settlementAsked(tx, w, connectionId)
      await reject(w.ctx.owner, first.requestId)
      const again = await changeSettlement(w.ctx.aisha, {
        connectionId,
        settlementAccountId: first.account,
        version: 1,
        reason: WHY,
      })
      if (again.status !== 'waiting') throw new Error('expected waiting')
      await cancelRequest(w.ctx.aisha, again.requestId)
      const [row] = await connections(tx, w.org.id)
      expect(row).toMatchObject({ status: 'live', settlement_account_id: w.wema, version: 1 })
      expect(row?.secret_key_ciphertext).not.toBeNull()
    }))

  it('shows a waiting settlement change on the live card, with its account and approver', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { connectionId } = await connected(w)
      const asked = await settlementAsked(tx, w, connectionId)
      const read = () =>
        paystackCompanies(w.ctx.aisha, paystackCompaniesInput.parse({}), {
          webOrigin: 'http://localhost:5173',
        })
      const card = (await read()).items.find((c) => c.entity.id === w.victoria.id)
      expect(card?.connection?.settlementRequest).toEqual({
        id: asked.requestId,
        settlesTo: { id: asked.account, label: expect.stringContaining('GTBank') },
        waitingFor: expect.any(String),
      })
      expect(card?.connection?.settlementRequest?.waitingFor).not.toBe('')
      expect(card?.pending).toBeNull()
      await cancelRequest(w.ctx.aisha, asked.requestId)
      const after = (await read()).items.find((c) => c.entity.id === w.victoria.id)
      expect(after?.connection?.settlementRequest).toBeNull()
    }))

  it('expires a settlement change whose new account was archived while it waited', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { connectionId } = await connected(w)
      const asked = await settlementAsked(tx, w, connectionId)
      await tx.execute(sql`update collection_accounts set archived_at = now(),
        archived_by_user_id = ${w.org.owner.id} where id = ${asked.account}`)
      await expect(approve(w.ctx.owner, asked.requestId)).rejects.toMatchObject({
        code: 'CONFLICT',
      })
      expect((await requestOf(tx, asked.requestId))?.endedReason).toBe('stale')
      expect((await connections(tx, w.org.id))[0]?.settlement_account_id).toBe(w.wema)
    }))

  it('refuses a key change while a settlement change waits, naming that request', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { connectionId } = await connected(w)
      const asked = await settlementAsked(tx, w, connectionId)
      const next = await prepareAs(w.ctx.aisha, w, { key: testKey('Next') })
      await expect(
        requestConnection(w.ctx.aisha, { pendingId: next.pendingId, reason: WHY }),
      ).rejects.toMatchObject({ code: 'CONFLICT' })
      const rows = await connections(tx, w.org.id)
      expect(rows.at(-1)).toMatchObject({ status: 'pending', approval_request_id: null })
      expect((await requestOf(tx, asked.requestId))?.status).toBe('pending')
    }))

  it('lets a key be tested again once the waiting request has expired unswept', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const sent = await sendAs(w)
      await tx.execute(sql`update approval_requests set expires_at = now() - interval '1 minute'
        where id = ${sent.requestId}`)
      const again = await prepareAs(w.ctx.aisha, w, { key: testKey('Again') })
      expect((await connections(tx, w.org.id)).at(-1)).toMatchObject({
        id: again.pendingId,
        status: 'pending',
      })
    }))
})

describe('the gateway across key changes', T, () => {
  const childrenOf = async (tx: DbOrTx, w: PaystackWorld) =>
    (await tx.select().from(ledgerAccounts))
      .filter((a) => a.organizationId === w.org.id && a.code.startsWith('1180-'))
      .map((a) => a.code)
      .sort()

  it('keeps one gateway and one ledger account through a rotation and a reconnect', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      await ledgerReady(tx, w.org)
      await connected(w)
      await connected(w, { key: testKey('Rotated') })
      await tx.execute(sql`update paystack_connections set status = 'disconnected', ended_at = now()
        where organization_id = ${w.org.id} and status = 'live'`)
      await connected(w, { key: testKey('Back') })
      expect(await gatewaysOf(tx, w.org.id, w.victoria.id)).toHaveLength(1)
      expect(await childrenOf(tx, w)).toEqual(['1180-01'])
    }))

  it('gives a different Paystack account a second gateway and ledger account', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      await ledgerReady(tx, w.org)
      await connected(w)
      await connected(w, {
        key: testKey('Live').replace('sk_test_', 'sk_live_'),
        deps: { liveKeys: true },
      })
      expect(await gatewaysOf(tx, w.org.id, w.victoria.id)).toHaveLength(2)
      expect(await childrenOf(tx, w)).toEqual(['1180-01', '1180-02'])
    }))

  it('connects a company with the longest name there can be', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      await ledgerReady(tx, w.org)
      await tx.execute(
        sql`update entities set name = ${'V'.repeat(120)} where id = ${w.victoria.id}`,
      )
      await connected(w)
      expect((await gatewaysOf(tx, w.org.id, w.victoria.id))[0]?.account_name).toHaveLength(80)
    }))
})
