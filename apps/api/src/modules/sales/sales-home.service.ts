import { Decimal, lagosTodayIso, type SalesHome, type salesHomeInput } from '@vento/shared'
import { and, eq, isNull, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import { runQueries } from '@/db/run-queries'
import { projects, subscriptions, units } from '@/db/schema'
import { subscriptionMoney } from '@/modules/payments/seam'
import { projectScope } from '@/modules/projects/project-access'
import { unitBlockedSql, unitCurrentListSql, unitPriceOnSql } from './price-sql'
import { unitCountColumns } from './project-units'
import { unitProjectJoin } from './sales-access'
import { subscriptionScope } from './subscription-access'

// Sales home (plan §7): the *Units available* tile and the *Availability* panel, in one grouped
// query following ?entity= and ?project= within projectScope. Outside scope gives empty parts,
// never an error. Units available = available, not archived and not blocked (question 7), valued
// at current list prices, with unpriced ones counted.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member'>

const BY_PROJECT = 3
const PANEL = 8

export async function salesHome(
  ctx: Ctx,
  input: z.output<typeof salesHomeInput>,
  today: string = lagosTodayIso(),
): Promise<SalesHome> {
  const price = unitPriceOnSql(unitCurrentListSql(today))
  const sellable = sql`${units.status} = 'available' and not ${unitBlockedSql}`
  const rows = await ctx.db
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
    .groupBy(projects.id, projects.name)
  const sales = await saleTiles(ctx, input, today)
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
  }
}

/** The day `activated_at` fell on in Lagos, for "this month" and "this year". */
const activatedOn = sql`(${subscriptions.activatedAt} at time zone 'Africa/Lagos')::date`

/**
 * Tiles 1 and 3 and the MD's *Sales booked* (plan §7): activations this month and this year at
 * contract prices in naira, and offers waiting, split by the deposit (payments' read model).
 * Same filters as the units: the member's companies and projects, then ?entity= and ?project=.
 */
async function saleTiles(ctx: Ctx, input: z.output<typeof salesHomeInput>, today: string) {
  const where = and(
    subscriptionScope(ctx),
    input.entityId ? eq(subscriptions.entityId, input.entityId) : undefined,
    input.projectId ? eq(subscriptions.projectId, input.projectId) : undefined,
  )
  const monthStart = `${today.slice(0, 8)}01`
  const yearStart = `${today.slice(0, 4)}-01-01`
  const sold = sql`${subscriptions.status} in ('active', 'completed')`
  const [[totals], offered] = await runQueries(ctx.db, [
    () =>
      ctx.db
        .select({
          monthCount: sql<number>`(count(*) filter (where ${sold} and ${activatedOn} >= ${monthStart}::date))::int`,
          monthValue: sql<string>`coalesce(sum(${subscriptions.contractPriceNgn}) filter (where ${sold} and ${activatedOn} >= ${monthStart}::date), 0)::numeric(20,2)::text`,
          yearValue: sql<string>`coalesce(sum(${subscriptions.contractPriceNgn}) filter (where ${sold} and ${activatedOn} >= ${yearStart}::date), 0)::numeric(20,2)::text`,
        })
        .from(subscriptions)
        .where(where),
    () =>
      ctx.db
        .select({ id: subscriptions.id, currency: subscriptions.currency })
        .from(subscriptions)
        .where(and(where, eq(subscriptions.status, 'offered'))),
  ])
  const money = await subscriptionMoney(ctx.db, ctx.organizationId, offered, today)
  const forKyc = offered.filter((o) => money.get(o.id)?.depositPaid).length
  return {
    soldThisMonth: { count: totals?.monthCount ?? 0, value: totals?.monthValue ?? '0.00' },
    offersWaiting: { count: offered.length, forDeposit: offered.length - forKyc, forKyc },
    booked: { valueThisYear: totals?.yearValue ?? '0.00' },
  }
}
