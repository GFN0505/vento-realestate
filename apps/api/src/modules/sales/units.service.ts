import {
  lagosTodayIso,
  normaliseUnitNumber,
  type SetReleasedOutput,
  type UnitDetail,
  type UnitRow,
  type updateUnitInput,
} from '@vento/shared'
import { and, eq, inArray, ne, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { projectAreas, projects, units, unitTypes } from '@/db/schema'
import { badRequest, conflict, isUniqueViolation, notFound } from '@/lib/errors'
import { formatNaira } from '@/lib/format'
import { recordAudit, recordAudits } from '@/modules/audit/audit.service'
import { type ProjectRecord, projectScope } from '@/modules/projects/project-access'
import { ensureAreas } from './areas'
import { currentListIdSql } from './price-sql'
import {
  assertFresh,
  hasSaleConflict,
  lockUnit,
  lockUnits,
  lockWritableProject,
  numberTakenConflict,
  projectIdOf,
  salesMetadata,
  type UnitRecord,
  unitProjectJoin,
  unitTarget,
} from './sales-access'
import { unitDetail, unitRowOf } from './units-read'

// Changing units (plan §2): edit, Release for sale / Hold back (Undo is the inverse call),
// archive and restore. Every write locks the project, then the unit(s). Slice 1 moves only
// available ⇄ not_released; a unit with a reservation or a sale is held, archived or re-numbered
// by nobody (has_sale). Notes always change.

type UpdateInput = z.output<typeof updateUnitInput>

const isUnsold = (u: Pick<UnitRecord, 'status'>) =>
  u.status === 'available' || u.status === 'not_released'

function unitArchivedConflict(number: string) {
  return conflict('unit_archived', `${number} is archived. Restore it to change it.`)
}

const scoped = (ctx: ServiceContext, id: string) =>
  and(eq(units.organizationId, ctx.organizationId), eq(units.id, id))

async function nameOf(
  tx: DbOrTx,
  table: typeof projectAreas | typeof unitTypes,
  organizationId: string,
  id: string | null,
): Promise<string | null> {
  if (!id) return null
  const [row] = await tx
    .select({ name: table.name })
    .from(table)
    .where(and(eq(table.organizationId, organizationId), eq(table.id, id)))
  return row?.name ?? null
}

/** Another unit of the project with this number (any case, archived included). */
async function numberTaken(
  tx: DbOrTx,
  ctx: ServiceContext,
  projectId: string,
  number: string,
  except: string,
): Promise<boolean> {
  const [row] = await tx
    .select({ id: units.id })
    .from(units)
    .where(
      and(
        eq(units.organizationId, ctx.organizationId),
        eq(units.projectId, projectId),
        eq(sql`lower(${units.number})`, number.toLowerCase()),
        ne(units.id, except),
      ),
    )
  return row !== undefined
}

type PriceMove = { before: string | null; after: string | null }

/**
 * The unit's list price now, and what it would be under `typeId`: its own price on the current
 * list wins either way, else the type's (decision 0040).
 */
async function listPriceMove(
  tx: DbOrTx,
  organizationId: string,
  projectId: string,
  u: Pick<UnitRecord, 'id' | 'unitTypeId'>,
  typeId: string,
  today: string,
): Promise<PriceMove> {
  const listId = currentListIdSql(today, sql`${organizationId}::uuid`, sql`${projectId}::uuid`)
  const { rows } = await tx.execute<{
    own: string | null
    was: string | null
    next: string | null
  }>(sql`
    select
      (select pp.price::text from price_list_prices pp
        where pp.price_list_id = ${listId} and pp.unit_id = ${u.id}) as own,
      (select pp.price::text from price_list_prices pp
        where pp.price_list_id = ${listId} and pp.unit_type_id = ${u.unitTypeId}) as was,
      (select pp.price::text from price_list_prices pp
        where pp.price_list_id = ${listId} and pp.unit_type_id = ${typeId}) as next`)
  const r = rows[0]
  return { before: r?.own ?? r?.was ?? null, after: r?.own ?? r?.next ?? null }
}

function typeChangesPrice(number: string, typeName: string, move: PriceMove) {
  const words = (v: string | null) => (v ? formatNaira(v) : 'no price')
  return conflict(
    'type_changes_price',
    `Making ${number} a ${typeName} would change its list price from ${words(move.before)} to ${words(move.after)}. Prices change only through a price list.`,
  )
}

type Fields = {
  number: string
  block: string | null
  type: string
  sizeSqm: string
  notes: string | null
}

/**
 * Edit unit: notes always; number, block, type and size only while unsold. The version must be
 * the one the sheet loaded (CONFLICT `stale` naming who). A new block name is created as an area
 * (a project change).
 */
export async function updateUnit(
  ctx: ServiceContext,
  input: UpdateInput,
  today: string = lagosTodayIso(),
): Promise<UnitDetail> {
  const projectId = await projectIdOf(ctx.db, ctx, units, input.id)
  return ctx.db.transaction(async (tx) => {
    const p = await lockWritableProject(tx, ctx, projectId)
    const u = await lockUnit(tx, ctx, p.id, input.id)
    if (u.archivedAt) throw unitArchivedConflict(u.number)
    await assertFresh(tx, ctx, u, input.expectedVersion, { type: 'unit', what: u.number })
    const typeName = await nameOf(tx, unitTypes, ctx.organizationId, u.unitTypeId)
    const was: Fields = {
      number: u.number,
      block: await nameOf(tx, projectAreas, ctx.organizationId, u.areaId),
      type: typeName ?? '',
      sizeSqm: u.sizeSqm,
      notes: u.notes,
    }
    const set: Partial<typeof units.$inferInsert> = {}
    const now: Fields = { ...was }
    let prices: PriceMove | null = null
    if (input.number !== undefined) {
      now.number = normaliseUnitNumber(input.number)
      set.number = now.number
    }
    if (input.typeId !== undefined && input.typeId !== u.unitTypeId) {
      const t = await nameOf(tx, unitTypes, ctx.organizationId, input.typeId)
      const [own] = await tx
        .select({ id: unitTypes.id })
        .from(unitTypes)
        .where(
          and(
            eq(unitTypes.organizationId, ctx.organizationId),
            eq(unitTypes.projectId, p.id),
            eq(unitTypes.id, input.typeId),
          ),
        )
      if (!own || !t) throw notFound()
      now.type = t
      set.unitTypeId = own.id
      prices = await listPriceMove(tx, ctx.organizationId, p.id, u, own.id, today)
      // Decision 0040: a list price changes only through an approved price list.
      if (prices.before !== prices.after) throw typeChangesPrice(u.number, t, prices)
    }
    if (input.sizeSqm !== undefined) {
      now.sizeSqm = input.sizeSqm
      set.sizeSqm = input.sizeSqm
    }
    if (input.notes !== undefined) {
      now.notes = input.notes ?? null
      set.notes = now.notes
    }
    if (input.blockName !== undefined) {
      const name = input.blockName?.trim() || null
      if (name?.toLowerCase() !== was.block?.toLowerCase()) {
        const areas = name ? await ensureAreas(tx, ctx, p, [name]) : null
        const area = name ? (areas?.get(name.toLowerCase()) ?? null) : null
        now.block = area?.name ?? null
        set.areaId = area?.id ?? null
      }
    }
    const changed = (Object.keys(now) as (keyof Fields)[]).filter((k) => was[k] !== now[k])
    if (changed.length === 0) return unitDetail({ ...ctx, db: tx }, u.id, today)
    if (!isUnsold(u) && changed.some((k) => k !== 'notes')) {
      throw hasSaleConflict(u.number, 'changed')
    }
    if (changed.includes('number') && (await numberTaken(tx, ctx, p.id, now.number, u.id))) {
      throw numberTakenConflict(now.number)
    }
    await tx
      .update(units)
      .set({ ...set, version: sql`${units.version} + 1` })
      .where(scoped(ctx, u.id))
      .catch((e: unknown) => {
        if (isUniqueViolation(e, 'units_project_number_unique'))
          throw numberTakenConflict(now.number)
        throw e
      })
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.unit.updated',
      actor: actorOf(ctx),
      target: unitTarget({ id: u.id, number: now.number }, p),
      before: {
        ...Object.fromEntries(changed.map((k) => [k, was[k]])),
        ...(prices && { listPrice: prices.before }),
      },
      after: {
        ...Object.fromEntries(changed.map((k) => [k, now[k]])),
        ...(prices && { listPrice: prices.after }),
      },
      metadata: { ...salesMetadata(p), unitId: u.id },
    })
    return unitDetail({ ...ctx, db: tx }, u.id, today)
  })
}

