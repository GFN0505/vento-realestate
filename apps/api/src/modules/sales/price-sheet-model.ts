import {
  type CombinedLeftOutReason,
  type CombinedSheetModel,
  Decimal,
  ENCUMBRANCE_WORDS,
  type FinishState,
  lagosTodayIso,
  type PriceSheetCard,
  type PriceSheetCardType,
  type PriceSheetModel,
  type PriceSheetState,
  type PriceSheetView,
  planNamesLine,
} from '@vento/shared'
import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import {
  encumbrances,
  entities,
  organizations,
  parcels,
  priceLists,
  projectParcels,
  projects,
  units,
  unitTypes,
} from '@/db/schema'
import { brandFor, type ResolvedBrand } from '@/modules/branding/brand-for'
import { offeredPlansReadOnly } from '@/modules/payments/seam'
import { seesParcel } from '@/modules/projects/project-parcels-read'
import { currentListIdSql, unitLandBlockedSql, unitPriceOnSql } from './price-sql'

// The availability and price sheet's one read model (plan §2, decision 0044): the staff preview,
// the PDF, the public page and its PDF all render what this returns, and nothing else. Prices
// come only from the current approved list through the shared fragments (decision 0040). A unit
// is sellable when it's available, not archived, priced on the current list, not on blocked
// land and, with Land on, in a project with a linked parcel (DOMAIN "needs a parcel"), in a live
// project of an active company. The model carries no id, buyer, reservation,
// staff name or reason a unit is missing; the staff-only `leftOut` and `list` sit beside it.

/**
 * Who reads the sheet. `landOn`: the organization has Land, so a project with no linked parcel
 * sells nothing. `seesParcel`: a block's parcel may be named to this reader (staff panel only).
 */
export type SheetReader = { landOn: boolean; seesParcel: (entityId: string) => boolean }

/** A member: Land on for the organization, parcels named per Land view and company limit. */
export function staffReader(ctx: Pick<ServiceContext, 'features' | 'member'>): SheetReader {
  const landOn = ctx.features.has('land')
  return { landOn, seesParcel: (entityId) => landOn && seesParcel(ctx, entityId) }
}

/** The public page: the organization's Land availability, no parcel ever named. */
export const publicReader = (landOn: boolean): SheetReader => ({
  landOn,
  seesParcel: () => false,
})

export type PriceSheetFacts = {
  model: PriceSheetModel
  brand: ResolvedBrand
  entityId: string
  /** The project or its company is archived: the public link is dead. */
  archived: boolean
  /** Live units, for the staff panel ("18 of 60"). */
  total: number
  list: { id: string; name: string; since: string } | null
  leftOut: PriceSheetView['leftOut']
}

type ProjectFacts = {
  name: string
  state: string
  lga: string
  area: string | null
  archivedAt: Date | null
  entityId: string
  entityName: string
  entityArchived: boolean
  rcNumber: string | null
  organizationName: string
  hasParcel: boolean
}

async function projectFacts(
  db: DbOrTx,
  organizationId: string,
  projectId: string,
): Promise<ProjectFacts | null> {
  const [row] = await db
    .select({
      name: projects.name,
      state: projects.state,
      lga: projects.lga,
      area: projects.area,
      archivedAt: projects.archivedAt,
      entityId: projects.entityId,
      entityName: entities.name,
      entityArchived: sql<boolean>`${entities.status} = 'archived'`,
      rcNumber: entities.rcNumber,
      organizationName: organizations.name,
      // On project_parcels_project_parcel_unique.
      hasParcel: sql<boolean>`exists (select 1 from project_parcels pp
        where pp.organization_id = ${projects.organizationId} and pp.project_id = ${projects.id})`,
    })
    .from(projects)
    .innerJoin(
      entities,
      and(eq(entities.organizationId, projects.organizationId), eq(entities.id, projects.entityId)),
    )
    .innerJoin(organizations, eq(organizations.id, projects.organizationId))
    .where(and(eq(projects.organizationId, organizationId), eq(projects.id, projectId)))
  return row ?? null
}

/** "Lekki, Lagos": the area (or LGA) and the state. */
function locationOf(p: Pick<ProjectFacts, 'area' | 'lga' | 'state'>): string | null {
  const place = p.area?.trim() || p.lga.trim()
  const parts = [place, p.state.trim()].filter((v) => v !== '')
  return parts.length ? [...new Set(parts)].join(', ') : null
}

async function currentList(db: DbOrTx, organizationId: string, projectId: string, today: string) {
  const [row] = await db
    .select({ id: priceLists.id, name: priceLists.name, since: priceLists.effectiveFrom })
    .from(priceLists)
    .where(
      and(
        eq(priceLists.organizationId, organizationId),
        sql`${priceLists.id} = ${currentListIdSql(today, sql`${organizationId}::uuid`, sql`${projectId}::uuid`)}`,
      ),
    )
  return row ?? null
}

/**
 * What the sheet reads of a unit: never its number, size or block (owner, 8 Dec: buyers see
 * types and counts, the units page shows the units).
 */
