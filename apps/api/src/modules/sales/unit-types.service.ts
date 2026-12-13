import {
  type createUnitTypeInput,
  FINISH_STATE_LABELS,
  type listUnitTypesInput,
  MAX_TYPES,
  UNIT_KIND_LABELS,
  type UnitType,
  type updateUnitTypeInput,
} from '@vento/shared'
import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { qualified } from '@/db/qualified'
import { units, unitTypes } from '@/db/schema'
import { badRequest, conflict, isForeignKeyViolation, isUniqueViolation } from '@/lib/errors'
import { pageOffset, toPage } from '@/lib/paginate'
import { recordAudit } from '@/modules/audit/audit.service'
import { loadProject, type ProjectRecord, projectTarget } from '@/modules/projects/project-access'
import { lockWritableProject, projectIdOf, salesMetadata } from './sales-access'
import { salesRules } from './sales-settings.service'

// Unit types (plan §2, question 9): per project, up to 30, editable, removed only while no unit
// and no price uses them. A new size doesn't change existing units (they copied it). Every
// change is audited on the project (its Activity).

type TypeRow = typeof unitTypes.$inferSelect

export function typeNameTaken(name: string) {
  return conflict('type_name_taken', `${name} is already a unit type in this project.`)
}

const liveUnitCount = sql<number>`(select count(*)::int from units u
  where u.organization_id = ${qualified(unitTypes.organizationId)}
    and u.unit_type_id = ${qualified(unitTypes.id)} and u.archived_at is null)`

function toType(row: TypeRow, unitCount: number): UnitType {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    bedrooms: row.bedrooms,
    sizeSqm: row.sizeSqm,
    finishState: row.finishState,
    unitCount,
  }
}

/** The project's types A–Z with their live unit counts. */
export async function listUnitTypes(
  ctx: ServiceContext,
  input: z.output<typeof listUnitTypesInput>,
) {
  const p = await loadProject(ctx.db, ctx, input.projectId)
  const where = and(eq(unitTypes.organizationId, ctx.organizationId), eq(unitTypes.projectId, p.id))
  const { limit, offset } = pageOffset(input)
  const rows = await ctx.db
    .select({
      type: unitTypes,
      unitCount: liveUnitCount,
      total: sql<number>`count(*) over ()::int`,
    })
    .from(unitTypes)
    .where(where)
    .orderBy(asc(sql`lower(${unitTypes.name})`), asc(unitTypes.id))
    .limit(limit)
    .offset(offset)
  return toPage(
    rows.map((r) => toType(r.type, r.unitCount)),
    input,
    rows[0]?.total ?? 0,
  )
}

/** The project's types, for grids and sheets (≤ 30, A–Z). */
export async function typesOf(db: DbOrTx, organizationId: string, projectId: string) {
  return db
    .select({
      id: unitTypes.id,
      name: unitTypes.name,
      kind: unitTypes.kind,
      bedrooms: unitTypes.bedrooms,
      sizeSqm: unitTypes.sizeSqm,
      finishState: unitTypes.finishState,
    })
    .from(unitTypes)
    .where(and(eq(unitTypes.organizationId, organizationId), eq(unitTypes.projectId, projectId)))
    .orderBy(asc(sql`lower(${unitTypes.name})`), asc(unitTypes.id))
}

/** BAD_REQUEST `too_many_types` when `adding` more would pass 30; under the project lock. */
export async function assertTypeRoom(
  tx: DbOrTx,
  organizationId: string,
  projectId: string,
  adding: number,
): Promise<void> {
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(unitTypes)
    .where(and(eq(unitTypes.organizationId, organizationId), eq(unitTypes.projectId, projectId)))
  if ((row?.n ?? 0) + adding > MAX_TYPES) {
    throw badRequest(
      'too_many_types',
      `A project has up to ${MAX_TYPES} unit types. Use one it already has.`,
    )
  }
}

type NewType = z.output<typeof createUnitTypeInput>

