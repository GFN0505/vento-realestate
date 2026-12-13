import { Decimal, foreignAmount } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { unitTypes } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createPriceList } from '@/test/factories'
import { TODAY } from './sales.test-world'
import { saleInput, saleSchedule, subscribeWorld } from './subscriptions.test-world'

// Total payable (PR 6 review): the flow's Fees and Total payable, worked out in the browser from
// the draft with the shared maths, agree to the kobo with what the server stores and what the
// subscription's Price card adds up (contract price + its charges).

describe('total payable', () => {
  it('agrees between the flow, the stored schedule and the detail, in pounds with fees', () =>
    withRollback(async (tx) => {
      const w = await subscribeWorld(tx)
      const [flat] = await tx
        .select({ id: unitTypes.id })
        .from(unitTypes)
        .where(and(eq(unitTypes.organizationId, w.org.id), eq(unitTypes.projectId, w.pv.id)))
      if (!flat) throw new Error('no Parkview type')
      const list = await createPriceList(tx, w.org, w.pv, {
        status: 'approved',
        effectiveFrom: TODAY,
        prices: [{ typeId: flat.id, price: '82320000.00' }],
        charges: [
          { name: 'Legal fee', basis: 'percent', percent: '5.0000', due: 'with_deposit' },
          { name: 'Survey fee', basis: 'fixed', amount: '1500000.50', due: 'with_last_instalment' },
        ],
      })
      const unitId = await w.unitId('B-02')
      const { client } = w.client(w.grace.user)
      const draft = await client.sales.subscriptions.draft({ unitId, contactId: w.chidi.id })
      const rate = '1960.37'
      const fx = { rate, source: 'cbn_official' as const, date: TODAY }
      // As the flow does: each charge from naira at the rate.
      const charges = draft.charges.map((c) => ({
        label: c.name,
        amount: foreignAmount(c.amountNgn, rate),
        due: c.due,
      }))
      const o = {
        unitId,
        contactId: w.chidi.id,
        priceListId: list.id,
        listPrice: '82320000.00',
        plan: w.plan24,
        currency: 'GBP' as const,
        fx,
        charges,
        emailLetter: false,
      }
      const totals = saleSchedule(o).built.totals
      if (!totals) throw new Error('no totals')
      const out = await client.sales.subscriptions.create(saleInput(o))
      if (out.status !== 'created') throw new Error('expected created')

      const s = await client.sales.subscriptions.get({ id: out.subscription.id })
      const fees = s.charges.reduce((sum, c) => sum.plus(c.amount), new Decimal(0))
      expect(fees.toFixed(2)).toBe(totals.chargesTotal)
      expect(new Decimal(s.lines.contractPrice).plus(fees).toFixed(2)).toBe(totals.total)
      expect(s.money.contractTotal).toBe(totals.total)
    }))
})
