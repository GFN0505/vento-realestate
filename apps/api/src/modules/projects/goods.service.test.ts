import { randomUUID } from 'node:crypto'
import { addDays, lagosTodayIso, receiveGoodsInput } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, goodsReceipts } from '@/db/schema'
import { keptKey } from '@/storage'
import { withRollback } from '@/test/db'
import { createPhotoFiles, createPurchaseOrder, createVendor } from '@/test/factories'
import { receiveGoods, reverseGoods } from './goods.service'
import { goodsSetup } from './goods-read'
import { phaseCosts } from './phase-costs'
import { closePo } from './po.service'
import { getPo } from './po-read'
import {
  afterApproval,
  type ProcurementWorld,
  procurementWorld,
  receive,
} from './procurement.test-world'

// Goods received through the real services (plan §2, §5, §12): partial then the rest, over-receipt,
// rejections, photos, the received-on window, replay by the phone's outbox, a closed PO, and
// reversals. "Now" is always an hour (or some days) after the PO's own approval, never the Lagos
// wall clock, so these hold at any hour.

/** 2,000 bags of cement at ₦9,800 for BUA, approved: ₦19,600,000 before VAT. */
async function cementOrder(w: ProcurementWorld, project = w.vg) {
  return createPurchaseOrder(w.tx, w.org, project, w.bua, { status: 'approved' })
}

/** Many POs or receipts, each through the real services: slow under a loaded run. */
const MANY = { timeout: 30_000 }

const line = (po: { lines: readonly { id: string }[] }, accepted: string, extra = {}) => [
  { poLineId: po.lines[0]?.id ?? '', accepted, ...extra },
]

describe('projects.goods.receive', () => {
  it('receives part, then the rest, moving the PO and its costs in the same commit', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await cementOrder(w)
      const ctx = await w.ctxOf(w.kunle.user)
      const first = await receive(w, po, { lines: line(po, '1200') })
      expect(first).toMatchObject({
        replayed: false,
        receipt: { reference: 'GRN-0001', value: '11760000.00', queued: false, reversed: null },
        po: { status: 'partially_received', received: { accepted: '1200.000', of: '2000.000' } },
      })
      expect(first.receipt.lines[0]).toMatchObject({ accepted: '1200.000', rate: '9800.00' })
      const substructure = w.vg.phaseOf('substructure').id
      expect((await phaseCosts(tx, ctx, [w.vg.id])).get(substructure)).toEqual({
        committed: '7840000.00',
        actual: '11760000.00',
      })
      const rest = await receive(w, po, { lines: line(po, '800') })
      expect(rest.po.status).toBe('received')
      expect(rest.receipt.reference).toBe('GRN-0002')
      expect((await phaseCosts(tx, ctx, [w.vg.id])).get(substructure)).toEqual({
        committed: '0.00',
        actual: '19600000.00',
      })
      const detail = await getPo(ctx, po.id)
      expect(detail.lines[0]).toMatchObject({ acceptedQuantity: '2000.000', leftQuantity: '0.000' })
      expect(detail.receipts.map((r) => r.reference).sort()).toEqual(['GRN-0001', 'GRN-0002'])
      expect(detail.can).toMatchObject({ receive: false, cancel: false })
    }))

  it('refuses more than is left, naming the line and what’s left', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await cementOrder(w)
      await receive(w, po, { lines: line(po, '1600') })
      await expect(receive(w, po, { lines: line(po, '401') })).rejects.toMatchObject({
        code: 'CONFLICT',
        message:
          'Only 400 bags are left on PO-0001 for Cement 42.5R. Raise another PO for the extra.',
        data: { reason: 'over_receipt', poLineId: po.lines[0]?.id, left: '400.000' },
      })
    }))

  it('records rejected goods with a reason, without using up what’s left', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await cementOrder(w)
      const rejected = { rejected: '50', rejectReason: 'damaged' }
      const out = await receive(w, po, { lines: line(po, '1950', rejected) })
      expect(out.receipt.lines[0]).toMatchObject({
        accepted: '1950.000',
        rejected: '50.000',
        rejectReason: 'damaged',
      })
      expect(out.po.status).toBe('partially_received')
      await expect(receive(w, po, { lines: line(po, '50') })).resolves.toMatchObject({
        po: { status: 'received' },
      })
    }))

  it('asks why goods were rejected, and for a note when the reason is Other', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await cementOrder(w)
      const parsed = receiveGoodsInput.safeParse({
        ...(await inputFor(w, po)),
        lines: line(po, '10', { rejected: '5' }),
      })
      expect(parsed.error?.issues.map((i) => i.message)).toEqual(['Say why it was rejected.'])
      const ctx = await w.ctxOf(w.kunle.user)
      const base = receiveGoodsInput.parse(await inputFor(w, po))
      const other = { ...base, lines: [{ ...base.lines[0], rejected: '5.000' }] }
      await expect(
        receiveGoods(ctx, other as typeof base, afterApproval(po)),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'reject_reason_needed' } })
      const noNote = {
        ...base,
        lines: [{ ...base.lines[0], rejected: '5.000', rejectReason: 'other', rejectNote: null }],
      }
      await expect(
        receiveGoods(ctx, noNote as typeof base, afterApproval(po)),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', message: 'Say what was wrong.' })
    }))
})

