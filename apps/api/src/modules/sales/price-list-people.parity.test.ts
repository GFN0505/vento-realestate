import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { createPriceList, createUnits, createUnitType } from '@/test/factories'
import { createPriceList as draftList, sendPriceList } from './price-lists.service'
import { priceListDetail, priceListPeopleForAsk } from './price-lists-read'
import { defaultPriceRule, IN_8_WEEKS, salesWorld, TODAY } from './sales.test-world'
import { unitDetail } from './units-read'

// Ask brick 2 (plan §11 *Parity*): who sent a unit's price list and who approved it, as the list
// sheet says (`priceListDetail.approvedBy`) and its Activity names the sender. A list sent again
// after a rejection names the send the approval answered.

const T = { timeout: 60_000 }

describe('priceListPeopleForAsk', T, () => {
  it("names the sender and approvers as the list's sheet, for each list in a unit's history", () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      await defaultPriceRule(tx, w.org)
      const t3 = await createUnitType(tx, w.org, w.vg)
      const { units } = await createUnits(tx, w.org, w.vg, { type: t3, numbers: ['A-01'] })
      const base = await createPriceList(tx, w.org, w.vg, {
        status: 'approved',
        effectiveFrom: TODAY,
        prices: [{ typeId: t3.id, price: '85000000.00' }],
      })
      const maker = await w.ctxOf(w.grace.user)
      const list = await draftList(
        maker,
        {
          projectId: w.vg.id,
          name: 'Phase 3 prices',
          effectiveFrom: IN_8_WEEKS,
          note: null,
          prices: [{ typeId: t3.id, price: '92000000.00' }],
          unitPrices: [],
          charges: [],
        },
        TODAY,
      )
      const send = async () => {
        const { version } = await priceListDetail(maker, list.id, TODAY)
        const out = await sendPriceList(
          maker,
          { id: list.id, expectedVersion: version, reason: 'Roof slab complete' },
          TODAY,
        )
        return out.list.waiting?.requestId ?? ''
      }
      const first = await send()
      await w.as(w.aisha.user).approvals.decide({
        requestId: first,
        decision: 'reject',
        comment: 'Too high',
      })
      // Grace sends it again; Aisha approves that one.
      const second = await send()
      await w.as(w.aisha.user).approvals.decide({ requestId: second, decision: 'approve' })

      const viewer = await w.ctxOf(w.viewer.user)
      const detail = await priceListDetail(viewer, list.id, TODAY)
      const people = await priceListPeopleForAsk(viewer, [list.id, base.id])
      expect(people.get(list.id)).toEqual({
        sent: { actor: expect.objectContaining({ name: 'Grace Umeh' }), on: TODAY },
        approvedBy: detail.approvedBy.map((a) => a.name),
        approvedOn: TODAY,
      })
      expect(detail.approvedBy.map((a) => a.name)).toEqual(['Aisha Bello'])
      // Approved without a request (made before Vento, or no rule): no sender, no approvers.
      expect(people.get(base.id)).toEqual({ sent: null, approvedBy: [], approvedOn: TODAY })

      const unit = await unitDetail({ ...viewer, user: w.viewer.user }, units[0]?.id ?? '', TODAY)
      expect(unit.priceHistory.map((h) => h.listId).sort()).toEqual([list.id, base.id].sort())
      for (const h of unit.priceHistory) expect(people.has(h.listId), h.name).toBe(true)
    }))

  it("leaves out lists outside the person's project limits", () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const t3 = await createUnitType(tx, w.org, w.vg)
      const base = await createPriceList(tx, w.org, w.vg, {
        status: 'approved',
        effectiveFrom: TODAY,
        prices: [{ typeId: t3.id, price: '85000000.00' }],
      })
      const parkviewOnly = await w.ctxOf(w.funmi.user)
      expect((await priceListPeopleForAsk(parkviewOnly, [base.id])).size).toBe(0)
      expect((await priceListPeopleForAsk(parkviewOnly, [])).size).toBe(0)
    }))
})
