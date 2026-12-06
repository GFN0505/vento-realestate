import {
  type cancelRequestInput,
  type createRequestInput,
  Decimal,
  hasPermission,
  lagosTodayIso,
  lineAmount,
  type listRequestsInput,
  type RequestCreated,
  type RequestRow,
  requestReference,
  toMoneyString,
} from '@vento/shared'
import { and, asc, desc, eq, inArray, type SQL, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { runQueries } from '@/db/run-queries'
import {
  boqItems,
  materialRequestLines,
  materialRequests,
  members,
  projectAreas,
  projects,
  users,
} from '@/db/schema'
import { nextNumber } from '@/lib/counters'
import { badRequest, conflict, forbidden, notFound } from '@/lib/errors'
import { pageOffset, toPage } from '@/lib/paginate'
import { recordAudit } from '@/modules/audit/audit.service'
import { lockWritable } from './boq-change-apply'
import { loadArea } from './costs-access'
import { requestProjectId } from './po-access'
import { lineSummary } from './po-values'
import { projectScope, projectTarget } from './project-access'

// Material requests (plan §2, §5): a site asks for materials from the BoQ or typed; no approval
// (spec question 8). A PM turns its lines into PO lines; it's `ordered` once every line is on a
// PO (a draft counts, question 13) and `open` again when a PO lets a line go. Every write locks
// the project first, as BoQ writes do.

type ReadCtx = Pick<ServiceContext, 'organizationId' | 'member' | 'user'>

const requestedBy = alias(users, 'mr_requested_by')
const cancelledBy = alias(users, 'mr_cancelled_by')

const requestColumns = {
  id: materialRequests.id,
  reference: materialRequests.reference,
  projectId: projects.id,
  projectName: projects.name,
  status: materialRequests.status,
  neededBy: materialRequests.neededBy,
  areaId: projectAreas.id,
  areaName: projectAreas.name,
  note: materialRequests.note,
  requestedByUserId: materialRequests.requestedByUserId,
  requestedByName: requestedBy.name,
  createdAt: materialRequests.createdAt,
  cancelledAt: materialRequests.cancelledAt,
  cancelledReason: materialRequests.cancelledReason,
  cancelledByName: cancelledBy.name,
}

function requestQuery(db: DbOrTx) {
  return db
    .select(requestColumns)
    .from(materialRequests)
    .innerJoin(
      projects,
      and(
        eq(projects.organizationId, materialRequests.organizationId),
        eq(projects.id, materialRequests.projectId),
      ),
    )
    .leftJoin(
      projectAreas,
      and(
        eq(projectAreas.organizationId, materialRequests.organizationId),
        eq(projectAreas.id, materialRequests.areaId),
      ),
    )
    .innerJoin(requestedBy, eq(requestedBy.id, materialRequests.requestedByUserId))
    .leftJoin(cancelledBy, eq(cancelledBy.id, materialRequests.cancelledByUserId))
}

type BaseRow = Awaited<ReturnType<ReturnType<typeof requestQuery>['execute']>>[number]

type LineRow = {
  id: string
  request_id: string
  boq_item_id: string | null
  description: string
  unit: string
  quantity: string
  boq_rate: string | null
  quantity_left: string | null
  po_id: string | null
  po_reference: string | null
}

/**
 * Every line of these requests, with its BoQ rate, the item's quantity left (BoQ quantity −
 * ordered on issued POs; closed POs count what was accepted, nothing before PR 6) and its PO.
 */
async function linesOf(db: DbOrTx, org: string, requestIds: readonly string[]) {
  if (requestIds.length === 0) return new Map<string, LineRow[]>()
  const ids = sql.join(
    requestIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  )
  const { rows } = await db.execute<LineRow>(sql`
    select rl.id, rl.request_id, rl.boq_item_id, rl.description, rl.unit,
      rl.quantity::text as quantity, b.rate::text as boq_rate,
      case when b.id is null then null else (b.quantity - coalesce((
        select sum(pl.quantity) from purchase_order_lines pl
        join purchase_orders po on po.organization_id = pl.organization_id
          and po.id = pl.purchase_order_id
        where pl.organization_id = b.organization_id and pl.boq_item_id = b.id
          and po.status in ('approved', 'partially_received', 'received')
      ), 0))::numeric(14, 3)::text end as quantity_left,
      po.id as po_id, po.reference as po_reference
    from material_request_lines rl
    left join boq_items b on b.organization_id = rl.organization_id and b.id = rl.boq_item_id
    left join purchase_order_lines l on l.organization_id = rl.organization_id
      and l.id = rl.purchase_order_line_id
    left join purchase_orders po on po.organization_id = l.organization_id
      and po.id = l.purchase_order_id
    where rl.organization_id = ${org} and rl.request_id in (${ids})
    order by rl.request_id, rl.position`)
  const out = new Map<string, LineRow[]>()
  for (const r of rows) out.set(r.request_id, [...(out.get(r.request_id) ?? []), r])
  return out
}

/** The requester may cancel their own with create; anyone else needs edit. */
function maySee(ctx: ReadCtx, requestedByUserId: string): boolean {
  const perms = ctx.member.permissions
  return requestedByUserId === ctx.user.id
    ? hasPermission(perms, 'projects', 'create')
    : hasPermission(perms, 'projects', 'edit')
}

async function requestRows(
  db: DbOrTx,
  ctx: ReadCtx,
  rows: readonly BaseRow[],
): Promise<RequestRow[]> {
  const lines = await linesOf(
    db,
    ctx.organizationId,
    rows.map((r) => r.id),
  )
  return rows.map((r) => {
    const ls = lines.get(r.id) ?? []
    const estimate = ls.reduce(
      (a, l) => (l.boq_rate ? a.plus(lineAmount(l.quantity, l.boq_rate)) : a),
      new Decimal(0),
    )
    const open = r.status === 'open'
    return {
      id: r.id,
      reference: r.reference,
      project: { id: r.projectId, name: r.projectName },
      status: r.status,
      neededBy: r.neededBy,
      area: r.areaId && r.areaName ? { id: r.areaId, name: r.areaName } : null,
      note: r.note,
      requestedBy: { name: r.requestedByName },
      requestedAt: r.createdAt.toISOString(),
      lines: ls.map((l) => ({
        id: l.id,
        boqItemId: l.boq_item_id,
        description: l.description,
        unit: l.unit,
        quantity: l.quantity,
        boqRate: l.boq_rate,
        quantityLeft: l.quantity_left,
        onPo: l.po_id && l.po_reference ? { poId: l.po_id, reference: l.po_reference } : null,
      })),
      estimate: toMoneyString(estimate),
      notInBoq: ls.filter((l) => l.boq_item_id === null).length,
      cancelled:
        r.cancelledAt && r.cancelledReason
          ? {
              reason: r.cancelledReason,
              by: { name: r.cancelledByName ?? 'Someone' },
              at: r.cancelledAt.toISOString(),
            }
          : null,
      can: {
        cancel: open && ls.every((l) => l.po_id === null) && maySee(ctx, r.requestedByUserId),
        raisePo:
          open &&
          ls.some((l) => l.po_id === null) &&
          hasPermission(ctx.member.permissions, 'projects', 'create'),
      },
    }
  })
}

/** Open first by needed-by, then the rest newest first. */
const byOpenFirst = [
  desc(sql`(${materialRequests.status} = 'open')`),
  asc(sql`case when ${materialRequests.status} = 'open' then ${materialRequests.neededBy} end`),
  desc(materialRequests.createdAt),
  desc(materialRequests.id),
]

export async function listRequests(
  ctx: ServiceContext,
  input: z.output<typeof listRequestsInput>,
): Promise<{ items: RequestRow[]; page: number; pageSize: number; total: number }> {
  const where = and(
    projectScope(ctx),
    input.projectId ? eq(materialRequests.projectId, input.projectId) : undefined,
    input.entityId ? eq(projects.entityId, input.entityId) : undefined,
    input.status ? eq(materialRequests.status, input.status) : undefined,
  ) as SQL
  const { limit, offset } = pageOffset(input)
  const [rows, [count]] = await runQueries(ctx.db, [
    () =>
      requestQuery(ctx.db)
        .where(where)
        .orderBy(...byOpenFirst)
        .limit(limit)
        .offset(offset),
    () =>
      ctx.db
        .select({ n: sql<number>`count(*)::int` })
        .from(materialRequests)
        .innerJoin(
          projects,
          and(
            eq(projects.organizationId, materialRequests.organizationId),
            eq(projects.id, materialRequests.projectId),
          ),
        )
        .where(where),
  ])
  return toPage(await requestRows(ctx.db, ctx, rows), input, count?.n ?? 0)
}

/** One request, in scope (else NOT_FOUND). */
export async function requestRow(db: DbOrTx, ctx: ReadCtx, id: string): Promise<RequestRow> {
  await requestProjectId(db, ctx, id)
  const rows = await requestQuery(db).where(
    and(eq(materialRequests.organizationId, ctx.organizationId), eq(materialRequests.id, id)),
  )
  const [row] = await requestRows(db, ctx, rows)
  if (!row) throw notFound()
  return row
}

export async function getRequest(ctx: ServiceContext, id: string): Promise<RequestRow> {
  return requestRow(ctx.db, ctx, id)
}

/** "Goes to Kunle Ojo to order": the project's manager, while an active member. */
async function goesTo(db: DbOrTx, ctx: ReadCtx, projectId: string) {
  const rows = await db
    .select({ name: users.name })
    .from(projects)
    .innerJoin(
      members,
      and(
        eq(members.organizationId, projects.organizationId),
        eq(members.id, projects.managerMemberId),
      ),
    )
    .innerJoin(users, eq(users.id, members.userId))
    .where(
      and(
        eq(projects.organizationId, ctx.organizationId),
        eq(projects.id, projectId),
        eq(members.status, 'active'),
      ),
    )
  return rows
}

type NewLine = {
  boqItemId: string | null
  description: string
  unit: string
  quantity: string
  rate: string | null
}

/** Each line as stored: a BoQ item's description, unit and rate, or as typed. */
async function resolveLines(
  tx: DbOrTx,
  ctx: ServiceContext,
  projectId: string,
  lines: z.output<typeof createRequestInput>['lines'],
): Promise<NewLine[]> {
  const itemIds = lines.flatMap((l) => ('boqItemId' in l ? [l.boqItemId] : []))
  const items = itemIds.length
    ? await tx
        .select({
          id: boqItems.id,
          description: boqItems.description,
          unit: boqItems.unit,
          rate: boqItems.rate,
        })
        .from(boqItems)
        .where(
          and(
            eq(boqItems.organizationId, ctx.organizationId),
            eq(boqItems.projectId, projectId),
            inArray(boqItems.id, itemIds),
          ),
        )
    : []
  const byId = new Map(items.map((i) => [i.id, i]))
  return lines.map((l) => {
    if (!('boqItemId' in l)) {
      return {
        boqItemId: null,
        description: l.description,
        unit: l.unit,
        quantity: l.quantity,
        rate: null,
      }
    }
    const item = byId.get(l.boqItemId)
    // Another project's item (or another organization's) is NOT_FOUND, as every id outside scope.
    if (!item) throw notFound()
    return {
      boqItemId: item.id,
      description: item.description,
      unit: item.unit,
      quantity: l.quantity,
      rate: item.rate,
    }
  })
}

/**
 * Request materials (projects.create): on any open project in scope, needed today or later
 * (Lagos). BAD_REQUEST `needed_by_past`; CONFLICT `project_archived`, `entity_archived`.
 */
export async function createRequest(
  ctx: ServiceContext,
  input: z.output<typeof createRequestInput>,
  today: string = lagosTodayIso(),
): Promise<RequestCreated> {
  if (input.neededBy < today) {
    throw badRequest('needed_by_past', 'Choose today or a later date.')
  }
  return ctx.db.transaction(async (tx) => {
    const p = await lockWritable(tx, ctx, input.projectId)
    const area = input.areaId ? await loadArea(tx, ctx, p.id, input.areaId) : null
    const lines = await resolveLines(tx, ctx, p.id, input.lines)
    const reference = requestReference(await nextNumber(tx, ctx.organizationId, 'material_request'))
    const [row] = await tx
      .insert(materialRequests)
      .values({
        organizationId: ctx.organizationId,
        projectId: p.id,
        reference,
        neededBy: input.neededBy,
        areaId: area?.id ?? null,
        note: input.note ?? null,
        requestedByUserId: ctx.user.id,
      })
      .returning({ id: materialRequests.id })
    if (!row) throw new Error('request insert failed')
    await tx.insert(materialRequestLines).values(
      lines.map((l, i) => ({
        organizationId: ctx.organizationId,
        projectId: p.id,
        requestId: row.id,
        position: i + 1,
        boqItemId: l.boqItemId,
        description: l.description,
        unit: l.unit,
        quantity: l.quantity,
      })),
    )
    const estimate = toMoneyString(
      lines.reduce((a, l) => (l.rate ? a.plus(lineAmount(l.quantity, l.rate)) : a), new Decimal(0)),
    )
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'projects.request.created',
      actor: actorOf(ctx),
      target: projectTarget(p),
      metadata: {
        entityId: p.entityId,
        requestId: row.id,
        reference,
        neededBy: input.neededBy,
        lines: lines.map(lineSummary),
        estimate,
      },
    })
    return {
      ...(await requestRow(tx, ctx, row.id)),
      goesTo: await goesTo(tx, ctx, p.id),
    }
  })
}

