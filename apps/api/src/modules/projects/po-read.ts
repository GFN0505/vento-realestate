import {
  aboveBoq,
  hasPermission,
  joinNames,
  lagosTodayIso,
  leftOnLine,
  type listPosInput,
  OPEN_PO_STATUSES,
  type PoDetail,
  type PoLine,
  type PoRow,
  type PoWarning,
  type PurchaseOrderStatus,
  stepText,
} from '@vento/shared'
import { and, asc, desc, eq, ilike, inArray, lt, or, type SQL, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import { eligibleForRequest } from '@/approvals/eligibility'
import type { DbOrTx } from '@/db/client'
import { qualified } from '@/db/qualified'
import { runQueries } from '@/db/run-queries'
import {
  approvalRequests,
  contacts,
  entities,
  materials,
  projectAreas,
  projectPhases,
  projects,
  purchaseOrderLines,
  purchaseOrders,
  users,
} from '@/db/schema'
import { notFound } from '@/lib/errors'
import { likePattern } from '@/lib/like'
import { pageOffset, toPage } from '@/lib/paginate'
import { billedOnPo } from '@/modules/finance/bills/seam'
import { hasLiveReceipt, receiptsOfPo } from './goods-read'
import { PO_SUBJECT, poProjectId } from './po-access'
import { projectScope, readOnlyReason } from './project-access'
import { acceptedOnSql } from './received-sql'
import { currentRegistrations } from './vendors-read'

// How purchase orders read (plan §5): a page of rows with their first line, line count, received
// quantities, waiting request and last decision in one grouped query each, never one per PO; the
// detail adds its lines (with what's left), receipts, approvers and what the viewer may do.
// Received counts accepted quantities on receipts not reversed.

type ReadCtx = Pick<ServiceContext, 'organizationId' | 'member'>

const vendorContact = alias(contacts, 'po_vendor')

export const poRowColumns = {
  id: purchaseOrders.id,
  reference: purchaseOrders.reference,
  projectId: projects.id,
  projectName: projects.name,
  entityId: entities.id,
  entityName: entities.name,
  vendorId: vendorContact.id,
  vendorName: vendorContact.name,
  status: purchaseOrders.status,
  total: purchaseOrders.total,
  poDate: purchaseOrders.poDate,
  deliverBy: purchaseOrders.deliverBy,
  version: purchaseOrders.version,
}

type BaseRow = {
  id: string
  reference: string
  projectId: string
  projectName: string
  entityId: string
  entityName: string
  vendorId: string
  vendorName: string
  status: PurchaseOrderStatus
  total: string
  poDate: string
  deliverBy: string
  version: number
}

/** POs joined to their project (in scope), company and vendor. */
export function poQuery(db: DbOrTx) {
  return db
    .select(poRowColumns)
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
      and(
        eq(entities.organizationId, purchaseOrders.organizationId),
        eq(entities.id, purchaseOrders.entityId),
      ),
    )
    .innerJoin(
      vendorContact,
      and(
        eq(vendorContact.organizationId, purchaseOrders.organizationId),
        eq(vendorContact.id, purchaseOrders.vendorId),
      ),
    )
}

const uuidList = (ids: readonly string[]) =>
  sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  )

type LineAgg = {
  po_id: string
  n: number
  units: number
  ordered: string
  accepted: string
  description: string
  quantity: string
  unit: string
}

/** Each PO's first line, line count and (one unit only) ordered and accepted totals. */
async function lineAggregates(db: DbOrTx, org: string, ids: readonly string[]) {
  if (ids.length === 0) return new Map<string, LineAgg>()
  const { rows } = await db.execute<LineAgg>(sql`
    with received as (
      select gl.purchase_order_line_id as line_id, sum(gl.quantity_accepted) as qty
      from goods_receipt_lines gl
      join goods_receipts gr on gr.organization_id = gl.organization_id and gr.id = gl.receipt_id
      where gl.organization_id = ${org} and gl.purchase_order_id in (${uuidList(ids)})
        and gr.reversed_at is null
      group by 1)
    select l.purchase_order_id as po_id, count(*)::int as n,
      count(distinct lower(l.unit))::int as units,
      sum(l.quantity)::numeric(14, 3)::text as ordered,
      coalesce(sum(r.qty), 0)::numeric(14, 3)::text as accepted,
      (array_agg(l.description order by l.position))[1] as description,
      (array_agg(l.quantity::text order by l.position))[1] as quantity,
      (array_agg(l.unit order by l.position))[1] as unit
    from purchase_order_lines l
    left join received r on r.line_id = l.id
    where l.organization_id = ${org} and l.purchase_order_id in (${uuidList(ids)})
    group by l.purchase_order_id`)
  return new Map(rows.map((r) => [r.po_id, r]))
}

