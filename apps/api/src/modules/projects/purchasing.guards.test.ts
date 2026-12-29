import { addDays, PROJECT_PHASES } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import {
  boqItems,
  materialRequestLines,
  materialRequests,
  projects,
  purchaseOrderLines,
  purchaseOrders,
} from '@/db/schema'
import { type GuardName, isForeignKeyViolation, isGuardViolation } from '@/lib/errors'
import { truncateGuardedTables, withRollback } from '@/test/db'
import {
  archiveEntityRow,
  createEntity,
  createMaterialRequest,
  createPurchaseOrder,
  createVendor,
} from '@/test/factories'
import { commitBoqImport, undoBoqImport } from './boq-import.service'
import { stage } from './boq-import.test-world'
import { costsWorld } from './costs.test-world'
import { procurementWorld } from './procurement.test-world'

// The 0043 guards and the procedures that change for purchasing (plan §4, §5): approved POs
// don't change, lines change only on drafts, the subtotal holds at commit, records are never
// deleted, and a costed BoQ item, a phase with POs and a project with POs keep their place. Each
// refusal is tested at the service (the pre-check) and in the database (the backstop).

const attempt = (tx: DbOrTx, run: (inner: DbOrTx) => Promise<unknown>) =>
  tx.transaction(async (inner) => void (await run(inner))).catch((e: unknown) => e)

async function refused(tx: DbOrTx, guard: GuardName, run: (inner: DbOrTx) => Promise<unknown>) {
  expect(isGuardViolation(await attempt(tx, run), guard), guard).toBe(true)
}

describe('purchase order guards', () => {
  it('starts every PO as a draft and moves it only along the machine', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const approved = await createPurchaseOrder(tx, w.org, w.vg, w.bua, { status: 'approved' })
      await refused(tx, 'purchase_orders_flow', (i) =>
        i.update(purchaseOrders).set({ status: 'draft' }).where(eq(purchaseOrders.id, approved.id)),
      )
      const closed = await createPurchaseOrder(tx, w.org, w.vg, w.bua, { status: 'closed' })
      await refused(tx, 'purchase_orders_flow', (i) =>
        i
          .update(purchaseOrders)
          .set({ status: 'approved' })
          .where(eq(purchaseOrders.id, closed.id)),
      )
    }))

  it('keeps an approved PO’s money, vendor and dates, and its lines', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, { status: 'approved' })
      await refused(tx, 'purchase_orders_fixed_after_draft', (i) =>
        i
          .update(purchaseOrders)
          .set({ deliverBy: addDays(po.deliverBy, 7) })
          .where(eq(purchaseOrders.id, po.id)),
      )
      await refused(tx, 'purchase_order_lines_draft_only', (i) =>
        i
          .update(purchaseOrderLines)
          .set({ description: 'Cement 42.5N' })
          .where(eq(purchaseOrderLines.purchaseOrderId, po.id)),
      )
      await refused(tx, 'purchase_order_lines_draft_only', (i) =>
        i.delete(purchaseOrderLines).where(eq(purchaseOrderLines.purchaseOrderId, po.id)),
      )
      await refused(tx, 'purchase_orders_never_deleted', (i) =>
        i.delete(purchaseOrders).where(eq(purchaseOrders.id, po.id)),
      )
    }))

  it('checks a PO’s subtotal against its lines at commit', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua)
      await refused(tx, 'purchase_order_subtotal_matches', async (i) => {
        await i
          .update(purchaseOrderLines)
          .set({ quantity: '1', amount: '9800.00' })
          .where(eq(purchaseOrderLines.purchaseOrderId, po.id))
        await i.execute(sql`set constraints purchase_order_subtotal_matches immediate`)
      })
    }))

  it('keeps what a request asked for, and its number', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const mr = await createMaterialRequest(tx, w.org, w.vg)
      await refused(tx, 'material_request_lines_fixed', (i) =>
        i
          .update(materialRequestLines)
          .set({ quantity: '1' })
          .where(eq(materialRequestLines.requestId, mr.id)),
      )
      await refused(tx, 'material_requests_never_deleted', (i) =>
        i.delete(materialRequests).where(eq(materialRequests.id, mr.id)),
      )
    }))

  it('writes nothing under an archived company’s project', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const issued = await createPurchaseOrder(tx, w.org, w.vg, w.bua, { status: 'approved' })
      await archiveEntityRow(tx, w.victoria)
      await refused(tx, 'project_children_writable', (i) =>
        createPurchaseOrder(i, w.org, w.vg, w.bua),
      )
      await refused(tx, 'project_children_writable', (i) =>
        i
          .update(purchaseOrders)
          .set({ deliverBy: addDays(issued.deliverBy, 7) })
          .where(eq(purchaseOrders.id, issued.id)),
      )
    }))

  it('refuses TRUNCATE on the four tables', () =>
    withRollback(async (tx) => {
      expect(await truncateGuardedTables(tx)).toEqual(
        expect.arrayContaining([
          'material_request_lines',
          'material_requests',
          'purchase_order_lines',
          'purchase_orders',
        ]),
      )
    }))
})

