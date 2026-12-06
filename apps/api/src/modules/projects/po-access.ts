import {
  auditDateText,
  type PoApprovalBasis,
  type PurchaseOrderStatus,
  registrationBodyName,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { pendingRequestId } from '@/approvals/engine'
import type { DbOrTx } from '@/db/client'
import { materialRequests, projects, purchaseOrders } from '@/db/schema'
import { conflict, notFound } from '@/lib/errors'
import { projectScope } from './project-access'
import { loadVendor, type VendorRecord, vendorArchivedConflict } from './vendors-access'
import { currentRegistrations } from './vendors-read'

// Who may reach which request and purchase order (plan §6): both reach scope through their
// project (projectScope), so one outside it, or in another organization, is NOT_FOUND, whatever
// the id. The approval request's subject is the PO.

type ScopeCtx = Pick<ServiceContext, 'organizationId' | 'member'>

/** The approval subject of a PO: one pending `projects.po.approve` request per PO. */
export const PO_SUBJECT = 'purchase_order'

export type PoRecord = typeof purchaseOrders.$inferSelect

/** The project a PO belongs to, when that project is in scope; else NOT_FOUND. */
export async function poProjectId(db: DbOrTx, ctx: ScopeCtx, poId: string): Promise<string> {
  const [row] = await db
    .select({ projectId: purchaseOrders.projectId })
    .from(purchaseOrders)
    .innerJoin(
      projects,
      and(
        eq(projects.organizationId, purchaseOrders.organizationId),
        eq(projects.id, purchaseOrders.projectId),
      ),
    )
    .where(and(projectScope(ctx), eq(purchaseOrders.id, poId)))
  if (!row) throw notFound()
  return row.projectId
}

/** The PO, locked for update; the caller holds its project's lock first. */
export async function lockPo(
  db: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId'>,
  projectId: string,
  poId: string,
): Promise<PoRecord> {
  const [row] = await db
    .select()
    .from(purchaseOrders)
    .where(
      and(
        eq(purchaseOrders.organizationId, ctx.organizationId),
        eq(purchaseOrders.projectId, projectId),
        eq(purchaseOrders.id, poId),
      ),
    )
    .for('update')
  if (!row) throw notFound()
  return row
}

/** The project a request belongs to, when that project is in scope; else NOT_FOUND. */
export async function requestProjectId(
  db: DbOrTx,
  ctx: ScopeCtx,
  requestId: string,
): Promise<string> {
  const [row] = await db
    .select({ projectId: materialRequests.projectId })
    .from(materialRequests)
    .innerJoin(
      projects,
      and(
        eq(projects.organizationId, materialRequests.organizationId),
        eq(projects.id, materialRequests.projectId),
      ),
    )
    .where(and(projectScope(ctx), eq(materialRequests.id, requestId)))
  if (!row) throw notFound()
  return row.projectId
}

/** The pending approval request for this PO, if any. */
export function pendingPoRequest(
  db: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId'>,
  poId: string,
): Promise<string | null> {
  return pendingRequestId(db, ctx.organizationId, 'projects.po.approve', {
    type: PO_SUBJECT,
    id: poId,
  })
}

export function waitingConflict(reference: string, requestId: string) {
  return conflict(
    'waiting_for_approval',
    `${reference} is waiting for approval. Cancel the approval request to change ${reference}.`,
    { requestId },
  )
}

export function notDraftConflict(reference: string, status: PurchaseOrderStatus) {
  return conflict(
    'not_draft',
    status === 'cancelled'
      ? `${reference} was cancelled. Raise another PO.`
      : `${reference} is issued, so it doesn't change. Raise another PO to order more.`,
  )
}

/**
 * A vendor POs may go to (plan §2): live, and no current registration expired on `today`
 * (Lagos). Locked FOR SHARE so its archive can't commit under the PO. CONFLICT
 * `vendor_archived`, `registration_expired`.
 */
export async function usableVendor(
  db: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId'>,
  vendorId: string,
  today: string,
): Promise<VendorRecord> {
  const v = await loadVendor(db, ctx, vendorId, { lock: 'share' })
  if (v.archivedAt) throw vendorArchivedConflict(v.name)
  const reg = (await currentRegistrations(db, ctx.organizationId, [v.id], today)).get(v.id)
  if (reg?.state === 'expired') {
    const body = registrationBodyName(reg.body, reg.bodyOther)
    throw conflict(
      'registration_expired',
      `${v.name}'s ${body} registration expired on ${auditDateText(reg.expiresOn)}. Upload the renewed certificate to raise a PO.`,
    )
  }
  return v
}

/** How a PO was approved: after a request, or with no rule to ask. */
export function basisOf(approvalRequestId: string | null): PoApprovalBasis {
  return approvalRequestId ? 'rule' : 'no_rule'
}

/** The PO as an audit event's metadata: number, company and total, always. */
export function poMetadata(po: Pick<PoRecord, 'id' | 'reference' | 'entityId' | 'total'>) {
  return { poId: po.id, reference: po.reference, entityId: po.entityId, total: po.total }
}
