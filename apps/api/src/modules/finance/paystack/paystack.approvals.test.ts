import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { PAYSTACK_PROCESSOR_NOTICE } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { cancelRequest, decide, expireDue } from '@/approvals/engine'
import { approvalPlugins } from '@/approvals/registry'
import { loadRules } from '@/approvals/rules'
import { auditEvents, ledgerAccounts } from '@/db/schema'
import { bankAccount } from '@/modules/ledger/ledger.test-world'
import { withRollback } from '@/test/db'
import { contextFor, createMember, ledgerReady } from '@/test/factories'
import { clientAs } from '@/test/router-client'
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
import { changeSettlement, requestConnection } from './request'

// `finance.paystack.connect` (Finance slice 11 plan §2 rules 5–7, §9 "Approval"; decisions 0061,
// 0087): Owner by default, refused with no rule, a sole owner confirms their own; nothing changes
// while it waits; the last approval makes the connection live with its gateway; a request that
// ends without running cancels the connection and wipes its key.

const ACTION = 'finance.paystack.connect'
const T = { timeout: 60_000 }

async function sent(w: PaystackWorld, key?: string) {
  const prepared = await prepareAs(w.ctx.aisha, w, key ? { key } : {})
  const out = await requestConnection(w.ctx.aisha, { pendingId: prepared.pendingId, reason: WHY })
  if (out.status !== 'waiting') throw new Error('expected waiting')
  return { connectionId: prepared.pendingId, requestId: out.requestId, out }
}

