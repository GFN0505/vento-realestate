import { addDays, lagosTodayIso, projectsHomeInput } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import {
  createMaterialRequest,
  createPurchaseOrder,
  createRegistration,
  createVendor,
} from '@/test/factories'
import { createPo, sendPo, updatePo } from './po.service'
import {
  cementPo,
  defaultPoRules,
  procurementWorld,
  receive,
  TODAY,
} from './procurement.test-world'
import { projectsHome } from './projects-home.service'

// The PM Home's purchasing parts (plan §8): the *POs in approval* tile, the four queue items and
// deliveries due for *Today on site*, all in view (company and project filters, Halima's project
// limit) and each leaving once its record moves on. TODAY is fixed, except where approving
// a PO reads the clock (registration expiry).

type World = Awaited<ReturnType<typeof procurementWorld>>

async function home(
  w: World,
  user = w.kunle.user,
  filter: { projectId?: string } = {},
  today = TODAY,
) {
  const ctx = await w.ctxOf(user)
  const out = await projectsHome(ctx, projectsHomeInput.parse({ view: 'pm', ...filter }), today)
  return out.pm?.procurement
}

describe('PM Home: purchasing', () => {
  it('shows POs waiting for approval in the tile, the oldest with who decides it', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      expect((await home(w))?.inApproval).toEqual({ count: 0, total: '0.00', focus: null })
      await defaultPoRules(tx, w.org)
      const maker = await w.ctxOf(w.kunle.user)
      const po = await createPo(maker, cementPo(w), TODAY)
      await sendPo(maker, { id: po.id, expectedVersion: po.version, reason: 'For the pour' }, TODAY)
      expect((await home(w))?.inApproval).toEqual({
        count: 1,
        total: '21070000.00',
        focus: { poId: po.id, reference: po.reference, waitingOn: 'Aisha Bello' },
      })
    }))

  it('queues a request waiting for a PO until a PO takes its lines', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const mr = await createMaterialRequest(tx, w.org, w.vg, {
        neededBy: '2026-12-03',
        lines: [{ boqItemId: w.cementItem.id }],
      })
      expect((await home(w))?.queue.items).toEqual([
        {
          kind: 'request_waiting',
          due: '2026-12-03',
          tone: 'amber',
          projectId: w.vg.id,
          projectName: 'Victoria Gardens Phase 2',
          requestId: mr.id,
          reference: mr.reference,
          summary: '2,000 bags · Cement 42.5R',
          lineCount: 1,
        },
      ])
      const line = cementPo(w).lines[0]
      if (!line) throw new Error('no line')
      await createPo(
        await w.ctxOf(w.kunle.user),
        cementPo(w, { lines: [{ ...line, requestLineId: mr.lines[0]?.id }] }),
        TODAY,
      )
      expect((await home(w))?.queue).toEqual({ items: [], total: 0 })
    }))

  it('lists deliveries due today or overdue, in the queue and for Today on site', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const late = await createPurchaseOrder(tx, w.org, w.vg, w.bua, {
        status: 'approved',
        poDate: '2026-11-28',
        deliverBy: '2026-12-01',
      })
      const today = await createPurchaseOrder(tx, w.org, w.vg, w.bua, {
        status: 'approved',
        poDate: '2026-11-28',
        deliverBy: TODAY,
      })
      await createPurchaseOrder(tx, w.org, w.vg, w.bua, {
        status: 'approved',
        poDate: '2026-11-28',
        deliverBy: '2026-12-09',
      })
      const part = await home(w)
      expect(part?.queue.items.map((i) => [i.kind, i.due, i.tone])).toEqual([
        ['delivery_due', '2026-12-01', 'rose'],
        ['delivery_due', TODAY, 'amber'],
      ])
      expect(part?.deliveriesToday.map((d) => [d.reference, d.vendorName, d.summary])).toEqual([
        [late.reference, 'BUA Distributors Ltd', '2,000 bags · Cement 42.5R'],
        [today.reference, 'BUA Distributors Ltd', '2,000 bags · Cement 42.5R'],
      ])
    }))

  it('keeps a delivery due while part has arrived, and drops it once all of it has', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, {
        status: 'approved',
        poDate: '2026-11-28',
        deliverBy: TODAY,
      })
      const due = async () => {
        const part = await home(w)
        return [part?.queue.items.map((i) => i.kind), part?.deliveriesToday.length]
      }
      const poLine = po.lines[0]?.id ?? ''
      await receive(w, po, { lines: [{ poLineId: poLine, accepted: '1200' }] })
      expect(await due()).toEqual([['delivery_due'], 1])
      await receive(w, po, { lines: [{ poLineId: poLine, accepted: '800' }] })
      expect(await due()).toEqual([[], 0])
    }))

  it('queues a rejected PO with who rejected it, until it is edited', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      await defaultPoRules(tx, w.org)
      const maker = await w.ctxOf(w.kunle.user)
      const po = await createPo(maker, cementPo(w), TODAY)
      const sent = await sendPo(
        maker,
        { id: po.id, expectedVersion: po.version, reason: 'For the pour' },
        TODAY,
      )
      await w.as(w.aisha.user).approvals.decide({
        requestId: sent.po.waiting?.requestId ?? '',
        decision: 'reject',
        comment: 'Use Lekki Building Supplies',
      })
      const queue = (await home(w))?.queue
      expect(queue?.total).toBe(1)
      const queued = queue?.items[0]
      expect(queued).toMatchObject({
        kind: 'po_rejected',
        poId: po.id,
        outcome: 'rejected',
        byName: 'Aisha Bello',
        tone: 'amber',
      })
      await updatePo(
        maker,
        { id: po.id, expectedVersion: sent.po.version, paymentTerms: 'Cash' },
        TODAY,
      )
      expect((await home(w))?.queue.total).toBe(0)
    }))

  it('names a vendor with an open PO whose registration expires within 30 days', () =>
    withRollback(async (tx) => {
      // Relative to the real day: approving the PO checks the registration against the clock,
      // so a fixed expiry date goes stale (it did on 13 Dec 2026).
      const today = lagosTodayIso()
      const expiresOn = addDays(today, 10)
      const w = await procurementWorld(tx)
      const bayo = await createVendor(tx, w.org, { name: 'Bayo Finishes Ltd' })
      await createRegistration(tx, w.org, bayo, { body: 'corbon', expiresOn })
      await createPurchaseOrder(tx, w.org, w.vg, bayo, {
        status: 'approved',
        poDate: addDays(today, -4),
        deliverBy: addDays(today, 18),
      })
      const items = (await home(w, w.kunle.user, {}, today))?.queue.items ?? []
      expect(items.filter((i) => i.kind === 'registration_expiring')).toEqual([
        {
          kind: 'registration_expiring',
          due: expiresOn,
          tone: 'amber',
          vendorId: bayo.id,
          vendorName: 'Bayo Finishes Ltd',
          body: 'CORBON',
          expiresOn,
          days: 10,
        },
      ])
    }))

  it('follows the project filter and Halima’s limit', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      await createMaterialRequest(tx, w.org, w.vg, { neededBy: '2026-12-10' })
      await createMaterialRequest(tx, w.org, w.pv, { neededBy: '2026-12-10' })
      expect((await home(w))?.queue.total).toBe(2)
      expect((await home(w, w.kunle.user, { projectId: w.pv.id }))?.queue.total).toBe(1)
      const hers = await home(w, w.halima.user)
      expect(hers?.queue.items.map((i) => ('projectId' in i ? i.projectId : null))).toEqual([
        w.vg.id,
      ])
    }))
})
