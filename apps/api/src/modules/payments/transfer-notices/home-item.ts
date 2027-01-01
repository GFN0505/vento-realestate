import {
  hasPermission,
  MAX_WAITING_IN_ALL,
  MAX_WAITING_NOTICES,
  NOTICE_STALE_DAYS,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { noticeScopeSql } from './scope'

// Finance home's queue item (plan §4 "Telling Finance"): "2 transfers to check", and how many
// have waited over 3 days (B4 draws those amber), and how many sales have reached the cap (their
// buyer can tell us no more until Finance checks). As Unmatched money in's item: Finance view with
// `finance.payment_page`, over the member's companies and the location filter's company; a member
// limited to projects, or a project filter, leaves it out. Absent when none wait.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'features'>

export const transfersHomeAvailable = (ctx: Pick<Ctx, 'features' | 'member'>): boolean =>
  ctx.features.has('finance.payment_page') &&
  hasPermission(ctx.member.permissions, 'finance', 'view') &&
  ctx.member.projectIds === null

export async function transfersHome(
  ctx: Ctx,
  input: { entityId?: string },
): Promise<{ count: number; stale: number; full: number } | null> {
  const scope = noticeScopeSql(ctx.member)
  if (scope === null) return null
  const only = input.entityId ? sql`and u.entity_id = ${input.entityId}` : sql``
  const old = sql`u.created_at < now() - make_interval(days => ${NOTICE_STALE_DAYS})`
  const r = await ctx.db.execute<{ n: number; stale: number; full: number }>(sql`
    with sales as (
      select u.subscription_id, count(*)::int as n, count(*) filter (where ${old})::int as stale
      from transfer_notices u
      where u.organization_id = ${ctx.organizationId} and u.status = 'waiting' ${scope} ${only}
      group by u.subscription_id)
    select coalesce(sum(n), 0)::int as n, coalesce(sum(stale), 0)::int as stale,
      count(*) filter (where n - stale >= ${MAX_WAITING_NOTICES} or n >= ${MAX_WAITING_IN_ALL})::int as full
    from sales`)
  const row = r.rows[0]
  if (!row || row.n === 0) return null
  return { count: row.n, stale: row.stale, full: row.full }
}