/** A valid receive input for the whole of `po` by Kunle, with one fresh delivery-note photo. */
async function inputFor(
  w: ProcurementWorld,
  po: { id: string; approvedAt: Date | null; lines: readonly { id: string; quantity: string }[] },
  overrides: Record<string, unknown> = {},
) {
  const now = afterApproval(po)
  return {
    clientId: randomUUID(),
    expectedUserId: w.kunle.user.id,
    purchaseOrderId: po.id,
    receivedOn: lagosTodayIso(now),
    savedOnDeviceAt: now.toISOString(),
    queued: false,
    signedForBy: 'Kunle Ojo',
    lines: po.lines.map((l) => ({ poLineId: l.id, accepted: l.quantity })),
    photos: [
      await createPhotoFiles(w.tx, w.org, {
        uploadedBy: w.kunle.user,
        storage: w.storage,
        purpose: 'delivery_note',
      }),
    ],
    ...overrides,
  }
}

describe('delivery-note photos', () => {
  it('needs at least one', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await cementOrder(w)
      const base = receiveGoodsInput.parse(await inputFor(w, po))
      const ctx = await w.ctxOf(w.kunle.user)
      await expect(
        receiveGoods(ctx, { ...base, photos: [] }, afterApproval(po)),
      ).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        message: 'Add a photo of the delivery note.',
        data: { reason: 'photo_needed' },
      })
    }))

  it('must be the caller’s own ready delivery-note uploads', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await cementOrder(w)
      const ctx = await w.ctxOf(w.kunle.user)
      const someoneElses = await createPhotoFiles(tx, w.org, {
        uploadedBy: w.halima.user,
        storage: w.storage,
        purpose: 'delivery_note',
      })
      const sitePhoto = await createPhotoFiles(tx, w.org, {
        uploadedBy: w.kunle.user,
        storage: w.storage,
      })
      for (const photo of [someoneElses, sitePhoto]) {
        const input = receiveGoodsInput.parse(await inputFor(w, po, { photos: [photo] }))
        await expect(receiveGoods(ctx, input, afterApproval(po))).rejects.toMatchObject({
          code: 'BAD_REQUEST',
          data: { reason: 'file_unavailable', fileIds: [photo.fileId, photo.thumbFileId] },
        })
      }
      expect(await receiptCount(w)).toBe(0)
    }))
})

async function receiptCount(w: ProcurementWorld): Promise<number> {
  const rows = await w.tx
    .select({ id: goodsReceipts.id })
    .from(goodsReceipts)
    .where(eq(goodsReceipts.organizationId, w.org.id))
  return rows.length
}

