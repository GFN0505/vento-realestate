import {
  hasPermission,
  lagosTodayIso,
  type listMaterialsInput,
  MATERIAL_GROUP_LABELS,
  type MaterialDetail,
  type MaterialRow,
  type materialOptionsInput,
  type updateMaterialInput,
} from '@vento/shared'
import { and, asc, desc, eq, ilike, isNotNull, isNull, ne, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { runQueries } from '@/db/run-queries'
import { auditEvents, materials } from '@/db/schema'
import { conflict, isUniqueViolation } from '@/lib/errors'
import { likePattern } from '@/lib/like'
import { pageOffset, toPage } from '@/lib/paginate'
import { recordAudit, recordAudits } from '@/modules/audit/audit.service'
import { ACTOR_STANDING, actorFor } from '@/modules/audit/audit-read.service'
import { loadMaterial, type MaterialRecord, materialArchivedConflict } from './costs-access'
import { latestRates, materialEffect, materialRows } from './materials-read'

// The material library (plan §2, §5): organization-wide, archived never deleted. Its unit is
// fixed once a rate or BoQ item points at it (question 11). Every change is audited on the
// material, so it stays out of any one project's Activity.

type ReadCtx = Pick<ServiceContext, 'organizationId' | 'member'>

const nameTaken = (name: string) =>
  conflict('name_taken', `There's already a material called ${name}. Open it instead.`)

/** The partial unique index caught a name taken by a write that raced the check. */
function nameRace(name: string) {
  return (error: unknown): never => {
    throw isUniqueViolation(error, 'materials_org_name_unique') ? nameTaken(name) : error
  }
}

/** CONFLICT `name_taken` when another live material has this name (any case). */
async function assertNameFree(
  db: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId'>,
  name: string,
  excludeId?: string,
): Promise<void> {
  const [row] = await db
    .select({ id: materials.id })
    .from(materials)
    .where(
      and(
        eq(materials.organizationId, ctx.organizationId),
        isNull(materials.archivedAt),
        sql`lower(${materials.name}) = lower(${name})`,
        excludeId ? ne(materials.id, excludeId) : undefined,
      ),
    )
    .limit(1)
  if (row) throw nameTaken(name)
}

/** A rate or a BoQ item points at it, so its unit stays. */
async function unitInUse(db: DbOrTx, ctx: Pick<ServiceContext, 'organizationId'>, id: string) {
  const [row] = (
    await db.execute<{ used: boolean }>(sql`select
      exists (select 1 from material_rates r
        where r.organization_id = ${ctx.organizationId} and r.material_id = ${id})
      or exists (select 1 from boq_items b
        where b.organization_id = ${ctx.organizationId} and b.material_id = ${id}) as used`)
  ).rows
  return row?.used === true
}

/** Who last changed the material, from its audit trail ("Someone" when it doesn't say). */
async function lastChangedBy(db: DbOrTx, organizationId: string, id: string): Promise<string> {
  const [row] = await db
    .select({
      actorUserId: auditEvents.actorUserId,
      actorName: auditEvents.actorName,
      actorStanding: ACTOR_STANDING,
    })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.organizationId, organizationId),
        eq(auditEvents.targetType, 'material'),
        eq(auditEvents.targetId, id),
      ),
    )
    .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
    .limit(1)
  return row ? actorFor(row).name : 'Someone'
}

const materialTarget = (m: Pick<MaterialRecord, 'id' | 'name'>) => ({
  type: 'material',
  id: m.id,
  label: m.name,
})

const auditFields = (m: Pick<MaterialRecord, 'name' | 'unit' | 'group'>) => ({
  name: m.name,
  unit: m.unit,
  group: MATERIAL_GROUP_LABELS[m.group],
})

const baseColumns = {
  id: materials.id,
  name: materials.name,
  unit: materials.unit,
  group: materials.group,
  archivedAt: materials.archivedAt,
}

/** The rates page: live materials (or archived ones), by group and name search, by name. */
export async function listMaterials(
  ctx: ServiceContext,
  input: z.output<typeof listMaterialsInput>,
  today: string = lagosTodayIso(),
): Promise<{ items: MaterialRow[]; page: number; pageSize: number; total: number }> {
  const where = and(
    eq(materials.organizationId, ctx.organizationId),
    input.archived ? isNotNull(materials.archivedAt) : isNull(materials.archivedAt),
    input.group ? eq(materials.group, input.group) : undefined,
    input.search ? ilike(materials.name, likePattern(input.search)) : undefined,
  )
  const { limit, offset } = pageOffset(input)
  const [rows, [count]] = await runQueries(ctx.db, [
    () =>
      ctx.db
        .select(baseColumns)
        .from(materials)
        .where(where)
        .orderBy(asc(sql`lower(${materials.name})`), asc(materials.id))
        .limit(limit)
        .offset(offset),
    () => ctx.db.select({ n: sql<number>`count(*)::int` }).from(materials).where(where),
  ])
  return toPage(await materialRows(ctx.db, ctx, rows, today), input, count?.n ?? 0)
}

