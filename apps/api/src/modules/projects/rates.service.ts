import {
  type addRateInput,
  Decimal,
  lagosTodayIso,
  type listRatesInput,
  type RateRow,
  type withdrawRateInput,
} from '@vento/shared'
import { and, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { runQueries } from '@/db/run-queries'
import {
  contacts,
  materialRates,
  materials,
  projects,
  purchaseOrderLines,
  purchaseOrders,
  users,
} from '@/db/schema'
import { badRequest, conflict, isCheckViolation, notFound } from '@/lib/errors'
import { pageOffset, toPage } from '@/lib/paginate'
import { recordAudit } from '@/modules/audit/audit.service'
import { loadMaterial, materialArchivedConflict } from './costs-access'
import { inProjectScope } from './project-access'
import { loadVendor, vendorArchivedConflict } from './vendors-access'

// Material rates (plan §2): dated NGN prices, append-only. A wrong one is withdrawn with a reason
// and can be restored (Undo); it never changes a BoQ item or a PO. `po` rates are written only
// by slice 4's PO approval, so people add `quote` (with a supplier) or `manual` ("Entered").
// A quote may name a vendor from the vendors list (slice 4): its supplier is then the vendor's
// name, and the vendor link shows only while `projects.procurement` is available. A `po` rate
// links to its PO under the same flag, and only when the PO's project is in the viewer's scope
// (a link they couldn't open would be a dead end and would name a PO they may not see).

type AddInput = Pick<z.output<typeof addRateInput>, 'materialId' | 'rate' | 'rateOn'> & {
  supplierName?: string | null
  vendorId?: string
  note?: string | null
}

type RateCtx = Pick<ServiceContext, 'organizationId' | 'features' | 'member'>
type ShowCtx = Pick<ServiceContext, 'features' | 'member'>

const futureDate = () => badRequest('future_date', 'Enter a date on or before today.')

const enteredBy = alias(users, 'entered_by')
const withdrawnBy = alias(users, 'withdrawn_by')
const vendorContact = alias(contacts, 'vendor_contact')

const rateColumns = {
  id: materialRates.id,
  rate: materialRates.rate,
  rateOn: materialRates.rateOn,
  source: materialRates.source,
  supplierName: materialRates.supplierName,
  vendorId: materialRates.vendorId,
  vendorName: vendorContact.name,
  poId: purchaseOrders.id,
  poReference: purchaseOrders.reference,
  poProjectId: projects.id,
  poEntityId: projects.entityId,
  note: materialRates.note,
  createdAt: materialRates.createdAt,
  enteredByName: enteredBy.name,
  withdrawnAt: materialRates.withdrawnAt,
  withdrawnReason: materialRates.withdrawnReason,
  withdrawnByName: withdrawnBy.name,
}

type RateRecord = {
  id: string
  rate: string
  rateOn: string
  source: RateRow['source']
  supplierName: string | null
  vendorId: string | null
  vendorName: string | null
  poId: string | null
  poReference: string | null
  poProjectId: string | null
  poEntityId: string | null
  note: string | null
  createdAt: Date
  enteredByName: string
  withdrawnAt: Date | null
  withdrawnReason: string | null
  withdrawnByName: string | null
}

function poLink(r: RateRecord, ctx: ShowCtx): RateRow['purchaseOrder'] {
  if (!r.poId || !r.poReference || !r.poProjectId || !r.poEntityId) return null
  if (!vendorsShown(ctx)) return null
  const project = { id: r.poProjectId, entityId: r.poEntityId }
  return inProjectScope(ctx.member, project) ? { id: r.poId, reference: r.poReference } : null
}

function toRateRow(r: RateRecord, ctx: ShowCtx): RateRow {
  const vendors = vendorsShown(ctx)
  return {
    id: r.id,
    rate: r.rate,
    currency: 'NGN',
    rateOn: r.rateOn,
    source: r.source,
    supplierName: r.supplierName,
    vendor: vendors && r.vendorId && r.vendorName ? { id: r.vendorId, name: r.vendorName } : null,
    purchaseOrder: poLink(r, ctx),
    note: r.note,
    enteredBy: { name: r.enteredByName },
    createdAt: r.createdAt.toISOString(),
    withdrawn:
      r.withdrawnAt && r.withdrawnReason
        ? {
            reason: r.withdrawnReason,
            byName: r.withdrawnByName ?? 'Someone',
            at: r.withdrawnAt.toISOString(),
          }
        : null,
  }
}

function rateQuery(db: DbOrTx) {
  return db
    .select(rateColumns)
    .from(materialRates)
    .innerJoin(enteredBy, eq(enteredBy.id, materialRates.enteredByUserId))
    .leftJoin(withdrawnBy, eq(withdrawnBy.id, materialRates.withdrawnByUserId))
    .leftJoin(
      vendorContact,
      and(
        eq(vendorContact.organizationId, materialRates.organizationId),
        eq(vendorContact.id, materialRates.vendorId),
      ),
    )
    .leftJoin(
      purchaseOrderLines,
      and(
        eq(purchaseOrderLines.organizationId, materialRates.organizationId),
        eq(purchaseOrderLines.id, materialRates.purchaseOrderLineId),
      ),
    )
    .leftJoin(
      purchaseOrders,
      and(
        eq(purchaseOrders.organizationId, purchaseOrderLines.organizationId),
        eq(purchaseOrders.id, purchaseOrderLines.purchaseOrderId),
      ),
    )
    .leftJoin(
      projects,
      and(
        eq(projects.organizationId, purchaseOrders.organizationId),
        eq(projects.id, purchaseOrders.projectId),
      ),
    )
}

const vendorsShown = (ctx: Pick<ServiceContext, 'features'>) =>
  ctx.features.has('projects.procurement')

async function rateRow(db: DbOrTx, ctx: RateCtx, id: string): Promise<RateRow> {
  const [row] = await rateQuery(db).where(
    and(eq(materialRates.organizationId, ctx.organizationId), eq(materialRates.id, id)),
  )
  if (!row) throw notFound()
  return toRateRow(row, ctx)
}

/** A material's price history, newest first, withdrawn ones included (struck through). */
export async function listRates(
  ctx: ServiceContext,
  input: z.output<typeof listRatesInput>,
): Promise<{ items: RateRow[]; page: number; pageSize: number; total: number }> {
  await loadMaterial(ctx.db, ctx, input.materialId)
  const where = and(
    eq(materialRates.organizationId, ctx.organizationId),
    eq(materialRates.materialId, input.materialId),
  )
  const { limit, offset } = pageOffset(input)
  const [rows, [count]] = await runQueries(ctx.db, [
    () =>
      rateQuery(ctx.db)
        .where(where)
        .orderBy(desc(materialRates.rateOn), desc(materialRates.createdAt), desc(materialRates.id))
        .limit(limit)
        .offset(offset),
    () => ctx.db.select({ n: sql<number>`count(*)::int` }).from(materialRates).where(where),
  ])
  return toPage(
    rows.map((r) => toRateRow(r, ctx)),
    input,
    count?.n ?? 0,
  )
}

/**
 * The quote's vendor, when one is named: a live vendor of this organization while the vendors
 * list is available (else NOT_FOUND, as the vendors procedures answer), locked for share so it
 * isn't archived or renamed until the rate commits.
 */
async function quoteVendor(
  tx: DbOrTx,
  ctx: ServiceContext,
  vendorId: string | undefined,
): Promise<{ id: string; name: string } | null> {
  if (!vendorId) return null
  if (!vendorsShown(ctx)) throw notFound()
  const v = await loadVendor(tx, ctx, vendorId, { lock: 'share' })
  if (v.archivedAt) throw vendorArchivedConflict(v.name)
  return { id: v.id, name: v.name }
}

/**
 * Add quote: a dated price for a live material. With a supplier (typed, or a vendor's name) it's
 * a quote, without one it's "Entered". `today` is Lagos's (tests pin it); the date can't be
 * after it. CONFLICT `material_archived`, `vendor_archived`; NOT_FOUND for a vendor that isn't
 * this organization's.
 */
export async function addRate(
  ctx: ServiceContext,
  input: AddInput,
  today: string = lagosTodayIso(),
): Promise<RateRow> {
  if (input.rateOn > today) throw futureDate()
  if (new Decimal(input.rate).lte(0)) {
    throw badRequest('rate_positive', 'Enter a rate above 0.')
  }
  return ctx.db.transaction(async (tx) => {
    // FOR SHARE: the material's unit and archive state hold until this rate commits.
    const m = await loadMaterial(tx, ctx, input.materialId, { lock: 'share' })
    if (m.archivedAt) throw materialArchivedConflict(m.name)
    const vendor = await quoteVendor(tx, ctx, input.vendorId)
    const supplierName = vendor?.name ?? input.supplierName ?? null
    const [row] = await tx
      .insert(materialRates)
      .values({
        organizationId: ctx.organizationId,
        materialId: m.id,
        rate: input.rate,
        rateOn: input.rateOn,
        source: supplierName ? 'quote' : 'manual',
        supplierName,
        vendorId: vendor?.id ?? null,
        note: input.note ?? null,
        enteredByUserId: ctx.user.id,
      })
      .returning({ id: materialRates.id, source: materialRates.source })
      .catch((e: unknown) => {
        // The database's own Lagos day can be a day ahead of the one checked above (a request
        // straddling midnight, or a pinned `today`): the same answer, never a server error.
        throw isCheckViolation(e, 'material_rates_rate_on_past') ? futureDate() : e
      })
    if (!row) throw new Error('rate insert failed')
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'projects.rate.added',
      actor: actorOf(ctx),
      target: { type: 'material', id: m.id, label: m.name },
      metadata: {
        rateId: row.id,
        rate: input.rate,
        rateOn: input.rateOn,
        source: row.source,
        supplierName,
        ...(vendor && { vendorId: vendor.id }),
      },
    })
    return rateRow(tx, ctx, row.id)
  })
}

