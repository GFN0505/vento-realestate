import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { owedScenario } from './owed.test-world'

// Collected (Finance slice 1 §2): the overview's tile is Receipts' month line for the same company
// and day, to the kobo, and Home's *Collected this month* reads the same SQL.

describe('Collected', { timeout: 60_000 }, () => {
  it('equals Receipts’ month line for all companies and for each company', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const held = await w.record(w.tunde.user, w.sales.late, '6000000.00', {
        method: 'cash',
        email: false,
      })
      expect(held.held).toBe(true)
      const { client } = w.client(w.aisha.user)
      for (const entityId of [undefined, w.victoria.id, w.parkview.id]) {
        const input = entityId ? { entityId } : {}
        const tile = (await client.finance.overview(input)).collected?.thisMonth
        const receipts = await client.finance.receipts.list(input)
        expect({ entityId, tile }).toMatchObject({
          entityId,
          tile: {
            amountNgn: receipts.monthTotalNgn,
            heldNgn: receipts.monthHeldNgn,
            count: receipts.monthCount,
          },
        })
      }
    }))

  it('agrees with Home’s Collected this month', () =>
    withRollback(async (tx) => {
      const w = await owedScenario(tx)
      const { client } = w.client(w.aisha.user)
      const tile = (await client.finance.overview({})).collected?.thisMonth
      const home = await client.finance.home({})
      expect(home.collected).toMatchObject({ amountNgn: tile?.amountNgn, count: tile?.count })
      expect(tile?.count).toBeGreaterThan(0)
    }))
})
