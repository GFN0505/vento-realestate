import {
  changePercent,
  Decimal,
  displayMoney,
  displayQuantity,
  OPEN_PROJECT_STATUSES,
  RATE_HISTORY_MONTHS,
  RATE_HISTORY_POINTS,
  type RateSource,
  toMoneyString,
} from '@vento/shared'
import { and, asc, desc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { runQueries } from '@/db/run-queries'
import { boqItems, materialRates, type materials, projects } from '@/db/schema'
import { projectScope } from './project-access'

// The material library's reads, batched by material ids (plan §8: three queries a page, never
// one per material). Figures from projects (BoQ rate, effect) come only from open projects in the
// viewer's scope (spec *Project access limit*): Halima sees the cement price, and its effect only
// on her own project.

type ScopeCtx = Pick<ServiceContext, 'organizationId' | 'member'>

export type Latest = {
  rate: string
  rateOn: string
  source: RateSource
  supplierName: string | null
}

/** Each material's latest rate: the newest non-withdrawn by date, then entry (one DISTINCT ON). */
export async function latestRates(
  db: DbOrTx,
  organizationId: string,
  materialIds: readonly string[],
): Promise<Map<string, Latest>> {
  if (materialIds.length === 0) return new Map()
  const rows = await db
    .selectDistinctOn([materialRates.materialId], {
      materialId: materialRates.materialId,
      rate: materialRates.rate,
      rateOn: materialRates.rateOn,
      source: materialRates.source,
      supplierName: materialRates.supplierName,
    })
    .from(materialRates)
    .where(
      and(
        eq(materialRates.organizationId, organizationId),
        inArray(materialRates.materialId, [...new Set(materialIds)]),
        isNull(materialRates.withdrawnAt),
      ),
    )
    .orderBy(
      materialRates.materialId,
      desc(materialRates.rateOn),
      desc(materialRates.createdAt),
      // UUID v7 grows with entry: the last of a batch saved together.
      desc(materialRates.id),
    )
  return new Map(rows.map(({ materialId, ...latest }) => [materialId, latest]))
}

/** The 6-month line: each material's newest 12 live rates since then, oldest first. */
async function rateHistory(
  db: DbOrTx,
  organizationId: string,
  materialIds: readonly string[],
  today: string,
): Promise<Map<string, { on: string; rate: string }[]>> {
  const ranked = db
    .select({
      materialId: materialRates.materialId,
      on: materialRates.rateOn,
      rate: materialRates.rate,
      createdAt: materialRates.createdAt,
      id: materialRates.id,
      n: sql<number>`row_number() over (partition by ${materialRates.materialId}
        order by ${materialRates.rateOn} desc, ${materialRates.createdAt} desc,
          ${materialRates.id} desc)`.as('n'),
    })
    .from(materialRates)
    .where(
      and(
        eq(materialRates.organizationId, organizationId),
        inArray(materialRates.materialId, [...materialIds]),
        isNull(materialRates.withdrawnAt),
        gte(
          materialRates.rateOn,
          sql`(${today}::date - ${`${RATE_HISTORY_MONTHS} months`}::interval)::date`,
        ),
      ),
    )
    .as('ranked')
  const rows = await db
    .select({ materialId: ranked.materialId, on: ranked.on, rate: ranked.rate })
    .from(ranked)
    .where(lte(ranked.n, RATE_HISTORY_POINTS))
    .orderBy(ranked.materialId, asc(ranked.on), asc(ranked.createdAt), asc(ranked.id))
  const out = new Map<string, { on: string; rate: string }[]>()
  for (const r of rows) out.set(r.materialId, [...(out.get(r.materialId) ?? []), r])
  return out
}

const inScopeOpen = (ctx: ScopeCtx) =>
  and(
    projectScope(ctx),
    isNull(projects.archivedAt),
    inArray(projects.status, [...OPEN_PROJECT_STATUSES]),
  )

const itemProjectJoin = and(
  eq(projects.organizationId, boqItems.organizationId),
  eq(projects.id, boqItems.projectId),
)

/** Quantity-weighted average rate of the linked items on open projects in the viewer's scope. */
async function boqRates(
  db: DbOrTx,
  ctx: ScopeCtx,
  materialIds: readonly string[],
): Promise<Map<string, string>> {
  const rows = await db
    .select({
      materialId: sql<string>`${boqItems.materialId}`,
      rate: sql<string>`(sum(${boqItems.rate} * ${boqItems.quantity}) / sum(${boqItems.quantity}))::text`,
    })
    .from(boqItems)
    .innerJoin(projects, itemProjectJoin)
    .where(and(inScopeOpen(ctx), inArray(boqItems.materialId, [...materialIds])))
    .groupBy(boqItems.materialId)
  return new Map(rows.map((r) => [r.materialId, toMoneyString(r.rate)]))
}

export type MaterialBase = {
  id: string
  name: string
  unit: string
  group: (typeof materials.$inferSelect)['group']
  archivedAt: Date | null
}

/** The rates page's rows for these materials: latest, BoQ rate, change and the 6-month line. */
export async function materialRows(
  db: DbOrTx,
  ctx: ScopeCtx,
  rows: readonly MaterialBase[],
  today: string,
) {
  const ids = rows.map((r) => r.id)
  if (ids.length === 0) return []
  const [latest, history, boq] = await runQueries(db, [
    () => latestRates(db, ctx.organizationId, ids),
    () => rateHistory(db, ctx.organizationId, ids, today),
    () => boqRates(db, ctx, ids),
  ])
  return rows.map((m) => {
    const l = latest.get(m.id) ?? null
    const boqRate = boq.get(m.id) ?? null
    return {
      id: m.id,
      name: m.name,
      unit: m.unit,
      group: m.group,
      latest: l,
      boqRate,
      vsBoqPercent: l ? changePercent(l.rate, boqRate) : null,
      history: history.get(m.id) ?? [],
      archivedAt: m.archivedAt?.toISOString() ?? null,
    }
  })
}

/**
 * The material's effect on open projects in scope: quantity and BoQ amount linked, and the
 * difference at its latest rate (Σ (latest − rate) × quantity, as the BoQ's own line).
 */
export async function materialEffect(
  db: DbOrTx,
  ctx: ScopeCtx,
  materialId: string,
  latestRate: string | null,
) {
  const rows = await db
    .select({
      projectId: projects.id,
      projectName: projects.name,
      // Unbounded sums: two linked items can pass numeric(14, 3) between them.
      quantity: sql<string>`sum(${boqItems.quantity})::text`,
      boqAmount: sql<string>`sum(${boqItems.amount})::text`,
      difference: sql<string | null>`case when ${latestRate}::numeric is null then null
        else sum((${latestRate}::numeric - ${boqItems.rate}) * ${boqItems.quantity})::text end`,
    })
    .from(boqItems)
    .innerJoin(projects, itemProjectJoin)
    .where(and(inScopeOpen(ctx), eq(boqItems.materialId, materialId)))
    .groupBy(projects.id, projects.name)
    .orderBy(asc(sql`lower(${projects.name})`), asc(projects.id))
  return rows.map((r) => {
    // Display figures, never capped: a ₦9.8bn quote on 18,400 bags is a fact to show, not refuse.
    const difference = r.difference === null ? null : displayMoney(r.difference)
    return {
      projectId: r.projectId,
      projectName: r.projectName,
      quantity: displayQuantity(r.quantity),
      boqAmount: displayMoney(r.boqAmount),
      atTodayRates:
        difference === null ? null : displayMoney(new Decimal(r.boqAmount).plus(difference)),
      difference,
    }
  })
}
