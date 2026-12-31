import { Decimal, hasPermission } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'

// Finance home's queue item (Finance slice 12 plan §5 "Home and the card", §6): "2 payments in
// Unmatched money in · ₦3,100,000.00", for Finance view with `finance.paystack`, over the
// member's companies and the location filter's company. Company money: a project filter, or a
// member limited to projects, leaves it out. Absent when the queue is empty.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'features'>

export const unmatchedHomeAvailable = (ctx: Pick<Ctx, 'features' | 'member'>): boolean =>
  ctx.features.has('finance.paystack') &&
  hasPermission(ctx.member.permissions, 'finance', 'view') &&
  ctx.member.projectIds === null

export async function unmatchedHome(
  ctx: Ctx,
  input: { entityId?: string },
): Promise<{ count: number; naira: string } | null> {
  const ids = ctx.member.entityIds
  if (ids !== null && ids.length === 0) return null
  const scope =
    ids === null
      ? sql``
      : sql`and entity_id in (${sql.join(
          ids.map((i) => sql`${i}::uuid`),
          sql`, `,
        )})`
  const only = input.entityId ? sql`and entity_id = ${input.entityId}` : sql``
  const result = await ctx.db.execute<{ n: number; naira: string }>(sql`
    select count(*)::int as n,
      coalesce(sum(amount) filter (where currency = 'NGN'), 0)::text as naira
    from unmatched_money
    where organization_id = ${ctx.organizationId} and status = 'open' ${scope} ${only}`)
  const r = result.rows[0]
  if (!r || r.n === 0) return null
  // A sum, not a stored amount: it may pass one column's limit, so no toMoneyString here.
  return { count: r.n, naira: new Decimal(r.naira).toFixed(2) }
}
