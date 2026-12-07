import { type SQL, sql } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import { qualified } from '@/db/qualified'
import { units } from '@/db/schema'

// The one place a list price is worked out in SQL (decision 0040). The current list is the
// project's approved list with the latest date on or before `today` (Lagos, passed in: the
// database runs in UTC, so never current_date). Its TS twin is `currentList` in
// @vento/shared; price-sql.test.ts keeps them equal. Schema-only imports: Projects and Land use
// it through project-units.ts without a cycle.

type Col = AnyPgColumn | SQL

// Always "units"."…": Drizzle leaves a single-table select's columns unqualified, and inside a
// correlated subquery an unqualified name would read the subquery's own row (db/qualified.ts).
const unit = {
  id: qualified(units.id),
  organizationId: qualified(units.organizationId),
  projectId: qualified(units.projectId),
  unitTypeId: qualified(units.unitTypeId),
  status: qualified(units.status),
}

/**
 * The id of a project's current list, or null. Served by price_lists_approved_date_unique
 * (organization_id, project_id, effective_from where approved): one backward index step.
 */
export function currentListIdSql(today: string, organizationId: Col, projectId: Col): SQL {
  return sql`(select cl.id from price_lists cl
    where cl.organization_id = ${organizationId} and cl.project_id = ${projectId}
      and cl.status = 'approved' and cl.effective_from <= ${today}::date
    order by cl.effective_from desc, cl.id desc limit 1)`
}

/** The current list of the unit's project, correlated on `units`. */
export function unitCurrentListSql(today: string): SQL {
  return currentListIdSql(today, unit.organizationId, unit.projectId)
}

/**
 * A unit's price on the list `listId`: its own price, else its type's, else null. Correlated on
 * `units`; each lookup is one probe of the list's partial unique indexes.
 */
export function unitPriceOnSql(listId: SQL): SQL<string | null> {
  return sql<string | null>`coalesce(
    (select pp.price::text from price_list_prices pp
      where pp.price_list_id = ${listId} and pp.unit_id = ${unit.id}),
    (select pp.price::text from price_list_prices pp
      where pp.price_list_id = ${listId} and pp.unit_type_id = ${unit.unitTypeId}))`
}

/** Where that price came from: 'unit', 'type' or null. */
export function unitPriceSourceSql(listId: SQL): SQL<'unit' | 'type' | null> {
  return sql<'unit' | 'type' | null>`case
    when exists (select 1 from price_list_prices pp
      where pp.price_list_id = ${listId} and pp.unit_id = ${unit.id}) then 'unit'
    when exists (select 1 from price_list_prices pp
      where pp.price_list_id = ${listId} and pp.unit_type_id = ${unit.unitTypeId}) then 'type'
    end`
}

/** A unit's list price on its project's current list (the grid, lists, Home). */
export function listPriceColumns(today: string, listId: SQL = unitCurrentListSql(today)) {
  return {
    listPrice: unitPriceOnSql(listId),
    priceSource: unitPriceSourceSql(listId),
  }
}

/**
 * "This unit's land is blocked" (decision 0027), correlated on `units`: any parcel linked to its
 * project has an active encumbrance that blocks sales. On project_parcels_project_parcel_unique
 * and encumbrances_blocking_idx; nothing about a block is stored in a Sales table.
 */
export const unitLandBlockedSql: SQL<boolean> = sql<boolean>`exists (
  select 1 from project_parcels lp
  join encumbrances le on le.organization_id = lp.organization_id and le.parcel_id = lp.parcel_id
  where lp.organization_id = ${unit.organizationId} and lp.project_id = ${unit.projectId}
    and le.status = 'active' and le.blocks_sales)`

/** Blocked as a tile reads it: available, on blocked land. */
export const unitBlockedSql: SQL<boolean> = sql<boolean>`(${unit.status} = 'available' and ${unitLandBlockedSql})`