type PendingRow = { subject_id: string; id: string; roles: string[] }

/** Drafts waiting for approval: the request and the current step's roles. */
async function pendingRequests(db: DbOrTx, org: string, ids: readonly string[]) {
  if (ids.length === 0) return new Map<string, PendingRow>()
  const { rows } = await db.execute<PendingRow>(sql`
    select r.subject_id, r.id,
      coalesce(array_agg(ro.name order by ro.name) filter (where ro.name is not null), '{}') as roles
    from approval_requests r
    left join approval_request_step_roles sr on sr.organization_id = r.organization_id
      and sr.request_id = r.id and sr.position = r.current_step
    left join roles ro on ro.id = sr.role_id
    where r.organization_id = ${org} and r.action_key = 'projects.po.approve'
      and r.subject_type = ${PO_SUBJECT} and r.subject_id in (${uuidList(ids)})
      and r.status = 'pending'
    group by r.subject_id, r.id`)
  return new Map(rows.map((r) => [r.subject_id, r]))
}

type DecisionRow = {
  subject_id: string
  status: 'rejected' | 'expired' | 'cancelled'
  version: number
  by: string | null
  comment: string | null
  at: Date
}

/**
 * Each draft's last request that ended without approval, when it was asked at the PO's current
 * version: an edit since (or a new send) means the PO moved on, so the note leaves.
 */
async function lastDecisions(db: DbOrTx, org: string, ids: readonly string[]) {
  if (ids.length === 0) return new Map<string, DecisionRow>()
  const { rows } = await db.execute<DecisionRow>(sql`
    select distinct on (r.subject_id) r.subject_id, r.status::text as status,
      (r.payload->>'version')::int as version, d.member_name as by, d.comment,
      coalesce(r.decided_at, r.updated_at) as at
    from approval_requests r
    left join approval_decisions d on d.organization_id = r.organization_id
      and d.request_id = r.id and d.decision = 'reject'
    where r.organization_id = ${org} and r.action_key = 'projects.po.approve'
      and r.subject_type = ${PO_SUBJECT} and r.subject_id in (${uuidList(ids)})
      and r.status <> 'pending'
    order by r.subject_id, r.created_at desc, r.id desc`)
  return new Map(rows.map((r) => [r.subject_id, r]))
}

/** Rows for a page of POs: four reads whatever the page size. */
export async function poRows(db: DbOrTx, ctx: ReadCtx, rows: readonly BaseRow[]): Promise<PoRow[]> {
  const ids = rows.map((r) => r.id)
  const drafts = rows.filter((r) => r.status === 'draft').map((r) => r.id)
  const [lines, pending, decisions] = await runQueries(db, [
    () => lineAggregates(db, ctx.organizationId, ids),
    () => pendingRequests(db, ctx.organizationId, drafts),
    () => lastDecisions(db, ctx.organizationId, drafts),
  ])
  return rows.map((r) => {
    const l = lines.get(r.id)
    const p = pending.get(r.id)
    const d = decisions.get(r.id)
    return {
      id: r.id,
      reference: r.reference,
      project: { id: r.projectId, name: r.projectName },
      entity: { id: r.entityId, name: r.entityName },
      vendor: { id: r.vendorId, name: r.vendorName },
      status: r.status,
      waiting: p ? { requestId: p.id, waitingOn: stepText(p.roles) } : null,
      lastDecision:
        !p && d && d.version === r.version
          ? { outcome: d.status, by: d.by, comment: d.comment, at: new Date(d.at).toISOString() }
          : null,
      total: r.total,
      firstLine: {
        description: l?.description ?? '',
        quantity: l?.quantity ?? '0.000',
        unit: l?.unit ?? '',
      },
      lineCount: Math.max(l?.n ?? 1, 1),
      received: l && l.units === 1 ? { accepted: l.accepted, of: l.ordered, unit: l.unit } : null,
      poDate: r.poDate,
      deliverBy: r.deliverBy,
    }
  })
}

