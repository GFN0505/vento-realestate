import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { createGoodsReceipt, createPurchaseOrder, setStage } from '@/test/factories'
import { procurementWorld } from './procurement.test-world'
import type { ProjectsClient } from './projects.test-world'

// Goods received reach scope through their PO's project (plan §6 *Scope*): Funmi (admin limited to
// Parkview) and Halima (project manager limited to Victoria Gardens Phase 2) get NOT_FOUND for any
// receipt or PO outside it, and lists and the offline cache hold only what's inside it. With
// `projects.procurement` off every goods procedure is NOT_FOUND.

type World = Awaited<ReturnType<typeof procurementWorld>>

/** A Victoria Gardens PO with one receipt on it, and a Parkview PO with one. */
async function twoSites(w: World) {
  const vgPo = await createPurchaseOrder(w.tx, w.org, w.vg, w.bua, { status: 'approved' })
  const pvPo = await createPurchaseOrder(w.tx, w.org, w.pv, w.bua, { status: 'approved' })
  const vgReceipt = await createGoodsReceipt(w.tx, w.org, vgPo, { lines: [{ accepted: '500' }] })
  const pvReceipt = await createGoodsReceipt(w.tx, w.org, pvPo, { lines: [{ accepted: '500' }] })
  return { vgPo, pvPo, vgReceipt, pvReceipt }
}

/** Every goods procedure, aimed at the receipt or PO of the given site. */
function calls(
  caller: { id: string },
  site: { po: Awaited<ReturnType<typeof createPurchaseOrder>>; receiptId: string },
): [string, (c: ProjectsClient) => Promise<unknown>][] {
  const now = new Date().toISOString()
  return [
    [
      'goods.receive',
      (c) =>
        c.projects.goods.receive({
          clientId: randomUUID(),
          expectedUserId: caller.id,
          purchaseOrderId: site.po.id,
          receivedOn: '2026-12-02',
          savedOnDeviceAt: now,
          queued: false,
          signedForBy: 'Site storekeeper',
          lines: [{ poLineId: site.po.lines[0]?.id ?? '', accepted: '10' }],
          // Any two v7 ids: the PO is refused before a file is looked at.
          photos: [{ fileId: site.po.id, thumbFileId: site.receiptId }],
        }),
    ],
    ['goods.get', (c) => c.projects.goods.get({ id: site.receiptId })],
    ['goods.photoLinks', (c) => c.projects.goods.photoLinks({ receiptId: site.receiptId })],
    [
      'goods.reverse',
      (c) => c.projects.goods.reverse({ id: site.receiptId, reason: 'Entered on the wrong PO' }),
    ],
  ]
}

const code = (call: Promise<unknown>) =>
  call.then(
    () => 'allowed',
    (e: { code?: string }) => e.code,
  )

describe('goods received for members limited to companies or projects', () => {
  it('answers not found to Funmi (Parkview only) for every Victoria Gardens receipt and PO', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const s = await twoSites(w)
      const client = w.as(w.funmi.user)
      for (const [name, call] of calls(w.funmi.user, {
        po: s.vgPo,
        receiptId: s.vgReceipt.id,
      })) {
        expect({ name, result: await code(call(client)) }).toEqual({ name, result: 'NOT_FOUND' })
      }
      expect(await code(client.projects.goods.get({ id: s.pvReceipt.id }))).toBe('allowed')
    }))

  it('answers not found to Halima (Victoria Gardens only) for every Parkview receipt and PO', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const s = await twoSites(w)
      const client = w.as(w.halima.user)
      for (const [name, call] of calls(w.halima.user, {
        po: s.pvPo,
        receiptId: s.pvReceipt.id,
      })) {
        expect({ name, result: await code(call(client)) }).toEqual({ name, result: 'NOT_FOUND' })
      }
      expect(await code(client.projects.goods.get({ id: s.vgReceipt.id }))).toBe('allowed')
    }))

  it('writes nothing for a refused reverse or receive', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const s = await twoSites(w)
      const client = w.as(w.funmi.user)
      for (const [, call] of calls(w.funmi.user, { po: s.vgPo, receiptId: s.vgReceipt.id })) {
        await code(call(client))
      }
      const mine = await w.as(w.kunle.user).projects.goods.get({ id: s.vgReceipt.id })
      expect(mine.reversed).toBeNull()
      expect(
        (await w.as(w.kunle.user).projects.goods.list({ purchaseOrderId: s.vgPo.id })).total,
      ).toBe(1)
    }))

  it('lists only receipts in each member’s scope, whatever filter is sent', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const s = await twoSites(w)
      const ids = async (user: World['kunle']['user'], input = {}) =>
        (await w.as(user).projects.goods.list(input)).items.map((r) => r.id).sort()
      expect(await ids(w.kunle.user)).toEqual([s.vgReceipt.id, s.pvReceipt.id].sort())
      expect(await ids(w.halima.user)).toEqual([s.vgReceipt.id])
      expect(await ids(w.funmi.user)).toEqual([s.pvReceipt.id])
      // Filters narrow within scope; they can't widen it.
      expect(await ids(w.halima.user, { purchaseOrderId: s.pvPo.id })).toEqual([])
      expect(await ids(w.halima.user, { entityId: w.parkview.id })).toEqual([])
      expect(await ids(w.funmi.user, { projectId: w.vg.id })).toEqual([])
    }))

  it('caches only open POs inside the member’s scope for the receive form', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const s = await twoSites(w)
      const poIds = async (user: World['kunle']['user']) =>
        (await w.as(user).projects.goods.setup({})).openPos.map((p) => p.id).sort()
      expect(await poIds(w.kunle.user)).toEqual([s.vgPo.id, s.pvPo.id].sort())
      expect(await poIds(w.halima.user)).toEqual([s.vgPo.id])
      expect(await poIds(w.funmi.user)).toEqual([s.pvPo.id])
    }))

  it('is not found for every goods procedure while procurement is off', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const s = await twoSites(w)
      await setStage(tx, 'projects.procurement', 'off')
      const client = w.as(w.org.owner)
      const all = [
        ['goods.setup', () => client.projects.goods.setup({})],
        ['goods.list', () => client.projects.goods.list({})],
        ...calls(w.org.owner, { po: s.vgPo, receiptId: s.vgReceipt.id }).map(
          ([name, call]) => [name, () => call(client)] as const,
        ),
      ] as const
      for (const [name, call] of all) {
        expect({ name, result: await code(call()) }).toEqual({ name, result: 'NOT_FOUND' })
      }
    }))
})
