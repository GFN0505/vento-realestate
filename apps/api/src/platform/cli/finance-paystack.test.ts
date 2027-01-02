import { preparePaystackInput } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { createMemoryTransport } from '@/email/transports/memory'
import type { PaystackTransport } from '@/integrations/paystack/gateway'
import { connections, depsOf, testKey } from '@/modules/finance/paystack/paystack.test-world'
import { preparePaystack } from '@/modules/finance/paystack/prepare'
import {
  vaOf,
  vaWorld,
} from '@/modules/finance/paystack/virtual-accounts/virtual-accounts.test-world'
import { createMemoryStorage } from '@/storage/memory-driver'
import { withRollback } from '@/test/db'
import { memoryIo } from './io'
import { runCommand } from './run'

// `pnpm finance paystack-sweep` (Finance slice 11 plan §5 "Sweep"; decisions 0064, 0088): every
// minute from cron it cancels connections tested but never sent within 24 hours (keys wiped),
// queues buyers who need their own account and gives them one. Counts only, never a name; by
// hand it needs a super-admin.

async function sweep(
  db: DbOrTx,
  o: { scheduled: boolean; by?: string; paystack?: PaystackTransport; now?: Date },
) {
  const io = memoryIo([])
  const code = await runCommand('finance', ['paystack-sweep', ...(o.by ? ['--by', o.by] : [])], {
    db,
    io,
    operator: 'cron@api-1',
    mailer: createMemoryTransport(),
    storage: createMemoryStorage(),
    paystack: o.paystack,
    now: () => o.now ?? new Date(),
    scheduled: o.scheduled,
  })
  return { code, io }
}

describe('finance paystack-sweep', { timeout: 120_000 }, () => {
  it('gives buyers their own account from cron and prints counts only', () =>
    withRollback(async (tx) => {
      const w = await vaWorld(tx)
      await w.sell('A-02', w.adaeze.id)
      await w.connect()
      const { code, io } = await sweep(tx, { scheduled: true, paystack: w.fake })
      expect(code).toBe(0)
      const line = io.output.at(-1) ?? ''
      expect(line).toMatch(
        /^Unsent connections cancelled: \d+\. Payments checked: \d+ \(receipted \d+, to Unmatched money in \d+, not money \d+, to try again \d+, given up \d+\)\. Receipts emailed late: \d+\. Card checkouts checked: \d+ \(paid \d+, expired \d+, waiting \d+, Paystack didn't answer \d+\)\. Organizations: \d+\. Buyers queued: [1-9]\d*\. Companies run: [1-9]\d*\. Accounts given: [1-9]\d*\. Need attention: \d+\. Waiting to try again: \d+\. Stopped by Paystack: \d+\. Paused from the console: \d+\. Running elsewhere: \d+\. Failed to run: \d+\.$/,
      )
      expect(line).not.toMatch(/Victoria|Adaeze|99\d{8}/)
      expect(await vaOf(tx, w.org.id, w.adaeze.id)).toMatchObject({ status: 'active' })
    }))

  it('cancels a connection tested but never sent within 24 hours, wiping its key', () =>
    withRollback(async (tx) => {
      const w = await vaWorld(tx)
      await preparePaystack(
        w.ctx.tunde,
        preparePaystackInput.parse({
          entityId: w.victoria.id,
          secretKey: testKey('Unsent'),
          settlementAccountId: w.wema,
        }),
        depsOf(w.fake),
      )
      await sweep(tx, { scheduled: true, paystack: w.fake })
      expect((await connections(tx, w.org.id))[0]?.status).toBe('pending')
      const later = new Date(Date.now() + 25 * 3_600_000)
      const { io } = await sweep(tx, { scheduled: true, paystack: w.fake, now: later })
      expect(io.output.at(-1)).toMatch(/^Unsent connections cancelled: [1-9]/)
      expect((await connections(tx, w.org.id))[0]).toMatchObject({
        status: 'cancelled',
        secret_key_ciphertext: null,
        secret_key_hash: null,
      })
    }))

  it('needs a super-admin by hand', () =>
    withRollback(async (tx) => {
      const w = await vaWorld(tx)
      expect((await sweep(tx, { scheduled: false, paystack: w.fake })).code).toBe(1)
      expect(
        (await sweep(tx, { scheduled: false, by: 'nobody@example.com', paystack: w.fake })).code,
      ).toBe(1)
    }))
})