/** Inserts types under a locked, writable project; audits each on the project. */
export async function insertTypes(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: ProjectRecord,
  input: readonly Omit<NewType, 'projectId'>[],
): Promise<TypeRow[]> {
  if (input.length === 0) return []
  await assertTypeRoom(tx, ctx.organizationId, p.id, input.length)
  // A type that doesn't say its finish starts with Settings → Sales' default; null says "not stated".
  const fallback = input.some((t) => t.finishState === undefined)
    ? (await salesRules(tx, ctx.organizationId)).defaultFinishState
    : null
  const rows = await tx
    .insert(unitTypes)
    .values(
      input.map((t) => ({
        organizationId: ctx.organizationId,
        projectId: p.id,
        name: t.name,
        kind: t.kind,
        bedrooms: t.bedrooms ?? null,
        sizeSqm: t.sizeSqm,
        finishState: t.finishState === undefined ? fallback : t.finishState,
        createdByUserId: ctx.user.id,
      })),
    )
    .returning()
    .catch((e: unknown) => {
      if (isUniqueViolation(e, 'unit_types_project_name_unique')) {
        throw typeNameTaken(input.length === 1 ? (input[0]?.name ?? 'That name') : 'A new type')
      }
      throw e
    })
  for (const t of rows) {
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.unit_type.created',
      actor: actorOf(ctx),
      target: projectTarget(p),
      after: typeAudit(t),
      metadata: { ...salesMetadata(p), typeId: t.id, typeName: t.name },
    })
  }
  return rows
}

function typeAudit(t: Pick<TypeRow, 'name' | 'kind' | 'bedrooms' | 'sizeSqm' | 'finishState'>) {
  return {
    name: t.name,
    unitKind: UNIT_KIND_LABELS[t.kind],
    bedrooms: t.bedrooms === null ? null : String(t.bedrooms),
    sizeSqm: t.sizeSqm,
    finish: t.finishState === null ? null : FINISH_STATE_LABELS[t.finishState],
  }
}

/** Type names taken in the project (any case), for a clear refusal before the insert. */
export async function takenTypeNames(
  db: DbOrTx,
  organizationId: string,
  projectId: string,
  names: readonly string[],
): Promise<string[]> {
  if (names.length === 0) return []
  const lower = names.map((n) => n.toLowerCase())
  const rows = await db
    .select({ name: unitTypes.name })
    .from(unitTypes)
    .where(
      and(
        eq(unitTypes.organizationId, organizationId),
        eq(unitTypes.projectId, projectId),
        sql`lower(${unitTypes.name}) in (${sql.join(
          lower.map((n) => sql`${n}`),
          sql`, `,
        )})`,
      ),
    )
  return rows.map((r) => r.name)
}

export async function createUnitType(
  ctx: ServiceContext,
  input: z.output<typeof createUnitTypeInput>,
): Promise<UnitType> {
  return ctx.db.transaction(async (tx) => {
    const p = await lockWritableProject(tx, ctx, input.projectId)
    const [taken] = await takenTypeNames(tx, ctx.organizationId, p.id, [input.name])
    if (taken) throw typeNameTaken(taken)
    const [row] = await insertTypes(tx, ctx, p, [input])
    if (!row) throw new Error('unit type insert returned nothing')
    return toType(row, 0)
  })
}

async function lockType(tx: DbOrTx, ctx: ServiceContext, projectId: string, id: string) {
  const [row] = await tx
    .select()
    .from(unitTypes)
    .where(
      and(
        eq(unitTypes.organizationId, ctx.organizationId),
        eq(unitTypes.projectId, projectId),
        eq(unitTypes.id, id),
      ),
    )
    .for('update')
  if (!row) throw new Error('unit type in scope is gone')
  return row
}

async function unitCountOf(tx: DbOrTx, organizationId: string, typeId: string) {
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(units)
    .where(
      and(
        eq(units.organizationId, organizationId),
        eq(units.unitTypeId, typeId),
        isNull(units.archivedAt),
      ),
    )
  return row?.n ?? 0
}

