import {
  type AuditRow,
  currentList,
  hasPermission,
  joinNames,
  lagosTodayIso,
  listPhase,
  type PriceCharge,
  type PriceListDetail,
  type PriceListPhase,
  type PriceListRow,
  type PriceOverview,
  priceChangePercent,
  stepText,
} from '@vento/shared'
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { eligibleForRequest } from '@/approvals/eligibility'
import type { DbOrTx } from '@/db/client'
import { qualified } from '@/db/qualified'
import { runQueries } from '@/db/run-queries'
import {
  approvalDecisions,
  approvalRequests,
  auditEvents,
  priceListCharges,
  priceListPrices,
  priceLists,
  projects,
  units,
  unitTypes,
} from '@/db/schema'
import { pageOffset, toPage } from '@/lib/paginate'
import { ACTOR_STANDING, actorFor } from '@/modules/audit/audit-read.service'
import {
  loadProject,
  type ProjectRecord,
  projectScope,
  readOnlyReason,
} from '@/modules/projects/project-access'
import { unitPriceOnSql } from './price-sql'
import { PRICE_LIST_SUBJECT, projectIdOf } from './sales-access'

// How price lists read (plan §4, as po-read.ts): "waiting" is the engine's pending request, read
// in one grouped query; the last request that ended without approval shows on the draft while
// it was asked at the draft's current version. Phases come from dates in Lagos (decision 0040).

type ReadCtx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'features'>

const ACTION = 'sales.price_list.approve'

type ListRecord = typeof priceLists.$inferSelect

const uuidList = (ids: readonly string[]) =>
  sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  )

type PendingRow = { subject_id: string; id: string; maker_member_id: string; roles: string[] }

/** Drafts waiting for approval: the request, its maker and the current step's roles. */
async function pendingRequests(db: DbOrTx, org: string, ids: readonly string[]) {
  if (ids.length === 0) return new Map<string, PendingRow>()
  const { rows } = await db.execute<PendingRow>(sql`
    select r.subject_id, r.id, r.maker_member_id,
      coalesce(array_agg(ro.name order by ro.name) filter (where ro.name is not null), '{}') as roles
    from approval_requests r
    left join approval_request_step_roles sr on sr.organization_id = r.organization_id
      and sr.request_id = r.id and sr.position = r.current_step
    left join roles ro on ro.id = sr.role_id
    where r.organization_id = ${org} and r.action_key = ${ACTION}
      and r.subject_type = ${PRICE_LIST_SUBJECT} and r.subject_id in (${uuidList(ids)})
      and r.status = 'pending'
    group by r.subject_id, r.id, r.maker_member_id`)
  return new Map(rows.map((r) => [r.subject_id, r]))
}

type DecisionRow = {
  subject_id: string
  status: 'rejected' | 'expired' | 'cancelled'
  version: number
  by: string | null
  comment: string | null
  at: Date | string
}

/** Each draft's last request that ended without approval (rejected, expired, cancelled). */
async function lastDecisions(db: DbOrTx, org: string, ids: readonly string[]) {
  if (ids.length === 0) return new Map<string, DecisionRow>()
  const { rows } = await db.execute<DecisionRow>(sql`
    select distinct on (r.subject_id) r.subject_id, r.status::text as status,
      (r.payload->>'version')::int as version, d.member_name as by, d.comment,
      coalesce(r.decided_at, r.updated_at) as at
    from approval_requests r
    left join approval_decisions d on d.organization_id = r.organization_id
      and d.request_id = r.id and d.decision = 'reject'
    where r.organization_id = ${org} and r.action_key = ${ACTION}
      and r.subject_type = ${PRICE_LIST_SUBJECT} and r.subject_id in (${uuidList(ids)})
      and r.status <> 'pending'
    order by r.subject_id, r.created_at desc, r.id desc`)
  return new Map(rows.map((r) => [r.subject_id, r]))
}

/** "Aisha Bello" when one or two people can decide now, else the step's roles ("Finance"). */
async function waitingFor(db: DbOrTx, org: string, p: PendingRow): Promise<string> {
  const people = await eligibleForRequest(db, org, p.id, 3)
  return people.length > 0 && people.length <= 2
    ? joinNames(people.map((x) => x.name))
    : stepText(p.roles)
}

type Approvals = {
  pending: Map<string, PendingRow>
  decisions: Map<string, DecisionRow>
}

