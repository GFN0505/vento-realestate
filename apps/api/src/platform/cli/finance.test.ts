import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { createMemoryTransport } from '@/email/transports/memory'
import { AFTER, catchUpWorld } from '@/modules/ledger/catch-up/catch-up.test-world'
import { ledgerOf, START } from '@/modules/ledger/posting.test-world'
import { withRollback } from '@/test/db'
import { memoryIo } from './io'
import { runCommand } from './run'

// `pnpm finance catch-up` (Finance slice 3 plan §6, decision 0064): every 15 minutes from cron,
// it carries on every unfinished catch-up, stopped ones included; counts only, never a name; by
// hand it needs a super-admin.

async function catchUp(db: DbOrTx, scheduled: boolean, by?: string) {
  const io = memoryIo([])
  const code = await runCommand('finance', ['catch-up', ...(by ? ['--by', by] : [])], {
    db,
    io,
    operator: 'cron@api-1',
    mailer: createMemoryTransport(),
    now: () => new Date(),
    scheduled,
  })
  return { code, io }
}

describe('finance catch-up', { timeout: 120_000 }, () => {
  it('posts an unfinished company’s records from cron and prints counts only', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      const sub = await w.offerOn('A-02', w.adaeze.id, START)
      await w.record(w.tunde.user, sub, '1000000.00', { receivedOn: AFTER(2) })
      await w.start()
      const { code, io } = await catchUp(tx, true)
      expect(code).toBe(0)
      const line = io.output.at(-1) ?? ''
      expect(line).toMatch(
        /^Companies: \d+\. Finished: \d+\. Stopped on a record: \d+\. Running elsewhere: \d+\. Failed to run: \d+\. Records posted: [1-9]\d*\.$/,
      )
      expect(line).not.toMatch(/Victoria|Adaeze|RCT-/)
      // Other test files' committed companies may run too: this one's receipt posted.
      expect(await ledgerOf(tx, w.org.id)).toHaveLength(1)
      expect(await w.progress()).toMatchObject({ finished: true })
    }))

  it('carries on a stopped catch-up once the cause is fixed', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      const sub = await w.offerOn('A-02', w.adaeze.id, START)
      await w.record(w.tunde.user, sub, '1000000.00', { receivedOn: AFTER(2) })
      await w.start()
      await w.switchBank(w.wema, false)
      await catchUp(tx, true)
      expect(await w.progress()).toMatchObject({ stopped: true, finished: false })
      await w.switchBank(w.wema, true)
      await catchUp(tx, true)
      expect(await w.progress()).toMatchObject({ stopped: false, finished: true })
    }))

  it('needs a super-admin by hand', () =>
    withRollback(async (tx) => {
      expect((await catchUp(tx, false)).code).toBe(1)
      expect((await catchUp(tx, false, 'nobody@example.com')).code).toBe(1)
    }))
})