const OPEN = [...OPEN_PO_STATUSES]

/** The chip's statuses; `waiting` and `draft` split drafts by a pending request. */
function statusFilter(
  status: z.output<typeof listPosInput>['status'],
  today: string,
): SQL | undefined {
  const pending = sql`exists (select 1 from approval_requests r
    where r.organization_id = ${qualified(purchaseOrders.organizationId)}
      and r.action_key = 'projects.po.approve' and r.subject_type = ${PO_SUBJECT}
      and r.subject_id = ${qualified(purchaseOrders.id)} and r.status = 'pending')`
  switch (status) {
    case undefined:
      return undefined
    case 'draft':
      return and(eq(purchaseOrders.status, 'draft'), sql`not ${pending}`)
    case 'waiting':
      return and(eq(purchaseOrders.status, 'draft'), pending)
    case 'open':
      return inArray(purchaseOrders.status, OPEN)
    case 'late':
      return and(inArray(purchaseOrders.status, OPEN), lt(purchaseOrders.deliverBy, today))
    default:
      return eq(purchaseOrders.status, status)
  }
}

/** "PO-0007", "po-7" or "7" → "PO-0007"; anything else isn't a number. */
function referenceOf(search: string): string | null {
  const m = /^(?:po-?)?0*(\d{1,9})$/i.exec(search.trim())
  return m?.[1] ? `PO-${m[1].padStart(4, '0')}` : null
}

/**
 * POs in scope, newest first, by project, vendor, company, chip and number or vendor search.
 * `today` (Lagos) decides which open POs are late.
 */
export async function listPos(
  ctx: ServiceContext,
  input: z.output<typeof listPosInput>,
  today: string = lagosTodayIso(),
): Promise<{ items: PoRow[]; page: number; pageSize: number; total: number }> {
  const ref = input.search ? referenceOf(input.search) : null
  const where = and(
    projectScope(ctx),
    eq(purchaseOrders.organizationId, ctx.organizationId),
    input.projectId ? eq(purchaseOrders.projectId, input.projectId) : undefined,
    input.vendorId ? eq(purchaseOrders.vendorId, input.vendorId) : undefined,
    input.entityId ? eq(purchaseOrders.entityId, input.entityId) : undefined,
    statusFilter(input.status, today),
    input.search
      ? or(
          ref ? eq(purchaseOrders.reference, ref) : undefined,
          ilike(vendorContact.name, likePattern(input.search)),
        )
      : undefined,
  )
  const { limit, offset } = pageOffset(input)
  const [rows, [count]] = await runQueries(ctx.db, [
    () =>
      poQuery(ctx.db)
        .where(where)
        .orderBy(desc(purchaseOrders.createdAt), desc(purchaseOrders.id))
        .limit(limit)
        .offset(offset),
    () =>
      ctx.db
        .select({ n: sql<number>`count(*)::int` })
        .from(purchaseOrders)
        .innerJoin(
          projects,
          and(
            eq(projects.organizationId, purchaseOrders.organizationId),
            eq(projects.id, purchaseOrders.projectId),
          ),
        )
        .innerJoin(
          vendorContact,
          and(
            eq(vendorContact.organizationId, purchaseOrders.organizationId),
            eq(vendorContact.id, purchaseOrders.vendorId),
          ),
        )
        .where(where),
  ])
  return toPage(await poRows(ctx.db, ctx, rows), input, count?.n ?? 0)
}

/** A vendor's latest POs on projects in the viewer's scope (the profile's list). */
export async function recentPosOf(
  db: DbOrTx,
  ctx: ReadCtx,
  vendorId: string,
  limit = 10,
): Promise<PoRow[]> {
  const rows = await poQuery(db)
    .where(and(projectScope(ctx), eq(purchaseOrders.vendorId, vendorId)))
    .orderBy(desc(purchaseOrders.createdAt), desc(purchaseOrders.id))
    .limit(limit)
  return poRows(db, ctx, rows)
}