async function approvalsOf(db: DbOrTx, org: string, drafts: readonly string[]): Promise<Approvals> {
  const [pending, decisions] = await runQueries(db, [
    () => pendingRequests(db, org, drafts),
    () => lastDecisions(db, org, drafts),
  ])
  return { pending, decisions }
}

/** The project's approved lists, for phases (small: a few per project). */
async function approvedLists(db: DbOrTx, org: string, projectId: string) {
  return db
    .select({
      id: priceLists.id,
      effectiveFrom: priceLists.effectiveFrom,
      status: priceLists.status,
    })
    .from(priceLists)
    .where(
      and(
        eq(priceLists.organizationId, org),
        eq(priceLists.projectId, projectId),
        eq(priceLists.status, 'approved'),
      ),
    )
}

async function toRows(
  db: DbOrTx,
  ctx: ReadCtx,
  lists: readonly ListRecord[],
  approved: readonly { id: string; effectiveFrom: string; status: 'draft' | 'approved' }[],
  today: string,
): Promise<PriceListRow[]> {
  const drafts = lists.filter((l) => l.status === 'draft').map((l) => l.id)
  const { pending, decisions } = await approvalsOf(db, ctx.organizationId, drafts)
  const out: PriceListRow[] = []
  for (const l of lists) {
    const p = pending.get(l.id)
    const d = decisions.get(l.id)
    out.push({
      id: l.id,
      name: l.name,
      status: l.status,
      phase: listPhase(l, approved, today),
      effectiveFrom: l.effectiveFrom,
      waiting: p
        ? {
            requestId: p.id,
            waitingFor: await waitingFor(db, ctx.organizationId, p),
            isOwn: p.maker_member_id === ctx.member.id,
          }
        : null,
      lastDecision:
        !p && d && d.version === l.version
          ? { outcome: d.status, by: d.by, comment: d.comment, at: new Date(d.at).toISOString() }
          : null,
      approvedAt: l.approvedAt?.toISOString() ?? null,
    })
  }
  return out
}

/** A project's lists: the draft first, then by effective date, newest first. */
export async function listPriceLists(
  ctx: ReadCtx,
  input: { projectId: string; page: number; pageSize: number },
  today: string = lagosTodayIso(),
) {
  const p = await loadProject(ctx.db, ctx, input.projectId)
  const where = and(
    eq(priceLists.organizationId, ctx.organizationId),
    eq(priceLists.projectId, p.id),
  )
  const { limit, offset } = pageOffset(input)
  const [rows, [count], approved] = await runQueries(ctx.db, [
    () =>
      ctx.db
        .select()
        .from(priceLists)
        .where(where)
        .orderBy(
          sql`${priceLists.status} = 'draft' desc`,
          desc(priceLists.effectiveFrom),
          desc(priceLists.id),
        )
        .limit(limit)
        .offset(offset),
    () => ctx.db.select({ n: sql<number>`count(*)::int` }).from(priceLists).where(where),
    () => approvedLists(ctx.db, ctx.organizationId, p.id),
  ])
  return toPage(await toRows(ctx.db, ctx, rows, approved, today), input, count?.n ?? 0)
}

/** Types of the project with their live unit counts, A–Z. */
async function typesWithCounts(db: DbOrTx, org: string, projectId: string) {
  return db
    .select({
      id: unitTypes.id,
      name: unitTypes.name,
      unitCount: sql<number>`(select count(*)::int from units u
        where u.organization_id = ${qualified(unitTypes.organizationId)}
          and u.unit_type_id = ${qualified(unitTypes.id)} and u.archived_at is null)`,
    })
    .from(unitTypes)
    .where(and(eq(unitTypes.organizationId, org), eq(unitTypes.projectId, projectId)))
    .orderBy(asc(sql`lower(${unitTypes.name})`), asc(unitTypes.id))
}

type PriceRow = { listId: string; typeId: string | null; unitId: string | null; price: string }

async function pricesOf(db: DbOrTx, org: string, listIds: readonly string[]): Promise<PriceRow[]> {
  if (listIds.length === 0) return []
  return db
    .select({
      listId: priceListPrices.priceListId,
      typeId: priceListPrices.unitTypeId,
      unitId: priceListPrices.unitId,
      price: priceListPrices.price,
    })
    .from(priceListPrices)
    .where(
      and(
        eq(priceListPrices.organizationId, org),
        inArray(priceListPrices.priceListId, [...listIds]),
      ),
    )
}

