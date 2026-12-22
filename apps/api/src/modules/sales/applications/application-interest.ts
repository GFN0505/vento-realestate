import type { ApplicationInterest } from '@vento/shared'
import { and, eq, type SQL, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { qualified } from '@/db/qualified'
import { paymentPlanTemplates, projects, units, unitTypes } from '@/db/schema'
import { offeredPlansReadOnly } from '@/modules/payments/seam'
import { unitCurrentListSql, unitLandBlockedSql, unitPriceOnSql } from '../price-sql'

// What a link names or an applicant chose (plan §2): a unit or a home type of the project, and a
// plan. Sellable is the price sheet's rule (decision 0044): available, live, priced on the current
// list, not on blocked land, and with Land on, in a project with a linked parcel; a type is
// sellable while one of its units is. Nothing here reserves a unit or reads more than the price
// exists.

export type InterestChoice = {
  unitId: string | null
  unitTypeId: string | null
  planTemplateId: string | null
}

/** Sellable, correlated on `units` (the price sheet's rule, decision 0044). */
export function unitSellableSql(today: string, landOn: boolean): SQL<boolean> {
  // Always "units"."…": inside a subquery an unqualified name would read the subquery's row.
  const parcel = landOn
    ? sql`and exists (select 1 from project_parcels pp
        where pp.organization_id = ${qualified(units.organizationId)}
          and pp.project_id = ${qualified(units.projectId)})`
    : sql``
  return sql<boolean>`(${qualified(units.status)} = 'available'
    and ${qualified(units.archivedAt)} is null
    and ${unitPriceOnSql(unitCurrentListSql(today))} is not null
    and not ${unitLandBlockedSql} ${parcel})`
}

/** The project and its company are live: an archived one sells nothing. */
async function projectLive(db: DbOrTx, organizationId: string, projectId: string) {
  const [row] = await db
    .select({
      live: sql<boolean>`${qualified(projects.archivedAt)} is null and exists (select 1
        from entities e where e.organization_id = ${qualified(projects.organizationId)}
          and e.id = ${qualified(projects.entityId)} and e.status <> 'archived')`,
    })
    .from(projects)
    .where(and(eq(projects.organizationId, organizationId), eq(projects.id, projectId)))
  return row?.live ?? false
}

/**
 * The interest's facts on `projectId` as of `today`, or null when nothing is named. A unit or type
 * of another project (or organization) reads as missing: `unit` / `unitType` null with `missing`.
 * A plan that exists but isn't offered on this project keeps its name (an old link still names
 * it) with `planOffered` false.
 */
export async function interestFacts(
  db: DbOrTx,
  organizationId: string,
  projectId: string,
  choice: InterestChoice,
  at: { today: string; landOn: boolean },
): Promise<(ApplicationInterest & { missing: boolean; planOffered: boolean }) | null> {
  if (!choice.unitId && !choice.unitTypeId && !choice.planTemplateId) return null
  const live = await projectLive(db, organizationId, projectId)
  const sellable = unitSellableSql(at.today, at.landOn)
  let unit: ApplicationInterest['unit'] = null
  let unitType: ApplicationInterest['unitType'] = null
  let unitSellable = true
  let missing = false
  if (choice.unitId) {
    const [u] = await db
      .select({ id: units.id, number: units.number, sellable })
      .from(units)
      .where(
        and(
          eq(units.organizationId, organizationId),
          eq(units.projectId, projectId),
          eq(units.id, choice.unitId),
        ),
      )
    unit = u ? { id: u.id, number: u.number } : null
    unitSellable = Boolean(u?.sellable)
    missing ||= !u
  } else if (choice.unitTypeId) {
    const [t] = await db
      .select({
        id: unitTypes.id,
        name: unitTypes.name,
        sellable: sql<boolean>`exists (select 1 from units
          where ${qualified(units.organizationId)} = ${qualified(unitTypes.organizationId)}
            and ${qualified(units.unitTypeId)} = ${qualified(unitTypes.id)} and ${sellable})`,
      })
      .from(unitTypes)
      .where(
        and(
          eq(unitTypes.organizationId, organizationId),
          eq(unitTypes.projectId, projectId),
          eq(unitTypes.id, choice.unitTypeId),
        ),
      )
    unitType = t ? { id: t.id, name: t.name } : null
    unitSellable = Boolean(t?.sellable)
    missing ||= !t
  }
  let plan: ApplicationInterest['plan'] = null
  let planOffered = true
  if (choice.planTemplateId) {
    const offered = await offeredPlansReadOnly(db, organizationId, projectId)
    const p = offered.find((o) => o.id === choice.planTemplateId)
    if (p) {
      plan = { id: p.id, name: p.name }
    } else {
      // Retired or not offered here any more: still named on what was sent, never sellable.
      const [named] = await db
        .select({ id: paymentPlanTemplates.id, name: paymentPlanTemplates.name })
        .from(paymentPlanTemplates)
        .where(
          and(
            eq(paymentPlanTemplates.organizationId, organizationId),
            eq(paymentPlanTemplates.id, choice.planTemplateId),
          ),
        )
      plan = named ?? null
      planOffered = false
      missing ||= !named
    }
  }
  const named = choice.unitId || choice.unitTypeId
  return {
    unit,
    unitType,
    plan,
    label: interestLabel(unit?.number ?? unitType?.name ?? null, plan?.name ?? null),
    sellable: live && planOffered && (named ? unitSellable : true),
    missing,
    planOffered,
  }
}

/** "A-14 · 24 months", "3-bed terrace", "24 months". */
export function interestLabel(what: string | null, plan: string | null): string {
  return [what, plan].filter((v): v is string => Boolean(v)).join(' · ')
}
