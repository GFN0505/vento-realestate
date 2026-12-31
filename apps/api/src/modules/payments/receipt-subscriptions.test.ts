import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { units, unitTypes } from '@/db/schema'
import { postingWorld } from '@/modules/ledger/posting.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { saleInput } from '@/modules/sales/subscriptions.test-world'
import { withRollback } from '@/test/db'
import { createPriceList, createUnits } from '@/test/factories'

// The Record receipt picker narrowed to one company and currency (Finance slice 13: Unmatched
// money in matches within the payment's company, naira only). The narrowing happens before the
// page limit, so a busier company can't push the right sale off the eight shown.

async function world(tx: Parameters<Parameters<typeof withRollback>[0]>[0]) {
  const w = await postingWorld(tx)
  const victoriaSale = await w.offer('A-02', w.adaeze.id)
  const [u] = await tx
    .select({ typeId: units.unitTypeId })
    .from(units)
    .where(and(eq(units.organizationId, w.org.id), eq(units.projectId, w.pv.id)))
    .limit(1)
  if (!u) throw new Error('no Parkview unit type')
  const [type] = await tx.select().from(unitTypes).where(eq(unitTypes.id, u.typeId))
  if (!type) throw new Error('no type')
  const numbers = Array.from({ length: 8 }, (_, i) => `P-1${i}`)
  const made = await createUnits(tx, w.org, w.pv, { type, numbers })
  const list = await createPriceList(tx, w.org, w.pv, {
    status: 'approved',
    effectiveFrom: TODAY,
    prices: [{ typeId: u.typeId, price: '85000000.00' }],
  })
  // Eight Parkview sales to Adaeze, all newer than her Victoria Gardens one.
  for (const unit of made.units) {
    const out = await w.client(w.grace.user).client.sales.subscriptions.create(
      saleInput({
        unitId: unit.id,
        contactId: w.adaeze.id,
        priceListId: list.id,
        listPrice: '85000000.00',
        plan: w.plan24,
        emailLetter: false,
      }),
    )
    if (out.status !== 'created') throw new Error('expected created')
  }
  const pick = (input: Record<string, unknown>) =>
    w.client(w.tunde.user).client.finance.receipts.subscriptions({ q: 'Adaeze', ...input })
  return { ...w, victoriaSale, pick }
}

describe('the Record receipt picker for one company', () => {
  it('finds the company’s sale when the eight newest matches sit in another company', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const all = await w.pick({})
      expect(all.items).toHaveLength(8)
      expect(all.items.map((s) => s.entityName)).not.toContain('Victoria Gardens Dev. Ltd')

      const victoria = await w.pick({ entityId: w.victoria.id, currency: 'NGN' })
      expect(victoria.items.map((s) => s.id)).toEqual([w.victoriaSale])
    }))

  it('finds nothing in another currency', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      expect((await w.pick({ entityId: w.victoria.id, currency: 'GBP' })).items).toEqual([])
    }))
})
