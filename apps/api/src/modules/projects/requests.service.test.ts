import { listRequestsInput } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { projects } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createPurchaseOrder } from '@/test/factories'
import { cancelPo, createPo } from './po.service'
import { procurementWorld, TODAY } from './procurement.test-world'
import { cancelMaterialRequest, createRequest, listRequests } from './requests.service'

// Material requests through the real services (plan §2): from the BoQ (its description, unit and
// rate) or typed; no approval; cancelled by the requester or someone who can edit, never while
// on a PO; open again when the PO holding its lines is cancelled. Dates are TODAY (fixed).

async function world(tx: Parameters<typeof procurementWorld>[0]) {
  const w = await procurementWorld(tx)
  return { ...w, site: await w.ctxOf(w.halima.user), pm: await w.ctxOf(w.kunle.user) }
}

type World = Awaited<ReturnType<typeof world>>

const ask = (w: World, extra: { neededBy?: string } = {}) =>
  createRequest(
    w.site,
    {
      projectId: w.vg.id,
      neededBy: extra.neededBy ?? '2026-12-05',
      lines: [
        { boqItemId: w.cementItem.id, quantity: '2000.000' },
        { description: 'Binding wire', unit: 'roll', quantity: '20.000' },
      ],
    },
    TODAY,
  )

describe('projects.requests', () => {
  it('sends MR-0001 from a BoQ item and a typed line, with its estimate and quantity left', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await tx
        .update(projects)
        .set({ managerMemberId: w.kunle.member.id })
        .where(eq(projects.id, w.vg.id))
      const mr = await ask(w)
      expect(mr).toMatchObject({
        reference: 'MR-0001',
        status: 'open',
        neededBy: '2026-12-05',
        requestedBy: { name: 'Halima Yusuf' },
        // 2,000 × ₦8,600; the wire isn't in the BoQ.
        estimate: '17200000.00',
        notInBoq: 1,
        goesTo: [{ name: 'Kunle Ojo' }],
        can: { cancel: true, raisePo: true },
      })
      expect(mr.lines).toEqual([
        expect.objectContaining({
          description: 'Cement 42.5R',
          unit: 'bag',
          boqRate: '8600.00',
          quantityLeft: '18400.000',
          onPo: null,
        }),
        expect.objectContaining({ description: 'Binding wire', boqRate: null, quantityLeft: null }),
      ])
    }))

  it('refuses a needed-by date before today', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await expect(ask(w, { neededBy: '2026-12-01' })).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'needed_by_past' },
      })
    }))

  it('counts quantity left against issued POs only', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await createPurchaseOrder(tx, w.org, w.vg, w.bua, {
        status: 'approved',
        lines: [{ boqItemId: w.cementItem.id, quantity: '400' }],
      })
      await createPurchaseOrder(tx, w.org, w.vg, w.bua, {
        lines: [{ boqItemId: w.cementItem.id, quantity: '999' }],
      })
      const mr = await ask(w)
      expect(mr.lines[0]?.quantityLeft).toBe('18000.000')
    }))

  it('lets the requester and a PM cancel, refuses a viewer, and refuses a request on a PO', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const mine = await ask(w)
      const cancelled = await cancelMaterialRequest(w.site, {
        id: mine.id,
        reason: 'Ordered by phone',
      })
      expect(cancelled).toMatchObject({
        status: 'cancelled',
        cancelled: { reason: 'Ordered by phone', by: { name: 'Halima Yusuf' } },
        can: { cancel: false, raisePo: false },
      })
      await expect(
        cancelMaterialRequest(w.pm, { id: mine.id, reason: 'Again' }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'request_cancelled' } })
      const other = await ask(w)
      await expect(
        cancelMaterialRequest(await w.ctxOf(w.viewer.user), { id: other.id, reason: 'Not mine' }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
      const line = other.lines[0]
      if (!line) throw new Error('no line')
      const po = await createPo(
        w.pm,
        {
          projectId: w.vg.id,
          vendorId: w.bua.id,
          deliverBy: '2026-12-05',
          lines: [
            {
              requestLineId: line.id,
              boqItemId: w.cementItem.id,
              phaseId: w.vg.phaseOf('substructure').id,
              kind: 'goods',
              description: 'Cement 42.5R',
              unit: 'bag',
              quantity: '2000',
              rate: '9800',
            },
          ],
        },
        TODAY,
      )
      await expect(
        cancelMaterialRequest(w.pm, { id: other.id, reason: 'Not needed' }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'request_ordered' },
        message: `${other.reference} is on ${po.reference}. Cancel the PO first.`,
      })
      await cancelPo(w.pm, { id: po.id, reason: 'Vendor out of stock' })
      await expect(
        cancelMaterialRequest(w.pm, { id: other.id, reason: 'Not needed' }),
      ).resolves.toMatchObject({ status: 'cancelled' })
    }))

  it('lists open requests first by needed-by, then the rest', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const later = await ask(w, { neededBy: '2026-12-20' })
      const sooner = await ask(w, { neededBy: '2026-12-04' })
      const gone = await ask(w)
      await cancelMaterialRequest(w.site, { id: gone.id, reason: 'Duplicate' })
      const list = await listRequests(w.pm, listRequestsInput.parse({ projectId: w.vg.id }))
      expect(list.items.map((r) => r.id)).toEqual([sooner.id, later.id, gone.id])
      const open = await listRequests(w.pm, listRequestsInput.parse({ status: 'open' }))
      expect(open.total).toBe(2)
    }))
})