/** The one project the ids belong to, all in scope; else NOT_FOUND (nothing changes). */
async function projectOfUnits(ctx: ServiceContext, ids: readonly string[]): Promise<string> {
  const rows = await ctx.db
    .select({ id: units.id, projectId: units.projectId })
    .from(units)
    .innerJoin(projects, unitProjectJoin)
    .where(and(projectScope(ctx), inArray(units.id, [...ids])))
  if (rows.length !== ids.length) throw notFound()
  const projectIds = new Set(rows.map((r) => r.projectId))
  if (projectIds.size > 1) {
    throw badRequest('mixed_projects', 'Choose units of one project at a time.')
  }
  const [only] = projectIds
  if (!only) throw notFound()
  return only
}

/** Why a unit can't move this way, or null. */
function refusalOf(u: UnitRecord, released: boolean): string | null {
  if (u.archivedAt) return `${u.number} is archived.`
  if (isUnsold(u)) return null
  return released
    ? `${u.number} has a sale, so it's already out for sale.`
    : hasSaleConflict(u.number, 'held back').message
}

/**
 * Release for sale (not_released → available) or Hold back (available → not_released), units of
 * one project. Units already there are unchanged; units with a sale or archived are refused, with
 * the reason the toast lists. Undo is the inverse call on `changed`.
 */