/** "Aisha Bello" (one or two people can decide now), else the step's roles; as the engine says. */
export async function waitingOnFor(
  db: DbOrTx,
  organizationId: string,
  requestId: string,
  /** The step's roles in words ("Finance"), for when many people can decide. */
  stepWords: string,
): Promise<string> {
  const people = await eligibleForRequest(db, organizationId, requestId, 3)
  return people.length > 0 && people.length <= 2 ? joinNames(people.map((p) => p.name)) : stepWords
}

/** Who sent a pending request (its maker), the one member cancelRequest accepts. */
async function requestMaker(db: DbOrTx, org: string, requestId: string): Promise<string | null> {
  const [row] = await db
    .select({ maker: approvalRequests.makerMemberId })
    .from(approvalRequests)
    .where(and(eq(approvalRequests.organizationId, org), eq(approvalRequests.id, requestId)))
  return row?.maker ?? null
}

const closedBy = alias(users, 'po_closed_by')
const cancelledBy = alias(users, 'po_cancelled_by')
const createdBy = alias(users, 'po_created_by')

async function detailLines(
  db: DbOrTx,
  org: string,
  poId: string,
): Promise<(PoLine & { phaseId: string })[]> {
  const rows = await db
    .select({
      id: purchaseOrderLines.id,
      position: purchaseOrderLines.position,
      kind: purchaseOrderLines.kind,
      boqItemId: purchaseOrderLines.boqItemId,
      phaseId: purchaseOrderLines.phaseId,
      phase: projectPhases.phase,
      materialId: materials.id,
      materialName: materials.name,
      description: purchaseOrderLines.description,
      unit: purchaseOrderLines.unit,
      quantity: purchaseOrderLines.quantity,
      rate: purchaseOrderLines.rate,
      amount: purchaseOrderLines.amount,
      boqRate: purchaseOrderLines.boqRate,
      libraryRate: purchaseOrderLines.libraryRate,
      accepted: sql<string>`${acceptedOnSql('purchase_order_lines')}::numeric(14, 3)::text`,
      requestLineId: sql<string | null>`(select rl.id from material_request_lines rl
        where rl.organization_id = ${org}
          and rl.purchase_order_line_id = ${qualified(purchaseOrderLines.id)})`,
    })
    .from(purchaseOrderLines)
    .innerJoin(
      projectPhases,
      and(
        eq(projectPhases.organizationId, purchaseOrderLines.organizationId),
        eq(projectPhases.id, purchaseOrderLines.phaseId),
      ),
    )
    .leftJoin(
      materials,
      and(
        eq(materials.organizationId, purchaseOrderLines.organizationId),
        eq(materials.id, purchaseOrderLines.materialId),
      ),
    )
    .where(
      and(eq(purchaseOrderLines.organizationId, org), eq(purchaseOrderLines.purchaseOrderId, poId)),
    )
    .orderBy(asc(purchaseOrderLines.position))
  return rows.map((l) => ({
    id: l.id,
    position: l.position,
    kind: l.kind,
    boqItemId: l.boqItemId,
    phaseId: l.phaseId,
    phase: { id: l.phaseId, phase: l.phase },
    material: l.materialId && l.materialName ? { id: l.materialId, name: l.materialName } : null,
    requestLineId: l.requestLineId,
    description: l.description,
    unit: l.unit,
    quantity: l.quantity,
    rate: l.rate,
    amount: l.amount,
    boqRate: l.boqRate,
    libraryRate: l.libraryRate,
    acceptedQuantity: l.accepted,
    leftQuantity: leftOnLine(l.quantity, l.accepted),
    aboveBoq: aboveBoq(l.rate, l.boqRate),
    notInBoq: l.boqItemId === null,
  }))
}

