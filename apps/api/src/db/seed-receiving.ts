import { createHash } from 'node:crypto'
import {
  addDays,
  grnReference,
  lineAmount,
  poReference,
  receiveGoodsInput,
  toMilli,
} from '@vento/shared'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { actorOf, type ServiceContext } from '@/access/context'
import { nextNumber } from '@/lib/counters'
import { recordAudit } from '@/modules/audit/audit.service'
import { receiveGoods } from '@/modules/projects/goods.service'
import { projectTarget } from '@/modules/projects/project-access'
import { incomingKey } from '@/storage'
import type { DbOrTx } from './client'
import { sampleJpeg } from './sample-files'
import {
  files,
  goodsReceiptLines,
  goodsReceipts,
  projects,
  purchaseOrderLines,
  purchaseOrders,
} from './schema'
import { HISTORY_POS, type HistoryReceipt } from './seed-purchasing-data'

// The golden thread's goods received (plan §10, PR 6). History deliveries on PO-0001 and PO-0002
// arrived before the team used Vento: written straight to the tables, dated back from the run
// day (one on time, one late with 10 torn bags rejected), so GRN-0001 and GRN-0002 and BUA's
// scorecard show. PO-0007's two deliveries go through the real service: GRN-0003 (1,200 bags,
// saved by Halima offline and synced later) and GRN-0004 (the other 800, by Kunle), so
// PO-0007 is received and substructure's actual rises by ₦19,600,000. Idempotent: stops when
// GRN-0003 exists.

export type ReceivingContexts = Record<'kunle' | 'halima', ServiceContext>

/** Fixed phone-made ids, so a rerun replays rather than receiving twice. */
const PO7_CLIENT_IDS = {
  first: '0193a5c0-0000-7000-8000-000000000301',
  rest: '0193a5c0-0000-7000-8000-000000000302',
}

type PoRow = { id: string; status: string; approvedAt: Date | null; projectId: string }

async function posByReference(tx: DbOrTx, org: string, refs: readonly string[]) {
  const rows = await tx
    .select({
      id: purchaseOrders.id,
      reference: purchaseOrders.reference,
      status: purchaseOrders.status,
      approvedAt: purchaseOrders.approvedAt,
      projectId: purchaseOrders.projectId,
    })
    .from(purchaseOrders)
    .where(
      and(eq(purchaseOrders.organizationId, org), inArray(purchaseOrders.reference, [...refs])),
    )
  return new Map<string, PoRow>(rows.map((r) => [r.reference, r]))
}

/** A delivery from before Vento, on a one-line PO, with its audit event dated that day. */
async function historyReceipt(
  tx: DbOrTx,
  ctx: ServiceContext,
  po: PoRow & { reference: string; deliverBy: string; entityId: string; vendorId: string },
  spec: HistoryReceipt,
): Promise<void> {
  const [line] = await tx
    .select()
    .from(purchaseOrderLines)
    .where(
      and(
        eq(purchaseOrderLines.organizationId, ctx.organizationId),
        eq(purchaseOrderLines.purchaseOrderId, po.id),
      ),
    )
  if (!line) throw new Error(`${po.reference} has no line`)
  const receivedOn = addDays(po.deliverBy, spec.daysAfterDeliverBy)
  // 10:00 in Lagos that day.
  const at = new Date(`${receivedOn}T09:00:00Z`)
  const reference = grnReference(await nextNumber(tx, ctx.organizationId, 'goods_receipt'))
  const rejected = spec.rejected ?? '0'
  const [receipt] = await tx
    .insert(goodsReceipts)
    .values({
      organizationId: ctx.organizationId,
      entityId: po.entityId,
      projectId: po.projectId,
      purchaseOrderId: po.id,
      vendorId: po.vendorId,
      reference,
      clientId: sql`uuidv7()`,
      receivedOn,
      deliveryNoteNumber: spec.deliveryNote,
      signedForBy: ctx.user.name,
      recordedByUserId: ctx.user.id,
      savedOnDeviceAt: at,
      receivedAt: at,
    })
    .returning({ id: goodsReceipts.id })
  if (!receipt) throw new Error('history receipt insert failed')
  const value = lineAmount(spec.accepted, line.rate)
  await tx.insert(goodsReceiptLines).values({
    organizationId: ctx.organizationId,
    receiptId: receipt.id,
    purchaseOrderId: po.id,
    purchaseOrderLineId: line.id,
    quantityAccepted: spec.accepted,
    quantityRejected: rejected,
    rejectReason: toMilli(rejected) > 0 ? (spec.rejectReason ?? 'damaged') : null,
    rate: line.rate,
    value,
  })
  const status =
    toMilli(spec.accepted) >= toMilli(line.quantity) ? 'received' : 'partially_received'
  await tx
    .update(purchaseOrders)
    .set({ status })
    .where(and(eq(purchaseOrders.organizationId, ctx.organizationId), eq(purchaseOrders.id, po.id)))
  const [project] = await tx
    .select({ name: projects.name })
    .from(projects)
    .where(and(eq(projects.organizationId, ctx.organizationId), eq(projects.id, po.projectId)))
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'projects.goods.received',
    actor: actorOf(ctx),
    target: projectTarget({ id: po.projectId, name: project?.name ?? '' }),
    metadata: {
      poId: po.id,
      poReference: po.reference,
      entityId: po.entityId,
      receiptId: receipt.id,
      reference,
      value,
      lines: 1,
      queued: false,
      poStatus: status,
    },
    at,
  })
}