export async function updateUnitType(
  ctx: ServiceContext,
  input: z.output<typeof updateUnitTypeInput>,
): Promise<UnitType> {
  const projectId = await projectIdOf(ctx.db, ctx, unitTypes, input.id)
  return ctx.db.transaction(async (tx) => {
    const p = await lockWritableProject(tx, ctx, projectId)
    const before = await lockType(tx, ctx, p.id, input.id)
    const next = {
      name: input.name ?? before.name,
      kind: input.kind ?? before.kind,
      bedrooms: input.bedrooms === undefined ? before.bedrooms : input.bedrooms,
      sizeSqm: input.sizeSqm ?? before.sizeSqm,
      finishState: input.finishState === undefined ? before.finishState : input.finishState,
    }
    const was = typeAudit(before)
    const now = typeAudit(next)
    const changed = (Object.keys(now) as (keyof typeof now)[]).filter((k) => was[k] !== now[k])
    if (changed.length === 0)
      return toType(before, await unitCountOf(tx, ctx.organizationId, before.id))
    if (next.name.toLowerCase() !== before.name.toLowerCase()) {
      const [taken] = await takenTypeNames(tx, ctx.organizationId, p.id, [next.name])
      if (taken) throw typeNameTaken(taken)
    }
    const [row] = await tx
      .update(unitTypes)
      .set(next)
      .where(and(eq(unitTypes.organizationId, ctx.organizationId), eq(unitTypes.id, before.id)))
      .returning()
      .catch((e: unknown) => {
        if (isUniqueViolation(e, 'unit_types_project_name_unique')) throw typeNameTaken(next.name)
        throw e
      })
    if (!row) throw new Error('unit type update returned nothing')
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.unit_type.updated',
      actor: actorOf(ctx),
      target: projectTarget(p),
      before: Object.fromEntries(changed.map((k) => [k, was[k]])),
      after: Object.fromEntries(changed.map((k) => [k, now[k]])),
      metadata: { ...salesMetadata(p), typeId: row.id, typeName: row.name },
    })
    return toType(row, await unitCountOf(tx, ctx.organizationId, row.id))
  })
}

/** Removed only while unused: no unit (archived ones included) and no price on any list. */
export async function removeUnitType(ctx: ServiceContext, input: { id: string }): Promise<void> {
  const projectId = await projectIdOf(ctx.db, ctx, unitTypes, input.id)
  await ctx.db.transaction(async (tx) => {
    const p = await lockWritableProject(tx, ctx, projectId)
    const t = await lockType(tx, ctx, p.id, input.id)
    const { rows } = await tx.execute<{ units: number; prices: number }>(sql`
      select
        (select count(*)::int from units u
          where u.organization_id = ${ctx.organizationId} and u.unit_type_id = ${t.id}) as units,
        (select count(*)::int from price_list_prices pp
          where pp.organization_id = ${ctx.organizationId} and pp.unit_type_id = ${t.id}) as prices`)
    const used = rows[0]
    const inUse = () => {
      const n = used?.units ?? 0
      return conflict(
        'type_in_use',
        n > 0
          ? `${t.name} has ${n === 1 ? '1 unit' : `${n} units`}. It can't be removed.`
          : `${t.name} has prices on a price list. It can't be removed.`,
      )
    }
    if ((used?.units ?? 0) > 0 || (used?.prices ?? 0) > 0) throw inUse()
    await tx
      .delete(unitTypes)
      .where(and(eq(unitTypes.organizationId, ctx.organizationId), eq(unitTypes.id, t.id)))
      .catch((e: unknown) => {
        // A unit or price added since the check (the keys restrict).
        if (isForeignKeyViolation(e)) throw inUse()
        throw e
      })
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.unit_type.removed',
      actor: actorOf(ctx),
      target: projectTarget(p),
      before: typeAudit(t),
      metadata: { ...salesMetadata(p), typeId: t.id, typeName: t.name },
    })
  })
}