export async function setReleased(
  ctx: ServiceContext,
  input: { ids: string[]; released: boolean },
): Promise<SetReleasedOutput> {
  const projectId = await projectOfUnits(ctx, input.ids)
  return ctx.db.transaction(async (tx) => {
    const p = await lockWritableProject(tx, ctx, projectId)
    const locked = await lockUnits(tx, ctx, p.id, input.ids)
    // A unit moved to another project meanwhile can't (sales_fixed); one gone is impossible.
    if (locked.length !== input.ids.length) throw notFound()
    const from = input.released ? 'not_released' : 'available'
    const to = input.released ? 'available' : 'not_released'
    const out: SetReleasedOutput = { changed: [], unchanged: [], refused: [] }
    for (const u of locked) {
      const refused = refusalOf(u, input.released)
      if (refused) out.refused.push({ id: u.id, number: u.number, reason: refused })
      else if (u.status === to) out.unchanged.push(u.id)
      else out.changed.push(u.id)
    }
    if (out.changed.length === 0) return out
    await tx
      .update(units)
      .set({ status: to, version: sql`${units.version} + 1` })
      .where(
        and(
          eq(units.organizationId, ctx.organizationId),
          inArray(units.id, out.changed),
          eq(units.status, from),
        ),
      )
    const changed = locked.filter((u) => out.changed.includes(u.id))
    // One statement for up to 500 events, so the project lock is held briefly.
    await recordAudits(
      tx,
      changed.map((u) => ({
        organizationId: ctx.organizationId,
        action: input.released
          ? ('sales.unit.released' as const)
          : ('sales.unit.held_back' as const),
        actor: actorOf(ctx),
        target: unitTarget(u, p),
        before: { status: from },
        after: { status: to },
        metadata: { ...salesMetadata(p), unitId: u.id, batch: changed.length },
      })),
    )
    return out
  })
}

async function everHeld(tx: DbOrTx, organizationId: string, unitId: string): Promise<boolean> {
  const { rows } = await tx.execute<{ held: boolean }>(sql`
    select exists (select 1 from reservations r
        where r.organization_id = ${organizationId} and r.unit_id = ${unitId})
      or exists (select 1 from subscriptions s
        where s.organization_id = ${organizationId} and s.unit_id = ${unitId}) as held`)
  return rows[0]?.held === true
}

async function archiveOrRestore(
  ctx: ServiceContext,
  id: string,
  archive: boolean,
  today: string,
): Promise<UnitRow> {
  const projectId = await projectIdOf(ctx.db, ctx, units, id)
  return ctx.db.transaction(async (tx) => {
    const p: ProjectRecord = await lockWritableProject(tx, ctx, projectId)
    const u = await lockUnit(tx, ctx, p.id, id)
    // Idempotent, so Undo after a double click is safe.
    if ((u.archivedAt !== null) === archive) return unitRowOf({ ...ctx, db: tx }, u.id, today)
    if (archive && !isUnsold(u)) throw hasSaleConflict(u.number, 'archived')
    // A unit ever reserved or sold keeps its history in view (slice 3 plan §2).
    if (archive && (await everHeld(tx, ctx.organizationId, u.id))) {
      throw hasSaleConflict(u.number, 'archived')
    }
    await tx
      .update(units)
      .set({
        archivedAt: archive ? new Date() : null,
        archivedByUserId: archive ? ctx.user.id : null,
        version: sql`${units.version} + 1`,
      })
      .where(scoped(ctx, u.id))
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: archive ? 'sales.unit.archived' : 'sales.unit.restored',
      actor: actorOf(ctx),
      target: unitTarget(u, p),
      metadata: { ...salesMetadata(p), unitId: u.id },
    })
    return unitRowOf({ ...ctx, db: tx }, u.id, today)
  })
}

/** Archive (sales.delete): only while available or not released. CONFLICT `has_sale`. */
export function archiveUnit(ctx: ServiceContext, input: { id: string }, today = lagosTodayIso()) {
  return archiveOrRestore(ctx, input.id, true, today)
}

/**
 * Restore (sales.delete). Numbers stay unique with archived units included (question 5), so a
 * restored number never clashes.
 */
export function restoreUnit(ctx: ServiceContext, input: { id: string }, today = lagosTodayIso()) {
  return archiveOrRestore(ctx, input.id, false, today)
}
