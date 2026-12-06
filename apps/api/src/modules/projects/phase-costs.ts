import type { CostsFrom } from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { qualified } from '@/db/qualified'
import { projects } from '@/db/schema'

// The costs seam (decision 0034, plan §5 *The costs seam*): committed and actual per phase are
// read here and nowhere else, in SQL and never stored. Committed is what approved and partly
// received POs still expect: round((quantity − accepted) × rate, 2) per line, before VAT. Actual
// is goods received at PO rates. Goods received arrive in PR 6, so until then nothing is accepted
// (committed is each open line's amount) and actual is ₦0; PR 6 adds the receipts join below.
// Cancelled and draft POs never count. Lines count towards their own phase. Finance later adds
// costs billed without a PO.

export type PhaseCost = { committed: string; actual: string }

export const NO_COST: PhaseCost = { committed: '0.00', actual: '0.00' }

type CostsCtx = Pick<ServiceContext, 'organizationId' | 'features'>

/** Purchasing feeds the numbers only where the organization has it (plan §6 *Flag behaviour*). */
const purchasing = (ctx: Pick<ServiceContext, 'features'>) =>
  ctx.features.has('projects.procurement')

/** Where the numbers come from: the screens word their empty line from it. */
export function costsSource(ctx: Pick<ServiceContext, 'features'>): CostsFrom {
  return purchasing(ctx) ? 'purchasing' : 'none'
}

/**
 * Committed and actual by phase id for these projects; a phase missing from the map is ₦0. One
 * grouped read on purchase_order_lines (organization_id, project_id, phase_id).
 */
export async function phaseCosts(
  db: DbOrTx,
  ctx: CostsCtx,
  projectIds: readonly string[],
): Promise<Map<string, PhaseCost>> {
  if (!purchasing(ctx) || projectIds.length === 0) return new Map()
  const ids = sql.join(
    projectIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  )
  const { rows } = await db.execute<{ phase_id: string; committed: string; actual: string }>(sql`
    select l.phase_id,
      coalesce(sum(round(l.quantity * l.rate, 2))
        filter (where po.status in ('approved', 'partially_received')), 0)::numeric(14, 2)::text
        as committed,
      '0.00' as actual
    from purchase_order_lines l
    join purchase_orders po on po.organization_id = l.organization_id
      and po.id = l.purchase_order_id
    where l.organization_id = ${ctx.organizationId} and l.project_id in (${ids})
      and po.status in ('approved', 'partially_received', 'received', 'closed')
    group by l.phase_id`)
  return new Map(rows.map((r) => [r.phase_id, { committed: r.committed, actual: r.actual }]))
}

/**
 * A project's spending (committed + actual, the same sums as phaseCosts) as a correlated
 * sub-select on `projects`, for Home's *Budget variance* ordering. ₦0 without purchasing.
 */
export function projectSpentSql(ctx: CostsCtx): SQL<string> {
  if (!purchasing(ctx)) return sql<string>`0::numeric(14, 2)`
  return sql<string>`(select coalesce(sum(round(l.quantity * l.rate, 2)), 0)::numeric(14, 2)
    from purchase_order_lines l
    join purchase_orders po on po.organization_id = l.organization_id
      and po.id = l.purchase_order_id
    where l.organization_id = ${qualified(projects.organizationId)}
      and l.project_id = ${qualified(projects.id)}
      and po.status in ('approved', 'partially_received'))`
}
