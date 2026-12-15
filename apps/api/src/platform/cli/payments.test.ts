import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { createMemoryTransport } from '@/email/transports/memory'
import { at, remindersWorld } from '@/modules/payments/reminders/reminders.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { memoryIo } from './io'
import { runCommand } from './run'

// `pnpm payments remind` (Sales slice 7 plan §5): daily from cron at 08:00 Lagos; counts only,
// never a buyer's name or email; quiet hours refused; by hand it needs a super-admin.

async function remind(db: DbOrTx, scheduled: boolean, now: Date) {
  const io = memoryIo([])
  const mailer = createMemoryTransport()
  const code = await runCommand('payments', ['remind'], {
    db,
    io,
    operator: 'cron@api-1',
    mailer,
    now: () => now,
    scheduled,
  })
  return { code, io, mailer }
}

describe('payments remind', { timeout: 30_000 }, () => {
  it('sends the day’s reminders from cron and prints counts only', () =>
    withRollback(async (tx) => {
      const w = await remindersWorld(tx)
      const sale = await w.activeSale('A-02', { dueOn: TODAY })
      await w.turnOn()
      const { code, io } = await remind(tx, true, at(TODAY))
      expect(code).toBe(0)
      const line = io.output.at(-1) ?? ''
      expect(line).toMatch(
        /^Organizations: \d+ \(stopped mid-run: \d+\)\. Reminders sent: [1-9]\d*\./,
      )
      expect(line).not.toMatch(/Adaeze|example\.com/)
      // Other test files' organizations may run too: this one's sale got its reminder.
      expect(await w.reminders(sale.id)).toMatchObject([{ status: 'sent' }])
    }))

  it('sends nothing in quiet hours', () =>
    withRollback(async (tx) => {
      const { code, io, mailer } = await remind(tx, true, at(TODAY, '21:00'))
      expect(code).toBe(0)
      expect(io.output.at(-1)).toBe('Quiet hours in Lagos: nothing sent.')
      expect(mailer.messages).toEqual([])
    }))

  it('needs a super-admin by hand', () =>
    withRollback(async (tx) => {
      const { code } = await remind(tx, false, at(TODAY))
      expect(code).toBe(1)
    }))
})
