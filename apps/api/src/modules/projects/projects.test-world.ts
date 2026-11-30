import { type CreateProjectInput, lagosTodayIso } from '@vento/shared'
import type { DbOrTx } from '@/db/client'
import { milestoneEvidence } from '@/db/schema'
import { createMemoryStorage } from '@/storage/memory-driver'
import {
  contextFor,
  createEntity,
  createMember,
  createMilestone,
  createOrganization,
  createParcel,
  createProject,
  createReadyFile,
  type TestOrg,
  type TestUser,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'

// The projects tests' shared world: an organization with three companies, Kunle (project
// manager), Funmi (an admin limited to Parkview) and one in-memory bucket every client shares,
// so evidence a factory uploads can be attached by a call.

export type ProjectsClient = ReturnType<typeof clientAs>['client']

export async function projectsWorld(tx: DbOrTx) {
  const org = await createOrganization(tx)
  const storage = createMemoryStorage()
  const victoria = await createEntity(tx, org, {
    name: 'Victoria Gardens Dev. Ltd',
    type: 'holding',
  })
  const parkview = await createEntity(tx, org, { name: 'Parkview Residences SPV Ltd' })
  const lekki = await createEntity(tx, org, { name: 'Lekki Pearl Estates Ltd' })
  const kunle = await createMember(tx, org, { role: 'project_manager', name: 'Kunle Ojo' })
  const funmi = await createMember(tx, org, {
    role: 'admin',
    name: 'Funmi Akande',
    entityIds: [parkview.id],
  })
  const as = (user: TestUser): ProjectsClient => clientAs(tx, user, { storage }).client
  const ctxOf = (user: TestUser) => contextFor(tx, user, org, storage)
  /** A finished milestone-evidence upload by `user` (Kunle by default), ready to attach. */
  const evidence = async (user: TestUser = kunle.user): Promise<string> =>
    (
      await createReadyFile(tx, org, {
        uploadedBy: user,
        storage,
        purpose: 'milestone_evidence',
        originalName: 'Slab certificate.pdf',
      })
    ).id
  return {
    tx,
    org,
    storage,
    victoria,
    parkview,
    lekki,
    kunle,
    funmi,
    as,
    ctxOf,
    evidence,
    client: as(kunle.user),
  }
}

export type ProjectsWorld = Awaited<ReturnType<typeof projectsWorld>>

/** New project's input: Victoria Gardens Phase 2 under `entityId`, with any field replaced. */
export function addProject(
  entityId: string,
  overrides: Partial<CreateProjectInput> = {},
): CreateProjectInput {
  return {
    name: 'Victoria Gardens Phase 2',
    entityId,
    type: 'residential_estate',
    state: 'Lagos',
    lga: 'Eti-Osa',
    area: 'Ajah',
    plannedStartOn: '2026-01-01',
    plannedHandoverOn: '2027-12-31',
    ...overrides,
  }
}

/** Every Projects procedure, aimed at one project, its phase, milestone, parcel and evidence. */
export function projectCalls(ids: {
  project: string
  phase: string
  milestone: string
  parcel: string
  file: string
  entity: string
}): [string, (c: ProjectsClient) => Promise<unknown>][] {
  const plan = { expectedPlanVersion: 1 }
  return [
    ['get', (c) => c.projects.get({ id: ids.project })],
    ['activity', (c) => c.projects.activity({ id: ids.project })],
    ['update', (c) => c.projects.update({ id: ids.project, expectedVersion: 1, name: 'Taken' })],
    [
      'setStatus',
      (c) => c.projects.setStatus({ id: ids.project, expectedVersion: 1, status: 'approved' }),
    ],
    ['archive', (c) => c.projects.archive({ id: ids.project })],
    ['restore', (c) => c.projects.restore({ id: ids.project })],
    [
      'managerOptions',
      (c) => c.projects.managerOptions({ entityId: ids.entity, projectId: ids.project }),
    ],
    ['parcels.candidates', (c) => c.projects.parcels.candidates({ projectId: ids.project })],
    [
      'parcels.link',
      (c) => c.projects.parcels.link({ projectId: ids.project, parcelId: ids.parcel }),
    ],
    [
      'parcels.unlink',
      (c) => c.projects.parcels.unlink({ projectId: ids.project, parcelId: ids.parcel }),
    ],
    [
      'phases.set',
      (c) =>
        c.projects.phases.set({ projectId: ids.project, ...plan, phases: [{ phase: 'roofing' }] }),
    ],
    [
      'milestones.create',
      (c) =>
        c.projects.milestones.create({
          projectId: ids.project,
          ...plan,
          phaseId: ids.phase,
          name: 'Taken',
          plannedOn: '2026-06-01',
        }),
    ],
    [
      'milestones.update',
      (c) => c.projects.milestones.update({ id: ids.milestone, ...plan, name: 'Taken' }),
    ],
    ['milestones.remove', (c) => c.projects.milestones.remove({ id: ids.milestone, ...plan })],
    [
      'milestones.markDone',
      (c) =>
        c.projects.milestones.markDone({
          id: ids.milestone,
          ...plan,
          doneOn: lagosTodayIso(),
          evidenceFileIds: [],
        }),
    ],
    [
      'milestones.reopen',
      (c) => c.projects.milestones.reopen({ id: ids.milestone, ...plan, reason: 'Taken' }),
    ],
    [
      'progress.update',
      (c) =>
        c.projects.progress.update({
          projectId: ids.project,
          ...plan,
          phases: [{ phaseId: ids.phase, percent: 5 }],
        }),
    ],
    [
      'progress.undo',
      (c) => c.projects.progress.undo({ projectId: ids.project, saveId: crypto.randomUUID() }),
    ],
    [
      'evidence.link',
      (c) =>
        c.projects.evidence.link({
          milestoneId: ids.milestone,
          fileId: ids.file,
          disposition: 'inline',
        }),
    ],
  ]
}

/** A project with a done milestone holding evidence, and a linked parcel, under `entityId`. */
export async function projectFixture(tx: DbOrTx, org: TestOrg, entityId: string, name?: string) {
  const parcel = await createParcel(tx, org, { entityId })
  const project = await createProject(tx, org, { entityId, name, parcelIds: [parcel.id] })
  const milestone = await createMilestone(tx, org, project, { doneOn: '2026-02-01' })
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
  return {
    project: project.id,
    phase: project.phaseOf('roofing').id,
    milestone: milestone.id,
    parcel: parcel.id,
    file: file.id,
    entity: entityId,
  }
}