type UnitFact = {
  status: string
  typeId: string
  typeName: string
  bedrooms: number | null
  finishState: FinishState | null
  price: string | null
  blocked: boolean
}

/** Every live unit of the project with its price on `listId` and whether its land is blocked. */
async function unitFacts(
  db: DbOrTx,
  organizationId: string,
  projectId: string,
  listId: string | null,
): Promise<UnitFact[]> {
  const listSql = listId === null ? sql`null::uuid` : sql`${listId}::uuid`
  return db
    .select({
      status: units.status,
      typeId: unitTypes.id,
      typeName: unitTypes.name,
      bedrooms: unitTypes.bedrooms,
      finishState: unitTypes.finishState,
      price: unitPriceOnSql(listSql),
      blocked: unitLandBlockedSql,
    })
    .from(units)
    .innerJoin(
      unitTypes,
      and(eq(unitTypes.organizationId, units.organizationId), eq(unitTypes.id, units.unitTypeId)),
    )
    .where(
      and(
        eq(units.organizationId, organizationId),
        eq(units.projectId, projectId),
        isNull(units.archivedAt),
      ),
    )
}

/** Staff only: the active blocks on the project's land ("the caveat on Plot 22"). */
async function blocksOn(db: DbOrTx, organizationId: string, projectId: string) {
  return db
    .select({ parcel: parcels.name, entityId: parcels.entityId, type: encumbrances.type })
    .from(projectParcels)
    .innerJoin(
      encumbrances,
      and(
        eq(encumbrances.organizationId, projectParcels.organizationId),
        eq(encumbrances.parcelId, projectParcels.parcelId),
      ),
    )
    .innerJoin(
      parcels,
      and(
        eq(parcels.organizationId, projectParcels.organizationId),
        eq(parcels.id, projectParcels.parcelId),
      ),
    )
    .where(
      and(
        eq(projectParcels.organizationId, organizationId),
        eq(projectParcels.projectId, projectId),
        eq(encumbrances.status, 'active'),
        eq(encumbrances.blocksSales, true),
      ),
    )
    .orderBy(asc(parcels.name))
}

/** Decimal strings compared exactly, never as floats. */
const compareMoney = (a: string, b: string): number => new Decimal(a).comparedTo(b)

const byBedroomsThenName = (
  a: { bedrooms: number | null; name: string },
  b: { bedrooms: number | null; name: string },
) =>
  (a.bedrooms ?? Number.MAX_SAFE_INTEGER) - (b.bedrooms ?? Number.MAX_SAFE_INTEGER) ||
  a.name.localeCompare(b.name, 'en')

/** Reserved, sold, allocated or handed over: what makes a type "Sold out" rather than absent. */
const TAKEN: ReadonlySet<string> = new Set(['reserved', 'subscribed', 'allocated', 'handed_over'])

/**
 * The card's rows (design §7.2), ordered as the unit tables: every type with a unit for sale or
 * taken. A type with units taken and none for sale is "Sold out", whatever holds back the rest;
 * a type whose units are all held back (not released, blocked land, no price) isn't shown, so
 * the sheet neither hints at a block nor calls unsold units sold. Its price spans its priced
 * units; a type with units for sale shows the range of those only, as its unit table does.
 */
function cardTypes(all: UnitFact[], sellable: ReadonlySet<UnitFact>): PriceSheetCardType[] {
  const byType = new Map<string, UnitFact[]>()
  for (const u of all) byType.set(u.typeId, [...(byType.get(u.typeId) ?? []), u])
  const shown = [...byType.values()].filter((list) =>
    list.some((u) => sellable.has(u) || TAKEN.has(u.status)),
  )
  const rows = shown.map((list) => {
    const first = list[0] as UnitFact
    const forSale = list.filter((u) => sellable.has(u))
    const priced = (forSale.length ? forSale : list).flatMap((u) =>
      u.price === null ? [] : [u.price],
    )
    priced.sort(compareMoney)
    return {
      name: first.typeName,
      bedrooms: first.bedrooms,
      finishState: first.finishState,
      minPrice: priced[0] ?? null,
      maxPrice: priced.at(-1) ?? null,
      available: forSale.length,
    }
  })
  // Bedrooms order the rows; the sheet doesn't print them.
  return rows.sort(byBedroomsThenName).map(({ bedrooms: _bedrooms, ...row }) => row)
}

function stateOf(list: unknown, sellable: number): PriceSheetState {
  if (!list) return 'no_list'
  return sellable === 0 ? 'none_available' : 'ready'
}

/** One project's part of a sheet: what both the single and the combined sheet draw. */
export type ProjectSheet = {
  id: string
  project: ProjectFacts
  archived: boolean
  needsParcel: boolean
  list: { id: string; name: string; since: string } | null
  all: UnitFact[]
  sellable: UnitFact[]
  card: PriceSheetCard
}

