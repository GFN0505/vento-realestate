import {
  applicationRef,
  Decimal,
  hasPermission,
  lagosTodayIso,
  type SalesHome,
  type salesHomeInput,
} from '@vento/shared'
import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import { runQueries } from '@/db/run-queries'
import {
  projects,
  salesApplicationDetails,
  salesApplications,
  subscriptions,
  units,
} from '@/db/schema'
import { depositPaidSql } from '@/modules/payments/seam'
import { projectScope } from '@/modules/projects/project-access'
import { allocationQueue } from './allocation/allocation-queue'
import { applicationScope } from './applications/application-access'
import { overdueHome } from './overdue/overdue-read'
import { unitBlockedSql, unitCurrentListSql, unitPriceOnSql } from './price-sql'
import { unitCountColumns } from './project-units'
import { unitProjectJoin } from './sales-access'
import { subscriptionScope } from './subscription-access'

// Sales home (plan §7): the *Units available* tile and the *Availability* panel, in one grouped
// query following ?entity= and ?project= within projectScope. Outside scope gives empty parts,
// never an error. Slice 7 adds the *Overdue* tile, the *Overdue buyers* panel and "promised to
// pay today", within subscriptionScope (overdue-read.ts). Units available = available, not archived and not blocked (question 7), valued
// at current list prices, with unpriced ones counted.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'features'>

const BY_PROJECT = 3
const PANEL = 8
const QUEUE = 5

export async function salesHome(
  ctx: Ctx,
  input: z.output<typeof salesHomeInput>,
  today: string = lagosTodayIso(),
): Promise<SalesHome> {
  const price = unitPriceOnSql(unitCurrentListSql(today))
  const sellable = sql`${units.status} = 'available' and not ${unitBlockedSql}`
  // One round trip for the units and the sale tiles (code review).
  const [rows, [totals], queue, allocations, overdue] = await runQueries(ctx.db, [
    () =>
      ctx.db
        .select({
          projectId: projects.id,
          name: projects.name,
          ...unitCountColumns(today),
          // A sum of many prices can pass numeric(14,2): plain numeric, rounded to the kobo.
          value: sql<string>`round(coalesce(sum((${price})::numeric) filter (where ${sellable}), 0), 2)::text`,
          unpriced: sql<number>`(count(*) filter (where ${sellable} and ${price} is null))::int`,
        })
        .from(units)
        .innerJoin(projects, unitProjectJoin)
        .where(
          and(
            projectScope(ctx),
            isNull(projects.archivedAt),
            isNull(units.archivedAt),
            input.entityId ? eq(projects.entityId, input.entityId) : undefined,
            input.projectId ? eq(projects.id, input.projectId) : undefined,
          ),
        )
        .groupBy(projects.id, projects.name),
    () => saleTotals(ctx, input, today),
    () => applicationQueue(ctx, input),
    () => allocationQueue(ctx, input, today),
    // Slice 7: the Overdue tile, panel and today's promises, within the member's scope.
    () => overdueHome(ctx.db, ctx, input, today, chasesBuyers(ctx.member.permissions)),
  ])
  const sales = saleTiles(totals)
  const byAvailable = [...rows].sort(
    (a, b) => b.available - a.available || a.name.localeCompare(b.name),
  )
  const byTotal = [...rows].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))
  const sum = (key: 'available' | 'unpriced') => rows.reduce((n, r) => n + r[key], 0)
  return {
    unitsAvailable: {
      count: sum('available'),
      value: rows.reduce((v, r) => v.plus(r.value), new Decimal(0)).toFixed(2),
      unpriced: sum('unpriced'),
      byProject: byAvailable
        .filter((r) => r.available > 0)
        .slice(0, BY_PROJECT)
        .map((r) => ({ id: r.projectId, name: r.name, count: r.available, value: r.value })),
    },
    availability: byTotal.slice(0, PANEL).map((r) => ({
      projectId: r.projectId,
      name: r.name,
      available: r.available,
      reserved: r.reserved,
      sold: r.sold,
      notReleased: r.notReleased,
      blocked: r.blocked,
      total: r.total,
    })),
    more: Math.max(0, rows.length - PANEL),
    ...sales,
    booked: {
      ...sales.booked,
      unitsSold: rows.reduce((n, r) => n + r.sold, 0),
      unitsTotal: rows.reduce((n, r) => n + r.total, 0),
    },
    queue: {
      applications: queue.slice(0, QUEUE).map((a) => ({
        id: a.id,
        number: applicationRef(a.number),
        applicantName: a.applicantName,
        projectName: a.projectName,
        submittedAt: a.submittedAt.toISOString(),
      })),
      more: Math.max(0, (queue[0]?.total ?? 0) - QUEUE),
      ...allocations,
      promises: overdue.promises,
      promisesMore: overdue.promisesMore,
    },
    overdue: overdue.overdue,
    overduePanel: overdue.overduePanel,
  }
}

/**
 * Slice 7: whoever chases overdue buyers (Log call is Sales create; Sales edit sends reminders)
 * gets "promised to pay today" in their queue; viewers see only the tile and panel.
 */
