import { monthEndBefore, monthEndOf, monthLockedMessage } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { endingWorld } from '@/modules/sales/ending/ending.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { startBooks } from '@/test/factories'
import { setLockForTest } from '@/test/lock-books'

// What a lock refuses elsewhere (Finance slice 6 plan §5 "Refusal words", "The ending request",
// §9): a receipt dated in a locked month, in the spec's words with the date typed, while the day
// after the lock is open; and asking to end a sale with money received, dated in a locked month,
// refused at the request (its refund due would post that day) rather than a week later.

const T = { timeout: 90_000 }

/** Last month-end, locked; the one before it, the books' start. */
const LOCKED = monthEndBefore(TODAY)
const START = monthEndBefore(LOCKED)

describe('a locked month, elsewhere', T, () => {
  it('refuses a receipt dated in it in the spec’s words; today’s posts', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      const sub = await w.paidSale('A-02')
      // Sold at the start, so a receipt last month is a date it could have.
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update subscriptions set subscribed_on = ${START} where id = ${sub}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      await startBooks(tx, w.org, w.victoria.id, { startOn: START })
      await setLockForTest(tx, w.org, w.victoria.id, LOCKED)
      await expect(
        w.record(w.tunde.user, sub, '500000.00', { receivedOn: LOCKED, reference: 'TRF-LOCKED' }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'books_locked' },
        message: monthLockedMessage(w.victoria.name, LOCKED, LOCKED),
      })
      await expect(
        w.record(w.tunde.user, sub, '500000.00', { receivedOn: TODAY, reference: 'TRF-OPEN' }),
      ).resolves.toMatchObject({ receipt: { amount: '500000.00' } })
    }))

  it('refuses asking to end a sale with money received, dated in it', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      const sub = await w.paidSale('A-02')
      await startBooks(tx, w.org, w.victoria.id, { startOn: START })
      await setLockForTest(tx, w.org, w.victoria.id, monthEndOf(TODAY))
      await expect(w.end(w.grace.user, sub, 'cancelled')).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'books_locked' },
        message: monthLockedMessage(w.victoria.name, TODAY, monthEndOf(TODAY)),
      })
      expect(await w.endingRow(sub)).toBeNull()
      expect(await w.status(sub)).toBe('active')
    }))
})