describe('finance.paystack.connect', T, () => {
  it('has a default rule at sign-up and from 0121, once, audited', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const rules = await loadRules(tx, w.org.id, ACTION)
      expect(rules.map((r) => [r.entities, r.steps.map((s) => s.map((x) => x.name))])).toEqual([
        ['all', [['Owner']]],
      ])
      await tx.execute(sql`delete from approval_rules
        where organization_id = ${w.org.id} and action_key = ${ACTION}`)
      const file = readFileSync(
        resolve(import.meta.dirname, '../../../../drizzle/0121_paystack_connections_guards.sql'),
        'utf8',
      )
      const statement = file
        .split('--> statement-breakpoint')
        .find((s) => s.includes('WITH defaults'))
      if (!statement) throw new Error('no default-rule statement in 0121')
      await tx.execute(sql.raw(statement))
      await tx.execute(sql.raw(statement))
      expect((await loadRules(tx, w.org.id, ACTION)).length).toBe(1)
      const events = await tx
        .select({ metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'approval_rule.created'),
          ),
        )
      expect(events.filter((e) => JSON.stringify(e.metadata).includes('0121'))).toHaveLength(1)
    }))

  it('refuses with no rule, and the connection stays unsent', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      await tx.execute(sql`delete from approval_rules
        where organization_id = ${w.org.id} and action_key = ${ACTION}`)
      const prepared = await prepareAs(w.ctx.aisha, w)
      await expect(
        requestConnection(w.ctx.aisha, { pendingId: prepared.pendingId, reason: WHY }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'no_rule' } })
      expect((await connections(tx, w.org.id))[0]).toMatchObject({
        status: 'pending',
        approval_request_id: null,
      })
    }))

  it('waits for the owner, changes nothing, and never stores the key on the request', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { requestId, connectionId, out } = await sent(w)
      expect(out.emails.map((e) => e.to)).toEqual([w.org.owner.email])
      const [row] = await connections(tx, w.org.id)
      expect(row).toMatchObject({
        status: 'pending',
        approval_request_id: requestId,
        gateway_account_id: null,
      })
      expect(await gatewaysOf(tx, w.org.id, w.victoria.id)).toEqual([])
      const request = await requestOf(tx, requestId)
      expect(request?.payload).toEqual({ kind: 'connect', entityId: w.victoria.id, connectionId })
      expect(JSON.stringify(request)).not.toMatch(/sk_test_|a91c/)
      expect(request?.summary).toMatchObject({
        title: 'Connect Paystack · Victoria Gardens Dev. Ltd',
        note: PAYSTACK_PROCESSOR_NOTICE,
        confirm: { label: 'Approve connection' },
      })
      const [asked] = await auditsOf(tx, w.org.id, 'finance.paystack.connect_requested')
      expect(asked?.metadata).toMatchObject({ approvalRequestId: requestId, change: 'connect' })
      // A second send of the same row is refused, naming the request.
      await expect(
        requestConnection(w.ctx.aisha, { pendingId: connectionId, reason: WHY }),
      ).rejects.toMatchObject({ data: { reason: 'already_pending', requestId } })
    }))

  it('the last approval makes it live with a gateway, audited with the processor notice', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { requestId, connectionId } = await sent(w)
      const decided = await approve(w.ctx.owner, requestId)
      expect(decided).toMatchObject({ ran: true })
      const [row] = await connections(tx, w.org.id)
      const gateways = await gatewaysOf(tx, w.org.id, w.victoria.id)
      expect(gateways).toEqual([
        {
          id: row?.gateway_account_id,
          account_name: 'Paystack · Victoria Gardens Dev. Ltd',
          show_on_letters: false,
        },
      ])
      expect(row).toMatchObject({ id: connectionId, status: 'live', account_ref: connectionId })
      const [audit] = await auditsOf(tx, w.org.id, 'finance.paystack.connected')
      expect(audit?.metadata).toMatchObject({
        connectionId,
        mode: 'test',
        keyLast4: 'a91c',
        sameAccount: null,
        processorNotice: PAYSTACK_PROCESSOR_NOTICE,
        processorNoticeConfirmedBy: [w.org.owner.name],
        approvalRequestId: requestId,
      })
      // No chart yet: the gateway's ledger account comes with the chart's setup.
      const children = await tx
        .select()
        .from(ledgerAccounts)
        .where(eq(ledgerAccounts.collectionAccountId, gateways[0]?.id ?? ''))
      expect(children).toEqual([])
    }))

  it('gives the gateway its ledger account under 1180 when the chart exists', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      await ledgerReady(tx, w.org)
      await connected(w)
      const [gw] = await gatewaysOf(tx, w.org.id, w.victoria.id)
      const [child] = await tx
        .select()
        .from(ledgerAccounts)
        .where(eq(ledgerAccounts.collectionAccountId, gw?.id ?? ''))
      expect(child).toMatchObject({ code: '1180-01', isControl: true, subtype: 'clearing' })
    }))

  it('a key change on the same account keeps the gateway and lineage; the old key is replaced', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const first = await connected(w)
      const second = await sent(w, testKey('Rotated'))
      await approve(w.ctx.owner, second.requestId)
      const rows = await connections(tx, w.org.id)
      expect(rows.map((r) => [r.status, r.account_ref])).toEqual([
        ['replaced', first.connectionId],
        ['live', first.connectionId],
      ])
      expect(rows[1]?.gateway_account_id).toBe(rows[0]?.gateway_account_id)
      // The replaced connection keeps its key: late webhooks still verify.
      expect(rows[0]?.secret_key_ciphertext).not.toBeNull()
      expect(await gatewaysOf(tx, w.org.id, w.victoria.id)).toHaveLength(1)
    }))

  it('a different Paystack account gets its own lineage and a new gateway', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      await connected(w)
      await tx.execute(sql`update paystack_connections set status = 'disconnected',
        ended_at = now() where organization_id = ${w.org.id} and status = 'live'`)
      const prepared = await prepareAs(w.ctx.aisha, w, {
        key: testKey('Live').replace('sk_test_', 'sk_live_'),
        deps: { liveKeys: true },
      })
      expect(prepared.sameAccount).toBe(false)
      const out = await requestConnection(w.ctx.aisha, {
        pendingId: prepared.pendingId,
        reason: WHY,
      })
      if (out.status !== 'waiting') throw new Error('expected waiting')
      const request = await requestOf(tx, out.requestId)
      expect(JSON.stringify(request?.summary)).toContain('A different Paystack account')
      await approve(w.ctx.owner, out.requestId)
      const rows = await connections(tx, w.org.id)
      expect(rows[1]).toMatchObject({ status: 'live', account_ref: prepared.pendingId })
      expect(rows[1]?.gateway_account_id).not.toBe(rows[0]?.gateway_account_id)
      expect(await gatewaysOf(tx, w.org.id, w.victoria.id)).toHaveLength(2)
    }))

  it('rejected, cancelled or expired: cancelled, with the key wiped', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const one = await sent(w)
      await reject(w.ctx.owner, one.requestId)
      const two = await sent(w, testKey('Second'))
      await cancelRequest(w.ctx.aisha, two.requestId)
      const three = await sent(w, testKey('Third'))
      await tx.execute(sql`update approval_requests set expires_at = now() - interval '1 minute'
        where id = ${three.requestId}`)
      await expireDue(tx, new Date(), w.org.id)
      const rows = await connections(tx, w.org.id)
      expect(rows.map((r) => r.status)).toEqual(['cancelled', 'cancelled', 'cancelled'])
      for (const r of rows) {
        expect([r.secret_key_ciphertext, r.secret_key_key_id, r.secret_key_hash]).toEqual([
          null,
          null,
          null,
        ])
        expect(r.secret_key_last4).toBe('a91c')
      }
      const why = (await auditsOf(tx, w.org.id, 'finance.paystack.cancelled')).map(
        (a) => (a.metadata as { why: string }).why,
      )
      expect(why).toEqual(['not_approved', 'not_approved', 'not_approved'])
      expect(await gatewaysOf(tx, w.org.id, w.victoria.id)).toEqual([])
    }))

  it('the asker and whoever tested the key can’t approve; another owner can', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const second = await createMember(tx, w.org, { role: 'owner', name: 'Ngozi Bankole' })
      const ngozi = await contextFor(tx, second.user, w.org)
      // Olumide tests the key, Ngozi sends it: neither may approve, so nobody can.
      const prepared = await prepareAs(w.ctx.owner, w)
      await expect(
        requestConnection(ngozi, { pendingId: prepared.pendingId, reason: WHY }),
      ).rejects.toMatchObject({ data: { reason: 'no_approver' } })
      // Aisha tests and sends: Olumide is asked, and approves.
      const { requestId } = await sent(w, testKey('Again'))
      await expect(approve(w.ctx.aisha, requestId)).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await approve(ngozi, requestId)
      expect((await connections(tx, w.org.id)).at(-1)?.status).toBe('live')
    }))

  it('a sole owner who tests and sends their own connects at once, audited as such', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const prepared = await prepareAs(w.ctx.owner, w)
      // Nobody else will confirm the processor notice, so the sole owner must.
      await expect(
        requestConnection(w.ctx.owner, { pendingId: prepared.pendingId, reason: WHY }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'notice_unconfirmed' } })
      expect((await connections(tx, w.org.id))[0]).toMatchObject({
        status: 'pending',
        approval_request_id: null,
      })
      const out = await requestConnection(w.ctx.owner, {
        pendingId: prepared.pendingId,
        reason: WHY,
        processorNoticeConfirmed: true,
      })
      expect(out).toMatchObject({
        status: 'connected',
        notice: 'Connected Paystack for Victoria Gardens Dev. Ltd',
      })
      const [audit] = await auditsOf(tx, w.org.id, 'finance.paystack.connected')
      expect(audit?.metadata).toMatchObject({
        noApprover: true,
        processorNoticeConfirmedBy: [w.org.owner.name],
      })
    }))

  it('a connection that changed after it was asked expires with the stale note', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { requestId } = await sent(w)
      // Its settlement account was archived while it waited.
      await tx.execute(sql`update collection_accounts set archived_at = now(),
        archived_by_user_id = ${w.org.owner.id} where id = ${w.wema}`)
      await expect(approve(w.ctx.owner, requestId)).rejects.toMatchObject({ code: 'CONFLICT' })
      const request = await requestOf(tx, requestId)
      expect(request).toMatchObject({ status: 'expired', endedReason: 'stale' })
      expect((await connections(tx, w.org.id))[0]?.status).toBe('cancelled')
    }))

  it('changes the settlement account through the same approval, by version', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { connectionId } = await connected(w)
      const gtb = await bankAccount(tx, w.org, w.victoria.id, {
        bankName: 'GTBank',
        number: '0011223344',
      })
      const out = await changeSettlement(w.ctx.aisha, {
        connectionId,
        settlementAccountId: gtb,
        version: 1,
        reason: WHY,
      })
      if (out.status !== 'waiting') throw new Error('expected waiting')
      expect((await connections(tx, w.org.id))[0]?.settlement_account_id).toBe(w.wema)
      const request = await requestOf(tx, out.requestId)
      expect(request?.summary).toMatchObject({
        changes: [{ field: 'Settles to', before: 'Wema Bank ··6789', after: 'GTBank ··3344' }],
      })
      await approve(w.ctx.owner, out.requestId)
      expect((await connections(tx, w.org.id))[0]).toMatchObject({
        settlement_account_id: gtb,
        version: 2,
      })
      await expect(
        changeSettlement(w.ctx.aisha, {
          connectionId,
          settlementAccountId: w.wema,
          version: 1,
          reason: WHY,
        }),
      ).rejects.toMatchObject({ data: { reason: 'stale' } })
      const [audit] = await auditsOf(tx, w.org.id, 'finance.paystack.settlement_changed')
      expect(audit).toMatchObject({
        before: { settlesTo: 'Wema Bank ··6789' },
        after: { settlesTo: 'GTBank ··3344' },
      })
    }))

  it('is approved only with the approver’s attestation to the notice, which the audit keeps', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const { requestId } = await sent(w)
      const detail = await clientAs(tx, w.org.owner, {
        activeOrganizationId: w.org.id,
      }).client.approvals.get({ id: requestId })
      expect(detail).toMatchObject({ confirmOnApprove: true, irreversible: false })
      await expect(
        decide(w.ctx.owner, { requestId, decision: 'approve' }, approvalPlugins()),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'attestation_required' } })
      expect((await connections(tx, w.org.id))[0]?.status).toBe('pending')
      await approve(w.ctx.owner, requestId)
      const [approved] = await auditsOf(tx, w.org.id, 'approval.approved')
      expect(approved?.metadata).toMatchObject({ attested: true })
    }))
})
