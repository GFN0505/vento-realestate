import {
  type AddBoqItemInput,
  addBoqItemInput,
  type BoqItemRow,
  lagosTodayIso,
} from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { importJobRows, importJobs } from '@/db/schema'
import {
  contextFor,
  createBoqItem,
  createEntity,
  createMaterial,
  createMember,
  createOrganization,
  createProject,
  createRate,
  keepOriginalBudgetOf,
  type TestOrg,
  type TestUser,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { addBoqItem } from './boq.service'
import type { ProjectsClient } from './projects.test-world'

// The costs tests' shared world (plan §12): Victoria Gardens Phase 2 and Parkview Residences in
// construction under their companies, Kunle (project manager), Funmi (an admin limited to
// Parkview), Halima (a project manager limited to Victoria Gardens Phase 2), a viewer, and
// Cement 42.5R per bag with a ₦9,800 quote.

export async function costsWorld(tx: DbOrTx) {
  const org = await createOrganization(tx)
  const victoria = await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd' })
  const parkview = await createEntity(tx, org, { name: 'Parkview Residences SPV Ltd' })
  const vg = await createProject(tx, org, {
    entityId: victoria.id,
    name: 'Victoria Gardens Phase 2',
    status: 'in_construction',
  })
  const pv = await createProject(tx, org, {
    entityId: parkview.id,
    name: 'Parkview Residences',
    status: 'in_construction',
  })
  const kunle = await createMember(tx, org, { role: 'project_manager', name: 'Kunle Ojo' })
  const funmi = await createMember(tx, org, {
    role: 'admin',
    name: 'Funmi Akande',
    entityIds: [parkview.id],
  })
  const halima = await createMember(tx, org, {
    role: 'project_manager',
    name: 'Halima Yusuf',
    projectIds: [vg.id],
  })
  const viewer = await createMember(tx, org, { role: 'viewer', name: 'Tobi Adams' })
  const cement = await createMaterial(tx, org)
  await createRate(tx, org, cement, { rate: '9800.00', supplierName: 'Okafor Cement Depot' })
  const as = (user: TestUser): ProjectsClient => clientAs(tx, user).client
  const ctxOf = (user: TestUser) => contextFor(tx, user, org)
  return {
    tx,
    org,
    victoria,
    parkview,
    vg,
    pv,
    kunle,
    funmi,
    halima,
    viewer,
    cement,
    as,
    ctxOf,
    client: as(kunle.user),
  }
}

export type CostsWorld = Awaited<ReturnType<typeof costsWorld>>

/** A new item's input on `project`'s phase, with any field replaced. */
export function itemInput(
  project: { id: string; phaseOf: (p: 'superstructure') => { id: string } },
  overrides: Partial<AddBoqItemInput> = {},
): AddBoqItemInput {
  return {
    projectId: project.id,
    phaseId: project.phaseOf('superstructure').id,
    description: 'Cement 42.5R for blockwork',
    unit: 'bag',
    quantity: '18400',
    rate: '8600',
    ...overrides,
  }
}

/** An add that ran (no original budget kept, or no rule): its item is there. */
export async function ran<T extends { item: BoqItemRow | null }>(
  added: Promise<T>,
): Promise<T & { item: BoqItemRow }> {
  const result = await added
  if (!result.item) throw new Error('The add is waiting for approval')
  return { ...result, item: result.item }
}

/** Adds an item through the service as `user` (on a project where it runs at once). */
export async function addItemAs(w: CostsWorld, user: TestUser, input: AddBoqItemInput) {
  return ran(addBoqItem(await w.ctxOf(user), addBoqItemInput.parse(input)))
}

/**
 * Runs the deferred phase_budget_matches checks now, as a commit would: withRollback never
 * commits, so a test that wants the check asks for it. Throws when a budget disagrees.
 */
export async function checkBudgetsNow(tx: DbOrTx): Promise<void> {
  await tx.execute(sql`set constraints phase_budget_matches immediate`)
  await tx.execute(sql`set constraints phase_budget_matches deferred`)
}

/** Every new costs procedure, aimed at one material, rate, item and project. */
export function costsCalls(ids: {
  project: string
  phase: string
  material: string
  rate: string
  item: string
  /** An imported BoQ import on the project (PR 2); its import calls are left out without it. */
  job?: string
}): [string, (c: ProjectsClient) => Promise<unknown>][] {
  const job = ids.job ?? ''
  const imports: [string, (c: ProjectsClient) => Promise<unknown>][] = !ids.job
    ? []
    : [
        [
          'boqImport.start',
          (c) =>
            c.projects.boqImport.start({
              projectId: ids.project,
              fileName: 'Taken.xlsx',
              fileBytes: 1,
              fileSha256: 'e'.repeat(64),
              headerRow: 1,
              mapping: { description: 'A', amount: 'B' },
              rowCount: 1,
            }),
        ],
        [
          'boqImport.addRows',
          (c) =>
            c.projects.boqImport.addRows({
              jobId: job,
              rows: [{ rowNumber: 2, cells: { description: 'Taken' } }],
            }),
        ],
        ['boqImport.check', (c) => c.projects.boqImport.check({ jobId: job })],
        ['boqImport.rows', (c) => c.projects.boqImport.rows({ jobId: job })],
        [
          'boqImport.fixRow',
          (c) =>
            c.projects.boqImport.fixRow({
              jobId: job,
              rowNumber: 2,
              expectedVersion: 1,
              set: { skip: true },
            }),
        ],
        [
          'boqImport.fixSection',
          (c) => c.projects.boqImport.fixSection({ jobId: job, section: 'Taken', phase: 'mep' }),
        ],
        ['boqImport.commit', (c) => c.projects.boqImport.commit({ jobId: job })],
        ['boqImport.discard', (c) => c.projects.boqImport.discard({ jobId: job })],
        ['boqImport.list', (c) => c.projects.boqImport.list({ projectId: ids.project })],
        ['boqImport.undo', (c) => c.projects.boqImport.undo({ jobId: job })],
      ]
  return [
    ...imports,
    ['materials.get', (c) => c.projects.materials.get({ id: ids.material })],
    [
      'materials.update',
      (c) => c.projects.materials.update({ id: ids.material, expectedVersion: 1, name: 'Taken' }),
    ],
    ['materials.archive', (c) => c.projects.materials.archive({ id: ids.material })],
    ['materials.restore', (c) => c.projects.materials.restore({ id: ids.material })],
    ['rates.list', (c) => c.projects.rates.list({ materialId: ids.material })],
    [
      'rates.add',
      (c) => c.projects.rates.add({ materialId: ids.material, rate: '1', rateOn: lagosTodayIso() }),
    ],
    ['rates.withdraw', (c) => c.projects.rates.withdraw({ id: ids.rate, reason: 'Typed wrong' })],
    ['rates.restore', (c) => c.projects.rates.restore({ id: ids.rate })],
    ['boq.list', (c) => c.projects.boq.list({ projectId: ids.project })],
    ['boq.getItem', (c) => c.projects.boq.getItem({ id: ids.item })],
    [
      'boq.addItem',
      (c) =>
        c.projects.boq.addItem({
          projectId: ids.project,
          phaseId: ids.phase,
          description: 'Taken',
          unit: 'bag',
          quantity: '1',
          rate: '1',
        }),
    ],
    [
      'boq.updateItem',
      (c) => c.projects.boq.updateItem({ id: ids.item, expectedVersion: 1, quantity: '2' }),
    ],
    ['boq.removeItem', (c) => c.projects.boq.removeItem({ id: ids.item, expectedVersion: 1 })],
    ['budget.get', (c) => c.projects.budget.get({ projectId: ids.project })],
    [
      'budget.baseline',
      (c) => c.projects.budget.baseline({ projectId: ids.project, expectedTotal: '1.00' }),
    ],
    [
      'budget.supersede',
      (c) =>
        c.projects.budget.supersede({
          projectId: ids.project,
          expectedTotal: '860000.00',
          expectedPhases: [],
          reason: 'The bank signed the revised BoQ',
        }),
    ],
    // Budget controls (decision 0038): the preview reads the record's project, so theirs is
    // NOT_FOUND whichever way it's named.
    ...(
      [
        ['project', ids.project],
        ['boq_item', ids.item],
        ...(ids.job ? [['import_job', ids.job]] : []),
      ] as const
    ).map(([type, id]): [string, (c: ProjectsClient) => Promise<unknown>] => [
      `approvals.preview (${type})`,
      (c) => c.approvals.preview({ actionKey: 'projects.boq.change', subject: { type, id } }),
    ]),
  ]
}

/** A project in construction with one item linked to a material that has a rate. */
export async function costsFixture(
  tx: DbOrTx,
  org: TestOrg,
  entityId: string,
  name = 'Victoria Gardens Phase 2',
) {
  const project = await createProject(tx, org, { entityId, name, status: 'in_construction' })
  const material = await createMaterial(tx, org, { name: `Cement for ${name}` })
  const rate = await createRate(tx, org, material)
  const item = await createBoqItem(tx, org, project, { materialId: material.id })
  // Kept as the original budget (decision 0038), so its BoQ changes would wait for approval.
  await keepOriginalBudgetOf(tx, org, project)
  // An imported job with one staged-then-kept row: every import call has a real target.
  const [job] = await tx
    .insert(importJobs)
    .values({
      organizationId: org.id,
      kind: 'boq',
      projectId: project.id,
      fileName: 'Their BoQ.xlsx',
      fileBytes: 1,
      fileSha256: 'd'.repeat(64),
      headerRow: 1,
      mapping: { description: 'A', amount: 'B' },
      rowCount: 1,
      createdByUserId: org.owner.id,
    })
    .returning({ id: importJobs.id })
  if (!job) throw new Error('job insert failed')
  await tx
    .insert(importJobRows)
    .values({ organizationId: org.id, jobId: job.id, rowNumber: 2, cells: { description: 'x' } })
  const importedAt = new Date()
  await tx
    .update(importJobs)
    .set({
      status: 'imported',
      importedAt,
      importedByUserId: org.owner.id,
      // Exactly 168 hours on (the import_jobs_undo_until check).
      undoUntil: new Date(importedAt.getTime() + 7 * 86_400_000),
      summary: { items: 0 },
    })
    .where(eq(importJobs.id, job.id))
  return {
    project: project.id,
    phase: project.phaseOf('superstructure').id,
    material: material.id,
    rate: rate.id,
    item: item.id,
    job: job.id,
  }
}
