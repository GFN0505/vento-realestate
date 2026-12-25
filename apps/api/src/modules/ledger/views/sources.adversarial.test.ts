import { addDays, lagosTodayIso } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { reverseGoods } from '@/modules/projects/goods.service'
import { afterApproval, procurementWorld, receive } from '@/modules/projects/procurement.test-world'
import { withRollback } from '@/test/db'
import { createPurchaseOrder, startBooks } from '@/test/factories'
import { clientAs } from '@/test/router-client'

// Goods received inside the opening balances, reversed afterwards: posted fresh, worded with the
// goods received reference and day (Finance slice 4 plan §2 "Covered original").

describe('covered goods reversal', { timeout: 120_000 }, () => {
  it('names the goods received and its day, with no mirror to link', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, {
        status: 'approved',
        lines: [{ phase: 'substructure', quantity: '2000', rate: '9800' }],
      })
      const day = lagosTodayIso(afterApproval(po))
      const out = await receive(w, po, {
        lines: [{ poLineId: po.lines[0]?.id ?? '', accepted: '1200' }],
      })
      await startBooks(tx, w.org, w.victoria.id, { startOn: addDays(day, 1) })
      await reverseGoods(await w.ctxOf(w.olumide.user), { id: out.receipt.id, reason: 'Wrong PO' })
      const j = clientAs(tx, w.org.owner).client.accounting.journals
      const { items } = await j.list({ entityId: w.victoria.id, q: out.receipt.reference })
      expect(items).toHaveLength(1)
      expect(await j.get({ id: items[0]?.id ?? '' })).toMatchObject({
        source: { type: 'grn', event: 'reversed_covered' },
        reverses: null,
        reversedBy: null,
        covered: {
          label: `goods received ${out.receipt.reference}`,
          on: day,
          openingEntry: null,
        },
        postedEarlyFor: null,
      })
    }))
})