describe('the received-on window', () => {
  it('reaches back 30 days for a delivery that waited offline, 7 for one that didn’t', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await cementOrder(w)
      const now = afterApproval(po, 40)
      const today = lagosTodayIso(now)
      // A queued delivery was saved on the phone 25 days ago, the one that didn't wait just now.
      const at = (back: number, queued: boolean) =>
        receive(w, po, {
          now,
          queued,
          savedAt: queued ? new Date(now.getTime() - 25 * 86_400_000) : now,
          receivedOn: addDays(today, -back),
          lines: line(po, '1'),
        })
      const outside = { code: 'BAD_REQUEST', data: { reason: 'date_out_of_window' } }
      await expect(at(31, true)).rejects.toMatchObject(outside)
      await expect(at(30, true)).resolves.toMatchObject({ receipt: { queued: true } })
      await expect(at(8, false)).rejects.toMatchObject({
        ...outside,
        message: 'Pick a day in the last 7 days.',
      })
      await expect(at(7, false)).resolves.toMatchObject({ receipt: { queued: false } })
    }))

  it('keeps a queued delivery within 7 days of the day the phone saved it', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await cementOrder(w)
      const now = afterApproval(po, 20)
      const savedAt = new Date(now.getTime() - 5 * 86_400_000)
      const savedOn = lagosTodayIso(savedAt)
      const at = (receivedOn: string) =>
        receive(w, po, { now, savedAt, queued: true, receivedOn, lines: line(po, '1') })
      await expect(at(addDays(savedOn, -8))).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'date_out_of_window' },
        message: 'Pick a day within 7 days of when the delivery was saved.',
      })
      await expect(at(addDays(savedOn, -7))).resolves.toMatchObject({ receipt: { queued: true } })
      // A phone clock ahead of the server counts as saved on arrival, never later.
      const ahead = await receive(w, po, {
        now,
        savedAt: new Date(now.getTime() + 3_600_000),
        queued: true,
        lines: line(po, '1'),
      })
      expect(ahead.receipt.savedOnDeviceAt).toBe(now.toISOString())
    }))

  it('is never after today, nor before the PO was approved', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await cementOrder(w)
      const now = afterApproval(po, 3)
      const approvedOn = lagosTodayIso(po.approvedAt ?? new Date(0))
      const at = (receivedOn: string) => receive(w, po, { now, receivedOn, lines: line(po, '1') })
      await expect(at(addDays(lagosTodayIso(now), 1))).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'date_out_of_window' },
        message: 'Pick today or an earlier day.',
      })
      await expect(at(addDays(approvedOn, -1))).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'before_approval' },
      })
    }))
})

describe('replays from the phone’s outbox', () => {
  it('returns the stored receipt to the same person, once', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await cementOrder(w)
      const clientId = randomUUID()
      const first = await receive(w, po, { clientId, lines: line(po, '1200') })
      const again = await receive(w, po, { clientId, lines: line(po, '1200') })
      expect(again).toMatchObject({ replayed: true, receipt: { id: first.receipt.id } })
      expect(await receiptCount(w)).toBe(1)
      const audits = await tx
        .select({ id: auditEvents.id })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'projects.goods.received'),
          ),
        )
      expect(audits).toHaveLength(1)
    }))

  it('refuses the same id sent for another PO', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await cementOrder(w)
      const other = await cementOrder(w)
      const clientId = randomUUID()
      await receive(w, po, { clientId, lines: line(po, '1') })
      await expect(receive(w, other, { clientId, lines: line(other, '1') })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'client_id_taken' },
      })
    }))

  it('refuses another person’s id, and a save made on the phone by someone else', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await cementOrder(w)
      const clientId = randomUUID()
      await receive(w, po, { clientId, lines: line(po, '1') })
      await expect(
        receive(w, po, { clientId, user: w.olumide.user, lines: line(po, '1') }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'client_id_taken' } })
      const input = receiveGoodsInput.parse(await inputFor(w, po))
      await expect(
        receiveGoods(await w.ctxOf(w.olumide.user), input, afterApproval(po)),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'other_person' } })
    }))
})

