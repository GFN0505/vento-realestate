import { createHash } from 'node:crypto'
import {
  addDays,
  createProjectInput,
  lagosTodayIso,
  type ProjectDetail,
  updateProgressInput,
} from '@vento/shared'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { loadMembership, type ServiceContext } from '@/access/context'
import { env } from '@/env'
import { assertLocalOnly } from '@/lib/local-only'
import { createMilestone } from '@/modules/projects/milestones.service'
import { updateProgress } from '@/modules/projects/progress.service'
import { setProjectStatus } from '@/modules/projects/project-changes.service'
import { createProject } from '@/modules/projects/project-create.service'
import { availabilityForOrganization } from '@/platform/snapshot'
import { incomingKey, type Storage } from '@/storage'
import type { DbOrTx } from './client'
import { samplePdf } from './sample-files'
import { files, parcels, projects } from './schema'
import { LAND_PARCELS } from './seed-land-data'
import { PROJECT_SEEDS, type ProjectSeed } from './seed-projects-data'

// The golden thread's projects (plan §9), written through the real services as Kunle Ojo, so
// the audit trail, phases and stored % are exactly what the app writes. Run after seedLand: each
// project links one of its parcels. Safe to run again: a project whose name exists is skipped.

export type ProjectsSeedInput = {
  organizationId: string
  companies: Record<ProjectSeed['company'], { id: string; name: string }>
  /** Kunle Ojo, project manager of all four. */
  manager: { id: string; name: string; email: string }
  storage: Storage
}

async function contextOf(tx: DbOrTx, input: ProjectsSeedInput): Promise<ServiceContext> {
  const membership = await loadMembership(tx, input.manager.id, input.organizationId)
  if (membership?.organizationId !== input.organizationId) {
    throw new Error(`${input.manager.name} is not a member of the seed organization`)
  }
  return {
    db: tx,
    organizationId: input.organizationId,
    organizationName: membership.organizationName,
    user: input.manager,
    member: membership.member,
    sessionId: null,
    features: await availabilityForOrganization(tx, input.organizationId),
    storage: input.storage,
  }
}

/** A finished milestone-evidence upload by the manager, in the bucket's incoming/. */
async function sampleEvidence(tx: DbOrTx, input: ProjectsSeedInput, title: string) {
  const bytes = samplePdf(title)
  const [idRow] = (await tx.execute<{ id: string }>(sql`select uuidv7() as id`)).rows
  if (!idRow) throw new Error('uuidv7() returned nothing')
  const key = incomingKey(input.organizationId, idRow.id)
  await input.storage.putObject(key, bytes, 'application/pdf')
  await tx.insert(files).values({
    id: idRow.id,
    organizationId: input.organizationId,
    purpose: 'milestone_evidence',
    status: 'ready',
    objectKey: key,
    originalName: `${title}.pdf`,
    declaredType: 'application/pdf',
    contentType: 'application/pdf',
    sizeBytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    uploadedByUserId: input.manager.id,
    completedAt: new Date(),
  })
  return idRow.id
}

async function parcelIdsByReference(tx: DbOrTx, organizationId: string) {
  const rows = await tx
    .select({ id: parcels.id, reference: parcels.referenceNumber })
    .from(parcels)
    .where(
      and(
        eq(parcels.organizationId, organizationId),
        inArray(
          parcels.referenceNumber,
          PROJECT_SEEDS.map((p) => p.parcelReference),
        ),
      ),
    )
  return new Map(rows.map((r) => [r.reference, r.id]))
}

async function seedProject(
  tx: DbOrTx,
  ctx: ServiceContext,
  input: ProjectsSeedInput,
  spec: ProjectSeed,
  parcelId: string | undefined,
  today: string,
): Promise<ProjectDetail> {
  const land = LAND_PARCELS.find((p) => p.reference === spec.parcelReference)
  if (!land) throw new Error(`No land seed P-${spec.parcelReference}`)
  let p = await createProject(
    ctx,
    createProjectInput.parse({
      name: spec.name,
      entityId: input.companies[spec.company].id,
      type: spec.type,
      state: land.state,
      lga: land.lga,
      area: land.area,
      plannedStartOn: addDays(today, -spec.startDaysAgo),
      plannedHandoverOn: addDays(today, spec.handoverInDays),
      plannedUnits: spec.plannedUnits,
      areas: spec.areas ?? [],
      parcelIds: parcelId ? [parcelId] : [],
    }),
  )
  const milestoneIds = new Map<string, string>()
  for (const m of spec.milestones) {
    const phase = p.phases.find((ph) => ph.phase === m.phase)
    if (!phase) throw new Error(`${spec.name} has no ${m.phase}`)
    p = await createMilestone(ctx, {
      projectId: p.id,
      expectedPlanVersion: p.planVersion,
      phaseId: phase.id,
      name: m.name,
      plannedOn: addDays(today, m.plannedInDays),
    })
    const created = p.milestones.find((x) => x.name === m.name)
    if (created) milestoneIds.set(m.name, created.id)
  }
  if (spec.status !== 'planning') {
    p = await setProjectStatus(ctx, { id: p.id, expectedVersion: p.version, status: spec.status })
  }
  const phases = p.phases.flatMap((ph) => {
    const percent = spec.progress[ph.phase]
    if (!percent) return []
    // Started on its planned start, finished on its planned end (never after today).
    const start = ph.plannedStartOn && ph.plannedStartOn <= today ? ph.plannedStartOn : undefined
    const end =
      percent === 100 && ph.plannedEndOn && ph.plannedEndOn <= today ? ph.plannedEndOn : undefined
    return [{ phaseId: ph.id, percent, actualStartOn: start, actualEndOn: end }]
  })
  const done = []
  for (const m of spec.milestones) {
    const id = milestoneIds.get(m.name)
    if (m.doneDaysAgo === undefined || !id) continue
    const fileId = await sampleEvidence(tx, input, `${spec.name} · ${m.name}`)
    done.push({ id, doneOn: addDays(today, -m.doneDaysAgo), evidenceFileIds: [fileId] })
  }
  if (phases.length === 0 && done.length === 0) return p
  const saved = await updateProgress(
    ctx,
    updateProgressInput.parse({
      projectId: p.id,
      expectedPlanVersion: p.planVersion,
      phases,
      milestones: done,
    }),
  )
  return saved.project
}

export async function seedProjects(
  db: DbOrTx,
  input: ProjectsSeedInput,
): Promise<{ id: string; name: string }[]> {
  assertLocalOnly({ ...env, CI: process.env.CI })
  const today = lagosTodayIso()
  return db.transaction(async (tx) => {
    const ctx = await contextOf(tx, input)
    const parcelIds = await parcelIdsByReference(tx, input.organizationId)
    const existing = new Set(
      (
        await tx
          .select({ name: projects.name })
          .from(projects)
          .where(eq(projects.organizationId, input.organizationId))
      ).map((r) => r.name.toLowerCase()),
    )
    const out: { id: string; name: string }[] = []
    for (const spec of PROJECT_SEEDS) {
      if (existing.has(spec.name.toLowerCase())) continue
      const p = await seedProject(tx, ctx, input, spec, parcelIds.get(spec.parcelReference), today)
      out.push({ id: p.id, name: p.name })
    }
    return out
  })
}