async function chargesOf(
  db: DbOrTx,
  org: string,
  listIds: readonly string[],
): Promise<Map<string, PriceCharge[]>> {
  const out = new Map<string, PriceCharge[]>()
  if (listIds.length === 0) return out
  const rows = await db
    .select({
      listId: priceListCharges.priceListId,
      position: priceListCharges.position,
      name: priceListCharges.name,
      basis: priceListCharges.basis,
      amount: priceListCharges.amount,
      percent: priceListCharges.percent,
      due: priceListCharges.due,
    })
    .from(priceListCharges)
    .where(
      and(
        eq(priceListCharges.organizationId, org),
        inArray(priceListCharges.priceListId, [...listIds]),
      ),
    )
    .orderBy(asc(priceListCharges.position))
  for (const { listId, ...c } of rows) out.set(listId, [...(out.get(listId) ?? []), c])
  return out
}

/** Unit numbers by id (the per-unit prices' rows). */
async function unitNumbers(db: DbOrTx, org: string, ids: readonly string[]) {
  if (ids.length === 0) return new Map<string, { number: string; typeId: string }>()
  const rows = await db
    .select({ id: units.id, number: units.number, typeId: units.unitTypeId })
    .from(units)
    .where(and(eq(units.organizationId, org), inArray(units.id, [...ids])))
  return new Map(rows.map((r) => [r.id, { number: r.number, typeId: r.typeId }]))
}

/** Available live units of the project this list would price (by type or their own price). */
async function repricedAvailable(db: DbOrTx, org: string, projectId: string, listId: string) {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(units)
    .where(
      and(
        eq(units.organizationId, org),
        eq(units.projectId, projectId),
        eq(units.status, 'available'),
        isNull(units.archivedAt),
        sql`${unitPriceOnSql(sql`${listId}::uuid`)} is not null`,
      ),
    )
  return row?.n ?? 0
}

async function approversOf(db: DbOrTx, org: string, requestId: string | null) {
  if (!requestId) return []
  return db
    .select({ name: approvalDecisions.memberName, position: approvalDecisions.position })
    .from(approvalDecisions)
    .innerJoin(
      approvalRequests,
      and(
        eq(approvalRequests.organizationId, approvalDecisions.organizationId),
        eq(approvalRequests.id, approvalDecisions.requestId),
      ),
    )
    .where(
      and(
        eq(approvalDecisions.organizationId, org),
        eq(approvalDecisions.requestId, requestId),
        eq(approvalDecisions.decision, 'approve'),
      ),
    )
    .orderBy(asc(approvalDecisions.position))
}

const missingMessage = (name: string) =>
  `${name} has no price. Its units can't be sold under this list.`

/** A draft the viewer may change: not waiting, the project writable, Sales edit. */
function canChange(ctx: ReadCtx, p: ProjectRecord, l: ListRecord, waiting: boolean): boolean {
  return (
    l.status === 'draft' &&
    !waiting &&
    readOnlyReason(p) === null &&
    hasPermission(ctx.member.permissions, 'sales', 'edit')
  )
}