/** Who approved, in step order, from the request's decisions. */
async function approversOf(db: DbOrTx, org: string, requestId: string | null) {
  if (!requestId) return []
  const { rows } = await db.execute<{ name: string; at: Date }>(sql`
    select d.member_name as name, d.created_at as at from approval_decisions d
    where d.organization_id = ${org} and d.request_id = ${requestId} and d.decision = 'approve'
    order by d.position`)
  return rows.map((r) => ({ name: r.name, at: new Date(r.at).toISOString() }))
}

/** The request its lines came from (the earliest, when several). */
async function sourceRequest(db: DbOrTx, org: string, poId: string) {
  const { rows } = await db.execute<{ id: string; reference: string }>(sql`
    select r.id, r.reference from material_requests r
    where r.organization_id = ${org} and exists (select 1 from material_request_lines rl
      join purchase_order_lines l on l.organization_id = rl.organization_id
        and l.id = rl.purchase_order_line_id
      where rl.organization_id = r.organization_id and rl.request_id = r.id
        and l.purchase_order_id = ${poId})
    order by r.reference limit 1`)
  return rows[0] ?? null
}

/** The PO page: its row, lines, money, delivery, approvers, warnings and what the viewer may do. */
export async function poDetail(
  db: DbOrTx,
  ctx: ReadCtx & Pick<ServiceContext, 'features'>,
  id: string,
  today: string = lagosTodayIso(),
): Promise<PoDetail> {
  await poProjectId(db, ctx, id)
  const [base] = await poQuery(db)
    .where(and(projectScope(ctx), eq(purchaseOrders.id, id)))
    .limit(1)
  if (!base) throw new Error('PO row missing')
  const [extra] = await db
    .select({
      subtotal: purchaseOrders.subtotal,
      vatAmount: purchaseOrders.vatAmount,
      vatRate: purchaseOrders.vatRate,
      areaId: projectAreas.id,
      areaName: projectAreas.name,
      siteContactName: purchaseOrders.siteContactName,
      siteContactPhone: purchaseOrders.siteContactPhone,
      paymentTerms: purchaseOrders.paymentTerms,
      approvalBasis: purchaseOrders.approvalBasis,
      approvalRequestId: purchaseOrders.approvalRequestId,
      approvedAt: purchaseOrders.approvedAt,
      closedAt: purchaseOrders.closedAt,
      closedReason: purchaseOrders.closedReason,
      closedByName: closedBy.name,
      cancelledAt: purchaseOrders.cancelledAt,
      cancelledReason: purchaseOrders.cancelledReason,
      cancelledByName: cancelledBy.name,
      createdByName: createdBy.name,
      vendorKind: contacts.kind,
      vendorTin: contacts.tin,
      projectArchivedAt: projects.archivedAt,
      entityArchived: sql<boolean>`${entities.status} = 'archived'`,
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
      and(
        eq(entities.organizationId, purchaseOrders.organizationId),
        eq(entities.id, purchaseOrders.entityId),
      ),
    )
    .innerJoin(
      contacts,
      and(
        eq(contacts.organizationId, purchaseOrders.organizationId),
        eq(contacts.id, purchaseOrders.vendorId),
      ),
    )
    .leftJoin(
      projectAreas,
      and(
        eq(projectAreas.organizationId, purchaseOrders.organizationId),
        eq(projectAreas.id, purchaseOrders.areaId),
      ),
    )
    .innerJoin(createdBy, eq(createdBy.id, purchaseOrders.createdByUserId))
    .leftJoin(closedBy, eq(closedBy.id, purchaseOrders.closedByUserId))
    .leftJoin(cancelledBy, eq(cancelledBy.id, purchaseOrders.cancelledByUserId))
    .where(and(eq(purchaseOrders.organizationId, ctx.organizationId), eq(purchaseOrders.id, id)))
  if (!extra) throw new Error('PO detail missing')
  // Finance slice 8: what approved bills took; null ("With Finance") without vendor bills.
  const bills = ctx.features.has('finance.vendor_bills')
  const [[row], lines, approvedBy, request, registrations, receipts, live, billed] =
    await runQueries(db, [
      () => poRows(db, ctx, [base]),
      () => detailLines(db, ctx.organizationId, id),
      () => approversOf(db, ctx.organizationId, extra.approvalRequestId),
      () => sourceRequest(db, ctx.organizationId, id),
      () => currentRegistrations(db, ctx.organizationId, [base.vendorId], today),
      () => receiptsOfPo(db, ctx, id),
      () => hasLiveReceipt(db, ctx.organizationId, id),
      () => (bills ? billedOnPo(db, ctx.organizationId, id) : Promise.resolve(null)),
    ])
  if (!row) throw new Error('PO row missing')
  let senderIsViewer = false
  if (row.waiting) {
    const { requestId, waitingOn } = row.waiting
    // The page names who decides now ("Waiting for approval by Aisha Bello").
    const [words, sender] = await runQueries(db, [
      () => waitingOnFor(db, ctx.organizationId, requestId, waitingOn),
      () => requestMaker(db, ctx.organizationId, requestId),
    ])
    row.waiting.waitingOn = words
    // The engine lets only the sender cancel their request; anyone else is refused.
    senderIsViewer = sender === ctx.member.id
  }
  const warnings: PoWarning[] = []
  if (extra.vendorKind === 'company' && !extra.vendorTin) warnings.push('no_tin')
  const reg = registrations.get(base.vendorId)
  if (reg?.state === 'expiring') warnings.push('registration_expiring')
  if (reg?.state === 'expired') warnings.push('registration_expired')
  const perms = ctx.member.permissions
  const writable =
    readOnlyReason({
      archivedAt: extra.projectArchivedAt,
      entityArchived: extra.entityArchived,
    }) === null
  const draftFree = base.status === 'draft' && row.waiting === null && writable
  const open = (OPEN as string[]).includes(base.status)
  const canEdit = hasPermission(perms, 'projects', 'edit')
  return {
    ...row,
    lines: lines.map(({ phaseId: _phaseId, ...l }) => l),
    subtotal: extra.subtotal,
    vat: extra.vatRate ? { rate: extra.vatRate, amount: extra.vatAmount } : null,
    deliverTo: {
      area: extra.areaId && extra.areaName ? { id: extra.areaId, name: extra.areaName } : null,
      siteContactName: extra.siteContactName,
      siteContactPhone: extra.siteContactPhone,
    },
    paymentTerms: extra.paymentTerms,
    request,
    receipts: receipts.items,
    receiptsTotal: receipts.total,
    approvedBy,
    approvalBasis: extra.approvalBasis,
    approvedAt: extra.approvedAt?.toISOString() ?? null,
    closed:
      extra.closedAt && extra.closedReason
        ? {
            reason: extra.closedReason,
            by: { name: extra.closedByName ?? 'Someone' },
            at: extra.closedAt.toISOString(),
          }
        : null,
    cancelled:
      extra.cancelledAt && extra.cancelledReason
        ? {
            reason: extra.cancelledReason,
            by: { name: extra.cancelledByName ?? 'Someone' },
            at: extra.cancelledAt.toISOString(),
          }
        : null,
    warnings,
    billed,
    createdBy: { name: extra.createdByName },
    can: {
      edit: draftFree && hasPermission(perms, 'projects', 'create'),
      send: draftFree && canEdit,
      close: open && writable && canEdit,
      // An approved PO is cancelled whole only while nothing has arrived on it.
      cancel:
        writable && canEdit && (base.status === 'draft' || (base.status === 'approved' && !live)),
      cancelRequest: senderIsViewer,
      receive: open && writable && hasPermission(perms, 'projects', 'create'),
      download: extra.approvedAt !== null,
    },
    version: base.version,
  }
}

/** One PO's row (after a receipt or a reversal), in scope; NOT_FOUND outside it. */
export async function poRowOf(db: DbOrTx, ctx: ReadCtx, id: string): Promise<PoRow> {
  const [base] = await poQuery(db)
    .where(and(projectScope(ctx), eq(purchaseOrders.id, id)))
    .limit(1)
  if (!base) throw notFound()
  const [row] = await poRows(db, ctx, [base])
  if (!row) throw notFound()
  return row
}

export async function getPo(ctx: ServiceContext, id: string): Promise<PoDetail> {
  return poDetail(ctx.db, ctx, id)
}