/**
 * Cancel request: the requester (projects.create, checked by the router) for their own, anyone
 * else with projects.edit (FORBIDDEN). Only while no line is on a PO (CONFLICT
 * `request_ordered`, naming it); a second cancel is `request_cancelled`.
 */
export async function cancelMaterialRequest(
  ctx: ServiceContext,
  input: z.output<typeof cancelRequestInput>,
): Promise<RequestRow> {
  const projectId = await requestProjectId(ctx.db, ctx, input.id)
  return ctx.db.transaction(async (tx) => {
    const p = await lockWritable(tx, ctx, projectId)
    const [r] = await tx
      .select({
        id: materialRequests.id,
        reference: materialRequests.reference,
        status: materialRequests.status,
        requestedByUserId: materialRequests.requestedByUserId,
      })
      .from(materialRequests)
      .where(
        and(
          eq(materialRequests.organizationId, ctx.organizationId),
          eq(materialRequests.id, input.id),
        ),
      )
      .for('update')
    if (!r) throw notFound()
    if (
      r.requestedByUserId !== ctx.user.id &&
      !hasPermission(ctx.member.permissions, 'projects', 'edit')
    ) {
      throw forbidden(
        'permission',
        'Only whoever sent a request, or people who can edit projects, can cancel it.',
      )
    }
    if (r.status === 'cancelled') {
      throw conflict('request_cancelled', `${r.reference} was cancelled already.`)
    }
    const [onPo] = await tx
      .execute<{ reference: string }>(sql`
      select po.reference from material_request_lines rl
      join purchase_order_lines l on l.organization_id = rl.organization_id
        and l.id = rl.purchase_order_line_id
      join purchase_orders po on po.organization_id = l.organization_id
        and po.id = l.purchase_order_id
      where rl.organization_id = ${ctx.organizationId} and rl.request_id = ${r.id}
      order by po.reference limit 1`)
      .then((res) => res.rows)
    if (onPo) {
      throw conflict(
        'request_ordered',
        `${r.reference} is on ${onPo.reference}. Cancel the PO first.`,
      )
    }
    await tx
      .update(materialRequests)
      .set({
        status: 'cancelled',
        cancelledAt: new Date(),
        cancelledByUserId: ctx.user.id,
        cancelledReason: input.reason,
        version: sql`${materialRequests.version} + 1`,
      })
      .where(
        and(eq(materialRequests.organizationId, ctx.organizationId), eq(materialRequests.id, r.id)),
      )
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'projects.request.cancelled',
      actor: actorOf(ctx),
      target: projectTarget(p),
      metadata: {
        entityId: p.entityId,
        requestId: r.id,
        reference: r.reference,
        reason: input.reason,
      },
    })
    return requestRow(tx, ctx, r.id)
  })
}

/**
 * After PO lines took or let go of request lines: each request is `ordered` once every line is
 * on a PO line, else `open` (cancelled ones stay). One statement for all of them.
 */
export async function refreshRequestStatuses(
  tx: DbOrTx,
  organizationId: string,
  requestIds: readonly string[],
): Promise<void> {
  if (requestIds.length === 0) return
  await tx.execute(sql`
    update material_requests r set
      status = (case when exists (select 1 from material_request_lines rl
          where rl.organization_id = r.organization_id and rl.request_id = r.id
            and rl.purchase_order_line_id is null)
        then 'open' else 'ordered' end)::material_request_status,
      version = r.version + 1, updated_at = now()
    where r.organization_id = ${organizationId}
      and r.id in (${sql.join(
        requestIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})
      and r.status <> 'cancelled'
      and r.status <> (case when exists (select 1 from material_request_lines rl
          where rl.organization_id = r.organization_id and rl.request_id = r.id
            and rl.purchase_order_line_id is null)
        then 'open' else 'ordered' end)::material_request_status`)
}