/** The material sheet: its row, version, effect on open projects in scope and what may be done. */
export async function materialDetail(
  db: DbOrTx,
  ctx: ReadCtx,
  id: string,
  today: string = lagosTodayIso(),
): Promise<MaterialDetail> {
  const m = await loadMaterial(db, ctx, id)
  const [row] = await materialRows(db, ctx, [m], today)
  if (!row) throw new Error('material row missing')
  const effect = await materialEffect(db, ctx, m.id, row.latest?.rate ?? null)
  const perms = ctx.member.permissions
  // Owner decision B: changing the shared library needs every company and project.
  const whole = ctx.member.entityIds === null && ctx.member.projectIds === null
  return {
    ...row,
    version: m.version,
    effect,
    can: {
      edit: whole && hasPermission(perms, 'projects', 'edit'),
      archive: whole && hasPermission(perms, 'projects', 'delete'),
    },
  }
}

export async function getMaterial(ctx: ServiceContext, id: string): Promise<MaterialDetail> {
  return materialDetail(ctx.db, ctx, id)
}

/** Live materials for the item sheet's and quote sheet's pickers, by name, with the latest rate. */
export async function materialOptions(
  ctx: ServiceContext,
  input: z.output<typeof materialOptionsInput>,
) {
  const where = and(
    eq(materials.organizationId, ctx.organizationId),
    isNull(materials.archivedAt),
    input.search ? ilike(materials.name, likePattern(input.search)) : undefined,
    input.unit ? sql`lower(${materials.unit}) = lower(${input.unit})` : undefined,
  )
  const { limit, offset } = pageOffset(input)
  const [rows, [count]] = await runQueries(ctx.db, [
    () =>
      ctx.db
        .select({
          id: materials.id,
          name: materials.name,
          unit: materials.unit,
          group: materials.group,
        })
        .from(materials)
        .where(where)
        .orderBy(asc(sql`lower(${materials.name})`), asc(materials.id))
        .limit(limit)
        .offset(offset),
    () => ctx.db.select({ n: sql<number>`count(*)::int` }).from(materials).where(where),
  ])
  const latest = await latestRates(
    ctx.db,
    ctx.organizationId,
    rows.map((r) => r.id),
  )
  const items = rows.map((r) => {
    const l = latest.get(r.id)
    return { ...r, latest: l ? { rate: l.rate, rateOn: l.rateOn } : null }
  })
  return toPage(items, input, count?.n ?? 0)
}

/** Adds a material to the library (projects.create). */
export async function createMaterial(
  ctx: ServiceContext,
  input: Pick<MaterialRecord, 'name' | 'unit' | 'group'>,
): Promise<MaterialDetail> {
  return ctx.db.transaction(async (tx) => {
    const created = await insertMaterial(tx, ctx, input)
    return materialDetail(tx, ctx, created.id)
  })
}

/** The insert and its audit event; the BoQ import (PR 2) creates materials the same way. */
export async function insertMaterial(
  tx: DbOrTx,
  ctx: ServiceContext,
  input: Pick<MaterialRecord, 'name' | 'unit' | 'group'>,
): Promise<MaterialRecord> {
  await assertNameFree(tx, ctx, input.name)
  const [row] = await tx
    .insert(materials)
    .values({
      organizationId: ctx.organizationId,
      name: input.name,
      unit: input.unit,
      group: input.group,
      createdByUserId: ctx.user.id,
    })
    .returning()
    .catch(nameRace(input.name))
  if (!row) throw new Error('material insert failed')
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'projects.material.created',
    actor: actorOf(ctx),
    target: materialTarget(row),
    after: auditFields(row),
  })
  return row
}

/**
 * Several new materials in one statement, audited in one more (an import creating up to 200).
 * The caller has linked names that already exist; a name taken meanwhile is CONFLICT
 * `name_taken` (the partial unique index).
 */
