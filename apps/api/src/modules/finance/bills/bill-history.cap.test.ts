import { describe, expect, it } from 'vitest'
import { actorOf } from '@/access/context'
import { recordAudit } from '@/modules/audit/audit.service'
import { withRollback } from '@/test/db'
import { BILL_TARGET } from './approvals-keys'
import { payAs, payInput, payWorld } from './bills.pay.test-world'

// A bill's history shows its newest 50 events (plan §7 *History*): once a bill has more, the
// oldest drop off, never the latest payment. Events in one transaction share a time and order
// by id, as they were written.

const T = { timeout: 120_000 }

describe('a bill’s history past 50 events', () => {
  it('keeps the newest 50, in time order, with the latest payment last', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const ctx = await w.ctx()
      for (let i = 0; i < 55; i += 1) {
        await recordAudit(tx, {
          organizationId: w.org.id,
          action: 'finance.bill.updated',
          actor: actorOf(ctx),
          target: { type: BILL_TARGET, id: w.billId, label: 'BILL-0001' },
        })
      }
      await payAs(tx, w, await payInput(w, w.billId, '10535000.00'))
      const { history } = await w.client().finance.bills.get({ id: w.billId })
      expect(history).toHaveLength(50)
      // 3 + 55 + 1 = 59 events: created, sent and approved are the oldest and drop off.
      expect(history.map((e) => e.kind)).not.toContain('created')
      expect(history.at(-1)).toMatchObject({ kind: 'payment_recorded', amount: '10535000.00' })
      expect(history.map((e) => e.at)).toEqual([...history.map((e) => e.at)].sort())
    }),
  )
})