describe('what purchasing keeps in place', () => {
  it('keeps a BoQ item a PO names: refused by the service, and by the key without it', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, {
        lines: [{ boqItemId: w.cementItem.id }],
      })
      const pm = w.as(w.kunle.user)
      await expect(
        pm.projects.boq.removeItem({ id: w.cementItem.id, expectedVersion: 1 }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'item_costed' },
        message: `${po.reference} uses this item, so it stays. Change its quantity instead.`,
      })
      await expect(
        pm.projects.boq.updateItem({
          id: w.cementItem.id,
          expectedVersion: 1,
          phaseId: w.vg.phaseOf('superstructure').id,
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'item_costed' } })
      const error = await attempt(tx, (i) =>
        i.delete(boqItems).where(eq(boqItems.id, w.cementItem.id)),
      )
      expect(isForeignKeyViolation(error, 'purchase_order_lines_boq_item_fk')).toBe(true)
    }))

  it('refuses Undo of an import whose item is on a PO, before asking, and by the key', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const jobId = await stage(w.client, w.vg.id, [
        { description: 'Bill No. 3: Frame' },
        { description: 'Imported columns', unit: 'nr', quantity: '10', rate: '1,000' },
      ])
      await w.client.projects.boqImport.check({ jobId })
      const ctx = await w.ctxOf(w.kunle.user)
      const at = new Date('2026-11-25T10:00:00Z')
      await commitBoqImport(ctx, { jobId }, at)
      const [item] = await tx.select().from(boqItems).where(eq(boqItems.importJobId, jobId))
      if (!item) throw new Error('no imported item')
      const vendor = await createVendor(tx, w.org)
      const po = await createPurchaseOrder(tx, w.org, w.vg, vendor, {
        lines: [
          { boqItemId: item.id, phaseId: item.phaseId, unit: 'nr', quantity: '5', rate: '1000' },
        ],
      })
      await expect(undoBoqImport(ctx, { jobId }, at)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'import_costed' },
        message: `${po.reference} uses items from this import, so it can't be undone. Change those items instead.`,
      })
      const error = await attempt(tx, (i) =>
        i.delete(boqItems).where(eq(boqItems.importJobId, jobId)),
      )
      expect(isForeignKeyViolation(error, 'purchase_order_lines_boq_item_fk')).toBe(true)
    }))

  it('keeps a phase with PO lines', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      // A PO line in roofing, a phase with no BoQ items.
      await createPurchaseOrder(tx, w.org, w.vg, w.bua, {
        lines: [{ phase: 'roofing', description: 'Roofing sheets', unit: 'sheet' }],
      })
      const detail = await w.as(w.kunle.user).projects.get({ id: w.vg.id })
      const kept = PROJECT_PHASES.filter((p) => p !== 'roofing').map((phase) => ({ phase }))
      await expect(
        w.as(w.kunle.user).projects.phases.set({
          projectId: w.vg.id,
          expectedPlanVersion: detail.planVersion,
          phases: kept,
        }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'phase_in_use' },
        message: 'Roofing has purchase orders.',
      })
    }))

  it('refuses to archive a project or its company with an open PO, naming it', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, { status: 'approved' })
      const owner = w.as(w.org.owner)
      await expect(owner.projects.archive({ id: w.vg.id })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'po_open' },
        message: `Close or cancel ${po.reference} before archiving this project.`,
      })
      await expect(owner.entities.archive({ id: w.victoria.id })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'po_open' },
      })
    }))

  it('keeps a project with POs in its company: refused by the service, and by the key', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      await createPurchaseOrder(tx, w.org, w.vg, w.bua)
      const other = await createEntity(tx, w.org, { name: 'Victoria Gardens Phase 2 SPV' })
      const detail = await w.as(w.org.owner).projects.get({ id: w.vg.id })
      await expect(
        w.as(w.org.owner).projects.update({
          id: w.vg.id,
          expectedVersion: detail.version,
          entityId: other.id,
        }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'project_has_pos' },
        message: 'Projects with purchase orders stay in their company.',
      })
      const error = await attempt(tx, (i) =>
        i
          .update(projects)
          .set({ entityId: other.id })
          .where(and(eq(projects.organizationId, w.org.id), eq(projects.id, w.vg.id))),
      )
      expect(isForeignKeyViolation(error, 'purchase_orders_project_fk')).toBe(true)
    }))

  it('refuses to withdraw a rate that came from a PO', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, {
        status: 'approved',
        lines: [{ boqItemId: w.cementItem.id, materialId: w.cement.id }],
      })
      const rates = await w.as(w.org.owner).projects.rates.list({ materialId: w.cement.id })
      const fromPo = rates.items.find((r) => r.source === 'po')
      expect(fromPo).toBeDefined()
      await expect(
        w.as(w.org.owner).projects.rates.withdraw({ id: fromPo?.id ?? '', reason: 'Typo' }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'rate_from_po' } })
      expect(po.status).toBe('approved')
    }))
})
