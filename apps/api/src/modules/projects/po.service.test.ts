import { listPosInput } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, materialRates, materialRequests } from '@/db/schema'
import { withRollback } from '@/test/db'
import {
  createMaterial,
  createMaterialRequest,
  createPurchaseOrder,
  createRate,
  createRegistration,
  createVendor,
} from '@/test/factories'
import { cancelPo, closePo, createPo, sendPo, suggestPo, updatePo } from './po.service'
import { listPos } from './po-read'
import { cementPo, DELIVER_BY, procurementWorld, TODAY } from './procurement.test-world'

// Purchase orders through the real services (plan §2, §5): drafted with a number and VAT from
// the dated rule, edited while a draft, issued, closed and cancelled. Dates are TODAY (fixed);
// no rule exists here, so sending issues at once (po.approvals.test.ts covers the rules).

const REASON = 'Ordered for the substructure pour'

async function world(tx: Parameters<typeof procurementWorld>[0]) {
  const w = await procurementWorld(tx)
  return { ...w, maker: await w.ctxOf(w.kunle.user) }
}

describe('projects.po.create', () => {
  it('drafts PO-0001 with VAT from the rule on the PO date and the total to the kobo', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const po = await createPo(w.maker, cementPo(w), TODAY)
      expect(po).toMatchObject({
        reference: 'PO-0001',
        status: 'draft',
        poDate: TODAY,
        deliverBy: DELIVER_BY,
        subtotal: '19600000.00',
        vat: { rate: '7.5000', amount: '1470000.00' },
        total: '21070000.00',
        entity: { id: w.victoria.id, name: 'Victoria Gardens Dev. Ltd' },
        received: { accepted: '0.000', of: '2000.000', unit: 'bag' },
        warnings: [],
        createdBy: { name: 'Kunle Ojo' },
        can: { edit: true, send: true, download: false },
      })
      expect(po.lines[0]).toMatchObject({
        boqRate: '8600.00',
        aboveBoq: '1200.00',
        notInBoq: false,
        material: { id: w.cement.id, name: 'Cement 42.5R' },
        amount: '19600000.00',
      })
    }))

  it('adds no VAT for a vendor who isn’t VAT registered, and rounds 3-decimal lines at the kobo', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const small = await createVendor(tx, w.org, {
        name: 'Lekki Building Supplies',
        vatRegistered: false,
      })
      const po = await createPo(
        w.maker,
        cementPo(w, {
          vendorId: small.id,
          lines: [
            {
              phaseId: w.vg.phaseOf('superstructure').id,
              kind: 'goods',
              description: 'Sharp sand',
              unit: 'tonne',
              quantity: '12.345',
              rate: '18333.33',
            },
          ],
        }),
        TODAY,
      )
      // 12.345 × 18,333.33 = 226,324.957… → ₦226,324.96.
      expect(po).toMatchObject({ subtotal: '226324.96', vat: null, total: '226324.96' })
      expect(po.lines[0]).toMatchObject({ notInBoq: true, aboveBoq: null, boqRate: null })
    }))

  it('refuses a vendor whose registration expired, naming the body and the date', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const piling = await createVendor(tx, w.org, { name: 'Ikeja Piling Services' })
      await createRegistration(tx, w.org, piling, { expiresOn: '2026-10-01' })
      await expect(
        createPo(w.maker, cementPo(w, { vendorId: piling.id }), TODAY),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'registration_expired' },
        message:
          "Ikeja Piling Services's COREN registration expired on 1 Oct 2026. Upload the renewed certificate to raise a PO.",
      })
    }))

  it('refuses an archived vendor, a line in another phase than its BoQ item, and another unit', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const gone = await createVendor(tx, w.org, { name: 'Old Supplier Ltd', archived: true })
      await expect(
        createPo(w.maker, cementPo(w, { vendorId: gone.id }), TODAY),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'vendor_archived' } })
      const line = cementPo(w).lines[0]
      if (!line) throw new Error('no line')
      const moved = { ...line, phaseId: w.vg.phaseOf('roofing').id }
      await expect(createPo(w.maker, cementPo(w, { lines: [moved] }), TODAY)).rejects.toMatchObject(
        { code: 'CONFLICT', data: { reason: 'phase_mismatch' } },
      )
      await expect(
        createPo(w.maker, cementPo(w, { lines: [{ ...line, unit: 'tonne' }] }), TODAY),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'unit_mismatch' } })
    }))

  it('refuses a delivery date before the PO date, and another project’s BoQ item', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await expect(
        createPo(w.maker, cementPo(w, { deliverBy: '2026-12-01' }), TODAY),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'deliver_by_past' } })
      await expect(
        createPo(w.maker, cementPo(w, { projectId: w.pv.id }), TODAY),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('takes request lines, so the request is ordered; a second PO for the line is refused', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const mr = await createMaterialRequest(tx, w.org, w.vg, {
        lines: [{ boqItemId: w.cementItem.id }],
      })
      const line = cementPo(w).lines[0]
      if (!line) throw new Error('no line')
      const withRequest = cementPo(w, { lines: [{ ...line, requestLineId: mr.lines[0]?.id }] })
      const po = await createPo(w.maker, withRequest, TODAY)
      expect(po.request).toEqual({ id: mr.id, reference: mr.reference })
      const [request] = await tx
        .select()
        .from(materialRequests)
        .where(eq(materialRequests.id, mr.id))
      expect(request?.status).toBe('ordered')
      await expect(createPo(w.maker, withRequest, TODAY)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'request_line_taken' },
      })
    }))
})

