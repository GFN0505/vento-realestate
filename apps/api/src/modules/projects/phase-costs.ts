import type { CostsFrom } from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { qualified } from '@/db/qualified'
import { projects } from '@/db/schema'

// The costs seam (decision 0034, plan §5 *The costs seam*): committed and actual per phase are
// read here and nowhere else, in SQL and never stored. Committed is what approved and partly
// received POs still expect: round((quantity − accepted) × rate, 2) per line, before VAT, where
// accepted counts receipts not reversed. Actual is the value of goods received (not reversed) at
// PO rates, each receipt rounded to the kobo, so a receipt moves about the same amount from
// committed to actual in its own transaction: the line's receipts can differ from its amount by a
// few kobo (Finance billing settles that, plan §15).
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
    with received as (
      select grl.purchase_order_line_id as line_id,
        sum(grl.quantity_accepted) as qty, sum(grl.value) as value
      from goods_receipt_lines grl
      join goods_receipts gr on gr.organization_id = grl.organization_id
        and gr.id = grl.receipt_id
      where grl.organization_id = ${ctx.organizationId} and gr.reversed_at is null
        and gr.project_id in (${ids})
      group by 1)
    select l.phase_id,
      coalesce(sum(round((l.quantity - coalesce(r.qty, 0)) * l.rate, 2))
        filter (where po.status in ('approved', 'partially_received')), 0)::numeric(14, 2)::text
        as committed,
      coalesce(sum(r.value), 0)::numeric(14, 2)::text as actual
    from purchase_order_lines l
    join purchase_orders po on po.organization_id = l.organization_id
      and po.id = l.purchase_order_id
    left join received r on r.line_id = l.id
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
  return sql<string>`(select coalesce(sum(
        case when po.status in ('approved', 'partially_received')
          then round((l.quantity - coalesce(r.qty, 0)) * l.rate, 2) else 0 end
        + coalesce(r.value, 0)), 0)::numeric(14, 2)
    from purchase_order_lines l
    join purchase_orders po on po.organization_id = l.organization_id
      and po.id = l.purchase_order_id
    left join lateral (select sum(grl.quantity_accepted) as qty, sum(grl.value) as value
      from goods_receipt_lines grl
      join goods_receipts gr on gr.organization_id = grl.organization_id
        and gr.id = grl.receipt_id
      where grl.organization_id = l.organization_id and grl.purchase_order_line_id = l.id
        and gr.reversed_at is null) r on true
    where l.organization_id = ${qualified(projects.organizationId)}
      and l.project_id = ${qualified(projects.id)}
      and po.status in ('approved', 'partially_received', 'received', 'closed'))`
}