export async function insertMaterials(
  tx: DbOrTx,
  ctx: ServiceContext,
  input: readonly { name: string; unit: string }[],
): Promise<MaterialRecord[]> {
  if (input.length === 0) return []
  const rows = await tx
    .insert(materials)
    .values(
      input.map((m) => ({
        organizationId: ctx.organizationId,
        name: m.name,
        unit: m.unit,
        // A QS file has no group column: Other, until someone edits it on the rates page.
        group: 'other' as const,
        createdByUserId: ctx.user.id,
      })),
    )
    .returning()
    .catch(nameRace(input.map((m) => m.name).join(', ')))
  await recordAudits(
    tx,
    rows.map((row) => ({
      organizationId: ctx.organizationId,
      action: 'projects.material.created' as const,
      actor: actorOf(ctx),
      target: materialTarget(row),
      after: auditFields(row),
      metadata: { source: 'import' },
    })),
  )
  return rows
}

/**
 * Edit material: only the fields sent. CONFLICT `stale` (naming who), `material_archived`,
 * `name_taken`, `unit_in_use`.
 */
export async function updateMaterial(
  ctx: ServiceContext,
  input: z.output<typeof updateMaterialInput>,
): Promise<MaterialDetail> {
  return ctx.db.transaction(async (tx) => {
    const m = await loadMaterial(tx, ctx, input.id, { lock: 'update' })
    if (m.version !== input.expectedVersion) {
      const name = await lastChangedBy(tx, ctx.organizationId, m.id)
      throw conflict(
        'stale',
        `${name} changed this material a moment ago. Check the latest, then save again.`,
        { changedByName: name },
      )
    }
    if (m.archivedAt) throw materialArchivedConflict(m.name)
    const next = {
      name: input.name ?? m.name,
      unit: input.unit ?? m.unit,
      group: input.group ?? m.group,
    }
    if (next.name === m.name && next.unit === m.unit && next.group === m.group) {
      return materialDetail(tx, ctx, m.id)
    }
    if (next.name.toLowerCase() !== m.name.toLowerCase()) {
      await assertNameFree(tx, ctx, next.name, m.id)
    }
    if (next.unit.toLowerCase() !== m.unit.toLowerCase() && (await unitInUse(tx, ctx, m.id))) {
      throw conflict(
        'unit_in_use',
        `${m.name} already has rates or BoQ items per ${m.unit}, so its unit stays.`,
      )
    }
    await tx
      .update(materials)
      .set({ ...next, version: sql`${materials.version} + 1` })
      .where(and(eq(materials.organizationId, ctx.organizationId), eq(materials.id, m.id)))
      .catch(nameRace(next.name))
    const before = auditFields(m)
    const after = auditFields(next)
    const changed = (Object.keys(after) as (keyof typeof after)[]).filter(
      (k) => before[k] !== after[k],
    )
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'projects.material.updated',
      actor: actorOf(ctx),
      target: materialTarget({ id: m.id, name: next.name }),
      before: Object.fromEntries(changed.map((k) => [k, before[k]])),
      after: Object.fromEntries(changed.map((k) => [k, after[k]])),
    })
    return materialDetail(tx, ctx, m.id)
  })
}

/** Archive: leaves the library's lists and pickers; links and history stay. Twice is fine (Undo). */
export async function archiveMaterial(ctx: ServiceContext, id: string): Promise<MaterialDetail> {
  return setArchived(ctx, id, true)
}

/** Restore (and Undo of archive): only while no live material has taken its name. */
export async function restoreMaterial(ctx: ServiceContext, id: string): Promise<MaterialDetail> {
  return setArchived(ctx, id, false)
}

async function setArchived(
  ctx: ServiceContext,
  id: string,
  archive: boolean,
): Promise<MaterialDetail> {
  return ctx.db.transaction(async (tx) => {
    const m = await loadMaterial(tx, ctx, id, { lock: 'update' })
    if (Boolean(m.archivedAt) === archive) return materialDetail(tx, ctx, m.id)
    if (!archive) await assertNameFree(tx, ctx, m.name, m.id)
    await tx
      .update(materials)
      .set({
        ...(archive
          ? { archivedAt: new Date(), archivedByUserId: ctx.user.id }
          : { archivedAt: null, archivedByUserId: null }),
        // An edit sheet opened before the archive must not save over it.
        version: sql`${materials.version} + 1`,
      })
      .where(and(eq(materials.organizationId, ctx.organizationId), eq(materials.id, m.id)))
      .catch(nameRace(m.name))
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: archive ? 'projects.material.archived' : 'projects.material.restored',
      actor: actorOf(ctx),
      target: materialTarget(m),
    })
    return materialDetail(tx, ctx, m.id)
  })
}
