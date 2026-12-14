import type {
  fixRegisterGroupInput,
  fixRegisterRowInput,
  ImportProblem,
  RegisterCountsOutput,
  RegisterRow,
  RegisterRowFix,
  RegisterRowFixes,
  registerRowsInput,
} from '@vento/shared'
import { and, asc, eq, isNull, type SQL, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { runQueries } from '@/db/run-queries'
import { importJobRows, projectAreas, unitTypes } from '@/db/schema'
import { conflict, notFound } from '@/lib/errors'
import { pageOffset, toPage } from '@/lib/paginate'
import { assertImportAvailable, touchJob } from '@/modules/imports/import-jobs'
import { assertOwnerOrAdmin, atOf, ownStaged } from './access'
import { checkJobRows, countsOf, type StoredValues } from './check'

// The preview (plan §4, §6): the caller's own staged rows in file order, one row's fix, and a fix
// for a whole group (a type the project lacks, a block it lacks, rows with no paid-as-at date).
// Every fix checks the rows again; ids it names are checked in this organization and project.

type Ctx = ServiceContext

type Shown = {
  rowNumber: number
  status: RegisterRow['status']
  values: unknown
  problems: unknown
  version: number
}

/** The project's live areas and types by id, to name a block or type a fix chose. */
async function namesOf(db: DbOrTx, ctx: Ctx, projectId: string) {
  const [areas, types] = await runQueries(db, [
    () =>
      db
        .select({ id: projectAreas.id, name: projectAreas.name })
        .from(projectAreas)
        .where(
          and(
            eq(projectAreas.organizationId, ctx.organizationId),
            eq(projectAreas.projectId, projectId),
          ),
        ),
    () =>
      db
        .select({ id: unitTypes.id, name: unitTypes.name })
        .from(unitTypes)
        .where(
          and(eq(unitTypes.organizationId, ctx.organizationId), eq(unitTypes.projectId, projectId)),
        ),
  ])
  return {
    area: new Map(areas.map((a) => [a.id, a.name])),
    type: new Map(types.map((t) => [t.id, t.name])),
  }
}

type Names = Awaited<ReturnType<typeof namesOf>>

/** A stored row as the preview shows it (only its creator, while staged, ever reads it). */
export function toRegisterRow(r: Shown, names: Names): RegisterRow {
  const v = (r.values ?? {}) as Partial<StoredValues>
  const unit = v.unit
  const type = unit?.type ?? null
  const b = v.buyer ?? null
  const s = v.sale ?? null
  return {
    rowNumber: r.rowNumber,
    status: r.status,
    sold: v.sold ?? false,
    unit: {
      number: unit?.number ?? null,
      existing: Boolean(unit?.existing),
      typeName: type
        ? 'id' in type
          ? (names.type.get(type.id) ?? type.name)
          : type.newName
        : (unit?.typeName ?? null),
      newType: Boolean(type && 'newName' in type),
      blockName: unit?.areaId ? (names.area.get(unit.areaId) ?? null) : (unit?.blockName ?? null),
      sizeSqm: unit?.sizeSqm ?? null,
    },
    buyer: b
      ? {
          name: b.name,
          phone: b.phone,
          email: b.email,
          country: b.country,
          match: b.match ? { name: b.match.name, via: b.match.via } : null,
          matchSetAside: b.matchSetAside,
        }
      : null,
    sale: s
      ? {
          contractPrice: s.contractPrice,
          currency: s.currency,
          subscribedOn: s.subscribedOn,
          planName: s.planName,
          depositAmount: s.depositAmount,
          months: s.months,
        }
      : null,
    opening: v.opening ?? null,
    problems: (r.problems ?? []) as ImportProblem[],
    version: r.version,
  }
}

const shownColumns = {
  rowNumber: importJobRows.rowNumber,
  status: importJobRows.status,
  values: importJobRows.values,
  problems: importJobRows.problems,
  version: importJobRows.version,
}

/** The preview's rows, in file order; `needs_fix` narrows to the ones to fix. */
export async function registerImportRows(
  ctx: Ctx,
  input: z.output<typeof registerRowsInput>,
): Promise<{ items: RegisterRow[]; page: number; pageSize: number; total: number }> {
  assertImportAvailable(ctx)
  assertOwnerOrAdmin(ctx)
  return ctx.db.transaction(async (tx) => {
    // FOR UPDATE as every staged-job call takes it: a commit in another tab can't half-show.
    const job = await ownStaged(tx, ctx, input.jobId)
    const where = and(
      eq(importJobRows.organizationId, ctx.organizationId),
      eq(importJobRows.jobId, job.id),
      input.filter === 'needs_fix' ? eq(importJobRows.status, 'needs_fix') : undefined,
    )
    const { limit, offset } = pageOffset(input)
    const rows = await tx
      .select(shownColumns)
      .from(importJobRows)
      .where(where)
      .orderBy(asc(importJobRows.rowNumber))
      .limit(limit)
      .offset(offset)
    const [count] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(importJobRows)
      .where(where)
    const names = await namesOf(tx, ctx, job.projectId ?? '')
    return toPage(
      rows.map((r) => toRegisterRow(r, names)),
      input,
      count?.n ?? 0,
    )
  })
}

/** An area of this project, live (NOT_FOUND otherwise: another project's or organization's). */
async function assertArea(tx: DbOrTx, ctx: Ctx, projectId: string, areaId: string | null) {
  if (areaId === null) return
  const [a] = await tx
    .select({ id: projectAreas.id })
    .from(projectAreas)
    .where(
      and(
        eq(projectAreas.organizationId, ctx.organizationId),
        eq(projectAreas.projectId, projectId),
        eq(projectAreas.id, areaId),
        isNull(projectAreas.archivedAt),
      ),
    )
  if (!a) throw notFound()
}

/** A unit type of this project (NOT_FOUND otherwise). */
async function assertType(tx: DbOrTx, ctx: Ctx, projectId: string, typeId: string) {
  const [t] = await tx
    .select({ id: unitTypes.id })
    .from(unitTypes)
    .where(
      and(
        eq(unitTypes.organizationId, ctx.organizationId),
        eq(unitTypes.projectId, projectId),
        eq(unitTypes.id, typeId),
      ),
    )
  if (!t) throw notFound()
}

/** The row's fixes after one more. */
export function applyRowFix(was: RegisterRowFixes, fix: RegisterRowFix): RegisterRowFixes {
  const next: RegisterRowFixes = { ...was }
  switch (fix.kind) {
    case 'skip':
      next.skip = true
      break
    case 'unskip':
      delete next.skip
      break
    case 'newBuyer':
      next.buyer = 'new'
      break
    case 'useMatch':
      delete next.buyer
      break
    case 'timeZone':
      next.timeZone = fix.tz
      break
    case 'block':
      next.areaId = fix.areaId
      break
    case 'asAt':
      next.asAt = fix.date
      break
  }
  return next
}

/** Fix one row (sales.create, Owner or Admin). CONFLICT `stale` when it changed in another tab. */
export async function fixRegisterRow(
  ctx: Ctx,
  input: z.output<typeof fixRegisterRowInput>,
  now: Date = new Date(),
): Promise<{ row: RegisterRow; counts: RegisterCountsOutput }> {
  assertImportAvailable(ctx)
  assertOwnerOrAdmin(ctx)
  return ctx.db.transaction(async (tx) => {
    const job = await ownStaged(tx, ctx, input.jobId)
    const projectId = job.projectId ?? ''
    const rowWhere = and(
      eq(importJobRows.organizationId, ctx.organizationId),
      eq(importJobRows.jobId, job.id),
      eq(importJobRows.rowNumber, input.rowNumber),
    )
    const [row] = await tx
      .select({ fixes: importJobRows.fixes, version: importJobRows.version })
      .from(importJobRows)
      .where(rowWhere)
      .for('update')
    if (!row) throw notFound()
    if (row.version !== input.version) {
      // Only its creator touches a staged job, so the other change was theirs, in another tab.
      throw conflict(
        'stale',
        'This row changed in another tab a moment ago. Check it, then fix it again.',
      )
    }
    if (input.fix.kind === 'block') await assertArea(tx, ctx, projectId, input.fix.areaId)
    const fixes = applyRowFix(row.fixes as RegisterRowFixes, input.fix)
    await tx
      .update(importJobRows)
      .set({ fixes, version: sql`${importJobRows.version} + 1` })
      .where(rowWhere)
    const { checked } = await checkJobRows(tx, ctx, job, atOf(now, job))
    await touchJob(tx, job, now)
    const [shown] = await tx.select(shownColumns).from(importJobRows).where(rowWhere)
    if (!shown) throw notFound()
    return {
      row: toRegisterRow(shown, await namesOf(tx, ctx, projectId)),
      counts: await countsOf(tx, job, checked),
    }
  })
}

/**
 * Fix a group (sales.create, Owner or Admin): a type for every row naming an unknown type
 * (create it with a kind, or use one of the project's), a block for every row naming an unknown
 * block, or a paid-as-at date for every row without one.
 */
export async function fixRegisterGroup(
  ctx: Ctx,
  input: z.output<typeof fixRegisterGroupInput>,
  now: Date = new Date(),
): Promise<RegisterCountsOutput> {
  assertImportAvailable(ctx)
  assertOwnerOrAdmin(ctx)
  return ctx.db.transaction(async (tx) => {
    const job = await ownStaged(tx, ctx, input.jobId)
    const projectId = job.projectId ?? ''
    let patch: Record<string, unknown>
    let which: SQL
    if (input.kind === 'type') {
      if ('unitTypeId' in input.fix) await assertType(tx, ctx, projectId, input.fix.unitTypeId)
      patch = { type: input.fix }
      which = sql`lower(${importJobRows.values}->'unit'->>'typeName') = ${input.key.toLowerCase()}`
    } else if (input.kind === 'block') {
      await assertArea(tx, ctx, projectId, input.fix.areaId)
      patch = { areaId: input.fix.areaId }
      which = sql`lower(${importJobRows.values}->'unit'->>'blockName') = ${input.key.toLowerCase()}`
    } else {
      patch = { asAt: input.fix.date }
      which = sql`${importJobRows.problems} @> '[{"code":"as_at_missing"}]'::jsonb`
    }
    await tx
      .update(importJobRows)
      .set({
        fixes: sql`${importJobRows.fixes} || ${JSON.stringify(patch)}::jsonb`,
        version: sql`${importJobRows.version} + 1`,
      })
      .where(
        and(
          eq(importJobRows.organizationId, ctx.organizationId),
          eq(importJobRows.jobId, job.id),
          which,
        ),
      )
    const { checked } = await checkJobRows(tx, ctx, job, atOf(now, job))
    await touchJob(tx, job, now)
    return countsOf(tx, job, checked)
  })
}
