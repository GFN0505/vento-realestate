import { hasPermission, type SalesHome, type salesHomeInput, subscriptionRef } from '@vento/shared'
import { and, asc, eq, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import { contacts, projects, subscriptions, units } from '@/db/schema'
import { subscriptionMoney } from '@/modules/payments/seam'
import { type SourceOfFundsAt, sourceOfFundsAt } from '../kyc-sql'
import { salesRules } from '../sales-settings.service'
import { subscriptionScope } from '../subscription-access'
import { allocationReadySql } from './ready'

// Home's Sales queue, item 6 (slice 6 plan §5): sales ready for allocation in scope, oldest
// activation first, five shown with a window count for "Show all". Only for Sales edit (who can
// act on it). The money read runs for the five shown only.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member'>

export const ALLOCATION_QUEUE = 5

export async function allocationQueue(
  ctx: Ctx,
  input: z.output<typeof salesHomeInput>,
  today: string,
): Promise<Pick<SalesHome['queue'], 'allocations' | 'allocationsMore'>> {
  if (!hasPermission(ctx.member.permissions, 'sales', 'edit')) {
    return { allocations: [], allocationsMore: 0 }
  }
  // One after the other: ctx.db may be a transaction (one connection).
  const { allocationThresholdPercent } = await salesRules(ctx.db, ctx.organizationId)
  const sof = await sourceOfFundsAt(ctx.db, today)
  const rows = await allocationQueueQuery(ctx, input, allocationThresholdPercent, sof, today)
  const money = await subscriptionMoney(ctx.db, ctx.organizationId, rows, today)
  return {
    allocations: rows.map((r) => ({
      subscriptionId: r.id,
      number: subscriptionRef(r.number),
      unitNumber: r.unitNumber,
      projectName: r.projectName,
      buyerName: r.buyerName,
      percentPaid: money.get(r.id)?.clearedPercentPaid ?? 0,
    })),
    allocationsMore: Math.max(0, (rows[0]?.total ?? 0) - ALLOCATION_QUEUE),
  }
}

/** The queue's one query (exported for the perf test's plan). */
export function allocationQueueQuery(
  ctx: Ctx,
  input: z.output<typeof salesHomeInput>,
  thresholdPercent: number,
  sof: SourceOfFundsAt,
  today: string,
) {
  return ctx.db
    .select({
      id: subscriptions.id,
      number: subscriptions.number,
      currency: subscriptions.currency,
      unitNumber: units.number,
      projectName: projects.name,
      buyerName: contacts.name,
      total: sql<number>`(count(*) over ())::int`,
    })
    .from(subscriptions)
    .innerJoin(
      units,
      and(
        eq(units.organizationId, subscriptions.organizationId),
        eq(units.id, subscriptions.unitId),
      ),
    )
    .innerJoin(
      projects,
      and(
        eq(projects.organizationId, subscriptions.organizationId),
        eq(projects.id, subscriptions.projectId),
      ),
    )
    .innerJoin(
      contacts,
      and(
        eq(contacts.organizationId, subscriptions.organizationId),
        eq(contacts.id, subscriptions.contactId),
      ),
    )
    .where(
      and(
        subscriptionScope(ctx),
        input.entityId ? eq(subscriptions.entityId, input.entityId) : undefined,
        input.projectId ? eq(subscriptions.projectId, input.projectId) : undefined,
        allocationReadySql(today, thresholdPercent, sof),
      ),
    )
    .orderBy(asc(subscriptions.activatedAt), asc(subscriptions.number))
    .limit(ALLOCATION_QUEUE)
}
