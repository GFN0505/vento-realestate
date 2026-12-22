import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { createMaterialRequest, createPurchaseOrder, createVendor } from '@/test/factories'
import { procurementWorld, receive } from './procurement.test-world'
import type { ProjectsClient } from './projects.test-world'

// Requests and POs reach scope through their project (plan §6 *Scope*): Funmi (limited to
// Parkview) and Halima (limited to Victoria Gardens Phase 2) get NOT_FOUND for anything outside
// it, and lists, scorecards and open POs count only what's inside it.

type World = Awaited<ReturnType<typeof procurementWorld>>

/** Every procurement procedure that takes an id, aimed at one Victoria Gardens record each. */
async function vgCalls(w: World): Promise<[string, (c: ProjectsClient) => Promise<unknown>][]> {
  const request = await createMaterialRequest(w.tx, w.org, w.vg)
  const draft = await createPurchaseOrder(w.tx, w.org, w.vg, w.bua)
  const issued = await createPurchaseOrder(w.tx, w.org, w.vg, w.bua, { status: 'approved' })
  return [
    ['requests.get', (c) => c.projects.requests.get({ id: request.id })],
    [
      'requests.cancel',
      (c) => c.projects.requests.cancel({ id: request.id, reason: 'Not needed' }),
    ],
    ['po.get', (c) => c.projects.po.get({ id: issued.id })],
    [
      'po.update',
      (c) => c.projects.po.update({ id: draft.id, expectedVersion: 1, paymentTerms: 'Cash' }),
    ],
    ['po.send', (c) => c.projects.po.send({ id: draft.id, expectedVersion: 1 })],
    ['po.close', (c) => c.projects.po.close({ id: issued.id, reason: 'Enough delivered' })],
    ['po.cancel', (c) => c.projects.po.cancel({ id: draft.id, reason: 'Not needed' })],
    ['po.pdfLink', (c) => c.projects.po.pdfLink({ id: issued.id })],
    [
      'po.suggest',
      (c) => c.projects.po.suggest({ projectId: w.vg.id, lines: [{ boqItemId: w.cementItem.id }] }),
    ],
    [
      'requests.create',
      (c) =>
        c.projects.requests.create({
          projectId: w.vg.id,
          neededBy: '2099-01-01',
          lines: [{ boqItemId: w.cementItem.id, quantity: '10' }],
        }),
    ],
  ]
}

describe('requests and POs for members limited to companies or projects', () => {
  it('answers not found to Funmi (Parkview only) for every Victoria Gardens record', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const client = w.as(w.funmi.user)
      for (const [name, call] of await vgCalls(w)) {
        const result = await call(client).then(
          () => 'allowed',
          (e: { code?: string }) => e.code,
        )
        expect({ name, result }).toEqual({ name, result: 'NOT_FOUND' })
      }
      expect((await client.projects.po.list({})).total).toBe(0)
      expect((await client.projects.requests.list({})).total).toBe(0)
    }))

  it('shows Halima only her project’s requests and POs', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const mine = await createPurchaseOrder(tx, w.org, w.vg, w.bua)
      const theirs = await createPurchaseOrder(tx, w.org, w.pv, w.bua)
      await createMaterialRequest(tx, w.org, w.pv)
      const client = w.as(w.halima.user)
      expect((await client.projects.po.list({})).items.map((p) => p.id)).toEqual([mine.id])
      expect((await client.projects.requests.list({})).total).toBe(0)
      await expect(client.projects.po.get({ id: theirs.id })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      // The company filter narrows within scope: Parkview's company gives her nothing.
      expect((await client.projects.po.list({ entityId: w.parkview.id })).total).toBe(0)
    }))

  it('counts each viewer’s open POs and recent POs only from projects in their scope', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      await createPurchaseOrder(tx, w.org, w.vg, w.bua, { status: 'approved' })
      await createPurchaseOrder(tx, w.org, w.pv, w.bua, { status: 'approved' })
      await createPurchaseOrder(tx, w.org, w.pv, w.bua)
      const open = async (user: typeof w.halima.user) =>
        (await w.as(user).projects.vendors.get({ id: w.bua.id })).openPos.count
      expect(await open(w.kunle.user)).toBe(2)
      expect(await open(w.halima.user)).toBe(1)
      expect(await open(w.funmi.user)).toBe(1)
      const recent = await w.as(w.halima.user).projects.vendors.get({ id: w.bua.id })
      expect(recent.recentPos.map((p) => p.project.name)).toEqual(['Victoria Gardens Phase 2'])
    }))

  it('shows the price measure from 3 POs with a delivery, from the viewer’s projects only', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      // Library ₦9,800; BUA charges ₦10,094 (+3.0%). Each approval adds its rate to the library
      // first, so the next PO compares with ₦10,094 (0%): four equal POs average +0.75%.
      for (const project of [w.vg, w.vg, w.vg, w.pv]) {
        const po = await createPurchaseOrder(tx, w.org, project, w.bua, {
          status: 'approved',
          lines: [{ materialId: w.cement.id, rate: '10094' }],
        })
        await receive(w, po)
      }
      const kunle = await w.as(w.kunle.user).projects.vendors.get({ id: w.bua.id })
      expect(kunle.scorecard).toMatchObject({ basedOn: 4, priceVsLibraryPercent: '0.8' })
      const funmi = await w.as(w.funmi.user).projects.vendors.get({ id: w.bua.id })
      expect(funmi.scorecard).toMatchObject({ basedOn: 1, priceVsLibraryPercent: null })
    }))

  it('refuses to archive a vendor with an open PO anywhere', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const other = await createVendor(tx, w.org, { name: 'Lagos Roofing Co.' })
      await createPurchaseOrder(tx, w.org, w.pv, other, { status: 'approved' })
      await expect(
        w.as(w.org.owner).projects.vendors.archive({ id: other.id }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'vendor_has_open_pos' },
        message: 'Lagos Roofing Co. has 1 open PO. Close or cancel it before archiving.',
      })
    }))
})