/** A small delivery-note photo pair uploaded by the context's person, as the phone makes them. */
export async function deliveryNotePhoto(tx: DbOrTx, ctx: ServiceContext) {
  const make = async (bytes: Uint8Array, name: string) => {
    const [idRow] = (await tx.execute<{ id: string }>(sql`select uuidv7() as id`)).rows
    if (!idRow) throw new Error('uuidv7() returned nothing')
    const key = incomingKey(ctx.organizationId, idRow.id)
    await ctx.storage.putObject(key, bytes, 'image/jpeg')
    await tx.insert(files).values({
      id: idRow.id,
      organizationId: ctx.organizationId,
      purpose: 'delivery_note',
      status: 'ready',
      objectKey: key,
      originalName: name,
      declaredType: 'image/jpeg',
      contentType: 'image/jpeg',
      sizeBytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      uploadedByUserId: ctx.user.id,
      completedAt: new Date(),
    })
    return idRow.id
  }
  return {
    fileId: await make(sampleJpeg([235, 232, 220], 160, 120), 'delivery-note.jpg'),
    thumbFileId: await make(sampleJpeg([235, 232, 220], 40, 32), 'delivery-note-thumb.jpg'),
  }
}

/** One of PO-0007's deliveries through the real service, as the phone would send it. */
async function po7Receipt(
  ctx: ServiceContext,
  po: PoRow,
  lineId: string,
  delivery: {
    clientId: string
    accepted: string
    savedAt: Date
    sentAt: Date
    queued: boolean
    note: string
  },
) {
  const input = receiveGoodsInput.parse({
    clientId: delivery.clientId,
    expectedUserId: ctx.user.id,
    purchaseOrderId: po.id,
    receivedOn: new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(
      delivery.savedAt,
    ),
    savedOnDeviceAt: delivery.savedAt.toISOString(),
    queued: delivery.queued,
    deliveryNoteNumber: delivery.note,
    signedForBy: ctx.user.name,
    lines: [{ poLineId: lineId, accepted: delivery.accepted }],
    photos: [await deliveryNotePhoto(ctx.db, ctx)],
  })
  return receiveGoods(ctx, input, delivery.sentAt)
}

/**
 * History deliveries are dated from their POs' deliver-by dates (which count from the seed's
 * day); PO-0007's follow its real approval, whatever clock the seed was given.
 */
export async function seedReceiving(tx: DbOrTx, ctx: ReceivingContexts): Promise<number> {
  const org = ctx.kunle.organizationId
  const [done] = await tx
    .select({ id: goodsReceipts.id })
    .from(goodsReceipts)
    .where(and(eq(goodsReceipts.organizationId, org), eq(goodsReceipts.reference, 'GRN-0003')))
  if (done) return 0
  let count = 0
  for (const [i, spec] of HISTORY_POS.entries()) {
    if (!spec.received) continue
    const reference = poReference(i + 1)
    const [po] = await tx
      .select({
        id: purchaseOrders.id,
        reference: purchaseOrders.reference,
        status: purchaseOrders.status,
        approvedAt: purchaseOrders.approvedAt,
        projectId: purchaseOrders.projectId,
        deliverBy: purchaseOrders.deliverBy,
        entityId: purchaseOrders.entityId,
        vendorId: purchaseOrders.vendorId,
      })
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.organizationId, org), eq(purchaseOrders.reference, reference)))
    if (po?.status !== 'approved') throw new Error(`${reference} isn't open for its delivery`)
    await historyReceipt(tx, ctx.kunle, po, spec.received)
    count++
  }
  const po7 = (await posByReference(tx, org, ['PO-0007'])).get('PO-0007')
  if (!po7?.approvedAt) throw new Error("PO-0007 isn't approved")
  const [line] = await tx
    .select({ id: purchaseOrderLines.id })
    .from(purchaseOrderLines)
    .where(
      and(
        eq(purchaseOrderLines.organizationId, org),
        eq(purchaseOrderLines.purchaseOrderId, po7.id),
      ),
    )
  if (!line) throw new Error('PO-0007 has no line')
  // Approval is stamped with the real clock a moment ago, so PO-0007's deliveries happen between
  // then and the real now: never in the future, never before the approval day. GRN-0003 was
  // saved on Halima's phone at approval and synced now (queued); GRN-0004 is Kunle's, now.
  const sentAt = new Date()
  await po7Receipt(ctx.halima, po7, line.id, {
    clientId: PO7_CLIENT_IDS.first,
    accepted: '1200',
    savedAt: po7.approvedAt,
    sentAt,
    queued: true,
    note: 'BUA/DN/44120',
  })
  await po7Receipt(ctx.kunle, po7, line.id, {
    clientId: PO7_CLIENT_IDS.rest,
    accepted: '800',
    savedAt: sentAt,
    sentAt,
    queued: false,
    note: 'BUA/DN/44131',
  })
  return count + 2
}
