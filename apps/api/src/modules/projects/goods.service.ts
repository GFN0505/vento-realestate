import {
  addDays,
  auditDateText,
  clampDeviceClock,
  GOODS_BACK_DAYS,
  GOODS_MESSAGES,
  GOODS_QUEUED_BACK_DAYS,
  grnReference,
  lagosTodayIso,
  leftOnLine,
  lineAmount,
  OPEN_PO_STATUSES,
  overReceiptMessage,
  type PurchaseOrderStatus,
  type ReceiveGoodsOutput,
  type ReverseGoodsOutput,
  type receiveGoodsInput,
  type reverseGoodsInput,
  sumMoney,
  toMilli,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { goodsReceiptLines, goodsReceiptPhotos, goodsReceipts, purchaseOrders } from '@/db/schema'
import { nextNumber } from '@/lib/counters'
import { badRequest, conflict, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { holdBooks, post } from '@/modules/ledger/seam'
import { lockWritable } from './boq-change-apply'
import { attachPhotos, isFileUnavailable, keepPhotos } from './diary-photos'
import { isBilled } from './goods-billing'
import { approvedDay, grnRowOf, poLinesWithAccepted, receiptScope } from './goods-read'
import { lockPo, type PoRecord, poProjectId } from './po-access'
import { poRowOf } from './po-read'
import { projectTarget } from './project-access'

// Goods received (plan §2, §5): saved on the phone, often offline, and sent by the outbox
// (decision 0031), so a receipt is idempotent on its phone-made `clientId`. One transaction per
// receipt with the PO row locked: what's left on each line is read under that lock, so two
// receipts racing for the last bags are checked one after the other (0045's constraint trigger
// backs it up). Value is round(accepted × the PO line's rate, 2) per receipt, so actual cost
// rises and committed falls in the same commit (both are read, never stored); because each
// receipt is rounded to the kobo, the receipts of a line can differ from its amount by a few kobo
// (Finance billing settles that, plan §15). Reversals are evidential and audited; they need no
// approval (spec question 9).
//
// The ledger (Finance slice 2 plan §2, decision 0063): each receipt and reversal posts in its
// own transaction once the company's books have started, and is never refused for its date: a
// delivery dated in a locked month or before the books posts on the first open day. The
// company's posting lock is taken before the project (one order everywhere, plan §10).

type ReceiveInput = z.output<typeof receiveGoodsInput>
type ReceiveLine = ReceiveInput['lines'][number]

const ZERO = '0.000'
const OPEN = OPEN_PO_STATUSES as readonly string[]

const otherPerson = () =>
  conflict('other_person', 'This delivery was saved on this phone by someone else.')

/** The stored receipt for this phone-made id, or null. */
async function findByClientId(db: DbOrTx, ctx: ServiceContext, clientId: string) {
  const [row] = await db
    .select({
      id: goodsReceipts.id,
      recordedByUserId: goodsReceipts.recordedByUserId,
      purchaseOrderId: goodsReceipts.purchaseOrderId,
    })
    .from(goodsReceipts)
    .where(
      and(
        eq(goodsReceipts.organizationId, ctx.organizationId),
        eq(goodsReceipts.clientId, clientId),
      ),
    )
  return row ?? null
}

/**
 * The same person sending the same delivery gets the stored receipt back; anyone else, or the
 * same id on another PO, can't reuse it.
 */
async function replay(
  db: DbOrTx,
  ctx: ServiceContext,
  stored: { id: string; recordedByUserId: string; purchaseOrderId: string },
  purchaseOrderId: string,
): Promise<ReceiveGoodsOutput> {
  if (stored.recordedByUserId !== ctx.user.id || stored.purchaseOrderId !== purchaseOrderId) {
    throw conflict('client_id_taken', 'This delivery was already saved by someone else.')
  }
  const receipt = await grnRowOf(db, ctx, stored.id)
  return { receipt, po: await poRowOf(db, ctx, receipt.po.id), replayed: true }
}

/** The PO's status from what's been accepted: received once every line is in full. */
export function poStatusFor(
  lines: readonly { quantity: string; accepted: string }[],
): Extract<PurchaseOrderStatus, 'approved' | 'partially_received' | 'received'> {
  if (lines.every((l) => toMilli(l.accepted) >= toMilli(l.quantity))) return 'received'
  return lines.some((l) => toMilli(l.accepted) > 0) ? 'partially_received' : 'approved'
}

/** The rules zod checks, again on the server: reasons for rejections, a photo. */
function checkInput(input: ReceiveInput): void {
  if (input.photos.length === 0) throw badRequest('photo_needed', GOODS_MESSAGES.photoNeeded)
  for (const l of input.lines) {
    if (l.rejected === ZERO) continue
    if (!l.rejectReason) {
      throw badRequest('reject_reason_needed', GOODS_MESSAGES.rejectReason)
    }
    if (l.rejectReason === 'other' && !l.rejectNote) {
      throw badRequest('reject_reason_needed', GOODS_MESSAGES.rejectNote)
    }
  }
}

/**
 * Received on: on or before today (the Lagos day it reached Vento), on or after the PO's
 * approval day, and no further back than 7 days (30 when it waited in the outbox). A delivery
 * that waited is also within 7 days of the day the phone saved it, so a long wait can't stretch
 * the date back. `savedOn` is the phone's save time, already clamped to the arrival (never after
 * it).
 */
export function checkReceivedOn(
  receivedOn: string,
  today: string,
  queued: boolean,
  po: Pick<PoRecord, 'reference' | 'approvedAt'>,
  savedOn: Date,
): void {
  if (receivedOn > today) {
    throw badRequest('date_out_of_window', GOODS_MESSAGES.receivedOnFuture)
  }
  const approvedOn = approvedDay(po)
  if (receivedOn < approvedOn) {
    throw badRequest(
      'before_approval',
      `${po.reference} was approved on ${auditDateText(approvedOn)}. Pick that day or later.`,
    )
  }
  const back = addDays(today, -(queued ? GOODS_QUEUED_BACK_DAYS : GOODS_BACK_DAYS))
  if (receivedOn < back) {
    throw badRequest(
      'date_out_of_window',
      queued ? GOODS_MESSAGES.receivedOnTooOldQueued : GOODS_MESSAGES.receivedOnTooOld,
    )
  }
  if (queued && receivedOn < addDays(lagosTodayIso(savedOn), -GOODS_BACK_DAYS)) {
    throw badRequest('date_out_of_window', GOODS_MESSAGES.receivedOnFarFromSave)
  }
}

/** Closed, cancelled or never issued: no goods arrive on it. A received PO answers per line. */
function assertReceivable(po: Pick<PoRecord, 'reference' | 'status' | 'closedAt'>): void {
  if (!OPEN.includes(po.status) && po.status !== 'received') throw notOpenConflict(po)
}

function notOpenConflict(po: Pick<PoRecord, 'reference' | 'status' | 'closedAt'>) {
  const words =
    po.status === 'closed' && po.closedAt
      ? `${po.reference} was closed on ${auditDateText(lagosTodayIso(po.closedAt))}.`
      : po.status === 'cancelled'
        ? `${po.reference} was cancelled.`
        : po.status === 'received'
          ? `Everything on ${po.reference} has arrived. Raise another PO for more.`
          : `${po.reference} isn't issued yet.`
  return conflict('po_not_open', words)
}

type PricedLine = ReceiveLine & { rate: string; value: string }

/**
 * Each sent line checked against the PO's lines under its lock: a line of this PO (else
 * NOT_FOUND), accepted within what's left (CONFLICT `over_receipt`, naming the line and what's
 * left), priced at the line's rate. Lines with nothing accepted or rejected are left out.
 */
function priceLines(
  sent: readonly ReceiveLine[],
  lines: Awaited<ReturnType<typeof poLinesWithAccepted>>,
  reference: string,
): PricedLine[] {
  const byId = new Map(lines.map((l) => [l.id, l]))
  return sent.flatMap((s) => {
    if (s.accepted === ZERO && s.rejected === ZERO) return []
    const line = byId.get(s.poLineId)
    if (!line) throw notFound()
    const left = leftOnLine(line.quantity, line.accepted)
    if (toMilli(s.accepted) > toMilli(left)) {
      throw conflict('over_receipt', overReceiptMessage(line, left, reference), {
        poLineId: line.id,
        left,
      })
    }
    return [{ ...s, rate: line.rate, value: lineAmount(s.accepted, line.rate) }]
  })
}

/**
 * Copies the photos to `kept/` before the transaction. A concurrent save of the same receipt
 * that committed in between has attached them already, so they read as unavailable: answer as
 * that save did then.
 */
async function keepOrReplay(
  ctx: ServiceContext,
  input: ReceiveInput,
): Promise<ReceiveGoodsOutput | null> {
  try {
    await keepPhotos(ctx, input.photos, 'delivery_note')
    return null
  } catch (e) {
    if (!isFileUnavailable(e)) throw e
    const stored = await findByClientId(ctx.db, ctx, input.clientId)
    if (stored) return replay(ctx.db, ctx, stored, input.purchaseOrderId)
    throw e
  }
}

/** The delivery's posting key, in its transaction: a failure rolls the delivery back. */
async function postGoods(
  tx: DbOrTx,
  ctx: ServiceContext,
  receiptId: string,
  event: 'received' | 'reversed',
) {
  const actor = actorOf(ctx)
  await post(
    tx,
    { organizationId: ctx.organizationId, ...actor },
    { source: 'grn', id: receiptId, event },
  )
}

/** Moves the PO's status to match what's accepted, when it changed. */
async function settlePoStatus(
  tx: DbOrTx,
  ctx: ServiceContext,
  po: PoRecord,
): Promise<PurchaseOrderStatus> {
  const status = poStatusFor(await poLinesWithAccepted(tx, ctx.organizationId, po.id))
  if (status !== po.status) {
    await tx
      .update(purchaseOrders)
      .set({ status, updatedByUserId: ctx.user.id })
      .where(
        and(eq(purchaseOrders.organizationId, ctx.organizationId), eq(purchaseOrders.id, po.id)),
      )
  }
  return status
}

/**
 * Receive goods (projects.create). `now` is when it reached Vento (tests move it): the phone's
 * clock is clamped against it and the received-on window counts from its Lagos day.
 */
export async function receiveGoods(
  ctx: ServiceContext,
  input: ReceiveInput,
  now: Date = new Date(),
): Promise<ReceiveGoodsOutput> {
  if (input.expectedUserId !== ctx.user.id) throw otherPerson()
  // A retry of a saved receipt answers before anything else: its files are attached already.
  const stored = await findByClientId(ctx.db, ctx, input.clientId)
  if (stored) return replay(ctx.db, ctx, stored, input.purchaseOrderId)
  // Scope first (NOT_FOUND), so nothing is copied for a PO the caller can't see.
  const projectId = await poProjectId(ctx.db, ctx, input.purchaseOrderId)
  checkInput(input)
  const clock = clampDeviceClock(new Date(input.savedOnDeviceAt), now, input.queued)
  // Read-only first, so photos aren't copied for a PO that can't take them; checked again below
  // under the lock.
  const [unlocked] = await ctx.db
    .select()
    .from(purchaseOrders)
    .where(
      and(
        eq(purchaseOrders.organizationId, ctx.organizationId),
        eq(purchaseOrders.id, input.purchaseOrderId),
      ),
    )
  if (!unlocked) throw notFound()
  assertReceivable(unlocked)
  checkReceivedOn(
    input.receivedOn,
    lagosTodayIso(now),
    input.queued,
    unlocked,
    clock.savedOnDeviceAt,
  )
  const raced = await keepOrReplay(ctx, input)
  if (raced) return raced
  return ctx.db.transaction(async (tx) => {
    await holdBooks(tx, ctx.organizationId, unlocked.entityId)
    const p = await lockWritable(tx, ctx, projectId)
    const po = await lockPo(tx, ctx, p.id, input.purchaseOrderId)
    // A concurrent save of the same receipt committed while we waited for the lock.
    const winner = await findByClientId(tx, ctx, input.clientId)
    if (winner) return replay(tx, ctx, winner, input.purchaseOrderId)
    assertReceivable(po)
    checkReceivedOn(input.receivedOn, lagosTodayIso(now), input.queued, po, clock.savedOnDeviceAt)
    // A received PO answers per line (someone took the last bags first: `over_receipt`, "Only 0
    // bags are left…"); only rejections on it are refused as not open.
    const lines = priceLines(
      input.lines,
      await poLinesWithAccepted(tx, ctx.organizationId, po.id),
      po.reference,
    )
    if (po.status === 'received') throw notOpenConflict(po)
    // The schema refuses a receipt with nothing on it (GOODS_MESSAGES.nothingReceived).
    if (lines.length === 0) throw new Error('a receipt with no quantities passed the schema')
    const reference = grnReference(await nextNumber(tx, ctx.organizationId, 'goods_receipt'))
    const [receipt] = await tx
      .insert(goodsReceipts)
      .values({
        organizationId: ctx.organizationId,
        entityId: po.entityId,
        projectId: p.id,
        purchaseOrderId: po.id,
        vendorId: po.vendorId,
        reference,
        clientId: input.clientId,
        receivedOn: input.receivedOn,
        deliveryNoteNumber: input.deliveryNoteNumber ?? null,
        signedForBy: input.signedForBy,
        recordedByUserId: ctx.user.id,
        savedOnDeviceAt: clock.savedOnDeviceAt,
        receivedAt: now,
        queued: input.queued,
      })
      .returning({ id: goodsReceipts.id })
    if (!receipt) throw new Error('goods receipt insert returned nothing')
    await tx.insert(goodsReceiptLines).values(
      lines.map((l) => ({
        organizationId: ctx.organizationId,
        receiptId: receipt.id,
        purchaseOrderId: po.id,
        purchaseOrderLineId: l.poLineId,
        quantityAccepted: l.accepted,
        quantityRejected: l.rejected,
        rejectReason: l.rejected === ZERO ? null : (l.rejectReason ?? null),
        rejectNote: l.rejected === ZERO ? null : (l.rejectNote ?? null),
        rate: l.rate,
        value: l.value,
      })),
    )
    await attachPhotos(tx, ctx, input.photos, 'delivery_note')
    await tx.insert(goodsReceiptPhotos).values(
      input.photos.map((photo, position) => ({
        organizationId: ctx.organizationId,
        receiptId: receipt.id,
        position,
        fileId: photo.fileId,
        thumbFileId: photo.thumbFileId,
      })),
    )
    const poStatus = await settlePoStatus(tx, ctx, po)
    await postGoods(tx, ctx, receipt.id, 'received')
    const value = sumMoney(lines.map((l) => l.value))
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'projects.goods.received',
      actor: actorOf(ctx),
      target: projectTarget(p),
      metadata: {
        poId: po.id,
        poReference: po.reference,
        entityId: po.entityId,
        receiptId: receipt.id,
        reference,
        value,
        lines: lines.length,
        queued: input.queued,
        poStatus,
        deviceClockAdjusted: clock.adjusted,
      },
      at: now,
    })
    return {
      receipt: await grnRowOf(tx, ctx, receipt.id),
      po: await poRowOf(tx, ctx, po.id),
      replayed: false,
    }
  })
}

