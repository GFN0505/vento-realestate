import { SUBSCRIPTION_STATUSES, type SubscriptionStatus } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { subscriptions } from '@/db/schema'
import { subscriptionScope } from './subscription-access'

// A read seam for Ask (plan ask-brick-1 §7): the Subscriptions list's status chips as counts and
// booked value, without reading a buyer. The same scope and filters as `listSubscriptions`
// (the member's companies and projects, then ?entity= and ?project=), so each count is the
// chip's total on the page (parity test beside it). Ended is lapsed, cancelled and defaulted.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member'>

export type StatusCount = {
  status: SubscriptionStatus
  count: number
  /** Σ contract price in naira (each sale's own fixed rate), "0.00" with none. */
  valueNgn: string
}

export async function subscriptionStatusCounts(
  ctx: Ctx,
  f: { entityId?: string | undefined; projectId?: string | undefined },
): Promise<StatusCount[]> {
  const rows = await ctx.db
    .select({
      status: subscriptions.status,
      count: sql<number>`count(*)::int`,
      value: sql<string>`coalesce(sum(${subscriptions.contractPriceNgn}), 0)::numeric(20,2)::text`,
    })
    .from(subscriptions)
    .where(
      and(
        subscriptionScope(ctx),
        f.projectId ? eq(subscriptions.projectId, f.projectId) : undefined,
        f.entityId ? eq(subscriptions.entityId, f.entityId) : undefined,
      ),
    )
    .groupBy(subscriptions.status)
  const by = new Map(rows.map((r) => [r.status, r]))
  return SUBSCRIPTION_STATUSES.map((status) => {
    const r = by.get(status)
    return { status, count: r?.count ?? 0, valueNgn: r?.value ?? '0.00' }
  })
}