/** The rate and its material, locked for the withdrawal columns to change. */
async function lockRate(tx: DbOrTx, ctx: ServiceContext, id: string) {
  const [row] = await tx
    .select({
      id: materialRates.id,
      rate: materialRates.rate,
      source: materialRates.source,
      withdrawnAt: materialRates.withdrawnAt,
      materialId: materials.id,
      materialName: materials.name,
    })
    .from(materialRates)
    .innerJoin(
      materials,
      and(
        eq(materials.organizationId, materialRates.organizationId),
        eq(materials.id, materialRates.materialId),
      ),
    )
    .where(and(eq(materialRates.organizationId, ctx.organizationId), eq(materialRates.id, id)))
    .for('update', { of: materialRates })
  if (!row) throw notFound()
  return row
}

/**
 * Withdraw a wrong rate with a reason: it leaves *Latest* and stays in the history struck
 * through. Twice answers it as it is. A PO's own price can't be withdrawn (slice 4).
 */
export async function withdrawRate(
  ctx: ServiceContext,
  input: z.output<typeof withdrawRateInput>,
): Promise<RateRow> {
  return ctx.db.transaction(async (tx) => {
    const r = await lockRate(tx, ctx, input.id)
    if (r.source === 'po') {
      throw conflict(
        'rate_from_po',
        "This rate came from a purchase order. Prices from orders can't be withdrawn.",
      )
    }
    if (!r.withdrawnAt) {
      await tx
        .update(materialRates)
        .set({
          withdrawnAt: new Date(),
          withdrawnByUserId: ctx.user.id,
          withdrawnReason: input.reason,
        })
        .where(
          and(
            eq(materialRates.organizationId, ctx.organizationId),
            eq(materialRates.id, r.id),
            isNull(materialRates.withdrawnAt),
          ),
        )
      await recordAudit(tx, {
        organizationId: ctx.organizationId,
        action: 'projects.rate.withdrawn',
        actor: actorOf(ctx),
        target: { type: 'material', id: r.materialId, label: r.materialName },
        metadata: { rateId: r.id, rate: r.rate, reason: input.reason },
      })
    }
    return rateRow(tx, ctx, r.id)
  })
}

/** Restore (and Undo of withdraw): the rate counts again. Twice answers it as it is. */
export async function restoreRate(ctx: ServiceContext, id: string): Promise<RateRow> {
  return ctx.db.transaction(async (tx) => {
    const r = await lockRate(tx, ctx, id)
    if (r.withdrawnAt) {
      await tx
        .update(materialRates)
        .set({ withdrawnAt: null, withdrawnByUserId: null, withdrawnReason: null })
        .where(
          and(
            eq(materialRates.organizationId, ctx.organizationId),
            eq(materialRates.id, r.id),
            isNotNull(materialRates.withdrawnAt),
          ),
        )
      await recordAudit(tx, {
        organizationId: ctx.organizationId,
        action: 'projects.rate.restored',
        actor: actorOf(ctx),
        target: { type: 'material', id: r.materialId, label: r.materialName },
        metadata: { rateId: r.id, rate: r.rate },
      })
    }
    return rateRow(tx, ctx, r.id)
  })
}
