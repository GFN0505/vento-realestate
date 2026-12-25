import { addDays, lagosTodayIso } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { reverseGoods } from '@/modules/projects/goods.service'
import { afterApproval, procurementWorld, receive } from '@/modules/projects/procurement.test-world'
import { withRollback } from '@/test/db'
import { createPurchaseOrder, startBooks } from '@/test/factories'
import { ledgerOf } from '../posting.test-world'
import { runCatchUp } from './run'

// Goods received in the catch-up (Finance slice 3 plan §2 "Covered or posted", §6): a delivery
// recorded after the start and before the approval posts on its own day, its reversal after it as
// a mirror; one counted in the opening balances is covered and only its later reversal posts.

async function setUp(tx: Parameters<typeof procurementWorld>[0]) {
  const w = await procurementWorld(tx)
  const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, {
    status: 'approved',
    lines: [{ phase: 'substructure', quantity: '2000', rate: '9800' }],
  })
  const day = lagosTodayIso(afterApproval(po))
  const lines = [{ poLineId: po.lines[0]?.id ?? '', accepted: '1000' }]
  return { w, po, day, lines }
}

describe('goods received in the catch-up', () => {
  it('a delivery after the start posts on its day, and its reversal mirrors it after', () =>
    withRollback(async (tx) => {
      const { w, po, lines } = await setUp(tx)
      // Received and reversed now, so both are dated today (an hour after approval would be
      // tomorrow after 23:00 Lagos, after its own reversal).
      const day = lagosTodayIso()
      const out = await receive(w, po, { lines, now: new Date() })
      await reverseGoods(await w.ctxOf(w.olumide.user), { id: out.receipt.id, reason: 'Wrong PO' })
      await startBooks(tx, w.org, w.victoria.id, { startOn: addDays(day, -1) })
      expect(await runCatchUp(tx, w.org.id, w.victoria.id)).toMatchObject({
        outcome: 'finished',
        posted: 2,
      })
      const [received, reversed, ...rest] = await ledgerOf(tx, w.org.id)
      expect(rest).toEqual([])
      expect(received).toMatchObject({
        key: 'grn:received',
        entryDate: day,
        lines: ['Dr 1420 9800000.00', 'Cr 2120 9800000.00'],
      })
      expect(reversed).toMatchObject({ key: 'grn:reversed', reverses: received?.id })
    }))

  it('a delivery counted in the opening balances posts nothing; its later reversal posts fresh', () =>
    withRollback(async (tx) => {
      const { w, po, day, lines } = await setUp(tx)
      const out = await receive(w, po, { lines })
      await startBooks(tx, w.org, w.victoria.id, { startOn: day })
      expect(await runCatchUp(tx, w.org.id, w.victoria.id)).toMatchObject({ posted: 0 })
      await reverseGoods(await w.ctxOf(w.olumide.user), { id: out.receipt.id, reason: 'Wrong PO' })
      expect((await ledgerOf(tx, w.org.id)).map((e) => e.key)).toEqual(['grn:reversed_covered'])
    }))
})
