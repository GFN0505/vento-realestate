import { hasPermission, lagosTodayIso, type PoDetail } from '@vento/shared'
import { and, asc, eq, inArray, isNotNull, sql } from 'drizzle-orm'
import { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import { StaleError } from '@/approvals/errors'
import { approvalMetadata, type ExecuteMeta, type ExecuteResult } from '@/approvals/plugin'
import type { DbOrTx } from '@/db/client'
import {
  entities,
  materialRates,
  materialRequestLines,
  materialRequests,
  projectAreas,
  purchaseOrderLines,
  purchaseOrders,
  users,
} from '@/db/schema'
import { recordAudit } from '@/modules/audit/audit.service'
import { ruleOn } from '@/platform/statutory'
import { lockWritable } from './boq-change-apply'
import { latestRates } from './materials-read'
import { basisOf, lockPo, type PoRecord, poMetadata, usableVendor } from './po-access'
import { poDetail } from './po-read'
import type { PoSnapshot } from './po-snapshot'
import type { ProjectRecord } from './project-access'
import { projectTarget } from './project-access'
import type { VendorRecord } from './vendors-access'

// Approving a purchase order (plan §5 *send and execute*): run by the engine as the maker, in the
// approving transaction, or at once when no rule applies. It re-checks the PO as it was asked,
// captures each line's library rate before adding this PO's own, writes the `po` rates, freezes
// the snapshot the PDF is drawn from (decision 0037) and sets the PO approved.

export const poApprovePayload = z.object({
  poId: z.uuid(),
  projectId: z.uuid(),
  /** The PO's version when sent: any change since makes the request out of date. */
  version: z.number().int().min(1),
  /** The total incl. VAT the approvers saw. */
  total: z.string().regex(/^\d{1,12}\.\d{2}$/),
})
export type PoApprovePayload = z.infer<typeof poApprovePayload>

export type PoApplied = ExecuteResult & { po: PoDetail }

/** The maker still has Projects edit (sending is edit), checked again when an approval lands. */
function assertCanSend(ctx: Pick<ServiceContext, 'member'>): void {
  if (!hasPermission(ctx.member.permissions, 'projects', 'edit')) {
    throw new StaleError('The maker can no longer send purchase orders')
  }
}

/**
 * The VAT the PO was priced with still holds on its date: the same rule, and the vendor still
 * VAT registered (or still not). A rule changed by migration since makes the request stale.
 */
async function assertVatUnchanged(tx: DbOrTx, po: PoRecord, vendor: VendorRecord): Promise<void> {
  if (vendor.vatRegistered !== (po.vatRuleId !== null)) {
    throw new StaleError("The vendor's VAT registration changed")
  }
  if (!po.vatRuleId) return
  const rule = await ruleOn(tx, 'vat.standard_rate', po.poDate)
  if (rule.id !== po.vatRuleId || rule.value !== po.vatRate) {
    throw new StaleError('The VAT rule changed since this was sent')
  }
}

type LineRow = {
  id: string
  position: number
  materialId: string | null
  description: string
  unit: string
  quantity: string
  rate: string
  amount: string
}

async function poLines(tx: DbOrTx, org: string, poId: string): Promise<LineRow[]> {
  return tx
    .select({
      id: purchaseOrderLines.id,
      position: purchaseOrderLines.position,
      materialId: purchaseOrderLines.materialId,
      description: purchaseOrderLines.description,
      unit: purchaseOrderLines.unit,
      quantity: purchaseOrderLines.quantity,
      rate: purchaseOrderLines.rate,
      amount: purchaseOrderLines.amount,
    })
    .from(purchaseOrderLines)
    .where(
      and(eq(purchaseOrderLines.organizationId, org), eq(purchaseOrderLines.purchaseOrderId, poId)),
    )
    .orderBy(asc(purchaseOrderLines.position))
}

/**
 * Library rates first (the scorecard compares against the library as it was before this PO),
 * then one `po` rate per line with a material, dated the Lagos day of the approving
 * transaction. Returns how many rates were added.
 */
async function captureRates(
  tx: DbOrTx,
  ctx: ServiceContext,
  lines: readonly LineRow[],
  vendor: VendorRecord,
): Promise<number> {
  const priced = lines.filter((l): l is LineRow & { materialId: string } => l.materialId !== null)
  if (priced.length === 0) return 0
  const library = await latestRates(
    tx,
    ctx.organizationId,
    priced.map((l) => l.materialId),
  )
  const captured = priced.flatMap((l) => {
    const rate = library.get(l.materialId)?.rate
    return rate ? [sql`(${l.id}::uuid, ${rate}::numeric(14, 2))`] : []
  })
  // One statement for every line, whatever the PO's size.
  if (captured.length > 0) {
    await tx.execute(sql`
      update purchase_order_lines l set library_rate = v.rate
      from (values ${sql.join(captured, sql`, `)}) as v(id, rate)
      where l.organization_id = ${ctx.organizationId} and l.id = v.id`)
  }
  await tx.insert(materialRates).values(
    priced.map((l) => ({
      organizationId: ctx.organizationId,
      materialId: l.materialId,
      rate: l.rate,
      // The database's own Lagos day, so it can never pass the row's created_at (rate_on_past).
      rateOn: sql`(now() at time zone 'Africa/Lagos')::date`,
      source: 'po' as const,
      supplierName: vendor.name,
      vendorId: vendor.id,
      purchaseOrderLineId: l.id,
      enteredByUserId: ctx.user.id,
    })),
  )
  return priced.length
}

/** Who approved last (the decision that ran it), or the maker when no rule applied. */
async function approverId(tx: DbOrTx, ctx: ServiceContext, meta: ExecuteMeta): Promise<string> {
  if (!meta.approvalRequestId) return ctx.user.id
  const { rows } = await tx.execute<{ user_id: string }>(sql`
    select d.user_id from approval_decisions d
    where d.organization_id = ${ctx.organizationId} and d.request_id = ${meta.approvalRequestId}
      and d.decision = 'approve'
    order by d.position desc limit 1`)
  return rows[0]?.user_id ?? ctx.user.id
}

/** Everything the PDF prints, frozen now (decision 0037). */
async function snapshotOf(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: ProjectRecord,
  po: PoRecord,
  vendor: VendorRecord,
  lines: readonly LineRow[],
  meta: ExecuteMeta,
  approvedAt: Date,
): Promise<PoSnapshot> {
  const [company] = await tx
    .select({ name: entities.name, rcNumber: entities.rcNumber, tin: entities.tin })
    .from(entities)
    .where(and(eq(entities.organizationId, ctx.organizationId), eq(entities.id, po.entityId)))
  const [maker] = await tx.select({ name: users.name }).from(users).where(eq(users.id, ctx.user.id))
  const [area] = po.areaId
    ? await tx
        .select({ name: projectAreas.name })
        .from(projectAreas)
        .where(
          and(eq(projectAreas.organizationId, ctx.organizationId), eq(projectAreas.id, po.areaId)),
        )
    : []
  const requests = await tx
    .selectDistinct({ reference: materialRequests.reference, by: users.name })
    .from(materialRequestLines)
    .innerJoin(
      materialRequests,
      and(
        eq(materialRequests.organizationId, materialRequestLines.organizationId),
        eq(materialRequests.id, materialRequestLines.requestId),
      ),
    )
    .innerJoin(users, eq(users.id, materialRequests.requestedByUserId))
    .where(
      and(
        eq(materialRequestLines.organizationId, ctx.organizationId),
        isNotNull(materialRequestLines.purchaseOrderLineId),
        inArray(
          materialRequestLines.purchaseOrderLineId,
          lines.map((l) => l.id),
        ),
      ),
    )
  return {
    version: 1,
    reference: po.reference,
    poDate: po.poDate,
    deliverBy: po.deliverBy,
    company: {
      name: company?.name ?? p.entityName,
      rcNumber: company?.rcNumber ?? null,
      tin: company?.tin ?? null,
      organizationName: ctx.organizationName,
    },
    vendor: {
      name: vendor.name,
      address: vendor.address,
      rcNumber: vendor.rcNumber,
      tin: vendor.tin,
    },
    deliverTo: {
      project: p.name,
      area: area?.name ?? null,
      siteContactName: po.siteContactName,
      siteContactPhone: po.siteContactPhone,
    },
    paymentTerms: po.paymentTerms,
    lines: lines.map((l) => ({
      position: l.position,
      description: l.description,
      unit: l.unit,
      quantity: l.quantity,
      rate: l.rate,
      amount: l.amount,
    })),
    subtotal: po.subtotal,
    vat: po.vatRate ? { rate: po.vatRate, amount: po.vatAmount } : null,
    total: po.total,
    currency: 'NGN',
    requestedBy: requests.map((r) => ({ reference: r.reference, name: r.by })),
    issuedBy: maker?.name ?? ctx.user.name,
    approvedBy: meta.approvedBy.map((a) => ({ name: a.name, step: a.position })),
    approvedAt: approvedAt.toISOString(),
  }
}

/**
 * Approve the PO, as the approval's execute (or at once with no rule): the PO must be the draft
 * that was sent (version and total), its vendor still usable today and its VAT rule unchanged,
 * and its project writable. Else StaleError (or the module's refusal): the request expires.
 */
export async function applyPoApproval(
  tx: DbOrTx,
  ctx: ServiceContext,
  input: PoApprovePayload,
  meta: ExecuteMeta,
  today: string = lagosTodayIso(),
): Promise<PoApplied> {
  assertCanSend(ctx)
  const p = await lockWritable(tx, ctx, input.projectId)
  const po = await lockPo(tx, ctx, p.id, input.poId)
  if (po.status !== 'draft') throw new StaleError('The PO is no longer a draft')
  if (po.version !== input.version || po.total !== input.total) {
    throw new StaleError(`${po.reference} changed after this was asked`)
  }
  // Archived or expired since it was sent: the request goes stale (plan §5), never sticks.
  const vendor = await usableVendor(tx, ctx, po.vendorId, today).catch((error: unknown) => {
    const reason = (error as { data?: { reason?: string } }).data?.reason
    if (reason === 'vendor_archived' || reason === 'registration_expired') {
      throw new StaleError(`The vendor can't take this PO now (${reason})`)
    }
    throw error
  })
  await assertVatUnchanged(tx, po, vendor)
  const lines = await poLines(tx, ctx.organizationId, po.id)
  const ratesAdded = await captureRates(tx, ctx, lines, vendor)
  const approvedAt = new Date()
  const snapshot = await snapshotOf(tx, ctx, p, po, vendor, lines, meta, approvedAt)
  await tx
    .update(purchaseOrders)
    .set({
      status: 'approved',
      approvalBasis: basisOf(meta.approvalRequestId),
      approvalRequestId: meta.approvalRequestId,
      approvedAt,
      approvedByUserId: await approverId(tx, ctx, meta),
      issuedSnapshot: snapshot,
    })
    .where(and(eq(purchaseOrders.organizationId, ctx.organizationId), eq(purchaseOrders.id, po.id)))
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'projects.po.approved',
    actor: actorOf(ctx),
    target: projectTarget(p),
    metadata: {
      ...poMetadata(po),
      vendorName: vendor.name,
      vatRate: po.vatRate,
      ratesAdded,
      ...(meta.approvalRequestId === null ? { noRule: true } : approvalMetadata(meta)),
    },
  })
  return {
    notice: meta.approvalRequestId ? `${po.reference} approved` : `${po.reference} issued`,
    emails: [],
    afterCommit: null,
    po: await poDetail(tx, ctx, po.id, today),
  }
}