/** The list sheet: prices by type with the change from the current list, unit prices, charges. */
export async function priceListDetail(
  ctx: ReadCtx,
  id: string,
  today: string = lagosTodayIso(),
): Promise<PriceListDetail> {
  const db = ctx.db
  const org = ctx.organizationId
  const projectId = await projectIdOf(db, ctx, priceLists, id)
  const p = await loadProject(db, ctx, projectId)
  const [[l], approved, types] = await runQueries(db, [
    () =>
      db
        .select()
        .from(priceLists)
        .where(and(eq(priceLists.organizationId, org), eq(priceLists.id, id))),
    () => approvedLists(db, org, p.id),
    () => typesWithCounts(db, org, p.id),
  ])
  if (!l) throw new Error('price list in scope is gone')
  const current = currentList(approved, today)
  const [prices, charges, [row], approvers, reprices] = await runQueries(db, [
    () => pricesOf(db, org, current && current.id !== l.id ? [l.id, current.id] : [l.id]),
    () => chargesOf(db, org, [l.id]),
    () => toRows(db, ctx, [l], approved, today),
    () => approversOf(db, org, l.approvalRequestId),
    () => repricedAvailable(db, org, p.id, l.id),
  ])
  if (!row) throw new Error('price list row is gone')
  const own = prices.filter((x) => x.listId === l.id)
  const typePrice = new Map(own.flatMap((x) => (x.typeId ? [[x.typeId, x.price] as const] : [])))
  const currentPrice = new Map(
    prices
      .filter((x) => current && x.listId === current.id && x.typeId)
      .map((x) => [x.typeId ?? '', x.price] as const),
  )
  const unitRows = own.filter((x) => x.unitId)
  const numbers = await unitNumbers(
    db,
    org,
    unitRows.map((x) => x.unitId ?? ''),
  )
  const waiting = row.waiting !== null
  const change = canChange(ctx, p, l, waiting)
  return {
    ...row,
    projectId: p.id,
    note: l.note,
    version: l.version,
    prices: types.map((t) => {
      const price = typePrice.get(t.id) ?? null
      const isCurrent = current?.id === l.id
      const now = isCurrent ? price : current ? (currentPrice.get(t.id) ?? null) : null
      return {
        type: { id: t.id, name: t.name, unitCount: t.unitCount },
        price,
        currentPrice: now,
        // Against the current list: "+8.2%", or "new" for a type it doesn't price.
        changePercent: price && current && !isCurrent ? priceChangePercent(now, price) : null,
      }
    }),
    unitPrices: unitRows
      .map((x) => {
        const unit = numbers.get(x.unitId ?? '')
        return {
          unit: { id: x.unitId ?? '', number: unit?.number ?? '' },
          price: x.price,
          typePrice: unit ? (typePrice.get(unit.typeId) ?? null) : null,
        }
      })
      .sort((a, b) => a.unit.number.localeCompare(b.unit.number)),
    charges: charges.get(l.id) ?? [],
    missingTypes: types
      .filter((t) => !typePrice.has(t.id))
      .map((t) => ({ id: t.id, name: t.name, message: missingMessage(t.name) })),
    approvalBasis: l.approvalBasis,
    approvedBy: approvers,
    repricesAvailable: reprices,
    can: { edit: change, send: change, delete: change },
  }
}

/** Who sent a list for approval and who approved it, for Ask's unit price history (brick 2). */
export type PriceListPeople = {
  /** The last `sales.price_list.sent` before it was approved; null when it never was sent. */
  sent: { actor: AuditRow['actor']; on: string } | null
  /** In step order, as the list sheet's *Approved by* (`priceListDetail.approvedBy`). */
  approvedBy: string[]
  /** The Lagos day it was approved; null while a draft. */
  approvedOn: string | null
}

/**
 * The sent and approved people of each list, for the lists in the person's project limits
 * (others are left out). Three reads whatever the count: the lists, their sent events, their
 * approvals. The sender is named as the Activity tab names them (`actorFor`).
 */
export async function priceListPeopleForAsk(
  ctx: Pick<ServiceContext, 'db' | 'organizationId' | 'member'>,
  listIds: readonly string[],
): Promise<Map<string, PriceListPeople>> {
  const out = new Map<string, PriceListPeople>()
  if (listIds.length === 0) return out
  const db = ctx.db
  const org = ctx.organizationId
  const lists = await db
    .select({
      id: priceLists.id,
      approvalRequestId: priceLists.approvalRequestId,
      approvedAt: priceLists.approvedAt,
    })
    .from(priceLists)
    .innerJoin(
      projects,
      and(
        eq(projects.organizationId, priceLists.organizationId),
        eq(projects.id, priceLists.projectId),
      ),
    )
    .where(and(projectScope(ctx), inArray(priceLists.id, [...listIds])))
  if (lists.length === 0) return out
  const requestIds = lists.flatMap((l) => (l.approvalRequestId ? [l.approvalRequestId] : []))
  const [sent, approvals] = await runQueries(db, [
    () =>
      db
        .select({
          listId: auditEvents.targetId,
          at: auditEvents.createdAt,
          actorUserId: auditEvents.actorUserId,
          actorName: auditEvents.actorName,
          actorStanding: ACTOR_STANDING,
        })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, org),
            eq(auditEvents.targetType, PRICE_LIST_SUBJECT),
            inArray(
              auditEvents.targetId,
              lists.map((l) => l.id),
            ),
            eq(auditEvents.action, 'sales.price_list.sent'),
          ),
        )
        .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id)),
    () =>
      requestIds.length === 0
        ? Promise.resolve([])
        : db
            .select({
              requestId: approvalDecisions.requestId,
              name: approvalDecisions.memberName,
            })
            .from(approvalDecisions)
            .where(
              and(
                eq(approvalDecisions.organizationId, org),
                inArray(approvalDecisions.requestId, requestIds),
                eq(approvalDecisions.decision, 'approve'),
              ),
            )
            .orderBy(asc(approvalDecisions.position)),
  ])
  for (const l of lists) {
    // Sent again after a rejection: the send the approval answered is the last one before it.
    const send = sent.find((e) => e.listId === l.id && (!l.approvedAt || e.at <= l.approvedAt))
    out.set(l.id, {
      sent: send ? { actor: actorFor(send), on: lagosTodayIso(send.at) } : null,
      approvedBy: l.approvalRequestId
        ? approvals.filter((a) => a.requestId === l.approvalRequestId).map((a) => a.name)
        : [],
      approvedOn: l.approvedAt ? lagosTodayIso(l.approvedAt) : null,
    })
  }
  return out
}