export function chasesBuyers(perms: Ctx['member']['permissions']): boolean {
  return hasPermission(perms, 'sales', 'create') || hasPermission(perms, 'sales', 'edit')
}

/**
 * Slice 4 (plan §7): applications waiting for review in scope, oldest first, with the total for
 * "Show all". Only for someone who can act on one (the review's Accept: Sales create and
 * Compliance edit; or its Decline: Sales edit), and nothing while `sales.applications` is
 * unavailable. Uses the list index.
 */
export function actsOnApplications(perms: Ctx['member']['permissions']): boolean {
  return (
    hasPermission(perms, 'sales', 'edit') ||
    (hasPermission(perms, 'sales', 'create') && hasPermission(perms, 'compliance', 'edit'))
  )
}

async function applicationQueue(ctx: Ctx, input: z.output<typeof salesHomeInput>) {
  if (!ctx.features.has('sales.applications')) return []
  if (!actsOnApplications(ctx.member.permissions)) return []
  return ctx.db
    .select({
      id: salesApplications.id,
      number: salesApplications.number,
      applicantName: salesApplicationDetails.name,
      projectName: projects.name,
      submittedAt: sql<Date>`${salesApplications.submittedAt}`.mapWith((v: string | Date) =>
        v instanceof Date ? v : new Date(v),
      ),
      total: sql<number>`(count(*) over ())::int`,
    })
    .from(salesApplications)
    .innerJoin(
      salesApplicationDetails,
      and(
        eq(salesApplicationDetails.organizationId, salesApplications.organizationId),
        eq(salesApplicationDetails.applicationId, salesApplications.id),
      ),
    )
    .innerJoin(
      projects,
      and(
        eq(projects.organizationId, salesApplications.organizationId),
        eq(projects.id, salesApplications.projectId),
      ),
    )
    .where(
      and(
        applicationScope(ctx),
        eq(salesApplications.status, 'submitted'),
        // Erased after 90 days unreviewed: nothing left to act on (the To review chip's rule).
        isNull(salesApplications.erasedAt),
        input.entityId ? eq(salesApplications.entityId, input.entityId) : undefined,
        input.projectId ? eq(salesApplications.projectId, input.projectId) : undefined,
      ),
    )
    .orderBy(asc(salesApplications.submittedAt))
    .limit(QUEUE)
}

/** The day `activated_at` fell on in Lagos, for "this month" and "this year". */
const activatedOn = sql`(${subscriptions.activatedAt} at time zone 'Africa/Lagos')::date`

type SaleTotals = {
  monthCount: number
  monthValue: string
  yearValue: string
  offered: number
  offeredPaid: number
}

/**
 * Tiles 1 and 3 and the MD's *Sales booked* (plan §7), as one row: activations this month and
 * this year at contract prices in naira, and offers waiting, split by whether the deposit is paid
 * (payments' rule, counted in SQL). Same filters as the units: the member's companies and
 * projects, archived projects left out, then ?entity= and ?project=.
 */
function saleTotals(ctx: Ctx, input: z.output<typeof salesHomeInput>, today: string) {
  const monthStart = `${today.slice(0, 8)}01`
  const yearStart = `${today.slice(0, 4)}-01-01`
  const sold = sql`${subscriptions.status} in ('active', 'completed')`
  const offered = sql`${subscriptions.status} = 'offered'`
  return ctx.db
    .select({
      monthCount: sql<number>`(count(*) filter (where ${sold} and ${activatedOn} >= ${monthStart}::date))::int`,
      monthValue: sql<string>`coalesce(sum(${subscriptions.contractPriceNgn}) filter (where ${sold} and ${activatedOn} >= ${monthStart}::date), 0)::numeric(20,2)::text`,
      yearValue: sql<string>`coalesce(sum(${subscriptions.contractPriceNgn}) filter (where ${sold} and ${activatedOn} >= ${yearStart}::date), 0)::numeric(20,2)::text`,
      offered: sql<number>`(count(*) filter (where ${offered}))::int`,
      offeredPaid: sql<number>`(count(*) filter (where ${offered} and ${depositPaidSql(sql`${subscriptions}`)}))::int`,
    })
    .from(subscriptions)
    .innerJoin(
      projects,
      and(
        eq(projects.organizationId, subscriptions.organizationId),
        eq(projects.id, subscriptions.projectId),
      ),
    )
    .where(
      and(
        subscriptionScope(ctx),
        isNull(projects.archivedAt),
        input.entityId ? eq(subscriptions.entityId, input.entityId) : undefined,
        input.projectId ? eq(subscriptions.projectId, input.projectId) : undefined,
      ),
    ) as Promise<SaleTotals[]>
}

function saleTiles(t: SaleTotals | undefined) {
  const offered = t?.offered ?? 0
  const forKyc = t?.offeredPaid ?? 0
  return {
    soldThisMonth: { count: t?.monthCount ?? 0, value: t?.monthValue ?? '0.00' },
    offersWaiting: { count: offered, forDeposit: offered - forKyc, forKyc },
    booked: { valueThisYear: t?.yearValue ?? '0.00' },
  }
}