async function projectSheet(
  db: DbOrTx,
  organizationId: string,
  projectId: string,
  now: Date,
  reader: SheetReader,
): Promise<ProjectSheet | null> {
  const project = await projectFacts(db, organizationId, projectId)
  if (!project) return null
  const archived = project.archivedAt !== null || project.entityArchived
  const needsParcel = reader.landOn && !project.hasParcel
  const list = await currentList(db, organizationId, projectId, lagosTodayIso(now))
  const all = await unitFacts(db, organizationId, projectId, list?.id ?? null)
  const sellable =
    archived || needsParcel || list === null
      ? []
      : all.filter((u) => u.status === 'available' && u.price !== null && !u.blocked)
  // Plans only matter while something is for sale; their names are all the sheet prints.
  const plans =
    list && sellable.length ? await offeredPlansReadOnly(db, organizationId, projectId) : []
  return {
    id: projectId,
    project,
    archived,
    needsParcel,
    list,
    all,
    sellable,
    card: {
      name: project.name,
      location: locationOf(project),
      available: sellable.length,
      types: list ? cardTypes(all, new Set(sellable)) : [],
      plans: planNamesLine(
        plans.map((p) => ({
          name: p.name,
          depositPercent: p.depositMinPercent,
          months: p.maxMonths,
        })),
      ),
    },
  }
}

/**
 * Reads the sheet for a project of `organizationId` as at `now`, for `reader`. The caller has
 * checked the project is in scope (staff) or came from a live link's row (public); null when it
 * doesn't exist.
 */
export async function loadPriceSheet(
  db: DbOrTx,
  organizationId: string,
  projectId: string,
  now: Date,
  reader: SheetReader,
): Promise<PriceSheetFacts | null> {
  const sheet = await projectSheet(db, organizationId, projectId, now, reader)
  if (!sheet) return null
  const { project, list, all, sellable } = sheet
  const brand = await brandFor(db, organizationId, project.entityId)
  const available = all.filter((u) => u.status === 'available')
  const blockedCount = available.filter((u) => u.blocked).length
  const noPrice = available.filter((u) => !u.blocked && u.price === null).length
  const blocks = blockedCount > 0 ? await blocksOn(db, organizationId, projectId) : []
  const model: PriceSheetModel = {
    scope: 'project',
    state: stateOf(list, sellable.length),
    organizationName: project.organizationName,
    company: { name: project.entityName, rcNumber: project.rcNumber },
    asAt: now.toISOString(),
    card: sheet.card,
    contact: brand.contact,
  }
  return {
    model,
    brand,
    entityId: project.entityId,
    archived: sheet.archived,
    total: all.length,
    list,
    leftOut: {
      // One block makes every available unit unsellable (the block is the project's land), so
      // the count is given once, beside the blocks.
      blocked: blockedCount,
      blocks: blocks.map((b) => ({
        parcel: reader.seesParcel(b.entityId) ? b.parcel : null,
        what: ENCUMBRANCE_WORDS[b.type],
      })),
      needsParcel: sheet.needsParcel,
      noPrice,
    },
  }
}

export type CombinedSheetFacts = {
  model: CombinedSheetModel
  brand: ResolvedBrand
  included: { id: string; name: string; available: number }[]
  leftOut: { id: string; name: string; reason: CombinedLeftOutReason }[]
}

/**
 * The combined sheet (design §7.1) over `projects` of one live company, as at `now`: a card per
 * project with a current price list, by name; the rest are left out for the staff panel. The
 * caller has checked the company and every project are in the member's scope.
 */
export async function loadCombinedSheet(
  db: DbOrTx,
  organizationId: string,
  company: { id: string; name: string; rcNumber: string | null; organizationName: string },
  projects: readonly { id: string; name: string }[],
  now: Date,
  reader: SheetReader,
): Promise<CombinedSheetFacts> {
  const sheets: ProjectSheet[] = []
  // One project at a time: at most 50, each a handful of indexed reads, and a pool stays free.
  for (const p of projects) {
    const sheet = await projectSheet(db, organizationId, p.id, now, reader)
    if (sheet) sheets.push(sheet)
  }
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'en')
  // A project with nothing to sell is left out, as its own sheet has no PDF then: a block of
  // "Sold out" rows would misstate units held back by a caveat, and the sheet can't say why.
  const reasonOf = (s: ProjectSheet): CombinedLeftOutReason | null =>
    s.list === null || s.archived
      ? 'no_current_list'
      : s.sellable.length === 0
        ? 'none_available'
        : null
  const on = sheets.filter((s) => reasonOf(s) === null)
  on.sort((a, b) => byName(a.project, b.project))
  const brand = await brandFor(db, organizationId, company.id)
  return {
    model: {
      scope: 'combined',
      organizationName: company.organizationName,
      company: { name: company.name, rcNumber: company.rcNumber },
      asAt: now.toISOString(),
      cards: on.map((s) => s.card),
      contact: brand.contact,
    },
    brand,
    included: on.map((s) => ({ id: s.id, name: s.project.name, available: s.card.available })),
    leftOut: sheets
      .filter((s) => !on.includes(s))
      .sort((a, b) => byName(a.project, b.project))
      .map((s) => ({ id: s.id, name: s.project.name, reason: reasonOf(s) ?? 'no_current_list' })),
  }
}
