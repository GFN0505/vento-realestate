import { lagosTodayIso } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { clientAs } from '@/test/router-client'
import { paymentSettings } from './schema'
import { seedOverdue } from './seed-overdue'
import { TUNDE_OVERDUE } from './seed-overdue-data'
import { threadWorld } from './seed-thread.test-world'

// The golden thread's overdue chase (Sales slice 7 plan §7): Overdue buyers reads "₦12,600,000
// overdue · 1 buyer" with Tunde Bakare 61–90 days behind, and Home "Tunde Bakare promised to pay
// today", from Grace's call, after her reminder. Once only.

describe('seedOverdue', { timeout: 240_000 }, () => {
  it('logs Grace’s call to Tunde Bakare, who promised to pay today, once', () =>
    withRollback(async (tx) => {
      const w = await threadWorld(tx)
      const input = { organizationId: w.org.id, grace: w.grace.user, storage: w.storage }
      expect(await seedOverdue(tx, input)).toEqual({ calls: 1, reminders: 1 })
      expect(await seedOverdue(tx, input)).toEqual({ calls: 0, reminders: 0 })

      const { client } = clientAs(tx, w.grace.user)
      const list = await client.sales.overdue.list({})
      expect(list.totals).toMatchObject({ amountNgnApprox: TUNDE_OVERDUE, buyers: 1, sales: 1 })
      const today = lagosTodayIso()
      expect(list.items[0]).toMatchObject({
        buyer: { name: 'Tunde Bakare' },
        unit: { number: 'C-09' },
        amount: TUNDE_OVERDUE,
        rows: 3,
        bucket: '61-90',
        promiseOn: today,
        lastContact: { kind: 'call', outcome: 'promised_to_pay' },
      })
      // Grace's reminder came first, then the call: both are on the sale's card.
      const history = await client.sales.calls.history({
        subscriptionId: list.items[0]?.subscriptionId ?? '',
      })
      expect(history.items.map((i) => i.kind)).toEqual(['call', 'reminder'])
      expect(history.items[1]).toMatchObject({ reminderKind: 'manual', status: 'sent' })
      // Automatic reminders stay off, as for a new customer.
      expect(
        await tx.select().from(paymentSettings).where(eq(paymentSettings.organizationId, w.org.id)),
      ).toEqual([])
      const home = await client.sales.home({})
      expect(home.overdue).toEqual(list.totals)
      expect(home.queue.promises).toEqual([
        expect.objectContaining({
          buyerName: 'Tunde Bakare',
          unitNumber: 'C-09',
          amount: TUNDE_OVERDUE,
        }),
      ])
    }))
})
