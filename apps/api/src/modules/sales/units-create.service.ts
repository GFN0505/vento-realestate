import {
  Decimal,
  expandUnitRange,
  lagosTodayIso,
  MAX_UNITS_PER_RUN,
  type UnitRunPreview,
  unitNumberKey,
  type unitRunInput,
} from '@vento/shared'
import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { priceListPrices, units } from '@/db/schema'
import { badRequest, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { loadProject, type ProjectRecord, projectTarget } from '@/modules/projects/project-access'
import { ensureAreas, liveAreas, matchAreas } from './areas'
import { currentListIdSql } from './price-sql'
import { projectUnitTotals } from './project-units'
import { lockWritableProject, salesMetadata } from './sales-access'
import { insertTypes, takenTypeNames, typeNameTaken, typesOf } from './unit-types.service'

// Add units in bulk (plan §2, question 6): rows of From–To ranges with a block and a type (one of
// the project's, or a new one added inline). Preview writes nothing; bulkCreate writes the new
// types, any new blocks (a project change) and the units as `available` in one transaction under
// the project lock. A number that exists in the project (any case, archived ones included) is
// skipped and left as it was. No per-row price or status: prices come only from price lists.

type RunInput = z.output<typeof unitRunInput>

type PlannedUnit = {
  number: string
  key: string
  blockName: string | null
  /** An existing type's id, or a new type's key. */
  type: { id: string } | { newKey: string }
  typeName: string
  sizeSqm: string
}

type ExistingType = { id: string; name: string; sizeSqm: string }

function rangeError(reason: 'range_invalid' | 'too_many_units') {
  return reason === 'too_many_units'
    ? badRequest('too_many_units', `Add up to ${MAX_UNITS_PER_RUN} units at a time.`)
    : badRequest(
        'range_invalid',
        'From and To need the same start and a number at the end, like A-01 and A-20.',
      )
}

/**
 * Every unit the run names, in row order: ranges expanded, types and sizes resolved. Refuses a
 * bad range, more than 500 units, a number in two rows, and a type that isn't the project's.
 */
export function planRun(input: RunInput, types: readonly ExistingType[]): PlannedUnit[] {
  const byId = new Map(types.map((t) => [t.id, t]))
  const newTypes = new Map(input.newTypes.map((t) => [t.key, t]))
  const planned: PlannedUnit[] = []
  const seen = new Set<string>()
  for (const row of input.rows) {
    const range = expandUnitRange(row.from, row.to)
    if (!range.ok) throw rangeError(range.reason)
    const existing = row.typeId ? byId.get(row.typeId) : undefined
    const fresh = row.newTypeKey ? newTypes.get(row.newTypeKey) : undefined
    // A type id outside the project reads like any other id outside scope.
    if (row.typeId && !existing) throw notFound()
    const type = existing ?? fresh
    if (!type) throw notFound()
    for (const number of range.numbers) {
      const key = unitNumberKey(number)
      if (seen.has(key)) {
        throw badRequest('duplicate_in_run', `${number} is in two rows.`)
      }
      seen.add(key)
      planned.push({
        number,
        key,
        blockName: row.blockName ?? null,
        type: existing ? { id: existing.id } : { newKey: row.newTypeKey ?? '' },
        typeName: type.name,
        sizeSqm: row.sizeSqm ?? type.sizeSqm,
      })
      if (planned.length > MAX_UNITS_PER_RUN) throw rangeError('too_many_units')
    }
  }
  return planned
}

/** The numbers among `keys` the project already has (any case, archived included). */
async function existingNumbers(
  db: DbOrTx,
  organizationId: string,
  projectId: string,
  keys: readonly string[],
): Promise<Set<string>> {
  if (keys.length === 0) return new Set()
  const rows = await db
    .select({ key: sql<string>`lower(${units.number})` })
    .from(units)
    .where(
      and(
        eq(units.organizationId, organizationId),
        eq(units.projectId, projectId),
        inArray(sql`lower(${units.number})`, [...keys]),
      ),
    )
  return new Set(rows.map((r) => r.key))
}

/** Each type's price on the project's current list. */
async function currentTypePrices(
  db: DbOrTx,
  organizationId: string,
  projectId: string,
  today: string,
): Promise<Map<string, string>> {
  const rows = await db
    .select({ typeId: priceListPrices.unitTypeId, price: priceListPrices.price })
    .from(priceListPrices)
    .where(
      and(
        eq(priceListPrices.organizationId, organizationId),
        eq(
          priceListPrices.priceListId,
          currentListIdSql(today, sql`${organizationId}::uuid`, sql`${projectId}::uuid`),
        ),
        isNotNull(priceListPrices.unitTypeId),
      ),
    )
  return new Map(rows.flatMap((r) => (r.typeId ? [[r.typeId, r.price] as const] : [])))
}

async function assertNewTypeNamesFree(
  db: DbOrTx,
  organizationId: string,
  projectId: string,
  input: RunInput,
): Promise<void> {
  const [taken] = await takenTypeNames(
    db,
    organizationId,
    projectId,
    input.newTypes.map((t) => t.name),
  )
  if (taken) throw typeNameTaken(taken)
}

/** What a run would add, nothing written. */
export async function previewUnits(
  ctx: ServiceContext,
  input: RunInput,
  today: string = lagosTodayIso(),
): Promise<UnitRunPreview> {
  const p = await loadProject(ctx.db, ctx, input.projectId)
  const types = await typesOf(ctx.db, ctx.organizationId, p.id)
  const planned = planRun(input, types)
  await assertNewTypeNamesFree(ctx.db, ctx.organizationId, p.id, input)
  const [exists, prices, areas] = [
    await existingNumbers(
      ctx.db,
      ctx.organizationId,
      p.id,
      planned.map((u) => u.key),
    ),
    await currentTypePrices(ctx.db, ctx.organizationId, p.id, today),
    await liveAreas(ctx.db, ctx.organizationId, p.id),
  ]
  const fresh = planned.filter((u) => !exists.has(u.key))
  const blockNames = fresh.flatMap((u) => (u.blockName ? [u.blockName] : []))
  const priceOf = (u: PlannedUnit) => ('id' in u.type ? (prices.get(u.type.id) ?? null) : null)
  return {
    items: planned.map((u) => ({
      number: u.number,
      blockName: u.blockName,
      typeName: u.typeName,
      sizeSqm: u.sizeSqm,
      listPrice: priceOf(u),
      result: exists.has(u.key) ? ('exists' as const) : ('new' as const),
    })),
    newCount: fresh.length,
    existsCount: planned.length - fresh.length,
    totalSqm: fresh.reduce((sum, u) => sum.plus(u.sizeSqm), new Decimal(0)).toFixed(2),
    // A total, not a stored amount: it may pass numeric(14,2).
    totalValue: fresh.reduce((sum, u) => sum.plus(priceOf(u) ?? 0), new Decimal(0)).toFixed(2),
    newBlocks: matchAreas(areas, blockNames).missing,
  }
}

/** "Block A, Block B": the run's blocks, first spelling, in order. */
function distinctNames(names: readonly (string | null)[]): string[] {
  const out: string[] = []
  for (const n of names) {
    if (n && !out.some((o) => o.toLowerCase() === n.toLowerCase())) out.push(n)
  }
  return out
}

async function insertUnits(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: ProjectRecord,
  rows: readonly (Omit<PlannedUnit, 'type'> & { typeId: string; areaId: string | null })[],
): Promise<string[]> {
  if (rows.length === 0) return []
  // Under the project lock nothing else adds units here; the index still has the last word.
  const created = await tx
    .insert(units)
    .values(
      rows.map((u) => ({
        organizationId: ctx.organizationId,
        projectId: p.id,
        areaId: u.areaId,
        unitTypeId: u.typeId,
        number: u.number,
        sizeSqm: u.sizeSqm,
        createdByUserId: ctx.user.id,
      })),
    )
    .onConflictDoNothing()
    .returning({ number: units.number })
  return created.map((r) => r.number)
}

/**
 * Creates the run in one transaction: new types, new blocks and the units, `available`.
 * Audited once as `sales.units.created` with the count.
 */
export async function bulkCreateUnits(
  ctx: ServiceContext,
  input: RunInput,
): Promise<{ created: number; skipped: string[]; projectUnits: number }> {
  return ctx.db.transaction(async (tx) => {
    const p = await lockWritableProject(tx, ctx, input.projectId)
    const types = await typesOf(tx, ctx.organizationId, p.id)
    const planned = planRun(input, types)
    await assertNewTypeNamesFree(tx, ctx.organizationId, p.id, input)
    const exists = await existingNumbers(
      tx,
      ctx.organizationId,
      p.id,
      planned.map((u) => u.key),
    )
    const fresh = planned.filter((u) => !exists.has(u.key))
    // Only the new types a unit will use: a run whose numbers all exist adds no empty type.
    // Under the project lock nothing else adds units, so `fresh` is what gets created.
    const usedKeys = new Set(fresh.flatMap((u) => ('newKey' in u.type ? [u.type.newKey] : [])))
    const added = await insertTypes(
      tx,
      ctx,
      p,
      input.newTypes.filter((t) => usedKeys.has(t.key)),
    )
    const typeIdOfKey = new Map(
      input.newTypes.map((t) => [
        t.key,
        added.find((a) => a.name.toLowerCase() === t.name.toLowerCase())?.id ?? '',
      ]),
    )
    const blocks = distinctNames(fresh.map((u) => u.blockName))
    const areas = await ensureAreas(tx, ctx, p, blocks)
    const createdNumbers = await insertUnits(
      tx,
      ctx,
      p,
      fresh.map((u) => ({
        ...u,
        typeId: 'id' in u.type ? u.type.id : (typeIdOfKey.get(u.type.newKey) ?? ''),
        areaId: u.blockName ? (areas.get(u.blockName.toLowerCase())?.id ?? null) : null,
      })),
    )
    const createdKeys = new Set(createdNumbers.map(unitNumberKey))
    const created = planned.filter((u) => createdKeys.has(u.key))
    if (created.length > 0) {
      await recordAudit(tx, {
        organizationId: ctx.organizationId,
        action: 'sales.units.created',
        actor: actorOf(ctx),
        target: projectTarget(p),
        metadata: {
          ...salesMetadata(p),
          count: created.length,
          first: created[0]?.number,
          last: created[created.length - 1]?.number,
          blocks: distinctNames(created.map((u) => u.blockName)),
          typeNames: distinctNames(created.map((u) => u.typeName)),
        },
      })
    }
    const totals = await projectUnitTotals(tx, ctx.organizationId, p.id)
    return {
      created: created.length,
      skipped: planned.filter((u) => !createdKeys.has(u.key)).map((u) => u.number),
      projectUnits: totals.total,
    }
  })
}
