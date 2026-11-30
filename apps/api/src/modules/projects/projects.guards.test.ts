import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import {
  entities,
  milestoneEvidence,
  projectAreas,
  projectMilestones,
  projectParcels,
  projectPhases,
  projects,
} from '@/db/schema'
import { type GuardName, isGuardViolation } from '@/lib/errors'
import { truncateGuardedTables, withRollback } from '@/test/db'
import {
  createEntity,
  createMember,
  createMilestone,
  createOrganization,
  createParcel,
  createProject,
  createReadyFile,
} from '@/test/factories'

// The 0028 triggers: projects and what's under them are kept even against a write that skips
// the services.

const attempt = (tx: DbOrTx, run: (inner: DbOrTx) => Promise<unknown>) =>
  tx.transaction(async (inner) => void (await run(inner))).catch((e: unknown) => e)

async function refused(tx: DbOrTx, guard: GuardName, run: (inner: DbOrTx) => Promise<unknown>) {
  expect(isGuardViolation(await attempt(tx, run), guard), guard).toBe(true)
}

async function setup(tx: DbOrTx) {
  const org = await createOrganization(tx)
  const entity = await createEntity(tx, org)
  const parcel = await createParcel(tx, org, { entityId: entity.id })
  const project = await createProject(tx, org, {
    entityId: entity.id,
    parcelIds: [parcel.id],
    phases: [{ phase: 'site_prep', percentComplete: 10 }, 'roofing'],
  })
  await tx
    .insert(projectAreas)
    .values({ organizationId: org.id, projectId: project.id, name: 'Block A' })
  const milestone = await createMilestone(tx, org, project)
  const file = await createReadyFile(tx, org, {
    uploadedBy: org.owner,
    purpose: 'milestone_evidence',
    attached: true,
  })
  await tx.insert(milestoneEvidence).values({
    organizationId: org.id,
    milestoneId: milestone.id,
    fileId: file.id,
    addedByUserId: org.owner.id,
  })
  return { org, entity, parcel, project, milestone, file }
}

describe('projects guards', () => {
  it('never deletes a project, nor moves who made it or when', () =>
    withRollback(async (tx) => {
      const { project, org } = await setup(tx)
      const p = eq(projects.id, project.id)
      await refused(tx, 'projects_never_deleted', (i) => i.delete(projects).where(p))
      await refused(tx, 'projects_never_deleted', (i) =>
        i
          .update(projects)
          .set({ createdAt: new Date(0) })
          .where(p),
      )
      const other = await createMember(tx, org, { role: 'project_manager' })
      await refused(tx, 'projects_never_deleted', (i) =>
        i.update(projects).set({ createdByUserId: other.user.id }).where(p),
      )
    }))

  it('freezes everything under an archived project or company', () =>
    withRollback(async (tx) => {
      const s = await setup(tx)
      await tx.update(projects).set({ archivedAt: new Date() }).where(eq(projects.id, s.project.id))
      const guard = 'project_children_writable'
      const roofing = s.project.phaseOf('roofing')
      await refused(tx, guard, (i) =>
        i.update(projectPhases).set({ percentComplete: 5 }).where(eq(projectPhases.id, roofing.id)),
      )
      await refused(tx, guard, (i) =>
        i
          .update(projectMilestones)
          .set({ name: 'X slab' })
          .where(eq(projectMilestones.id, s.milestone.id)),
      )
      await refused(tx, guard, (i) =>
        i.delete(projectParcels).where(eq(projectParcels.projectId, s.project.id)),
      )
      await refused(tx, guard, (i) =>
        i
          .insert(projectAreas)
          .values({ organizationId: s.org.id, projectId: s.project.id, name: 'Block B' }),
      )
      await tx.update(projects).set({ archivedAt: null }).where(eq(projects.id, s.project.id))
      await tx
        .update(entities)
        .set({ status: 'archived', archivedAt: new Date() })
        .where(eq(entities.id, s.entity.id))
      await refused(tx, guard, (i) =>
        i.update(projectPhases).set({ percentComplete: 5 }).where(eq(projectPhases.id, roofing.id)),
      )
    }))

  it('keeps children with their project and phases with their place', () =>
    withRollback(async (tx) => {
      const s = await setup(tx)
      const other = await createProject(tx, s.org, { entityId: s.entity.id, name: 'Lekki Pearl' })
      await refused(tx, 'project_children_fixed', (i) =>
        i
          .update(projectAreas)
          .set({ projectId: other.id })
          .where(eq(projectAreas.projectId, s.project.id)),
      )
      await refused(tx, 'project_children_fixed', (i) =>
        i
          .update(projectPhases)
          .set({ phase: 'mep' })
          .where(eq(projectPhases.id, s.project.phaseOf('roofing').id)),
      )
    }))

  it('refuses to link an archived parcel', () =>
    withRollback(async (tx) => {
      const s = await setup(tx)
      const archived = await createParcel(tx, s.org, { entityId: s.entity.id, archived: true })
      await refused(tx, 'project_parcels_parcel_active', (i) =>
        i.insert(projectParcels).values({
          organizationId: s.org.id,
          projectId: s.project.id,
          parcelId: archived.id,
          linkedByUserId: s.org.owner.id,
        }),
      )
    }))

  it('removes only unstarted phases, never areas, never done milestones', () =>
    withRollback(async (tx) => {
      const s = await setup(tx)
      await refused(tx, 'project_phases_remove_unstarted', (i) =>
        i.delete(projectPhases).where(eq(projectPhases.id, s.project.phaseOf('site_prep').id)),
      )
      await refused(tx, 'project_areas_never_deleted', (i) =>
        i.delete(projectAreas).where(eq(projectAreas.projectId, s.project.id)),
      )
      const done = await createMilestone(tx, s.org, s.project, {
        name: 'Site cleared',
        doneOn: '2026-02-01',
      })
      await refused(tx, 'project_milestones_done_kept', (i) =>
        i.delete(projectMilestones).where(eq(projectMilestones.id, done.id)),
      )
    }))

  it('keeps evidence append-only, of its own purpose', () =>
    withRollback(async (tx) => {
      const s = await setup(tx)
      const e = eq(milestoneEvidence.fileId, s.file.id)
      await refused(tx, 'milestone_evidence_append_only', (i) =>
        i.delete(milestoneEvidence).where(e),
      )
      await refused(tx, 'milestone_evidence_append_only', (i) =>
        i.update(milestoneEvidence).set({ addedByUserId: s.org.owner.id }).where(e),
      )
      const titleDoc = await createReadyFile(tx, s.org, { uploadedBy: s.org.owner, attached: true })
      await refused(tx, 'milestone_evidence_purpose', (i) =>
        i.insert(milestoneEvidence).values({
          organizationId: s.org.id,
          milestoneId: s.milestone.id,
          fileId: titleDoc.id,
          addedByUserId: s.org.owner.id,
        }),
      )
    }))

  it('refuses TRUNCATE on all six tables', () =>
    withRollback(async (tx) => {
      const guarded = await truncateGuardedTables(tx)
      for (const table of [
        'projects',
        'project_parcels',
        'project_areas',
        'project_phases',
        'project_milestones',
        'milestone_evidence',
      ]) {
        expect(guarded, table).toContain(table)
      }
    }))
})
