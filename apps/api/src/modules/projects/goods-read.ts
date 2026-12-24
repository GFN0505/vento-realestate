import {
  GOODS_SETUP_POS,
  type GoodsSetup,
  type GrnLine,
  type GrnRow,
  hasPermission,
  lagosTodayIso,
  leftOnLine,
  type listGoodsInput,
  OPEN_PO_STATUSES,
  sumMoney,
} from '@vento/shared'
import { and, asc, desc, eq, inArray, isNull, type SQL, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { runQueries } from '@/db/run-queries'
import {
  contacts,
  entities,
  goodsReceiptLines,
  goodsReceiptPhotos,
  goodsReceipts,
  projects,
  purchaseOrderLines,
  purchaseOrders,
  users,
} from '@/db/schema'
import { notFound } from '@/lib/errors'
import { pageOffset, toPage } from '@/lib/paginate'
import { projectScope, readOnlyReason } from './project-access'

// How goods received read (plan §5): a page of receipts with their lines and photos in one
// grouped query each, never one per receipt; every receipt reaches scope through its project, so
// one outside it is NOT_FOUND. The receive form's offline cache lists open POs with what's left.

type ReadCtx = Pick<ServiceContext, 'organizationId' | 'member'>

const vendor = alias(contacts, 'grn_vendor')
const recordedBy = alias(users, 'grn_recorded_by')
const reversedBy = alias(users, 'grn_reversed_by')

const receiptColumns = {
  id: goodsReceipts.id,
  reference: goodsReceipts.reference,
  poId: purchaseOrders.id,
  poReference: purchaseOrders.reference,
  poStatus: purchaseOrders.status,
  projectId: projects.id,
  projectName: projects.name,
  projectArchivedAt: projects.archivedAt,
  entityArchived: sql<boolean>`${entities.status} = 'archived'`,
  vendorId: vendor.id,
  vendorName: vendor.name,
  receivedOn: goodsReceipts.receivedOn,
  deliveryNoteNumber: goodsReceipts.deliveryNoteNumber,
  signedForBy: goodsReceipts.signedForBy,
  recordedByName: recordedBy.name,
  queued: goodsReceipts.queued,
  savedOnDeviceAt: goodsReceipts.savedOnDeviceAt,
  receivedAt: goodsReceipts.receivedAt,
  reversedAt: goodsReceipts.reversedAt,
  reversedReason: goodsReceipts.reversedReason,
  reversedByName: reversedBy.name,
}

type BaseRow = {
  id: string
  reference: string
  poId: string
  poReference: string
  poStatus: string
  projectId: string
  projectName: string
  projectArchivedAt: Date | null
  entityArchived: boolean
  vendorId: string
  vendorName: string
  receivedOn: string
  deliveryNoteNumber: string | null
  signedForBy: string
  recordedByName: string
  queued: boolean
  savedOnDeviceAt: Date
  receivedAt: Date
  reversedAt: Date | null
  reversedReason: string | null
  reversedByName: string | null
}

/** Receipts joined to their PO, project (for scope), company and vendor, and the people. */
function receiptQuery(db: DbOrTx) {
  return db
    .select(receiptColumns)
    .from(goodsReceipts)
    .innerJoin(
      purchaseOrders,
      and(
        eq(purchaseOrders.organizationId, goodsReceipts.organizationId),
        eq(purchaseOrders.id, goodsReceipts.purchaseOrderId),
      ),
    )
    .innerJoin(
      projects,
      and(
        eq(projects.organizationId, goodsReceipts.organizationId),
        eq(projects.id, goodsReceipts.projectId),
      ),
    )
    .innerJoin(
      entities,
      and(eq(entities.organizationId, projects.organizationId), eq(entities.id, projects.entityId)),
    )
    .innerJoin(
      vendor,
      and(
        eq(vendor.organizationId, goodsReceipts.organizationId),
        eq(vendor.id, goodsReceipts.vendorId),
      ),
    )
    .innerJoin(recordedBy, eq(recordedBy.id, goodsReceipts.recordedByUserId))
    .leftJoin(reversedBy, eq(reversedBy.id, goodsReceipts.reversedByUserId))
}

const newestFirst = [
  desc(goodsReceipts.receivedOn),
  desc(goodsReceipts.receivedAt),
  desc(goodsReceipts.id),
] as const

/** The lines of these receipts, in PO line order, by receipt id. */
async function linesOf(db: DbOrTx, org: string, receiptIds: readonly string[]) {
  const out = new Map<string, GrnLine[]>()
  if (receiptIds.length === 0) return out
  const rows = await db
    .select({
      receiptId: goodsReceiptLines.receiptId,
      poLineId: goodsReceiptLines.purchaseOrderLineId,
      description: purchaseOrderLines.description,
      unit: purchaseOrderLines.unit,
      kind: purchaseOrderLines.kind,
      accepted: goodsReceiptLines.quantityAccepted,
      rejected: goodsReceiptLines.quantityRejected,
      rejectReason: goodsReceiptLines.rejectReason,
      rejectNote: goodsReceiptLines.rejectNote,
      rate: goodsReceiptLines.rate,
      value: goodsReceiptLines.value,
    })
    .from(goodsReceiptLines)
    .innerJoin(
      purchaseOrderLines,
      and(
        eq(purchaseOrderLines.organizationId, goodsReceiptLines.organizationId),
        eq(purchaseOrderLines.id, goodsReceiptLines.purchaseOrderLineId),
      ),
    )
    .where(
      and(
        eq(goodsReceiptLines.organizationId, org),
        inArray(goodsReceiptLines.receiptId, [...receiptIds]),
      ),
    )
    .orderBy(asc(goodsReceiptLines.receiptId), asc(purchaseOrderLines.position))
  for (const { receiptId, ...line } of rows) {
    out.set(receiptId, [...(out.get(receiptId) ?? []), line])
  }
  return out
}

/** The photos of these receipts, by position, by receipt id. */
async function photosOf(db: DbOrTx, org: string, receiptIds: readonly string[]) {
  const out = new Map<string, { fileId: string; thumbFileId: string }[]>()
  if (receiptIds.length === 0) return out
  const rows = await db
    .select({
      receiptId: goodsReceiptPhotos.receiptId,
      fileId: goodsReceiptPhotos.fileId,
      thumbFileId: goodsReceiptPhotos.thumbFileId,
    })
    .from(goodsReceiptPhotos)
    .where(
      and(
        eq(goodsReceiptPhotos.organizationId, org),
        inArray(goodsReceiptPhotos.receiptId, [...receiptIds]),
      ),
    )
    .orderBy(asc(goodsReceiptPhotos.receiptId), asc(goodsReceiptPhotos.position))
  for (const { receiptId, ...photo } of rows) {
    out.set(receiptId, [...(out.get(receiptId) ?? []), photo])
  }
  return out
}

/** Σ accepted over joined receipt lines whose receipt isn't reversed. */
const acceptedSum = sql<string>`coalesce(sum(${goodsReceiptLines.quantityAccepted})
  filter (where ${goodsReceipts.reversedAt} is null), 0)::numeric(14, 3)::text`

const CLOSED_PO = new Set(['closed', 'cancelled'])

/** The Lagos day a PO was approved (open POs are approved: the table's check sets approvedAt). */
export function approvedDay(po: { approvedAt: Date | null }): string {
  if (!po.approvedAt) throw new Error('An open PO without approvedAt')
  return lagosTodayIso(po.approvedAt)
}

/** Rows for a page of receipts: two reads whatever the page size. */
async function grnRows(db: DbOrTx, ctx: ReadCtx, rows: readonly BaseRow[]): Promise<GrnRow[]> {
  const ids = rows.map((r) => r.id)
  const [lines, photos] = await runQueries(db, [
    () => linesOf(db, ctx.organizationId, ids),
    () => photosOf(db, ctx.organizationId, ids),
  ])
  const canDelete = hasPermission(ctx.member.permissions, 'projects', 'delete')
  return rows.map((r) => {
    const own = lines.get(r.id) ?? []
    const writable =
      readOnlyReason({ archivedAt: r.projectArchivedAt, entityArchived: r.entityArchived }) === null
    return {
      id: r.id,
      reference: r.reference,
      po: { id: r.poId, reference: r.poReference },
      project: { id: r.projectId, name: r.projectName },
      vendor: { id: r.vendorId, name: r.vendorName },
      receivedOn: r.receivedOn,
      deliveryNoteNumber: r.deliveryNoteNumber,
      lines: own,
      value: sumMoney(own.map((l) => l.value)),
      photos: photos.get(r.id) ?? [],
      signedForBy: r.signedForBy,
      recordedBy: { name: r.recordedByName },
      queued: r.queued,
      savedOnDeviceAt: r.savedOnDeviceAt.toISOString(),
      receivedAt: r.receivedAt.toISOString(),
      reversed:
        r.reversedAt && r.reversedReason
          ? {
              reason: r.reversedReason,
              by: { name: r.reversedByName ?? 'Someone' },
              at: r.reversedAt.toISOString(),
            }
          : null,
      can: {
        reverse: canDelete && writable && r.reversedAt === null && !CLOSED_PO.has(r.poStatus),
      },
    }
  })
}

/** The project and PO of a receipt in scope; NOT_FOUND outside it or in another organization. */
export async function receiptScope(
  db: DbOrTx,
  ctx: ReadCtx,
  receiptId: string,
): Promise<{ projectId: string; poId: string; entityId: string }> {
  const [row] = await db
    .select({
      projectId: goodsReceipts.projectId,
      poId: goodsReceipts.purchaseOrderId,
      entityId: goodsReceipts.entityId,
    })
    .from(goodsReceipts)
    .innerJoin(
      projects,
      and(
        eq(projects.organizationId, goodsReceipts.organizationId),
        eq(projects.id, goodsReceipts.projectId),
      ),
    )
    .where(and(projectScope(ctx), eq(goodsReceipts.id, receiptId)))
  if (!row) throw notFound()
  return row
}

/** One receipt as the sheet shows it; NOT_FOUND outside scope. */
export async function grnRowOf(db: DbOrTx, ctx: ReadCtx, id: string): Promise<GrnRow> {
  const rows = await receiptQuery(db)
    .where(and(projectScope(ctx), eq(goodsReceipts.id, id)))
    .limit(1)
  const [row] = await grnRows(db, ctx, rows)
  if (!row) throw notFound()
  return row
}

export async function getGoods(ctx: ServiceContext, id: string): Promise<GrnRow> {
  return grnRowOf(ctx.db, ctx, id)
}

/** The PO page lists this many receipts; the rest are a `goods.list({ purchaseOrderId })` away. */
export const PO_RECEIPTS_SHOWN = 20

/**
 * A PO's newest receipts (reversed ones included) and how many it has in all, for the PO page's
 * *Deliveries*.
 */
export async function receiptsOfPo(
  db: DbOrTx,
  ctx: ReadCtx,
  poId: string,
): Promise<{ items: GrnRow[]; total: number }> {
  const where = and(projectScope(ctx), eq(goodsReceipts.purchaseOrderId, poId))
  const [rows, [count]] = await runQueries(db, [
    () =>
      receiptQuery(db)
        .where(where)
        .orderBy(...newestFirst)
        .limit(PO_RECEIPTS_SHOWN),
    () =>
      db
        .select({ n: sql<number>`count(*)::int` })
        .from(goodsReceipts)
        .innerJoin(
          projects,
          and(
            eq(projects.organizationId, goodsReceipts.organizationId),
            eq(projects.id, goodsReceipts.projectId),
          ),
        )
        .where(where),
  ])
  return { items: await grnRows(db, ctx, rows), total: count?.n ?? 0 }
}

/** Receipts in scope, newest received first, by project, PO and company. */
export async function listGoods(
  ctx: ServiceContext,
  input: z.output<typeof listGoodsInput>,
): Promise<{ items: GrnRow[]; page: number; pageSize: number; total: number }> {
  const where = and(
    projectScope(ctx),
    eq(goodsReceipts.organizationId, ctx.organizationId),
    input.projectId ? eq(goodsReceipts.projectId, input.projectId) : undefined,
    input.purchaseOrderId ? eq(goodsReceipts.purchaseOrderId, input.purchaseOrderId) : undefined,
    input.entityId ? eq(goodsReceipts.entityId, input.entityId) : undefined,
  )
  const { limit, offset } = pageOffset(input)
  const [rows, [count]] = await runQueries(ctx.db, [
    () =>
      receiptQuery(ctx.db)
        .where(where)
        .orderBy(...newestFirst)
        .limit(limit)
        .offset(offset),
    () =>
      ctx.db
        .select({ n: sql<number>`count(*)::int` })
        .from(goodsReceipts)
        .innerJoin(
          projects,
          and(
            eq(projects.organizationId, goodsReceipts.organizationId),
            eq(projects.id, goodsReceipts.projectId),
          ),
        )
        .where(where),
  ])
  return toPage(await grnRows(ctx.db, ctx, rows), input, count?.n ?? 0)
}

/**
 * The receive form's offline cache (plan §5 `goodsSetup`): up to 50 open POs in scope on
 * writable projects, soonest due first, each line with what's left. Two reads.
 */
export async function goodsSetup(ctx: ServiceContext): Promise<GoodsSetup> {
  const open: SQL = and(
    projectScope(ctx),
    inArray(purchaseOrders.status, [...OPEN_PO_STATUSES]),
    isNull(projects.archivedAt),
    sql`${entities.status} <> 'archived'`,
  ) as SQL
  const pos = await ctx.db
    .select({
      id: purchaseOrders.id,
      reference: purchaseOrders.reference,
      projectId: projects.id,
      projectName: projects.name,
      vendorName: vendor.name,
      deliverBy: purchaseOrders.deliverBy,
      approvedAt: purchaseOrders.approvedAt,
    })
    .from(purchaseOrders)
    .innerJoin(
      projects,
      and(
        eq(projects.organizationId, purchaseOrders.organizationId),
        eq(projects.id, purchaseOrders.projectId),
      ),
    )
    .innerJoin(
      entities,
      and(eq(entities.organizationId, projects.organizationId), eq(entities.id, projects.entityId)),
    )
    .innerJoin(
      vendor,
      and(
        eq(vendor.organizationId, purchaseOrders.organizationId),
        eq(vendor.id, purchaseOrders.vendorId),
      ),
    )
    .where(open)
    .orderBy(asc(purchaseOrders.deliverBy), asc(purchaseOrders.id))
    .limit(GOODS_SETUP_POS)
  const lines = await openLines(
    ctx.db,
    ctx.organizationId,
    pos.map((p) => p.id),
  )
  return {
    openPos: pos.map((p) => ({
      id: p.id,
      reference: p.reference,
      project: { id: p.projectId, name: p.projectName },
      vendorName: p.vendorName,
      deliverBy: p.deliverBy,
      approvedOn: approvedDay(p),
      lines: lines.get(p.id) ?? [],
    })),
    signedForDefault: ctx.user.name,
  }
}

type OpenLine = GoodsSetup['openPos'][number]['lines'][number]

/** Each PO line with Σ accepted (not reversed), in position order, by PO id. */
async function openLines(db: DbOrTx, org: string, poIds: readonly string[]) {
  const out = new Map<string, OpenLine[]>()
  if (poIds.length === 0) return out
  const rows = await db
    .select({
      poId: purchaseOrderLines.purchaseOrderId,
      id: purchaseOrderLines.id,
      kind: purchaseOrderLines.kind,
      description: purchaseOrderLines.description,
      unit: purchaseOrderLines.unit,
      quantity: purchaseOrderLines.quantity,
      accepted: acceptedSum,
    })
    .from(purchaseOrderLines)
    .leftJoin(
      goodsReceiptLines,
      and(
        eq(goodsReceiptLines.organizationId, purchaseOrderLines.organizationId),
        eq(goodsReceiptLines.purchaseOrderLineId, purchaseOrderLines.id),
      ),
    )
    .leftJoin(
      goodsReceipts,
      and(
        eq(goodsReceipts.organizationId, goodsReceiptLines.organizationId),
        eq(goodsReceipts.id, goodsReceiptLines.receiptId),
      ),
    )
    .where(
      and(
        eq(purchaseOrderLines.organizationId, org),
        inArray(purchaseOrderLines.purchaseOrderId, [...poIds]),
      ),
    )
    .groupBy(purchaseOrderLines.id)
    .orderBy(asc(purchaseOrderLines.purchaseOrderId), asc(purchaseOrderLines.position))
  for (const { poId, accepted, ...l } of rows) {
    out.set(poId, [...(out.get(poId) ?? []), { ...l, left: leftOnLine(l.quantity, accepted) }])
  }
  return out
}

/**
 * Each line of a PO with what's been accepted on it (not reversed), for receiving and reversing
 * under the PO's lock.
 */
export async function poLinesWithAccepted(
  db: DbOrTx,
  org: string,
  poId: string,
): Promise<
  {
    id: string
    description: string
    unit: string
    quantity: string
    rate: string
    accepted: string
  }[]
> {
  return db
    .select({
      id: purchaseOrderLines.id,
      description: purchaseOrderLines.description,
      unit: purchaseOrderLines.unit,
      quantity: purchaseOrderLines.quantity,
      rate: purchaseOrderLines.rate,
      accepted: acceptedSum,
    })
    .from(purchaseOrderLines)
    .leftJoin(
      goodsReceiptLines,
      and(
        eq(goodsReceiptLines.organizationId, purchaseOrderLines.organizationId),
        eq(goodsReceiptLines.purchaseOrderLineId, purchaseOrderLines.id),
      ),
    )
    .leftJoin(
      goodsReceipts,
      and(
        eq(goodsReceipts.organizationId, goodsReceiptLines.organizationId),
        eq(goodsReceipts.id, goodsReceiptLines.receiptId),
      ),
    )
    .where(
      and(eq(purchaseOrderLines.organizationId, org), eq(purchaseOrderLines.purchaseOrderId, poId)),
    )
    .groupBy(purchaseOrderLines.id)
    .orderBy(asc(purchaseOrderLines.position))
}

/** Whether any receipt on this PO stands (not reversed), rejected-only ones included. */
export async function hasLiveReceipt(db: DbOrTx, org: string, poId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: goodsReceipts.id })
    .from(goodsReceipts)
    .where(
      and(
        eq(goodsReceipts.organizationId, org),
        eq(goodsReceipts.purchaseOrderId, poId),
        isNull(goodsReceipts.reversedAt),
      ),
    )
    .limit(1)
  return row !== undefined
}
