import { type AddBoqItemInput, addBoqItemInput, lagosTodayIso } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import {
  contextFor,
  createBoqItem,
  createEntity,
  createMaterial,
  createMember,
  createOrganization,
  createProject,
  createRate,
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

/** Adds an item through the service as `user`. */
export async function addItemAs(
  w: CostsWorld,
  user: TestUser,
  input: AddBoqItemInput,
): Promise<Awaited<ReturnType<typeof addBoqItem>>> {
  return addBoqItem(await w.ctxOf(user), addBoqItemInput.parse(input))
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
}): [string, (c: ProjectsClient) => Promise<unknown>][] {
  return [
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
  return {
    project: project.id,
    phase: project.phaseOf('superstructure').id,
    material: material.id,
    rate: rate.id,
    item: item.id,
  }
}
