import {
  type BoqCells,
  type BoqCheckContext,
  type BoqRowFixes,
  type CheckedBoqRow,
  checkBoqRows,
} from '@vento/shared'
import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { importJobRows, materials, projectAreas, projectPhases } from '@/db/schema'

// The server's check of a staged BoQ import (decision 0033): every row is read again from the
// text received, against the project as it is now, with the shared rules. What the browser
// previewed is never trusted.

type OrgCtx = Pick<ServiceContext, 'organizationId'>

/** What a person chose in the preview, as stored: typed values replace the cells. */
export type StoredFixes = BoqRowFixes & {
  typed?: Partial<Record<'description' | 'unit' | 'quantity' | 'rate', string>>
}

/** The project's present phases and live areas, and the organization's live materials. */
export async function checkContext(
  db: DbOrTx,
  ctx: OrgCtx,
  projectId: string,
): Promise<BoqCheckContext> {
  const org = ctx.organizationId
  const [phases, areas, library] = [
    await db
      .select({ phase: projectPhases.phase })
      .from(projectPhases)
      .where(and(eq(projectPhases.organizationId, org), eq(projectPhases.projectId, projectId))),
    await db
      .select({ id: projectAreas.id, name: projectAreas.name })
      .from(projectAreas)
      .where(
        and(
          eq(projectAreas.organizationId, org),
          eq(projectAreas.projectId, projectId),
          isNull(projectAreas.archivedAt),
        ),
      ),
    await db
      .select({ id: materials.id, name: materials.name, unit: materials.unit })
      .from(materials)
      .where(and(eq(materials.organizationId, org), isNull(materials.archivedAt))),
  ]
  return { phases: phases.map((p) => p.phase), areas, materials: library }
}

type Stored = {
  rowNumber: number
  cells: BoqCells
  fixes: StoredFixes
  kind: string
  status: string
  values: unknown
  phase: string | null
  materialId: string | null
  newMaterialName: string | null
  areaId: string | null
  problems: unknown
}

/**
 * JSON with object keys sorted, so two equal values compare equal however their keys were
 * ordered: Postgres returns jsonb objects with keys reordered (shorter keys first).
 */
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(',')}}`
  }
  return JSON.stringify(value ?? null)
}

const sameResult = (s: Stored, c: CheckedBoqRow) =>
  s.kind === c.kind &&
  s.status === c.status &&
  s.phase === c.phase &&
  s.materialId === (c.material && 'id' in c.material ? c.material.id : null) &&
  s.newMaterialName === (c.material && 'newName' in c.material ? c.material.newName : null) &&
  s.areaId === c.areaId &&
  stableJson(s.values) === stableJson(c.values) &&
  stableJson(s.problems) === stableJson(c.problems)

const WRITE_BATCH = 500

/**
 * Reads every row of the job in file order (only the columns the check and its comparison need),
 * checks it, and stores the rows whose result changed, in batches: a one-cell fix on a 5,000-row
 * file writes that row (and any whose section or new material it changed). Returns the checked
 * rows and how many were written. `write: false` checks without storing: a job waiting for
 * approval keeps its rows as they were asked (decision 0038).
 */
export async function checkJobRows(
  tx: DbOrTx,
  ctx: OrgCtx,
  job: { id: string; projectId: string | null },
  options: { write?: boolean } = {},
): Promise<CheckedBoqRow[] & { written?: number }> {
  if (!job.projectId) throw new Error('a BoQ import has a project')
  const stored = (await tx
    .select({
      rowNumber: importJobRows.rowNumber,
      cells: importJobRows.cells,
      fixes: importJobRows.fixes,
      kind: importJobRows.kind,
      status: importJobRows.status,
      values: importJobRows.values,
      phase: importJobRows.phase,
      materialId: importJobRows.materialId,
      newMaterialName: importJobRows.newMaterialName,
      areaId: importJobRows.areaId,
      problems: importJobRows.problems,
    })
    .from(importJobRows)
    .where(
      and(eq(importJobRows.organizationId, ctx.organizationId), eq(importJobRows.jobId, job.id)),
    )
    .orderBy(asc(importJobRows.rowNumber))) as Stored[]
  const checked = checkBoqRows(
    stored.map((s) => ({
      rowNumber: s.rowNumber,
      cells: { ...s.cells, ...(s.fixes.typed ?? {}) },
      fixes: s.fixes,
    })),
    await checkContext(tx, ctx, job.projectId),
  )
  const byNumber = new Map(stored.map((s) => [s.rowNumber, s]))
  if (options.write === false) return Object.assign(checked, { written: 0 })
  const changed = checked.filter((c) => {
    const s = byNumber.get(c.rowNumber)
    return !s || !sameResult(s, c)
  })
  for (let i = 0; i < changed.length; i += WRITE_BATCH) {
    const batch = changed.slice(i, i + WRITE_BATCH).map((c) => ({
      row_number: c.rowNumber,
      kind: c.kind,
      status: c.status,
      values: c.values,
      phase: c.phase,
      material_id: c.material && 'id' in c.material ? c.material.id : null,
      new_material_name: c.material && 'newName' in c.material ? c.material.newName : null,
      area_id: c.areaId,
      problems: c.problems,
    }))
    await tx.execute(sql`update import_job_rows r set
        kind = v.kind::import_row_kind,
        status = v.status::import_row_status,
        values = v.values,
        phase = v.phase::project_phase,
        material_id = v.material_id,
        new_material_name = v.new_material_name,
        area_id = v.area_id,
        problems = v.problems,
        updated_at = now()
      from jsonb_to_recordset(${JSON.stringify(batch)}::jsonb) as v(
        row_number int, kind text, status text, values jsonb, phase text, material_id uuid,
        new_material_name text, area_id uuid, problems jsonb)
      where r.organization_id = ${ctx.organizationId} and r.job_id = ${job.id}
        and r.row_number = v.row_number`)
  }
  return Object.assign(checked, { written: changed.length })
}
