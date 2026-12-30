import { createHmac } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '@/app'
import type { Auth } from '@/auth/auth'
import { createMemoryTransport } from '@/email/transports/memory'
import { logger } from '@/lib/logger'
import { createRateLimiter } from '@/lib/rate-limit'
import { createMemoryStorage } from '@/storage/memory-driver'
import { withRollback } from '@/test/db'
import { createOrganization } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { acceptingGateway, paystackWorld } from './paystack.test-world'

// The planted-key test (Finance slice 11 plan §9 "Secrets"): a key run through the whole flow
// (test, send, approve, disconnect, a refused test and a webhook) appears in no audit row, no
// approval request, no captured log line, no error and no procedure output. Only its last 4 do.
// And another organization's ids answer NOT_FOUND on every procedure (plan §9 "Isolation").

const PLANTED = 'sk_test_PLANTEDsecret0000a91c'
const T = { timeout: 60_000 }

afterEach(() => {
  vi.restoreAllMocks()
})

describe('a planted Paystack key', T, () => {
  it('never leaves the sealed column', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const lines: unknown[] = []
      for (const level of ['info', 'warn', 'error'] as const) {
        vi.spyOn(logger, level).mockImplementation((...args: unknown[]) => {
          lines.push(args)
        })
      }
      const outputs: unknown[] = []
      const as = (user = w.aisha.user, paystack = acceptingGateway()) =>
        clientAs(tx, user, { activeOrganizationId: w.org.id, paystack }).client.paystack
      const input = { entityId: w.victoria.id, secretKey: PLANTED, settlementAccountId: w.wema }
      const prepared = await as().prepare(input)
      outputs.push(prepared)
      const sent = await as().request({ pendingId: prepared.pendingId, reason: 'Transfers' })
      outputs.push(sent)
      if (sent.status !== 'waiting') throw new Error('expected waiting')
      outputs.push(
        await clientAs(tx, w.org.owner, {
          activeOrganizationId: w.org.id,
        }).client.approvals.decide({
          requestId: sent.requestId,
          decision: 'approve',
          attested: true,
        }),
      )
      outputs.push(await as().companies({}))
      // A refused test: the same key again is already connected.
      outputs.push(
        await as()
          .prepare(input)
          .catch((e: unknown) => e),
      )
      const body = JSON.stringify({ event: 'charge.success', data: { reference: 'P-1' } })
      const app = createApp({
        db: tx as Parameters<typeof createApp>[0]['db'],
        auth: {} as Auth,
        mailer: createMemoryTransport(),
        storage: createMemoryStorage(),
        rateLimiter: createRateLimiter(true),
        webhookFollowUp: null,
      })
      const hook = await app.request(`/api/webhooks/paystack/${prepared.pendingId}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-paystack-signature': createHmac('sha512', PLANTED).update(body).digest('hex'),
        },
        body,
      })
      outputs.push(hook.status, await hook.text())
      outputs.push(
        await as().disconnect({ connectionId: prepared.pendingId, version: 1 }),
        await as()
          .disconnect({ connectionId: prepared.pendingId, version: 1 })
          .catch((e: unknown) => e),
      )
      const stored = await tx.execute(sql`
        select (select coalesce(json_agg(a), '[]'::json) from audit_events a
            where a.organization_id = ${w.org.id}) as audit,
          (select coalesce(json_agg(r), '[]'::json) from approval_requests r
            where r.organization_id = ${w.org.id}) as requests,
          (select coalesce(json_agg(e), '[]'::json) from provider_events e
            where e.organization_id = ${w.org.id}) as events`)
      const everything = JSON.stringify({ outputs, lines, stored: stored.rows }, (_k, v) =>
        v instanceof Error ? { message: v.message, data: (v as { data?: unknown }).data } : v,
      )
      expect(everything).toContain('a91c')
      expect(everything).not.toContain('PLANTEDsecret')
      expect(everything).not.toContain('sk_test_')
    }))
})

describe('a planted key on the failure paths', T, () => {
  it('is in no error, email, approval screen or log when tests fail and requests end', () =>
    withRollback(async (tx) => {
      const w = await paystackWorld(tx)
      const lines: unknown[] = []
      for (const level of ['info', 'warn', 'error'] as const) {
        vi.spyOn(logger, level).mockImplementation((...args: unknown[]) => {
          lines.push(args)
        })
      }
      const seen: unknown[] = []
      const keep = async (p: Promise<unknown>) => seen.push(await p.catch((e: unknown) => e))
      const aisha = clientAs(tx, w.aisha.user, { activeOrganizationId: w.org.id })
      const owner = clientAs(tx, w.org.owner, { activeOrganizationId: w.org.id })
      const test = (secretKey: string, entityId = w.victoria.id) =>
        aisha.client.paystack.prepare({ entityId, secretKey, settlementAccountId: w.wema })
      // The fake's switches: a refused key, then live where live keys are off.
      await keep(test('sk_test_PLANTEDsecretrejected0a91c'))
      await keep(test('sk_live_PLANTEDsecret0000a91c'))
      await keep(test('sk_test_PLANTEDsecret bad key'))
      await keep(test('pk_test_PLANTEDsecret0000a91c'))
      await keep(test(PLANTED, w.parkview.id))
      for (const end of ['reject', 'cancel'] as const) {
        const prepared = await test(PLANTED)
        const sent = await aisha.client.paystack.request({
          pendingId: prepared.pendingId,
          reason: 'Transfers',
        })
        if (sent.status !== 'waiting') throw new Error('expected waiting')
        await keep(owner.client.approvals.get({ id: sent.requestId }))
        await keep(owner.client.approvals.list({}))
        await keep(
          end === 'reject'
            ? owner.client.approvals.decide({
                requestId: sent.requestId,
                decision: 'reject',
                comment: 'No',
              })
            : aisha.client.approvals.cancel({ id: sent.requestId }),
        )
      }
      const stored = await tx.execute(sql`
        select (select json_agg(a) from audit_events a
            where a.organization_id = ${w.org.id}) as audit,
          (select json_agg(r) from approval_requests r
            where r.organization_id = ${w.org.id}) as requests`)
      const everything = JSON.stringify(
        { seen, lines, stored: stored.rows, mail: [aisha.mailer, owner.mailer] },
        (_k, v) =>
          v instanceof Error ? { message: v.message, data: (v as { data?: unknown }).data } : v,
      )
      expect(everything).toContain('a91c')
      expect(everything).not.toContain('PLANTEDsecret')
    }))
})

describe('another organization’s Paystack ids', T, () => {
  it('answer NOT_FOUND on every procedure', () =>
    withRollback(async (tx) => {
      const theirs = await paystackWorld(tx)
      const { pendingId } = await (async () => {
        const c = clientAs(tx, theirs.aisha.user, {
          activeOrganizationId: theirs.org.id,
          paystack: acceptingGateway(),
        }).client.paystack
        return c.prepare({
          entityId: theirs.victoria.id,
          secretKey: PLANTED,
          settlementAccountId: theirs.wema,
        })
      })()
      const mine = await createOrganization(tx)
      const c = clientAs(tx, mine.owner, { paystack: acceptingGateway() }).client.paystack
      const calls: [string, () => Promise<unknown>][] = [
        [
          'prepare',
          () =>
            c.prepare({
              entityId: theirs.victoria.id,
              secretKey: 'sk_test_another0000000000000000000000b77e',
              settlementAccountId: theirs.wema,
            }),
        ],
        ['request', () => c.request({ pendingId })],
        ['discard', () => c.discard({ pendingId })],
        [
          'changeSettlement',
          () =>
            c.changeSettlement({
              connectionId: pendingId,
              settlementAccountId: theirs.wema,
              version: 1,
            }),
        ],
        ['disconnect', () => c.disconnect({ connectionId: pendingId, version: 1 })],
        ['virtualAccounts', () => c.virtualAccounts({ entityId: theirs.victoria.id })],
        ['retryVirtualAccounts', () => c.retryVirtualAccounts({ entityId: theirs.victoria.id })],
        ['saleAccount', () => c.saleAccount({ subscriptionId: pendingId })],
      ]
      for (const [name, call] of calls) {
        await expect(call(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      expect(await c.companies({ entityId: theirs.victoria.id })).toMatchObject({
        items: [],
        total: 0,
      })
      const rows = await tx.execute<{ status: string }>(sql`select status::text as status
        from paystack_connections where id = ${pendingId}`)
      expect(rows.rows[0]?.status).toBe('pending')
    }))
})