describe('POs that stopped expecting goods', () => {
  it('refuses a delivery on a PO closed while it waited, before copying its photos', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await cementOrder(w)
      await closePo(await w.ctxOf(w.kunle.user), { id: po.id, reason: 'Vendor out of stock' })
      const photo = await createPhotoFiles(tx, w.org, {
        uploadedBy: w.kunle.user,
        storage: w.storage,
        purpose: 'delivery_note',
      })
      await expect(receive(w, po, { queued: true, photos: [photo] })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'po_not_open' },
        message: expect.stringMatching(/^PO-0001 was closed on \d{1,2} \w{3} \d{4}\.$/),
      })
      expect(await w.storage.head(keptKey(w.org.id, photo.fileId))).toBeFalsy()
    }))

  it('answers a delivery on a PO someone else just received in full with what’s left: nothing', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await cementOrder(w)
      await receive(w, po)
      await expect(receive(w, po, { lines: line(po, '400') })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'over_receipt', left: '0.000' },
        message:
          'Only 0 bags are left on PO-0001 for Cement 42.5R. Raise another PO for the extra.',
      })
      // Only rejections on a received PO: nothing can arrive on it any more.
      const rejected = { rejected: '5', rejectReason: 'damaged' }
      await expect(receive(w, po, { lines: line(po, '0', rejected) })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'po_not_open' },
      })
    }))

  it('closes releasing only what hasn’t arrived', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await cementOrder(w)
      await receive(w, po, { lines: line(po, '1200') })
      const ctx = await w.ctxOf(w.kunle.user)
      await closePo(ctx, { id: po.id, reason: '10 torn bags not replaced' })
      const [event] = await tx
        .select({ metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'projects.po.closed'),
          ),
        )
      expect(event?.metadata).toMatchObject({ released: '7840000.00' })
      const costs = (await phaseCosts(tx, ctx, [w.vg.id])).get(w.vg.phaseOf('substructure').id)
      expect(costs).toEqual({ committed: '0.00', actual: '11760000.00' })
    }))

  it('refuses to cancel an approved PO something arrived on, even if all of it was rejected', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await cementOrder(w)
      const rejected = { rejected: '10', rejectReason: 'wrong_item' }
      const out = await receive(w, po, { lines: line(po, '0', rejected) })
      expect(out.po.status).toBe('approved')
      await expect(
        w.as(w.kunle.user).projects.po.cancel({ id: po.id, reason: 'Vendor out of stock' }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'po_partly_received' } })
    }))
})

