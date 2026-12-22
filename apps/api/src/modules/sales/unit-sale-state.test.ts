import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { saleInput, subscribeWorld } from './subscriptions.test-world'

// What the unit sheet and Home read from slice 3 (PR 6): the unit's active hold with what the
// viewer may do, its open subscription, and the Sales home's offer and sold tiles.

describe('sales.units.get: hold and sale', () => {
  it('shows the active hold to its maker with Extend and Release, and no sale', () =>
    withRollback(async (tx) => {
      const w = await subscribeWorld(tx)
      const a02 = await w.unitId('A-02')
      const { client } = w.client(w.grace.user)
      await client.sales.reservations.create({ unitId: a02, buyer: { contactId: w.adaeze.id } })
      const unit = await client.sales.units.get({ id: a02 })
      expect(unit.status).toBe('reserved')
      expect(unit.hold).toMatchObject({
        status: 'active',
        buyer: { id: w.adaeze.id, name: 'Adaeze Okonkwo' },
        can: { extend: true, release: true, undo: false },
      })
      expect(unit.sale).toBeNull()
    }))

  it('gives no hold once released, and the open subscription once sold', () =>
    withRollback(async (tx) => {
      const w = await subscribeWorld(tx)
      const a02 = await w.unitId('A-02')
      const a03 = await w.unitId('A-03')
      const { client } = w.client(w.grace.user)
      const hold = await client.sales.reservations.create({
        unitId: a02,
        buyer: { contactId: w.adaeze.id },
      })
      await client.sales.reservations.release({ id: hold.id })
      expect((await client.sales.units.get({ id: a02 })).hold).toBeNull()
      const input = saleInput({
        unitId: a03,
        contactId: w.chidi.id,
        priceListId: w.list.id,
        listPrice: '85000000.00',
        plan: w.plan24,
        emailLetter: false,
      })
      await client.sales.subscriptions.create(input)
      const unit = await client.sales.units.get({ id: a03 })
      expect(unit.sale).toMatchObject({
        number: 'SUB-0001',
        status: 'offered',
        buyerName: 'Chidi Eze',
      })
      expect(unit.hold).toBeNull()
    }))
})

describe('sales.home: slice 3 tiles', () => {
  it('counts offers waiting for the deposit, and nothing sold before a deposit lands', () =>
    withRollback(async (tx) => {
      const w = await subscribeWorld(tx)
      const { client } = w.client(w.grace.user)
      for (const [unit, buyer] of [
        ['A-02', w.adaeze.id],
        ['A-03', w.chidi.id],
      ] as const) {
        await client.sales.subscriptions.create(
          saleInput({
            unitId: await w.unitId(unit),
            contactId: buyer,
            priceListId: w.list.id,
            listPrice: '85000000.00',
            plan: w.plan24,
            emailLetter: false,
          }),
        )
      }
      const home = await client.sales.home({})
      expect(home.offersWaiting).toEqual({ count: 2, forDeposit: 2, forKyc: 0 })
      expect(home.soldThisMonth).toEqual({ count: 0, value: '0.00' })
      expect(home.booked.valueThisYear).toBe('0.00')
      expect(home.booked.unitsTotal).toBeGreaterThan(0)
    }))
})