describe('projects.po.update', () => {
  it('replaces the lines and re-prices on today’s rule; a stale version names who saved', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const po = await createPo(w.maker, cementPo(w), TODAY)
      const edited = await updatePo(
        w.maker,
        { id: po.id, expectedVersion: po.version, lines: cementPo(w, { quantity: '1000' }).lines },
        TODAY,
      )
      expect(edited).toMatchObject({ version: 2, subtotal: '9800000.00', total: '10535000.00' })
      await expect(
        updatePo(w.maker, { id: po.id, expectedVersion: 1, paymentTerms: 'Cash' }, TODAY),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'stale', changedByName: 'Kunle Ojo' },
      })
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'projects.po.updated'),
          ),
        )
      expect(event).toMatchObject({
        before: { total: '21070000.00' },
        after: { total: '10535000.00' },
      })
    }))

  it('lets go of request lines a draft drops, so the request waits again', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const mr = await createMaterialRequest(tx, w.org, w.vg, {
        lines: [{ boqItemId: w.cementItem.id }],
      })
      const line = cementPo(w).lines[0]
      if (!line) throw new Error('no line')
      const po = await createPo(
        w.maker,
        cementPo(w, { lines: [{ ...line, requestLineId: mr.lines[0]?.id }] }),
        TODAY,
      )
      await updatePo(w.maker, { id: po.id, expectedVersion: po.version, lines: [line] }, TODAY)
      const [request] = await tx
        .select()
        .from(materialRequests)
        .where(eq(materialRequests.id, mr.id))
      expect(request?.status).toBe('open')
    }))

  it('refuses to change an issued PO', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const po = await createPo(w.maker, cementPo(w), TODAY)
      const sent = await sendPo(w.maker, { id: po.id, expectedVersion: po.version }, TODAY)
      expect(sent.outcome).toBe('approved')
      await expect(
        updatePo(
          w.maker,
          { id: po.id, expectedVersion: sent.po.version, paymentTerms: 'Cash' },
          TODAY,
        ),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'not_draft' } })
    }))
})

describe('projects.po.send, close and cancel', () => {
  it('issues at once with no rule, dated today and audited as sent and approved', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const po = await createPo(w.maker, cementPo(w), TODAY)
      const sent = await sendPo(
        w.maker,
        { id: po.id, expectedVersion: po.version, reason: REASON },
        TODAY,
      )
      expect(sent).toMatchObject({ outcome: 'approved', notice: 'PO-0001 issued' })
      expect(sent.po).toMatchObject({ status: 'approved', poDate: TODAY, approvalBasis: 'no_rule' })
      const actions = (
        await tx.select().from(auditEvents).where(eq(auditEvents.organizationId, w.org.id))
      ).map((e) => e.action)
      expect(actions).toEqual(
        expect.arrayContaining(['projects.po.created', 'projects.po.sent', 'projects.po.approved']),
      )
    }))

  it('closes an approved PO, releasing its committed cost; a draft can’t be closed', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const draft = await createPo(w.maker, cementPo(w), TODAY)
      await expect(closePo(w.maker, { id: draft.id, reason: 'Not needed' })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'po_not_open' },
      })
      await sendPo(w.maker, { id: draft.id, expectedVersion: draft.version }, TODAY)
      const closed = await closePo(w.maker, { id: draft.id, reason: '10 torn bags not replaced' })
      expect(closed).toMatchObject({
        status: 'closed',
        closed: { reason: '10 torn bags not replaced', by: { name: 'Kunle Ojo' } },
        can: { close: false, cancel: false, receive: false, download: true },
      })
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'projects.po.closed'),
          ),
        )
      expect(event?.metadata).toMatchObject({ released: '19600000.00' })
    }))

  it('cancels a draft and its request lines wait again; a cancelled PO can’t be cancelled twice', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const mr = await createMaterialRequest(tx, w.org, w.vg, {
        lines: [{ boqItemId: w.cementItem.id }],
      })
      const line = cementPo(w).lines[0]
      if (!line) throw new Error('no line')
      const po = await createPo(
        w.maker,
        cementPo(w, { lines: [{ ...line, requestLineId: mr.lines[0]?.id }] }),
        TODAY,
      )
      const cancelled = await cancelPo(w.maker, { id: po.id, reason: 'Vendor out of stock' })
      expect(cancelled).toMatchObject({
        status: 'cancelled',
        cancelled: { reason: 'Vendor out of stock' },
      })
      const [request] = await tx
        .select()
        .from(materialRequests)
        .where(eq(materialRequests.id, mr.id))
      expect(request?.status).toBe('open')
      await expect(cancelPo(w.maker, { id: po.id, reason: 'Again' })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'po_not_open' },
      })
    }))
})

