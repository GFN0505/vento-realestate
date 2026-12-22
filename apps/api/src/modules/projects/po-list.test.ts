import { listPosInput } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { createPurchaseOrder } from '@/test/factories'
import { listPos } from './po-read'
import { procurementWorld } from './procurement.test-world'

// The organization-wide Purchase orders page (owner, 7 Dec 2026): `projects.po.list` with no
// project, following the top bar's company and the viewer's project and company limits.

async function world(tx: Parameters<typeof procurementWorld>[0]) {
  const w = await procurementWorld(tx)
  const onVg = await createPurchaseOrder(tx, w.org, w.vg, w.bua, { poDate: '2026-11-30' })
  const onPv = await createPurchaseOrder(tx, w.org, w.pv, w.bua, { poDate: '2026-12-01' })
  return { ...w, onVg, onPv }
}

const refs = (page: { items: { reference: string }[] }) => page.items.map((p) => p.reference)

describe('projects.po.list across projects', () => {
  it('lists every project’s POs, newest first, when no project is given', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const all = await listPos(await w.ctxOf(w.kunle.user), listPosInput.parse({}))
      expect(refs(all)).toEqual([w.onPv.reference, w.onVg.reference])
      expect(all.total).toBe(2)
      expect(all.items.map((p) => p.project.name)).toEqual([
        'Parkview Residences',
        'Victoria Gardens Phase 2',
      ])
    }))

  it('follows the company switcher', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const kunle = await w.ctxOf(w.kunle.user)
      const vgOnly = await listPos(kunle, listPosInput.parse({ entityId: w.victoria.id }))
      expect(refs(vgOnly)).toEqual([w.onVg.reference])
      expect(vgOnly.items[0]?.entity.name).toBe('Victoria Gardens Dev. Ltd')
    }))

  it('shows a project-limited manager only their project’s POs, whatever the filters ask', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const halima = await w.ctxOf(w.halima.user)
      expect(refs(await listPos(halima, listPosInput.parse({})))).toEqual([w.onVg.reference])
      const asked = await listPos(halima, listPosInput.parse({ projectId: w.pv.id }))
      expect(asked).toMatchObject({ items: [], total: 0 })
    }))

  it('shows a company-limited admin only that company’s POs, even when asking for another', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const funmi = await w.ctxOf(w.funmi.user)
      expect(refs(await listPos(funmi, listPosInput.parse({})))).toEqual([w.onPv.reference])
      const other = await listPos(funmi, listPosInput.parse({ entityId: w.victoria.id }))
      expect(other.total).toBe(0)
    }))
})

describe('projects.po.list late', () => {
  it('counts open POs whose deliver-by date is before today, never drafts or received ones', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const late = await createPurchaseOrder(tx, w.org, w.vg, w.bua, {
        status: 'approved',
        poDate: '2026-11-20',
        deliverBy: '2026-11-30',
      })
      await createPurchaseOrder(tx, w.org, w.vg, w.bua, {
        status: 'approved',
        poDate: '2026-11-20',
        deliverBy: '2026-12-02',
      })
      await createPurchaseOrder(tx, w.org, w.vg, w.bua, {
        poDate: '2026-11-20',
        deliverBy: '2026-11-30',
      })
      await createPurchaseOrder(tx, w.org, w.pv, w.bua, {
        status: 'closed',
        poDate: '2026-11-20',
        deliverBy: '2026-11-30',
      })
      const kunle = await w.ctxOf(w.kunle.user)
      const page = await listPos(kunle, listPosInput.parse({ status: 'late' }), '2026-12-02')
      expect(refs(page)).toEqual([late.reference])
    }))
})