describe('projects.goods.reverse', () => {
  it('steps the PO back, takes the value out of actual cost and out of the scorecard', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const ctx = await w.ctxOf(w.kunle.user)
      const pos = [await cementOrder(w), await cementOrder(w), await cementOrder(w)]
      for (const po of pos) await receive(w, po)
      const late = await cementOrder(w)
      const lateReceipt = await receive(w, late, {
        now: afterApproval(late, 5),
        lines: line(late, '1800', { rejected: '200', rejectReason: 'damaged' }),
      })
      const before = await w.as(w.kunle.user).projects.vendors.get({ id: w.bua.id })
      expect(before.scorecard).toEqual({
        basedOn: 4,
        onTimePercent: '75.0',
        priceVsLibraryPercent: null,
        acceptedPercent: '97.5',
      })
      const out = await reverseGoods(ctx, { id: lateReceipt.receipt.id, reason: 'Wrong PO' })
      expect(out.po.status).toBe('approved')
      expect(out.receipt.reversed).toMatchObject({ reason: 'Wrong PO', by: { name: 'Kunle Ojo' } })
      expect(out.receipt.can.reverse).toBe(false)
      const after = await w.as(w.kunle.user).projects.vendors.get({ id: w.bua.id })
      expect(after.scorecard).toMatchObject({
        basedOn: 3,
        onTimePercent: '100.0',
        acceptedPercent: '100.0',
      })
      const costs = (await phaseCosts(tx, ctx, [w.vg.id])).get(w.vg.phaseOf('substructure').id)
      expect(costs).toEqual({ committed: '19600000.00', actual: '58800000.00' })
      await expect(
        reverseGoods(ctx, { id: lateReceipt.receipt.id, reason: 'Again' }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'already_reversed' } })
    }))

  it('moves a received PO back to partly received', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await cementOrder(w)
      await receive(w, po, { lines: line(po, '1200') })
      const rest = await receive(w, po, { lines: line(po, '800') })
      const out = await reverseGoods(await w.ctxOf(w.kunle.user), {
        id: rest.receipt.id,
        reason: 'Counted twice',
      })
      expect(out.po).toMatchObject({
        status: 'partially_received',
        received: { accepted: '1200.000' },
      })
    }))

  it('is refused on a closed PO', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await cementOrder(w)
      const got = await receive(w, po, { lines: line(po, '1200') })
      const ctx = await w.ctxOf(w.kunle.user)
      await closePo(ctx, { id: po.id, reason: 'Vendor out of stock' })
      await expect(
        reverseGoods(ctx, { id: got.receipt.id, reason: 'Wrong PO' }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'po_closed' } })
    }))

  it('needs Projects delete, and is NOT_FOUND outside the viewer’s projects', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await cementOrder(w)
      const got = await receive(w, po, { lines: line(po, '1') })
      await expect(
        w.as(w.viewer.user).projects.goods.reverse({ id: got.receipt.id, reason: 'Wrong PO' }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(
        w.as(w.funmi.user).projects.goods.get({ id: got.receipt.id }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(receive(w, po, { user: w.funmi.user })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))
})

describe('a PO’s deliveries', () => {
  it('lists the newest 20 on the PO and counts them all', MANY, () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await cementOrder(w)
      for (let i = 0; i < 21; i++) await receive(w, po, { lines: line(po, '1') })
      const detail = await getPo(await w.ctxOf(w.kunle.user), po.id)
      expect(detail.receipts).toHaveLength(20)
      expect(detail.receiptsTotal).toBe(21)
      const all = await w.as(w.kunle.user).projects.goods.list({ purchaseOrderId: po.id })
      expect(all.total).toBe(21)
    }),
  )
})

describe('projects.goods.setup', () => {
  it('caches at most 50 open POs in the member’s scope, with what’s left on each line', MANY, () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const first = await cementOrder(w)
      await receive(w, first, { lines: line(first, '1200') })
      for (let i = 0; i < 50; i++) await cementOrder(w)
      await cementOrder(w, w.pv)
      await createPurchaseOrder(tx, w.org, w.vg, w.bua, { status: 'closed' })
      const kunle = await goodsSetup(await w.ctxOf(w.kunle.user))
      expect(kunle.openPos).toHaveLength(50)
      expect(kunle.signedForDefault).toBe('Kunle Ojo')
      const halima = await goodsSetup(await w.ctxOf(w.halima.user))
      expect(halima.openPos).toHaveLength(50)
      expect(new Set(halima.openPos.map((p) => p.project.name))).toEqual(
        new Set(['Victoria Gardens Phase 2']),
      )
      const funmi = await goodsSetup(await w.ctxOf(w.funmi.user))
      expect(funmi.openPos.map((p) => p.project.name)).toEqual(['Parkview Residences'])
      const cached = halima.openPos.find((p) => p.id === first.id)
      expect(cached?.lines[0]).toMatchObject({ quantity: '2000.000', left: '800.000' })
    }),
  )

  it('leaves out a vendor’s PO in another organization', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const other = await procurementWorld(tx)
      await createPurchaseOrder(tx, other.org, other.vg, other.bua, { status: 'approved' })
      await createVendor(tx, w.org, { name: 'Lagos Roofing Co.' })
      expect((await goodsSetup(await w.ctxOf(w.kunle.user))).openPos).toEqual([])
    }))
})
