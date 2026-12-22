import {
  type BoqItemRow,
  type BoqSummary,
  changePercent,
  Decimal,
  displayMoney,
  inPhaseOrder,
  sumMoney,
} from '@vento/shared'
import { and, asc, eq, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { runQueries } from '@/db/run-queries'
import { boqItems, materials, projectAreas, projectPhases, projects } from '@/db/schema'
import { pendingChanges } from './boq-pending'
import { latestRates } from './materials-read'
import { orderedOnSql } from './received-sql'

// How the BoQ reads (plan §5, §8): one summary query grouped by phase, and a page's rows with
// their materials' latest rates in one DISTINCT ON query, never one per item.

type OrgCtx = Pick<ServiceContext, 'organizationId' | 'features'>
type ReadCtx = Pick<ServiceContext, 'organizationId' | 'member' | 'features'>

/**
 * Slice 4: what's still to buy of an item (`b`), for *At today's rates*: its quantity less what
 * issued POs ordered (closed ones count what was accepted), never below 0. The whole quantity
 * without purchasing.
 */
function unorderedSql(ctx: Pick<ServiceContext, 'features'>) {
  if (!ctx.features.has('projects.procurement')) return sql`b.quantity`
  return sql`greatest(b.quantity - coalesce((select sum(${orderedOnSql('pl', 'po')})
      from purchase_order_lines pl
      join purchase_orders po on po.organization_id = pl.organization_id
        and po.id = pl.purchase_order_id
      where pl.organization_id = b.organization_id and pl.boq_item_id = b.id), 0), 0)`
}

/** Goods accepted (not reversed) against each of these BoQ items, by item id. */
async function usedByItem(
  db: DbOrTx,
  org: string,
  itemIds: readonly string[],
): Promise<Map<string, string>> {
  if (itemIds.length === 0) return new Map()
  const ids = sql.join(
    itemIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  )
  const { rows } = await db.execute<{ boq_item_id: string; used: string }>(sql`
    select l.boq_item_id, sum(gl.quantity_accepted)::numeric(14, 3)::text as used
    from purchase_order_lines l
    join goods_receipt_lines gl on gl.organization_id = l.organization_id
      and gl.purchase_order_line_id = l.id
    join goods_receipts gr on gr.organization_id = gl.organization_id and gr.id = gl.receipt_id
    where l.organization_id = ${org} and l.boq_item_id in (${ids}) and gr.reversed_at is null
    group by l.boq_item_id`)
  return new Map(rows.map((r) => [r.boq_item_id, r.used]))
}

/** Used and "6.5": used as a % of the item's quantity, to 1 decimal. */
function usedOf(used: string, quantity: string): { quantity: string; percent: string } {
  const q = new Decimal(quantity)
  const percent = q.isZero() ? '0.0' : new Decimal(used).div(q).times(100).toFixed(1)
  return { quantity: new Decimal(used).toFixed(3), percent }
}

/**
 * The whole BoQ's facts: each present phase's budget, original, item count and *At today's
 * rates*, the totals, and the changes waiting for approval. Latest rates are read once per
 * material the project uses.
 */
export async function boqSummary(db: DbOrTx, ctx: ReadCtx, projectId: string): Promise<BoqSummary> {
  const org = ctx.organizationId
  const [phases, counts, [project], pending] = await runQueries(db, [
    () =>
      db
        .select({
          phaseId: projectPhases.id,
          phase: projectPhases.phase,
          budget: projectPhases.budget,
          originalBudget: projectPhases.originalBudget,
        })
        .from(projectPhases)
        .where(and(eq(projectPhases.organizationId, org), eq(projectPhases.projectId, projectId))),
    () =>
      db.execute<{ phase_id: string; items: number; today: string }>(sql`
        with used as (
          select distinct b.material_id from boq_items b
          where b.organization_id = ${org} and b.project_id = ${projectId}
            and b.material_id is not null
        ), latest as (
          select distinct on (r.material_id) r.material_id, r.rate
          from material_rates r
          where r.organization_id = ${org} and r.withdrawn_at is null
            and r.material_id in (select material_id from used)
          order by r.material_id, r.rate_on desc, r.created_at desc, r.id desc
        )
        select b.phase_id, count(*)::int as items,
          coalesce(sum((l.rate - b.rate) * ${unorderedSql(ctx)}), 0)::text as today
        from boq_items b
        left join latest l on l.material_id = b.material_id
        where b.organization_id = ${org} and b.project_id = ${projectId}
        group by b.phase_id`),
    () =>
      db
        .select({ baselinedAt: projects.budgetBaselinedAt })
        .from(projects)
        .where(and(eq(projects.organizationId, org), eq(projects.id, projectId))),
    () => pendingChanges(db, ctx, projectId),
  ])
  const byPhase = new Map(counts.rows.map((r) => [r.phase_id, r]))
  const baselined = Boolean(project?.baselinedAt)
  const rows = inPhaseOrder(phases).map((p) => {
    const c = byPhase.get(p.phaseId)
    return {
      phaseId: p.phaseId,
      phase: p.phase,
      budget: p.budget,
      originalBudget: baselined ? (p.originalBudget ?? '0.00') : null,
      itemCount: c?.items ?? 0,
      atTodayRates: displayMoney(c?.today ?? 0),
    }
  })
  // Rounded once over the whole BoQ, as atTodayRates() does, not as a sum of rounded phases.
  const today = counts.rows.reduce((a, r) => a.plus(r.today), new Decimal(0))
  return {
    total: sumMoney(rows.map((r) => r.budget)),
    originalTotal: baselined ? sumMoney(rows.map((r) => r.originalBudget ?? '0.00')) : null,
    baselinedAt: project?.baselinedAt?.toISOString() ?? null,
    atTodayRates: displayMoney(today),
    phases: rows,
    itemCount: rows.reduce((a, r) => a + r.itemCount, 0),
    pending: pending.pending,
    pendingTotal: pending.pendingTotal,
  }
}

export const itemColumns = {
  id: boqItems.id,
  phaseId: boqItems.phaseId,
  itemRef: boqItems.itemRef,
  section: boqItems.section,
  description: boqItems.description,
  specification: boqItems.specification,
  unit: boqItems.unit,
  quantity: boqItems.quantity,
  rate: boqItems.rate,
  amount: boqItems.amount,
  materialId: boqItems.materialId,
  materialName: materials.name,
  areaId: boqItems.areaId,
  areaName: projectAreas.name,
  importJobId: boqItems.importJobId,
  version: boqItems.version,
}

/** Items with their material's and area's names, in phase order and position. */
export function itemQuery(db: DbOrTx) {
  return db
    .select(itemColumns)
    .from(boqItems)
    .innerJoin(
      projectPhases,
      and(
        eq(projectPhases.organizationId, boqItems.organizationId),
        eq(projectPhases.id, boqItems.phaseId),
      ),
    )
    .leftJoin(
      materials,
      and(
        eq(materials.organizationId, boqItems.organizationId),
        eq(materials.id, boqItems.materialId),
      ),
    )
    .leftJoin(
      projectAreas,
      and(
        eq(projectAreas.organizationId, boqItems.organizationId),
        eq(projectAreas.id, boqItems.areaId),
      ),
    )
}

/** Catalog order (the enum's own order), then position, then id. */
export const itemOrder = [
  asc(projectPhases.phase),
  asc(boqItems.sortOrder),
  asc(boqItems.id),
] as const

type ItemRecord = Awaited<ReturnType<typeof itemQuery>>[number]

/** The rows as the BoQ tab shows them, with each linked material's latest rate. */
export async function toItemRows(
  db: DbOrTx,
  ctx: OrgCtx,
  rows: readonly ItemRecord[],
): Promise<BoqItemRow[]> {
  const purchasing = ctx.features.has('projects.procurement')
  const [latest, used] = await runQueries(db, [
    () =>
      latestRates(
        db,
        ctx.organizationId,
        rows.flatMap((r) => (r.materialId ? [r.materialId] : [])),
      ),
    () =>
      purchasing
        ? usedByItem(
            db,
            ctx.organizationId,
            rows.map((r) => r.id),
          )
        : Promise.resolve(new Map<string, string>()),
  ])
  return rows.map((r) => {
    const l = r.materialId ? latest.get(r.materialId) : undefined
    return {
      id: r.id,
      phaseId: r.phaseId,
      itemRef: r.itemRef,
      section: r.section,
      description: r.description,
      specification: r.specification,
      unit: r.unit,
      quantity: r.quantity,
      rate: r.rate,
      amount: r.amount,
      material:
        r.materialId && r.materialName
          ? {
              id: r.materialId,
              name: r.materialName,
              latest: l ? { rate: l.rate, rateOn: l.rateOn } : null,
              changePercent: l ? changePercent(l.rate, r.rate) : null,
            }
          : null,
      area: r.areaId && r.areaName ? { id: r.areaId, name: r.areaName } : null,
      importJobId: r.importJobId,
      // Slice 4: goods accepted against the item (not reversed); null without purchasing.
      used: purchasing ? usedOf(used.get(r.id) ?? '0.000', r.quantity) : null,
      version: r.version,
    }
  })
}

/** One item as the BoQ tab shows it (after a write). */
export async function itemRow(db: DbOrTx, ctx: OrgCtx, id: string): Promise<BoqItemRow> {
  const rows = await itemQuery(db).where(
    and(eq(boqItems.organizationId, ctx.organizationId), eq(boqItems.id, id)),
  )
  const [row] = await toItemRows(db, ctx, rows)
  if (!row) throw new Error('BoQ item missing after write')
  return row
}

/** Items per project (the 10,000 limit), under the project's lock. */
export async function itemCount(db: DbOrTx, ctx: OrgCtx, projectId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(boqItems)
    .where(and(eq(boqItems.organizationId, ctx.organizationId), eq(boqItems.projectId, projectId)))
  return row?.n ?? 0
}

/** The next position at the end of a phase. */
export async function nextSortOrder(
  db: DbOrTx,
  ctx: OrgCtx,
  projectId: string,
  phaseId: string,
): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`coalesce(max(${boqItems.sortOrder}), 0)::int` })
    .from(boqItems)
    .where(
      and(
        eq(boqItems.organizationId, ctx.organizationId),
        eq(boqItems.projectId, projectId),
        eq(boqItems.phaseId, phaseId),
      ),
    )
  return (row?.n ?? 0) + 1
}