/**
 * Reverse goods received (projects.delete): the receipt stops counting towards actual cost, the
 * PO's status and the scorecard; its PO steps back to approved or partly received. Refused on a
 * closed PO (closing settled what arrived) and once Finance has billed it. CONFLICT
 * `already_reversed`, `po_closed`, `goods_billed`.
 */
export async function reverseGoods(
  ctx: ServiceContext,
  input: z.output<typeof reverseGoodsInput>,
  now: Date = new Date(),
): Promise<ReverseGoodsOutput> {
  const { projectId, poId, entityId } = await receiptScope(ctx.db, ctx, input.id)
  return ctx.db.transaction(async (tx) => {
    await holdBooks(tx, ctx.organizationId, entityId)
    const p = await lockWritable(tx, ctx, projectId)
    const po = await lockPo(tx, ctx, p.id, poId)
    const [receipt] = await tx
      .select({
        id: goodsReceipts.id,
        reference: goodsReceipts.reference,
        reversedAt: goodsReceipts.reversedAt,
      })
      .from(goodsReceipts)
      .where(
        and(eq(goodsReceipts.organizationId, ctx.organizationId), eq(goodsReceipts.id, input.id)),
      )
      .for('update')
    if (!receipt) throw notFound()
    if (receipt.reversedAt) {
      throw conflict('already_reversed', `${receipt.reference} was reversed already.`)
    }
    if (po.status === 'closed' || po.status === 'cancelled') {
      throw conflict(
        'po_closed',
        `${po.reference} is ${po.status}, so its deliveries stay as they are.`,
      )
    }
    if (await isBilled(tx, ctx, receipt.id)) {
      throw conflict(
        'goods_billed',
        'Finance has billed this delivery. Ask finance to reverse the bill first.',
      )
    }
    const before = await grnRowOf(tx, ctx, receipt.id)
    await tx
      .update(goodsReceipts)
      .set({ reversedAt: now, reversedByUserId: ctx.user.id, reversedReason: input.reason })
      .where(
        and(eq(goodsReceipts.organizationId, ctx.organizationId), eq(goodsReceipts.id, receipt.id)),
      )
    const poStatus = await settlePoStatus(tx, ctx, po)
    await postGoods(tx, ctx, receipt.id, 'reversed')
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'projects.goods.reversed',
      actor: actorOf(ctx),
      target: projectTarget(p),
      metadata: {
        poId: po.id,
        poReference: po.reference,
        entityId: po.entityId,
        receiptId: receipt.id,
        reference: receipt.reference,
        reason: input.reason,
        value: before.value,
        poStatus,
      },
      at: now,
    })
    return { receipt: await grnRowOf(tx, ctx, receipt.id), po: await poRowOf(tx, ctx, po.id) }
  })
}
