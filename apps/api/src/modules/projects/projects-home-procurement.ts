import {
  addDays,
  byDueThenImpact,
  daysBetween,
  EXPIRY_WARNING_DAYS,
  type ProcurementQueueItem,
  type ProjectsHome,
  registrationBodyName,
} from '@vento/shared'
import { and, asc, eq, inArray, lte, type SQL, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { qualified } from '@/db/qualified'
import { runQueries } from '@/db/run-queries'
import { contacts, materialRequests, projects, purchaseOrders } from '@/db/schema'
import { lagosIsoDate } from '@/lib/format'
import { PO_SUBJECT } from './po-access'
import { waitingOnFor } from './po-read'
import { lineSummary } from './po-values'
import { currentRegistrations } from './vendors-read'

// The PM Home's purchasing parts (plan §8): the *POs in approval* tile, the four procurement
// queue items and the deliveries due for *Today on site*. `where` is Home's view (projectScope,
// not archived, and the company and project filters); every query is bounded whatever the
// number of POs, and the queue is merged by byDueThenImpact as slice 2's is.

type Procurement = NonNullable<NonNullable<ProjectsHome['pm']>['procurement']>

const QUEUE_LIMIT = 20
const DELIVERIES_LIMIT = 8
/** A request needed within this many days reads amber. */
const SOON_DAYS = 2
/** Vendors in view: an open PO, or any PO raised in this many days (question 18). */
const RECENT_VENDOR_DAYS = 90

const vendor = alias(contacts, 'home_vendor')

const poProjectJoin = and(
  eq(projects.organizationId, purchaseOrders.organizationId),
  eq(projects.id, purchaseOrders.projectId),
)
const poVendorJoin = and(
  eq(vendor.organizationId, purchaseOrders.organizationId),
  eq(vendor.id, purchaseOrders.vendorId),
)

const pendingSql = sql`exists (select 1 from approval_requests ar
  where ar.organization_id = ${qualified(purchaseOrders.organizationId)}
    and ar.action_key = 'projects.po.approve' and ar.subject_type = ${PO_SUBJECT}
    and ar.subject_id = ${qualified(purchaseOrders.id)} and ar.status = 'pending')`

const firstLineSql = sql<{
  description: string
  quantity: string
  unit: string
  n: number
} | null>`(select json_build_object('description', (array_agg(l.description order by l.position))[1],
    'quantity', (array_agg(l.quantity::text order by l.position))[1],
    'unit', (array_agg(l.unit order by l.position))[1], 'n', count(*))
  from purchase_order_lines l
  where l.organization_id = ${qualified(purchaseOrders.organizationId)}
    and l.purchase_order_id = ${qualified(purchaseOrders.id)})`

const firstRequestLineSql = sql<{
  description: string
  quantity: string
  unit: string
  n: number
} | null>`(select json_build_object('description', (array_agg(rl.description order by rl.position))[1],
    'quantity', (array_agg(rl.quantity::text order by rl.position))[1],
    'unit', (array_agg(rl.unit order by rl.position))[1], 'n', count(*))
  from material_request_lines rl
  where rl.organization_id = ${qualified(materialRequests.organizationId)}
    and rl.request_id = ${qualified(materialRequests.id)})`

type FirstLine = { description: string; quantity: string; unit: string; n: number } | null

/** "2,000 bags · Cement 42.5R" and "+ 2 more" when there are. */
function summaryOf(first: FirstLine): string {
  if (!first) return ''
  const more = first.n > 1 ? ` + ${first.n - 1} more` : ''
  return `${lineSummary(first)}${more}`
}

const openPo = inArray(purchaseOrders.status, ['approved', 'partially_received'])

async function inApproval(db: DbOrTx, ctx: ServiceContext, where: SQL) {
  const waiting = and(where, eq(purchaseOrders.status, 'draft'), pendingSql)
  const [[sum], [oldest]] = await runQueries(db, [
    () =>
      db
        .select({
          count: sql<number>`count(*)::int`,
          total: sql<string>`coalesce(sum(${purchaseOrders.total}), 0)::numeric(14, 2)::text`,
        })
        .from(purchaseOrders)
        .innerJoin(projects, poProjectJoin)
        .where(waiting),
    () =>
      db
        .select({
          poId: purchaseOrders.id,
          reference: purchaseOrders.reference,
          requestId: sql<string>`(select ar.id from approval_requests ar
            where ar.organization_id = ${qualified(purchaseOrders.organizationId)}
              and ar.action_key = 'projects.po.approve' and ar.subject_type = ${PO_SUBJECT}
              and ar.subject_id = ${qualified(purchaseOrders.id)} and ar.status = 'pending')`,
          roles: sql<string>`(select coalesce(string_agg(ro.name, ' or ' order by ro.name), '')
            from approval_requests ar
            join approval_request_step_roles sr on sr.organization_id = ar.organization_id
              and sr.request_id = ar.id and sr.position = ar.current_step
            join roles ro on ro.id = sr.role_id
            where ar.organization_id = ${qualified(purchaseOrders.organizationId)}
              and ar.action_key = 'projects.po.approve' and ar.subject_type = ${PO_SUBJECT}
              and ar.subject_id = ${qualified(purchaseOrders.id)} and ar.status = 'pending')`,
        })
        .from(purchaseOrders)
        .innerJoin(projects, poProjectJoin)
        .where(waiting)
        .orderBy(asc(purchaseOrders.updatedAt), asc(purchaseOrders.id))
        .limit(1),
  ])
  return {
    count: sum?.count ?? 0,
    total: sum?.total ?? '0.00',
    focus: oldest
      ? {
          poId: oldest.poId,
          reference: oldest.reference,
          waitingOn: await waitingOnFor(db, ctx.organizationId, oldest.requestId, oldest.roles),
        }
      : null,
  }
}

function requestTone(neededBy: string, today: string): ProcurementQueueItem['tone'] {
  if (neededBy < today) return 'rose'
  return neededBy <= addDays(today, SOON_DAYS) ? 'amber' : 'slate'
}

async function waitingRequests(db: DbOrTx, where: SQL, today: string) {
  const open = and(where, eq(materialRequests.status, 'open'))
  const join = and(
    eq(projects.organizationId, materialRequests.organizationId),
    eq(projects.id, materialRequests.projectId),
  )
  const [rows, [count]] = await runQueries(db, [
    () =>
      db
        .select({
          requestId: materialRequests.id,
          reference: materialRequests.reference,
          neededBy: materialRequests.neededBy,
          projectId: projects.id,
          projectName: projects.name,
          first: firstRequestLineSql,
        })
        .from(materialRequests)
        .innerJoin(projects, join)
        .where(open)
        .orderBy(asc(materialRequests.neededBy), asc(materialRequests.id))
        .limit(QUEUE_LIMIT),
    () =>
      db
        .select({ n: sql<number>`count(*)::int` })
        .from(materialRequests)
        .innerJoin(projects, join)
        .where(open),
  ])
  const items = rows.map(
    (r): ProcurementQueueItem => ({
      kind: 'request_waiting',
      due: r.neededBy,
      tone: requestTone(r.neededBy, today),
      projectId: r.projectId,
      projectName: r.projectName,
      requestId: r.requestId,
      reference: r.reference,
      summary: summaryOf(r.first),
      lineCount: Math.max(r.first?.n ?? 1, 1),
    }),
  )
  return { items, total: count?.n ?? 0 }
}

/** Open POs due today or overdue, oldest due first. */
function dueQuery(db: DbOrTx, where: SQL, today: string, limit: number) {
  return db
    .select({
      poId: purchaseOrders.id,
      reference: purchaseOrders.reference,
      deliverBy: purchaseOrders.deliverBy,
      projectId: projects.id,
      projectName: projects.name,
      vendorName: vendor.name,
      first: firstLineSql,
    })
    .from(purchaseOrders)
    .innerJoin(projects, poProjectJoin)
    .innerJoin(vendor, poVendorJoin)
    .where(and(where, openPo, lte(purchaseOrders.deliverBy, today)))
    .orderBy(asc(purchaseOrders.deliverBy), asc(purchaseOrders.id))
    .limit(limit)
}

async function deliveriesDue(db: DbOrTx, where: SQL, today: string) {
  const [rows, [count]] = await runQueries(db, [
    () => dueQuery(db, where, today, QUEUE_LIMIT),
    () =>
      db
        .select({ n: sql<number>`count(*)::int` })
        .from(purchaseOrders)
        .innerJoin(projects, poProjectJoin)
        .where(and(where, openPo, lte(purchaseOrders.deliverBy, today))),
  ])
  return { rows, total: count?.n ?? 0 }
}

type RejectedRow = {
  poId: string
  reference: string
  projectId: string
  projectName: string
  outcome: 'rejected' | 'expired'
  byName: string | null
  at: Date
}

/**
 * Drafts whose last request was rejected or expired at the PO's current version: editing,
 * sending or cancelling it moves it on, and the item leaves. Filtered, limited and counted in SQL.
 */
async function rejectedDrafts(
  db: DbOrTx,
  where: SQL,
): Promise<{ rows: RejectedRow[]; total: number }> {
  const lastEnded = sql`(select ar.id from approval_requests ar
    where ar.organization_id = ${qualified(purchaseOrders.organizationId)}
      and ar.action_key = 'projects.po.approve' and ar.subject_type = ${PO_SUBJECT}
      and ar.subject_id = ${qualified(purchaseOrders.id)} and ar.status <> 'pending'
    order by ar.created_at desc, ar.id desc limit 1)`
  const rejected = and(
    where,
    eq(purchaseOrders.status, 'draft'),
    sql`not ${pendingSql}`,
    sql`exists (select 1 from approval_requests ar where ar.id = ${lastEnded}
      and ar.status in ('rejected', 'expired')
      and (ar.payload->>'version')::int = ${qualified(purchaseOrders.version)})`,
  )
  const [rows, [count]] = await runQueries(db, [
    () =>
      db
        .select({
          poId: purchaseOrders.id,
          reference: purchaseOrders.reference,
          projectId: projects.id,
          projectName: projects.name,
          ended: sql<{
            status: 'rejected' | 'expired'
            by: string | null
            at: string
          }>`(select json_build_object('status', ar.status,
              'at', coalesce(ar.decided_at, ar.updated_at),
              'by', (select d.member_name from approval_decisions d
                where d.organization_id = ar.organization_id and d.request_id = ar.id
                  and d.decision = 'reject' limit 1))
            from approval_requests ar where ar.id = ${lastEnded})`,
        })
        .from(purchaseOrders)
        .innerJoin(projects, poProjectJoin)
        .where(rejected)
        .orderBy(asc(purchaseOrders.updatedAt), asc(purchaseOrders.id))
        .limit(QUEUE_LIMIT),
    () =>
      db
        .select({ n: sql<number>`count(*)::int` })
        .from(purchaseOrders)
        .innerJoin(projects, poProjectJoin)
        .where(rejected),
  ])
  return {
    rows: rows.map((r) => ({
      poId: r.poId,
      reference: r.reference,
      projectId: r.projectId,
      projectName: r.projectName,
      outcome: r.ended.status,
      byName: r.ended.by,
      at: new Date(r.ended.at),
    })),
    total: count?.n ?? 0,
  }
}

/**
 * Vendors with an open PO, or a PO raised in the last 90 days, in view whose current registration
 * expires within 30 days (or has expired).
 */
async function expiringVendors(db: DbOrTx, ctx: ServiceContext, where: SQL, today: string) {
  const rows = await db
    .selectDistinct({ vendorId: vendor.id, name: vendor.name })
    .from(purchaseOrders)
    .innerJoin(projects, poProjectJoin)
    .innerJoin(vendor, poVendorJoin)
    .where(
      and(
        where,
        sql`(${openPo} or ${purchaseOrders.createdAt} >= ${addDays(today, -RECENT_VENDOR_DAYS)}::date)`,
      ),
    )
    .limit(200)
  const regs = await currentRegistrations(
    db,
    ctx.organizationId,
    rows.map((r) => r.vendorId),
    today,
  )
  const last = addDays(today, EXPIRY_WARNING_DAYS)
  return rows.flatMap((r): ProcurementQueueItem[] => {
    const reg = regs.get(r.vendorId)
    if (!reg || reg.expiresOn > last) return []
    return [
      {
        kind: 'registration_expiring',
        due: reg.expiresOn,
        tone: reg.state === 'expired' ? 'rose' : 'amber',
        vendorId: r.vendorId,
        vendorName: r.name,
        body: registrationBodyName(reg.body, reg.bodyOther),
        expiresOn: reg.expiresOn,
        days: daysBetween(today, reg.expiresOn),
      },
    ]
  })
}

/** The purchasing parts of the PM's Home, in view; the caller checks the feature. */
export async function procurementPart(
  db: DbOrTx,
  ctx: ServiceContext,
  where: SQL,
  today: string,
): Promise<Procurement> {
  const [approval, requests, due, rejected, vendors, deliveries] = await runQueries(db, [
    () => inApproval(db, ctx, where),
    () => waitingRequests(db, where, today),
    () => deliveriesDue(db, where, today),
    () => rejectedDrafts(db, where),
    () => expiringVendors(db, ctx, where, today),
    () => dueQuery(db, where, today, DELIVERIES_LIMIT),
  ])
  const items: ProcurementQueueItem[] = [
    ...requests.items,
    ...due.rows.map(
      (r): ProcurementQueueItem => ({
        kind: 'delivery_due',
        due: r.deliverBy,
        tone: r.deliverBy < today ? 'rose' : 'amber',
        projectId: r.projectId,
        projectName: r.projectName,
        poId: r.poId,
        reference: r.reference,
        vendorName: r.vendorName,
        summary: summaryOf(r.first),
      }),
    ),
    ...rejected.rows.map(
      (r): ProcurementQueueItem => ({
        kind: 'po_rejected',
        due: lagosIsoDate(r.at),
        tone: 'amber',
        projectId: r.projectId,
        projectName: r.projectName,
        poId: r.poId,
        reference: r.reference,
        outcome: r.outcome,
        byName: r.byName,
      }),
    ),
    ...vendors,
  ].sort(byDueThenImpact)
  return {
    inApproval: approval,
    queue: {
      items: items.slice(0, QUEUE_LIMIT),
      total: requests.total + due.total + rejected.total + vendors.length,
    },
    deliveriesToday: deliveries.map((r) => ({
      poId: r.poId,
      reference: r.reference,
      project: { id: r.projectId, name: r.projectName },
      vendorName: r.vendorName,
      summary: summaryOf(r.first),
      deliverBy: r.deliverBy,
    })),
  }
}