describe('projects.po.suggest and list', () => {
  it('pre-fills the vendor’s rate, then the library’s, then the BoQ’s', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const steel = await createMaterial(tx, w.org, { name: 'Y12 rebar', unit: 'tonne' })
      await createRate(tx, w.org, steel, { rate: '1250000', rateOn: '2026-11-01' })
      await tx.insert(materialRates).values({
        organizationId: w.org.id,
        materialId: w.cement.id,
        rate: '9500.00',
        rateOn: '2026-11-25',
        source: 'quote',
        supplierName: w.bua.name,
        vendorId: w.bua.id,
        enteredByUserId: w.org.owner.id,
      })
      const plain = await createMaterial(tx, w.org, { name: 'Binding wire', unit: 'roll' })
      const out = await suggestPo(
        w.maker,
        {
          projectId: w.vg.id,
          vendorId: w.bua.id,
          lines: [
            { boqItemId: w.cementItem.id },
            { materialId: steel.id },
            { materialId: plain.id },
          ],
        },
        TODAY,
      )
      expect(out.lines).toEqual([
        { rate: '9500.00', source: 'vendor', rateOn: '2026-11-25' },
        { rate: '1250000.00', source: 'library', rateOn: '2026-11-01' },
        null,
      ])
      expect(out.vendors.map((v) => v.name)).toEqual(['BUA Distributors Ltd'])
      expect(out.vendors[0]?.vatRegistered).toBe(true)
      expect(out.vatRate).toBe('7.5000')
    }))

  it('gives no VAT rate when no rule covers the day, rather than refusing', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const input = { projectId: w.vg.id, lines: [{ boqItemId: w.cementItem.id }] }
      // The seeded 7.5% rule starts on 1 Jan 2026.
      expect((await suggestPo(w.maker, input, '2025-12-31')).vatRate).toBeNull()
    }))

  it('lists POs newest first, finds one by number or vendor, and splits drafts from waiting', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const first = await createPo(w.maker, cementPo(w), TODAY)
      const second = await createPo(w.maker, cementPo(w, { quantity: '100' }), TODAY)
      const all = await listPos(w.maker, listPosInput.parse({}))
      expect(all.items.map((p) => p.reference)).toEqual([second.reference, first.reference])
      const byNumber = await listPos(w.maker, listPosInput.parse({ search: '1' }))
      expect(byNumber.items.map((p) => p.id)).toEqual([first.id])
      const byVendor = await listPos(w.maker, listPosInput.parse({ search: 'BUA' }))
      expect(byVendor.total).toBe(2)
      const waiting = await listPos(w.maker, listPosInput.parse({ status: 'waiting' }))
      expect(waiting.total).toBe(0)
    }))
})

describe('purchase order review fixes', () => {
  it('withdraws a cancelled PO’s rates from the library, audited, with its number as the reason', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, {
        status: 'approved',
        lines: [{ materialId: w.cement.id, rate: '10500' }],
      })
      await cancelPo(w.maker, { id: po.id, reason: 'Vendor out of stock' })
      const [rate] = await tx
        .select()
        .from(materialRates)
        .where(eq(materialRates.purchaseOrderLineId, po.lines[0]?.id ?? ''))
      expect(rate).toMatchObject({
        withdrawnReason: `${po.reference} was cancelled`,
        withdrawnByUserId: w.kunle.user.id,
      })
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'projects.rate.withdrawn'),
          ),
        )
      expect(event?.metadata).toMatchObject({ rateId: rate?.id, poId: po.id })
    }))

  it('refuses a PO whose total won’t fit numeric(14,2), as a bad request', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const big = {
        phaseId: w.vg.phaseOf('superstructure').id,
        kind: 'goods' as const,
        description: 'Everything',
        unit: 'lot',
        quantity: '1.000',
        rate: '999999999000.00',
      }
      // One line fits; VAT on it doesn't (BUA is VAT registered).
      await expect(createPo(w.maker, cementPo(w, { lines: [big] }), TODAY)).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'amount_too_large' },
      })
      const plain = await createVendor(tx, w.org, { name: 'No VAT Ltd', vatRegistered: false })
      await expect(
        createPo(w.maker, cementPo(w, { vendorId: plain.id, lines: [big, big] }), TODAY),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'amount_too_large' } })
    }))
})
