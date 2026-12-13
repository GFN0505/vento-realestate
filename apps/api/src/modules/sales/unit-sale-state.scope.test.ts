import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { saleInput, subscribeWorld } from './subscriptions.test-world'

// Scope for slice 3's reads (PR 6 code review): a member limited to another company sees no unit,
// hold or sale of Victoria Gardens, and its Sales home counts none of its offers; a member limited
// to the project sees them.

describe('hold, sale and Sales home tiles within a member’s limits', () => {
  it('hides Victoria Gardens’ hold, sale and offers from a member limited to Parkview', () =>
    withRollback(async (tx) => {
      const w = await subscribeWorld(tx)
      const a02 = await w.unitId('A-02')
      const a03 = await w.unitId('A-03')
      const { client } = w.client(w.grace.user)
      await client.sales.reservations.create({ unitId: a02, buyer: { contactId: w.adaeze.id } })
      await client.sales.subscriptions.create(
        saleInput({
          unitId: a03,
          contactId: w.chidi.id,
          priceListId: w.list.id,
          listPrice: '85000000.00',
          plan: w.plan24,
          emailLetter: false,
        }),
      )

      const funmi = w.client(w.funmi.user).client
      await expect(funmi.sales.units.get({ id: a02 })).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(funmi.sales.units.get({ id: a03 })).rejects.toMatchObject({ code: 'NOT_FOUND' })
      const home = await funmi.sales.home({})
      expect(home.offersWaiting).toEqual({ count: 0, forDeposit: 0, forKyc: 0 })
      expect(home.booked.valueThisYear).toBe('0.00')

      const halima = w.client(w.halima.user).client
      expect((await halima.sales.units.get({ id: a02 })).hold).toMatchObject({
        buyer: { name: 'Adaeze Okonkwo' },
        can: { extend: false, release: false },
      })
      expect((await halima.sales.units.get({ id: a03 })).sale).toMatchObject({
        buyerName: 'Chidi Eze',
      })
      expect((await halima.sales.home({})).offersWaiting.count).toBe(1)
      // The shell's project filter narrows further: Parkview has none.
      expect((await halima.sales.home({ projectId: w.pv.id })).offersWaiting.count).toBe(0)
    }))
})
