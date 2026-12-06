import { addDays, lagosTodayIso } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { materialRates } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createMaterial, createPurchaseOrder, createRate, createVendor } from '@/test/factories'
import { costsWorld } from './costs.test-world'
import { addRate } from './rates.service'

describe('material rates', () => {
  it('adds a quote with a supplier and an entered rate without one', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const steel = await createMaterial(tx, w.org, { name: 'Y12 rebar', unit: 'tonne' })
      const today = lagosTodayIso()
      const quote = await w.client.projects.rates.add({
        materialId: steel.id,
        rate: '1250000',
        rateOn: today,
        supplierName: 'Apapa Iron & Steel Traders',
        note: 'Valid 7 days',
      })
      expect(quote).toMatchObject({
        rate: '1250000.00',
        currency: 'NGN',
        source: 'quote',
        supplierName: 'Apapa Iron & Steel Traders',
        note: 'Valid 7 days',
        enteredBy: { name: 'Kunle Ojo' },
        withdrawn: null,
      })
      const entered = await w.client.projects.rates.add({
        materialId: steel.id,
        rate: '1240000',
        rateOn: today,
      })
      expect(entered).toMatchObject({ source: 'manual', supplierName: null })
    }))

  it('refuses a date after the Lagos day it is given, whatever the clock says', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const ctx = await w.ctxOf(w.kunle.user)
      const input = { materialId: w.cement.id, rate: '9900.00', rateOn: '2026-06-16' }
      await expect(addRate(ctx, input, '2026-06-15')).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'future_date' },
        message: 'Enter a date on or before today.',
      })
      expect(await addRate(ctx, input, '2026-06-16')).toMatchObject({ rateOn: '2026-06-16' })
    }))

  it('refuses a rate of 0 at the service, and a source from people at the edge', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const ctx = await w.ctxOf(w.kunle.user)
      await expect(
        addRate(ctx, { materialId: w.cement.id, rate: '0.00', rateOn: lagosTodayIso() }),
      ).rejects.toMatchObject({ data: { reason: 'rate_positive' } })
      await expect(
        w.client.projects.rates.add({
          materialId: w.cement.id,
          rate: '9800',
          rateOn: lagosTodayIso(),
          // @ts-expect-error: `po` rates come only from slice 4's PO approval.
          source: 'po',
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    }))

  it('refuses a quote on an archived material', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const old = await createMaterial(tx, w.org, { name: 'Old cement', archived: true })
      await expect(
        w.client.projects.rates.add({ materialId: old.id, rate: '1', rateOn: lagosTodayIso() }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'material_archived' },
        message: 'Old cement is archived. Restore it to use it again.',
      })
    }))

  it('takes the newest by date, then by entry, as latest', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const sand = await createMaterial(tx, w.org, { name: 'Sharp sand', unit: 'trip' })
      const day = addDays(lagosTodayIso(), -3)
      await createRate(tx, w.org, sand, { rate: '180000', rateOn: addDays(day, 1) })
      await createRate(tx, w.org, sand, {
        rate: '170000',
        rateOn: day,
        createdAt: new Date(Date.now() + 1000),
      })
      await createRate(tx, w.org, sand, { rate: '175000', rateOn: addDays(day, 1) })
      // Same day: the one entered last wins (created_at, then the rate's own order).
      const [row] = (await w.client.projects.materials.list({ search: 'sand' })).items
      expect(row?.latest?.rate).toBe('175000.00')
    }))

  it('withdraws a wrong rate with a reason: out of latest, kept in history; restore undoes it', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const wrong = await w.client.projects.rates.add({
        materialId: w.cement.id,
        rate: '98000',
        rateOn: lagosTodayIso(),
      })
      expect((await w.client.projects.materials.get({ id: w.cement.id })).latest?.rate).toBe(
        '98000.00',
      )
      const withdrawn = await w.client.projects.rates.withdraw({
        id: wrong.id,
        reason: 'Typed 98,000 for 9,800',
      })
      expect(withdrawn.withdrawn).toMatchObject({
        reason: 'Typed 98,000 for 9,800',
        byName: 'Kunle Ojo',
      })
      expect((await w.client.projects.materials.get({ id: w.cement.id })).latest?.rate).toBe(
        '9800.00',
      )
      const history = await w.client.projects.rates.list({ materialId: w.cement.id })
      expect(history.items.map((r) => [r.rate, r.withdrawn !== null])).toEqual([
        ['98000.00', true],
        ['9800.00', false],
      ])
      // Twice answers it as it is; restore brings it back.
      expect(
        (await w.client.projects.rates.withdraw({ id: wrong.id, reason: 'Again' })).withdrawn
          ?.reason,
      ).toBe('Typed 98,000 for 9,800')
      expect((await w.client.projects.rates.restore({ id: wrong.id })).withdrawn).toBeNull()
    }))

  it('refuses to withdraw a price that came from a purchase order', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      // Slice 4: an approved PO adds its rate to the library, tied to its line.
      const bua = await createVendor(tx, w.org)
      const order = await createPurchaseOrder(tx, w.org, w.vg, bua, {
        status: 'approved',
        lines: [{ materialId: w.cement.id, rate: '9700' }],
      })
      const [po] = await tx
        .select()
        .from(materialRates)
        .where(eq(materialRates.purchaseOrderLineId, order.lines[0]?.id ?? ''))
      expect(po).toMatchObject({ source: 'po', rate: '9700.00', supplierName: bua.name })
      await expect(
        w.client.projects.rates.withdraw({ id: po?.id ?? '', reason: 'Wrong' }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'rate_from_po' } })
      const [still] = await tx
        .select()
        .from(materialRates)
        .where(eq(materialRates.id, po?.id ?? ''))
      expect(still?.withdrawnAt).toBeNull()
    }))

  it('links a PO’s rate to its PO for viewers who can open it, in the list and one by one', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const bua = await createVendor(tx, w.org)
      const order = await createPurchaseOrder(tx, w.org, w.vg, bua, {
        status: 'approved',
        lines: [{ materialId: w.cement.id, rate: '9700' }],
      })
      const list = await w.client.projects.rates.list({ materialId: w.cement.id })
      const link = { id: order.id, reference: order.reference }
      expect(list.items.map((r) => [r.source, r.purchaseOrder])).toEqual([
        ['po', link],
        ['quote', null],
      ])
      // Funmi is limited to Parkview: the PO is on Victoria Gardens, so no link to a dead end.
      const funmi = await w.as(w.funmi.user).projects.rates.list({ materialId: w.cement.id })
      expect(funmi.items.map((r) => r.purchaseOrder)).toEqual([null, null])
      const quote = list.items[1]?.id ?? ''
      await w.client.projects.rates.withdraw({ id: quote, reason: 'Old' })
      expect((await w.client.projects.rates.restore({ id: quote })).purchaseOrder).toBeNull()
    }))
})
