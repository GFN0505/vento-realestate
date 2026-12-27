import { describe, expect, it } from 'vitest'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { postingWorld } from '../posting.test-world'
import { lineText } from './openings.test-world'
import { workedOutAsAt, workedOutLines } from './worked-out'

// The close checklist's path through the worked-out rules (Finance slice 6 PR 2): naira receipts
// summed per sale and buyer in SQL must give exactly the lines the openings' per-receipt path
// gives, charges capped per receipt included; foreign receipts stay one line per rate.

describe('the worked-out rules as at a day', { timeout: 120_000 }, () => {
  it('give the openings’ own lines with naira receipts grouped in SQL', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      // Several naira receipts on one sale, one with a legal fee (charges), and pound receipts
      // at two rates.
      const naira = await w.paidSale('A-02')
      await w.record(w.tunde.user, naira, '2000000.37', { reference: 'TRF-2' })
      await w.record(w.tunde.user, naira, '0.01', { reference: 'TRF-3' })
      const withFee = await w.parkviewSaleWithFee()
      await w.record(w.tunde.user, withFee, '30000000.00', {
        account: w.access,
        reference: 'TRF-FEE',
      })
      await w.record(w.tunde.user, withFee, '1000000.00', {
        account: w.access,
        reference: 'TRF-FEE-2',
      })
      const pound = await w.paidSale('C-01', { fx: '1960.123457' })
      await w.record(w.tunde.user, pound, '2500.37', {
        ...w.gbp('1949.654321'),
        reference: 'TRF-G2',
      })
      const kinds = new Set<string>()
      for (const entityId of [w.victoria.id, w.parkview.id]) {
        const at = { organizationId: w.org.id, entityId, asAt: TODAY }
        const openings = await workedOutLines(tx, { ...at, startOn: TODAY, countedGrnIds: [] })
        const grouped = await workedOutAsAt(tx, at, [])
        for (const l of grouped) kinds.add(`${l.kind} ${l.currency}`)
        expect(grouped.map(lineText).sort()).toEqual(openings.lines.map(lineText).sort())
        expect(grouped.map((l) => JSON.stringify(l.dims)).sort()).toEqual(
          openings.lines.map((l) => JSON.stringify(l.dims)).sort(),
        )
      }
      expect([...kinds].sort()).toEqual([
        'buyer_charges_held NGN',
        'buyer_money_held GBP',
        'buyer_money_held NGN',
      ])
    }))
})