/**
 * The price matrix: the latest superseded list, the current one, each scheduled one, then the
 * draft; one row per type with its price in each column and the change on the last column.
 */
export async function priceOverview(
  ctx: ReadCtx,
  input: { projectId: string },
  today: string = lagosTodayIso(),
): Promise<PriceOverview> {
  const db = ctx.db
  const org = ctx.organizationId
  const p = await loadProject(db, ctx, input.projectId)
  const [lists, types] = await runQueries(db, [
    () =>
      db
        .select()
        .from(priceLists)
        .where(and(eq(priceLists.organizationId, org), eq(priceLists.projectId, p.id)))
        .orderBy(asc(priceLists.effectiveFrom), asc(priceLists.id)),
    () => typesWithCounts(db, org, p.id),
  ])
  const approved = lists.filter((l) => l.status === 'approved')
  const phaseOf = (l: ListRecord): PriceListPhase | null => listPhase(l, approved, today)
  const superseded = approved.filter((l) => phaseOf(l) === 'superseded').at(-1)
  const columns = [
    ...(superseded ? [superseded] : []),
    ...approved.filter((l) => phaseOf(l) === 'current'),
    ...approved.filter((l) => phaseOf(l) === 'scheduled'),
    ...lists.filter((l) => l.status === 'draft'),
  ]
  const ids = columns.map((c) => c.id)
  const [prices, charges, rows] = await runQueries(db, [
    () => pricesOf(db, org, ids),
    () => chargesOf(db, org, ids),
    () => toRows(db, ctx, columns, approved, today),
  ])
  const priceIn = (listId: string, key: { typeId?: string; unitId?: string }) =>
    prices.find(
      (x) =>
        x.listId === listId && (key.typeId ? x.typeId === key.typeId : x.unitId === key.unitId),
    )?.price ?? null
  const unitIds = [...new Set(prices.flatMap((x) => (x.unitId ? [x.unitId] : [])))]
  const numbers = await unitNumbers(db, org, unitIds)
  const lastTwo = ids.slice(-2)
  return {
    columns: columns.map((c, i) => ({
      id: c.id,
      name: c.name,
      phase: c.status === 'draft' ? ('draft' as const) : (phaseOf(c) ?? 'superseded'),
      effectiveFrom: c.effectiveFrom,
      waiting: rows[i]?.waiting ?? null,
      lastDecision: rows[i]?.lastDecision ?? null,
      charges: charges.get(c.id) ?? [],
    })),
    rows: types.map((t) => {
      const row = ids.map((id) => priceIn(id, { typeId: t.id }))
      const [prev, last] = lastTwo
      const now = last ? priceIn(last, { typeId: t.id }) : null
      return {
        type: { id: t.id, name: t.name },
        unitCount: t.unitCount,
        prices: row,
        change:
          lastTwo.length === 2 && prev && now
            ? priceChangePercent(priceIn(prev, { typeId: t.id }), now)
            : null,
      }
    }),
    unitPrices: unitIds
      .map((unitId) => ({
        unit: { id: unitId, number: numbers.get(unitId)?.number ?? '' },
        prices: ids.map((id) => priceIn(id, { unitId })),
      }))
      .sort((a, b) => a.unit.number.localeCompare(b.unit.number)),
  }
}
