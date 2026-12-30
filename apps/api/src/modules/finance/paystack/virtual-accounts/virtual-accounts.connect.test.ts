import { preparePaystackInput } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { runAfterCommit } from '@/approvals/after-commit'
import { createMemoryTransport } from '@/email/transports/memory'
import { withRollback } from '@/test/db'
import { approve, auditsOf, depsOf, testKey, WHY } from '../paystack.test-world'
import { preparePaystack } from '../prepare'
import { requestConnection } from '../request'
import { startVirtualAccounts } from './runner'
import { vaOf, vasOf, vaWorld } from './virtual-accounts.test-world'

// Connecting with buyers' accounts in place (plan §2 rules 3, 6; decision 0087). The real probe:
// a key that reads a company's buyers' accounts is on that company's Paystack account, so a
// different key of it is refused in another company, and a key change in the same company keeps
// the accounts. A different Paystack account retires them in the approving transaction. Approval
// starts the first batch after commit.

type World = Awaited<ReturnType<typeof vaWorld>>

/** Victoria live on the fake with Adaeze's account made. */
async function live(tx: Parameters<Parameters<typeof withRollback>[0]>[0]) {
  const w = await vaWorld(tx)
  await w.sell('A-02', w.adaeze.id)
  await w.connect()
  await w.seed()
  expect(await w.run()).toMatchObject({ assigned: 1 })
  return w
}

const prepare = (w: World, key: string, entityId: string, account: string) =>
  preparePaystack(
    w.ctx.tunde,
    preparePaystackInput.parse({ entityId, secretKey: key, settlementAccountId: account }),
    depsOf(w.fake),
  )

describe('the account probe', { timeout: 120_000 }, () => {
  it('refuses a different key of the same Paystack account in another company', () =>
    withRollback(async (tx) => {
      const w = await live(tx)
      await expect(prepare(w, testKey('Second'), w.parkview.id, w.access)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'key_in_use' },
        message:
          'This key is already connected for Victoria Gardens Dev. Ltd. Each company connects its own Paystack account.',
      })
      // Another Paystack account is welcome.
      const other = await prepare(w, testKey('other2'), w.parkview.id, w.access)
      expect(other.sameAccount).toBeNull()
    }))

  it('finds a rotated key on the same account by reading a buyer’s account', () =>
    withRollback(async (tx) => {
      const w = await live(tx)
      const before = await vaOf(tx, w.org.id, w.adaeze.id)
      const rotated = await prepare(w, testKey('Rotated'), w.victoria.id, w.wema)
      expect(rotated.sameAccount).toBe(true)
      const sent = await requestConnection(w.ctx.tunde, {
        pendingId: rotated.pendingId,
        reason: WHY,
      })
      if (sent.status !== 'waiting') throw new Error('expected waiting')
      await approve(w.ctx.owner, sent.requestId)
      expect(await vaOf(tx, w.org.id, w.adaeze.id)).toEqual(before)
      // Still printable: the new live connection is on the same lineage.
      expect(
        (
          await w.client(w.grace.user).client.paystack.saleAccount({
            subscriptionId: (await w.sell('A-03', w.adaeze.id)) ?? '',
          })
        )?.accountNumber,
      ).toBe(before?.account_number)
    }))

  it('tells the approver how many buyers a different account replaces, then retires them', () =>
    withRollback(async (tx) => {
      const w = await live(tx)
      const before = await vaOf(tx, w.org.id, w.adaeze.id)
      const moved = await prepare(w, testKey('other3'), w.victoria.id, w.wema)
      expect(moved.sameAccount).toBe(false)
      const sent = await requestConnection(w.ctx.tunde, { pendingId: moved.pendingId, reason: WHY })
      if (sent.status !== 'waiting') throw new Error('expected waiting')
      const detail = await w.client(w.org.owner).client.approvals.get({ id: sent.requestId })
      expect(JSON.stringify(detail)).toContain(
        "A different Paystack account: 1 buyer's account will be replaced. Letters already sent show the old numbers.",
      )
      await approve(w.ctx.owner, sent.requestId)
      expect((await vasOf(tx, w.org.id)).map((r) => [r.status, r.retired_reason])).toEqual([
        ['retired', 'account_changed'],
      ])
      // One row per buyer (never the number) and the company's summary, with the request.
      const audits = await auditsOf(tx, w.org.id, 'finance.virtual_account.retired')
      const perBuyer = audits.filter((a) => a.targetType === 'contact')
      const summary = audits.filter((a) => a.targetType === 'entity')
      expect(perBuyer).toHaveLength(1)
      expect(perBuyer[0]).toMatchObject({
        targetId: w.adaeze.id,
        metadata: {
          entityId: w.victoria.id,
          connectionId: moved.pendingId,
          virtualAccountId: before?.id,
          previousStatus: 'active',
          bank: 'Test Bank',
          reason: 'account_changed',
          approvalRequestId: sent.requestId,
        },
      })
      expect(JSON.stringify(perBuyer[0]?.metadata)).not.toContain(before?.account_number ?? '-')
      expect(summary.map((a) => a.metadata)).toMatchObject([
        { retired: 1, reason: 'account_changed', approvalRequestId: sent.requestId },
      ])
      // A new account follows on the new Paystack account.
      expect((await w.seed()).inserted).toBe(1)
      expect(await w.run()).toMatchObject({ assigned: 1 })
      const rows = await vasOf(tx, w.org.id)
      expect(rows.map((r) => r.status)).toEqual(['retired', 'active'])
      expect(rows[1]?.connection_id).toBe(moved.pendingId)
    }))
})

describe('approving a connection', { timeout: 120_000 }, () => {
  it('queues the company’s buyers and starts their accounts after commit', () =>
    withRollback(async (tx) => {
      const w = await vaWorld(tx)
      await w.sell('A-02', w.adaeze.id)
      const prepared = await prepare(w, testKey(), w.victoria.id, w.wema)
      const sent = await requestConnection(w.ctx.tunde, {
        pendingId: prepared.pendingId,
        reason: WHY,
      })
      if (sent.status !== 'waiting') throw new Error('expected waiting')
      const decided = await approve(w.ctx.owner, sent.requestId)
      expect(decided.afterCommit).not.toBeNull()
      expect(await vasOf(tx, w.org.id)).toEqual([])
      await runAfterCommit(
        { db: tx, mailer: createMemoryTransport(), paystack: w.fake },
        w.org.id,
        decided,
      )
      // The run started in this process: asking again hands back that run.
      await startVirtualAccounts(tx, w.org.id, w.victoria.id, { transport: w.fake })
      expect(await vaOf(tx, w.org.id, w.adaeze.id)).toMatchObject({ status: 'active' })
    }))

  it('queues nobody where Paystack offers no virtual accounts', () =>
    withRollback(async (tx) => {
      const w = await vaWorld(tx)
      await w.sell('A-02', w.adaeze.id)
      const prepared = await prepare(w, testKey('novas'), w.victoria.id, w.wema)
      const sent = await requestConnection(w.ctx.tunde, {
        pendingId: prepared.pendingId,
        reason: WHY,
      })
      if (sent.status !== 'waiting') throw new Error('expected waiting')
      expect((await approve(w.ctx.owner, sent.requestId)).afterCommit).toBeNull()
    }))
})
